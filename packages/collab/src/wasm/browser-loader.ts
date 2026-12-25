/**
 * Browser-safe zero-`node:*` loader for `collab_core.wasm`.
 * Fetches via URL (`fetch` + `WebAssembly.compileStreaming` with fallback), verifies ABI/format
 * and golden self-test, and sticky-falls back to pure TS on any error or runtime trap.
 */

import { CollabCoreError, badInput, collabCoreErrorFromNumber } from '../core/errors.ts';
import {
  tsCollabEngine,
  type CollabLocalEditsOut,
  type CollabTextEngine,
} from '../core/engine.ts';
import type { LocalTextEdit } from '../core/rga.ts';
import { ByteReader, ByteWriter, encodeUtf8, MAX_U32 } from '../core/varint.ts';

export const COLLAB_WASM_ABI_VERSION = 1;
export const COLLAB_WASM_GPCR_FORMAT_VERSION = 1;
const MAX_WASM_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_LOCAL_EDITS_INPUT_BYTES = 2 * 1024 * 1024;

interface WasmExports {
  memory: WebAssembly.Memory;
  abi_version: () => number;
  gpcr_format_version: () => number;
  alloc: (len: number) => number;
  dealloc: (ptr: number, len: number) => void;
  out_ptr: () => number;
  out_len: () => number;
  last_error_code: () => number;
  op_create_state: () => number;
  op_apply_update: (sPtr: number, sLen: number, uPtr: number, uLen: number) => number;
  op_project_text: (sPtr: number, sLen: number) => number;
  op_state_vector: (sPtr: number, sLen: number) => number;
  op_encode_delta_since: (sPtr: number, sLen: number, svPtr: number, svLen: number) => number;
  op_encode_state: (sPtr: number, sLen: number) => number;
  op_compact: (sPtr: number, sLen: number) => number;
  op_local_edits: (
    sPtr: number,
    sLen: number,
    actor: number,
    ePtr: number,
    eLen: number,
  ) => number;
}

function validateAndBindExports(instance: WebAssembly.Instance): WasmExports {
  const exports = instance.exports as unknown as Partial<WasmExports>;
  for (const name of [
    'memory',
    'abi_version',
    'gpcr_format_version',
    'alloc',
    'dealloc',
    'out_ptr',
    'out_len',
    'last_error_code',
    'op_create_state',
    'op_apply_update',
    'op_project_text',
    'op_state_vector',
    'op_encode_delta_since',
    'op_encode_state',
    'op_compact',
    'op_local_edits',
  ] as const) {
    if (!(name in exports)) {
      throw new Error(`collab wasm missing export: ${name}`);
    }
  }
  const abi = exports.abi_version!();
  if (abi !== COLLAB_WASM_ABI_VERSION) {
    throw new Error(`collab wasm abi_version mismatch: ${abi}`);
  }
  const fmt = exports.gpcr_format_version!();
  if (fmt !== COLLAB_WASM_GPCR_FORMAT_VERSION) {
    throw new Error(`collab wasm gpcr_format_version mismatch: ${fmt}`);
  }
  return exports as WasmExports;
}

function encodeLocalEdits(edits: ReadonlyArray<LocalTextEdit>): Uint8Array {
  if (!Array.isArray(edits)) throw badInput('local edits must be an array');
  if (edits.length > 100_000) {
    throw new CollabCoreError('UPDATE_TOO_LARGE', 'too many local edits');
  }
  const w = new ByteWriter(64);
  w.writeU32LE(edits.length);
  for (const edit of edits) {
    if (!edit || typeof edit !== 'object') throw badInput('local edit must be an object');
    if (
      !Number.isInteger(edit.index) ||
      edit.index < 0 ||
      !Number.isInteger(edit.deleteCount) ||
      edit.deleteCount < 0 ||
      edit.index > MAX_U32 ||
      edit.deleteCount > MAX_U32
    ) {
      throw badInput('invalid local edit index/deleteCount');
    }
    const bytes = encodeUtf8(edit.text);
    w.writeU32LE(edit.index);
    w.writeU32LE(edit.deleteCount);
    w.writeU32LE(bytes.length);
    w.writeBytes(bytes);
  }
  const payload = w.finish();
  if (payload.length > MAX_LOCAL_EDITS_INPUT_BYTES) {
    throw new CollabCoreError('UPDATE_TOO_LARGE', 'local edits payload exceeds 2 MiB');
  }
  return payload;
}

function decodeLocalEditsOut(out: Uint8Array): CollabLocalEditsOut {
  const r = new ByteReader(out);
  const stateLen = r.readU32LE();
  if (stateLen > out.length) throw badInput('invalid wasm local_edits state length');
  const state = r.readBytes(stateLen).slice();
  const delta = out.subarray(r.pos).slice();
  return { state, delta };
}

function createWasmEngine(exports: WasmExports): CollabTextEngine {
  const mem = () => new Uint8Array(exports.memory.buffer);
  const call = (
    invoke: (handles: Array<{ ptr: number; len: number }>) => number,
    inputs: ReadonlyArray<Uint8Array>,
  ): Uint8Array => {
    const handles: Array<{ ptr: number; len: number }> = [];
    try {
      for (const input of inputs) {
        const ptr = exports.alloc(Math.max(1, input.length)) >>> 0;
        if (ptr === 0) throw new CollabCoreError('UNKNOWN', 'collab wasm alloc failed');
        if (input.length > 0) mem().set(input, ptr);
        handles.push({ ptr, len: input.length });
      }
      const code = invoke(handles);
      if (code !== 0) {
        throw collabCoreErrorFromNumber(code, `collab wasm error ${exports.last_error_code()}`);
      }
      const outPtr = exports.out_ptr() >>> 0;
      const outLen = exports.out_len() >>> 0;
      if (outLen > MAX_WASM_OUTPUT_BYTES) {
        throw new CollabCoreError('UNKNOWN', 'collab wasm output too large');
      }
      return outLen === 0 ? new Uint8Array(0) : mem().slice(outPtr, outPtr + outLen);
    } finally {
      for (const h of handles) {
        try {
          exports.dealloc(h.ptr, Math.max(1, h.len));
        } catch {
          // Ignore dealloc failure after trap; outer wrapper degrades to TS.
        }
      }
    }
  };

  return {
    name: 'wasm',
    version: '1.0.0',
    createState: () => call(() => exports.op_create_state(), []),
    applyUpdate: (state, update) =>
      call((h) => exports.op_apply_update(h[0]!.ptr, h[0]!.len, h[1]!.ptr, h[1]!.len), [state, update]),
    projectText: (state) => {
      const bytes = call((h) => exports.op_project_text(h[0]!.ptr, h[0]!.len), [state]);
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    },
    stateVector: (state) => call((h) => exports.op_state_vector(h[0]!.ptr, h[0]!.len), [state]),
    encodeDeltaSince: (state, sv) =>
      call((h) => exports.op_encode_delta_since(h[0]!.ptr, h[0]!.len, h[1]!.ptr, h[1]!.len), [state, sv]),
    encodeState: (state) => call((h) => exports.op_encode_state(h[0]!.ptr, h[0]!.len), [state]),
    compact: (state) => call((h) => exports.op_compact(h[0]!.ptr, h[0]!.len), [state]),
    localEdits: (state, actor, edits) => {
      if (!Number.isInteger(actor) || actor < 1 || actor > MAX_U32) {
        throw badInput('actor must be an integer in 1..2^32-1');
      }
      const payload = encodeLocalEdits(edits);
      const out = call(
        (h) => exports.op_local_edits(h[0]!.ptr, h[0]!.len, actor >>> 0, h[1]!.ptr, h[1]!.len),
        [state, payload],
      );
      return decodeLocalEditsOut(out);
    },
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function runBrowserSelfTest(engine: CollabTextEngine): void {
  const base = tsCollabEngine.createState();
  const r1 = tsCollabEngine.localEdits(base, 1, [{ index: 0, deleteCount: 0, text: 'Hello' }]);
  const r2 = tsCollabEngine.localEdits(base, 2, [{ index: 0, deleteCount: 0, text: '世界' }]);
  const expected = tsCollabEngine.applyUpdate(tsCollabEngine.applyUpdate(base, r1.delta), r2.delta);
  const actual = engine.applyUpdate(engine.applyUpdate(engine.createState(), r2.delta), r1.delta);
  if (!bytesEqual(actual, expected)) {
    throw new Error('collab wasm browser self-test mismatch');
  }
}

export interface LoadBrowserCollabEngineOptions {
  wasmUrl?: string;
  /** Verify sibling `<wasmUrl>.sha256` digest via WebCrypto before instantiating WASM (default: false unless opted in). */
  verifyIntegrity?: boolean;
  onWarn?: (message: string) => void;
}

async function verifyCollabWasmDigest(url: string, bytes: Uint8Array): Promise<void> {
  if (!globalThis.crypto?.subtle?.digest) {
    throw new Error('WebCrypto subtle.digest unavailable for WASM integrity verification');
  }
  const hashRes = await fetch(`${url}.sha256`);
  if (!hashRes.ok) {
    throw new Error(`HTTP ${hashRes.status} fetching ${url}.sha256`);
  }
  const expected = (await hashRes.text()).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    throw new Error(`invalid sha256 manifest at ${url}.sha256`);
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const actual = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  if (actual !== expected) {
    throw new Error(`collab wasm integrity mismatch: expected ${expected}, got ${actual}`);
  }
}

let cachedBrowserEngine: Promise<CollabTextEngine> | null = null;

/** Instantiate `collab_core.wasm` in browser/Worker with sticky fallback to pure TS. */
export async function loadBrowserCollabEngine(
  options: LoadBrowserCollabEngineOptions = {},
): Promise<CollabTextEngine> {
  if (!options.wasmUrl && !options.verifyIntegrity && cachedBrowserEngine) return cachedBrowserEngine;
  const loader = (async (): Promise<CollabTextEngine> => {
    const url = options.wasmUrl ?? '/wasm/collab_core.wasm';
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
      let mod: WebAssembly.Module;
      if (options.verifyIntegrity) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        await verifyCollabWasmDigest(url, bytes);
        mod = await WebAssembly.compile(bytes);
      } else if (typeof WebAssembly.compileStreaming === 'function') {
        try {
          mod = await WebAssembly.compileStreaming(response.clone());
        } catch {
          mod = await WebAssembly.compile(await response.arrayBuffer());
        }
      } else {
        mod = await WebAssembly.compile(await response.arrayBuffer());
      }
      const instance = await WebAssembly.instantiate(mod, {});
      const inner = createWasmEngine(validateAndBindExports(instance));
      runBrowserSelfTest(inner);

      let degraded = false;
      const guard = <T>(fn: () => T, fallback: () => T): T => {
        if (degraded) return fallback();
        try {
          return fn();
        } catch (err) {
          if (err instanceof CollabCoreError && err.code === 'BAD_INPUT') throw err;
          degraded = true;
          options.onWarn?.(`collab-wasm runtime trap, falling back to TS: ${String(err)}`);
          return fallback();
        }
      };

      return {
        get name() {
          return degraded ? 'ts' : 'wasm';
        },
        version: inner.version,
        createState: () => guard(() => inner.createState(), () => tsCollabEngine.createState()),
        applyUpdate: (s, u) =>
          guard(() => inner.applyUpdate(s, u), () => tsCollabEngine.applyUpdate(s, u)),
        projectText: (s) => guard(() => inner.projectText(s), () => tsCollabEngine.projectText(s)),
        stateVector: (s) => guard(() => inner.stateVector(s), () => tsCollabEngine.stateVector(s)),
        encodeDeltaSince: (s, sv) =>
          guard(() => inner.encodeDeltaSince(s, sv), () => tsCollabEngine.encodeDeltaSince(s, sv)),
        encodeState: (s) => guard(() => inner.encodeState(s), () => tsCollabEngine.encodeState(s)),
        compact: (s) => guard(() => inner.compact(s), () => tsCollabEngine.compact(s)),
        localEdits: (s, a, e) =>
          guard(() => inner.localEdits(s, a, e), () => tsCollabEngine.localEdits(s, a, e)),
      };
    } catch (err) {
      options.onWarn?.(`collab-wasm load failed, using TS fallback: ${String(err)}`);
      return tsCollabEngine;
    }
  })();
  if (!options.wasmUrl && !options.verifyIntegrity) cachedBrowserEngine = loader;
  return loader;
}

export function resetBrowserCollabEngineForTests(): void {
  cachedBrowserEngine = null;
}
