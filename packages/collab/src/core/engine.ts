/**
 * Byte-oriented CRDT engine interface shared by the TS reference implementation and
 * the WASM hot-path implementation (ADR 0006 §4/§7). All methods are pure functions
 * over GPCR envelopes: no I/O, no hidden state, identical bytes on both engines.
 */

import { createEmptyDoc, RgaDoc, stateVectorEntries, type LocalTextEdit } from "./rga.ts";
import { decodeStateVectorEnvelope, encodeStateVectorEnvelope } from "./codec.ts";
import { CollabCoreError, badInput, collabCoreErrorFromNumber } from "./errors.ts";
import { ByteReader, ByteWriter, encodeUtf8, MAX_U32 } from "./varint.ts";

export const COLLAB_WASM_ABI_VERSION = 1;
export const COLLAB_WASM_GPCR_FORMAT_VERSION = 1;
const MAX_WASM_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_LOCAL_EDITS_INPUT_BYTES = 2 * 1024 * 1024;

export interface CollabLocalEditsOut {
  state: Uint8Array;
  delta: Uint8Array;
}

export interface CollabTextEngine {
  readonly name: "ts" | "wasm";
  readonly version: string;
  /** Empty state envelope (kind `state`). */
  createState(): Uint8Array;
  /** Merge a delta / state / checkpoint envelope into state; returns new state envelope. */
  applyUpdate(state: Uint8Array, update: Uint8Array): Uint8Array;
  /** Current live text (UTF-8 code points; JS string). */
  projectText(state: Uint8Array): string;
  /** State vector envelope (kind `state-vector`). */
  stateVector(state: Uint8Array): Uint8Array;
  /** Delta envelope containing only clocks the remote state vector is missing. */
  encodeDeltaSince(state: Uint8Array, stateVector: Uint8Array): Uint8Array;
  /** Canonical normalized state envelope (history-independent merging of runs). */
  encodeState(state: Uint8Array): Uint8Array;
  /** Compact GC checkpoint envelope (live runs only, origins remapped). */
  compact(state: Uint8Array): Uint8Array;
  /** Apply a batch of splice edits for one actor; returns new state + delta envelopes. */
  localEdits(
    state: Uint8Array,
    actor: number,
    edits: ReadonlyArray<LocalTextEdit>,
  ): CollabLocalEditsOut;
}

/** Pure TypeScript reference engine (oracle + graceful fallback). */
export class TsCollabEngine implements CollabTextEngine {
  readonly name = "ts" as const;
  readonly version = "1.0.0";

  createState(): Uint8Array {
    return createEmptyDoc().encodeState();
  }

  applyUpdate(state: Uint8Array, update: Uint8Array): Uint8Array {
    const doc = RgaDoc.fromStateBytes(state);
    doc.applyUpdate(update);
    return doc.encodeState();
  }

  projectText(state: Uint8Array): string {
    return RgaDoc.fromStateBytes(state).projectText();
  }

  stateVector(state: Uint8Array): Uint8Array {
    const doc = RgaDoc.fromStateBytes(state);
    return encodeStateVectorEnvelope(stateVectorEntries(doc));
  }

  encodeDeltaSince(state: Uint8Array, svBytes: Uint8Array): Uint8Array {
    const doc = RgaDoc.fromStateBytes(state);
    const sv = decodeStateVectorEnvelope(svBytes);
    return doc.encodeDeltaSince(sv);
  }

  encodeState(state: Uint8Array): Uint8Array {
    return RgaDoc.fromStateBytes(state).encodeState();
  }

  compact(state: Uint8Array): Uint8Array {
    return RgaDoc.fromStateBytes(state).encodeCheckpoint();
  }

  localEdits(
    state: Uint8Array,
    actor: number,
    edits: ReadonlyArray<LocalTextEdit>,
  ): CollabLocalEditsOut {
    const doc = RgaDoc.fromStateBytes(state);
    return doc.localEdits(actor, edits);
  }
}

export const tsCollabEngine: CollabTextEngine = new TsCollabEngine();

export interface CollabWasmExports {
  memory: WebAssembly.Memory;
  abi_version: () => number;
  gpcr_format_version: () => number;
  alloc: (len: number) => number;
  dealloc: (ptr: number, len: number) => void;
  out_ptr: () => number;
  out_len: () => number;
  clear_out?: () => void;
  last_error_code: () => number;
  op_create_state: () => number;
  op_apply_update: (sPtr: number, sLen: number, uPtr: number, uLen: number) => number;
  op_project_text: (sPtr: number, sLen: number) => number;
  op_state_vector: (sPtr: number, sLen: number) => number;
  op_encode_delta_since: (sPtr: number, sLen: number, svPtr: number, svLen: number) => number;
  op_encode_state: (sPtr: number, sLen: number) => number;
  op_compact: (sPtr: number, sLen: number) => number;
  op_local_edits: (sPtr: number, sLen: number, actor: number, ePtr: number, eLen: number) => number;
}

const REQUIRED_WASM_EXPORTS = [
  "memory",
  "abi_version",
  "gpcr_format_version",
  "alloc",
  "dealloc",
  "out_ptr",
  "out_len",
  "last_error_code",
  "op_create_state",
  "op_apply_update",
  "op_project_text",
  "op_state_vector",
  "op_encode_delta_since",
  "op_encode_state",
  "op_compact",
  "op_local_edits",
] as const;

export function bindCollabWasmInstance(instance: WebAssembly.Instance): CollabWasmExports {
  const exports = instance.exports as unknown as Partial<CollabWasmExports>;
  for (const name of REQUIRED_WASM_EXPORTS) {
    if (!(name in exports)) throw new Error(`collab wasm missing export: ${name}`);
  }
  const abi = exports.abi_version!();
  if (abi !== COLLAB_WASM_ABI_VERSION) throw new Error(`collab wasm abi_version mismatch: ${abi}`);
  const fmt = exports.gpcr_format_version!();
  if (fmt !== COLLAB_WASM_GPCR_FORMAT_VERSION) {
    throw new Error(`collab wasm gpcr_format_version mismatch: ${fmt}`);
  }
  return exports as CollabWasmExports;
}

export function encodeLocalEditsPayload(edits: ReadonlyArray<LocalTextEdit>): Uint8Array {
  if (!Array.isArray(edits)) throw badInput("local edits must be an array");
  if (edits.length > 100_000) throw new CollabCoreError("UPDATE_TOO_LARGE", "too many local edits");
  const w = new ByteWriter(64);
  w.writeU32LE(edits.length);
  for (const edit of edits) {
    if (!edit || typeof edit !== "object") throw badInput("local edit must be an object");
    if (
      !Number.isInteger(edit.index) ||
      edit.index < 0 ||
      !Number.isInteger(edit.deleteCount) ||
      edit.deleteCount < 0 ||
      edit.index > MAX_U32 ||
      edit.deleteCount > MAX_U32
    ) {
      throw badInput("invalid local edit index/deleteCount");
    }
    if (typeof edit.text !== "string") throw badInput("local edit text must be a string");
    const bytes = encodeUtf8(edit.text);
    w.writeU32LE(edit.index);
    w.writeU32LE(edit.deleteCount);
    w.writeU32LE(bytes.length);
    w.writeBytes(bytes);
  }
  const payload = w.finish();
  if (payload.length > MAX_LOCAL_EDITS_INPUT_BYTES) {
    throw new CollabCoreError("UPDATE_TOO_LARGE", "local edits payload exceeds 2 MiB");
  }
  return payload;
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function createWasmCollabEngine(exports: CollabWasmExports): CollabTextEngine {
  const mem = () => new Uint8Array(exports.memory.buffer);
  const call = (
    invoke: (handles: Array<{ ptr: number; len: number }>) => number,
    inputs: ReadonlyArray<Uint8Array>,
  ): Uint8Array => {
    const handles: Array<{ ptr: number; len: number }> = [];
    try {
      for (const input of inputs) {
        const ptr = exports.alloc(Math.max(1, input.length)) >>> 0;
        if (ptr === 0) throw new CollabCoreError("UNKNOWN", "collab wasm alloc failed");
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
        throw new CollabCoreError("UNKNOWN", "collab wasm output too large");
      }
      return outLen === 0 ? new Uint8Array(0) : mem().slice(outPtr, outPtr + outLen);
    } finally {
      try {
        exports.clear_out?.();
      } catch {
        // ignore clear failure after trap
      }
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
    name: "wasm",
    version: "1.0.0",
    createState: () => call(() => exports.op_create_state(), []),
    applyUpdate: (s, u) =>
      call((h) => exports.op_apply_update(h[0]!.ptr, h[0]!.len, h[1]!.ptr, h[1]!.len), [s, u]),
    projectText: (s) => {
      const bytes = call((h) => exports.op_project_text(h[0]!.ptr, h[0]!.len), [s]);
      return utf8Decoder.decode(bytes);
    },
    stateVector: (s) => call((h) => exports.op_state_vector(h[0]!.ptr, h[0]!.len), [s]),
    encodeDeltaSince: (s, sv) =>
      call((h) => exports.op_encode_delta_since(h[0]!.ptr, h[0]!.len, h[1]!.ptr, h[1]!.len), [s, sv]),
    encodeState: (s) => call((h) => exports.op_encode_state(h[0]!.ptr, h[0]!.len), [s]),
    compact: (s) => call((h) => exports.op_compact(h[0]!.ptr, h[0]!.len), [s]),
    localEdits: (s, actor, edits) => {
      if (!Number.isInteger(actor) || actor < 1 || actor > MAX_U32) {
        throw badInput("actor must be an integer in 1..2^32-1");
      }
      const payload = encodeLocalEditsPayload(edits);
      const out = call(
        (h) => exports.op_local_edits(h[0]!.ptr, h[0]!.len, actor >>> 0, h[1]!.ptr, h[1]!.len),
        [s, payload],
      );
      const r = new ByteReader(out);
      const stateLen = r.readU32LE();
      if (stateLen > out.length) throw badInput("invalid wasm local_edits state length");
      return {
        state: r.readBytes(stateLen).slice(),
        delta: out.subarray(r.pos).slice(),
      };
    },
  };
}

export function collabBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** Wrap a WASM engine so a runtime trap degrades sticky to TS in `auto` mode. */
export function wrapDegradingCollabEngine(
  inner: CollabTextEngine,
  onTrap: (err: unknown) => void,
): CollabTextEngine {
  let degraded = false;
  const guard = <T>(fn: () => T, fallback: () => T): T => {
    if (degraded) return fallback();
    try {
      return fn();
    } catch (err) {
      if (
        err instanceof CollabCoreError &&
        (err.code === "BAD_INPUT" ||
          err.code === "UPDATE_TOO_LARGE" ||
          err.code === "MESSAGE_TOO_LARGE")
      ) {
        throw err;
      }
      degraded = true;
      onTrap(err);
      return fallback();
    }
  };
  return {
    get name() {
      return degraded ? "ts" : "wasm";
    },
    version: inner.version,
    createState: () => guard(() => inner.createState(), () => tsCollabEngine.createState()),
    applyUpdate: (s, u) => guard(() => inner.applyUpdate(s, u), () => tsCollabEngine.applyUpdate(s, u)),
    projectText: (s) => guard(() => inner.projectText(s), () => tsCollabEngine.projectText(s)),
    stateVector: (s) => guard(() => inner.stateVector(s), () => tsCollabEngine.stateVector(s)),
    encodeDeltaSince: (s, sv) =>
      guard(() => inner.encodeDeltaSince(s, sv), () => tsCollabEngine.encodeDeltaSince(s, sv)),
    encodeState: (s) => guard(() => inner.encodeState(s), () => tsCollabEngine.encodeState(s)),
    compact: (s) => guard(() => inner.compact(s), () => tsCollabEngine.compact(s)),
    localEdits: (s, a, e) => guard(() => inner.localEdits(s, a, e), () => tsCollabEngine.localEdits(s, a, e)),
  };
}
