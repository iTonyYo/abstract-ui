/**
 * Zero-dependency hand-written loader for the self-built CRDT WASM core
 * (`collab_core.wasm`, ADR 0006 §7). Uses only `WebAssembly` + `node:fs`; no
 * wasm-bindgen runtime, no npm packages.
 *
 * Runtime selection (`COLLAB_WASM=auto|on|off`, default `auto`):
 * - `off`: always TS reference engine.
 * - `on`: WASM is required; probe failure throws, runtime traps surface structured errors.
 * - `auto`: any probe/integrity/self-test failure or runtime trap → one structured warning and
 *   a sticky fallback to TS (never retries the WASM instance in this process).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseCollabWasmMode, type CollabWasmMode } from '../types.ts';
import { CollabCoreError, badInput, collabCoreErrorFromNumber } from "../core/errors.ts";
import { tsCollabEngine, type CollabLocalEditsOut, type CollabTextEngine } from "../core/engine.ts";
import type { LocalTextEdit } from "../core/rga.ts";
import { ByteReader, ByteWriter, encodeUtf8, MAX_U32 } from "../core/varint.ts";

export const COLLAB_WASM_ABI_VERSION = 1;
export const COLLAB_WASM_GPCR_FORMAT_VERSION = 1;
const MAX_WASM_OUTPUT_BYTES = 4 * 1024 * 1024;

export type CollabEngineStatus = "wasm_active" | "ts_fallback" | "ts_forced";

export interface CollabEngineDiagnostics {
  status: CollabEngineStatus;
  requestedMode: CollabWasmMode;
  wasmPath: string | null;
  fallbackReason: string | null;
  warnCount: number;
  runtimeTrapCount: number;
}

export interface SelectCollabEngineOptions {
  /** Explicit override (tests/bench); otherwise parsed from `COLLAB_WASM`. */
  mode?: CollabWasmMode | (string & {});
  /** Override `.wasm` artifact path (`COLLAB_WASM_PATH`). */
  wasmPath?: string | null;
  /** Disable the startup self-test (not recommended; tests only). */
  skipSelfTest?: boolean;
  /** Warning sink; defaults to `console.warn` once per sticky transition. */
  onWarn?: (message: string) => void;
}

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

function defaultWasmPath(): string {
  return fileURLToPath(new URL('../../wasm/collab_core.wasm', import.meta.url));
}

function resolveWasmPath(override?: string | null): string {
  if (typeof override === "string" && override.trim()) return override;
  const envPath = process.env.COLLAB_WASM_PATH;
  if (typeof envPath === "string" && envPath.trim()) return envPath;
  return defaultWasmPath();
}

function instantiateWasm(bytes: Uint8Array): WasmExports {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const module = new WebAssembly.Module(buffer);
  const instance = new WebAssembly.Instance(module, {});
  const exports = instance.exports as unknown as Partial<WasmExports>;
  for (const name of [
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

/** Encode a batch of local edits into the ABI u32-LE framed payload. */
const MAX_LOCAL_EDITS_INPUT_BYTES = 2 * 1024 * 1024;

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

function decodeLocalEditsResult(out: Uint8Array): CollabLocalEditsOut {
  const r = new ByteReader(out);
  const stateLen = r.readU32LE();
  if (stateLen > out.length) throw badInput("invalid wasm local_edits state length");
  const state = r.readBytes(stateLen).slice();
  const delta = out.subarray(r.pos).slice();
  return { state, delta };
}

class WasmCollabEngine implements CollabTextEngine {
  readonly name = "wasm" as const;
  readonly version = "1.0.0";

  constructor(private readonly exports: WasmExports) {}

  private mem(): Uint8Array {
    return new Uint8Array(this.exports.memory.buffer);
  }

  private writeInput(bytes: Uint8Array): { ptr: number; len: number } {
    const len = bytes.length;
    const ptr = this.exports.alloc(Math.max(1, len)) >>> 0;
    if (ptr === 0) throw new CollabCoreError("UNKNOWN", "collab wasm alloc failed");
    if (len > 0) this.mem().set(bytes, ptr);
    return { ptr, len };
  }

  private readOutput(): Uint8Array {
    const ptr = this.exports.out_ptr() >>> 0;
    const len = this.exports.out_len() >>> 0;
    if (len > MAX_WASM_OUTPUT_BYTES) throw new CollabCoreError("UNKNOWN", "collab wasm output too large");
    if (len === 0) return new Uint8Array(0);
    return this.mem().slice(ptr, ptr + len);
  }

  private call(
    invoke: (inputs: Array<{ ptr: number; len: number }>) => number,
    inputs: ReadonlyArray<Uint8Array>,
  ): Uint8Array {
    const handles: Array<{ ptr: number; len: number }> = [];
    try {
      for (const input of inputs) handles.push(this.writeInput(input));
      const code = invoke(handles);
      if (code !== 0) {
        const detail = this.exports.last_error_code();
        throw collabCoreErrorFromNumber(code, `collab wasm error ${detail}`);
      }
      return this.readOutput().slice();
    } finally {
      for (const h of handles) {
        try {
          this.exports.dealloc(h.ptr, Math.max(1, h.len));
        } catch {
          // Ignore dealloc issues after a trap; the instance is marked degraded by the caller.
        }
      }
    }
  }

  createState(): Uint8Array {
    return this.call(() => this.exports.op_create_state(), []);
  }

  applyUpdate(state: Uint8Array, update: Uint8Array): Uint8Array {
    return this.call(
      (h) => this.exports.op_apply_update(h[0]!.ptr, h[0]!.len, h[1]!.ptr, h[1]!.len),
      [state, update],
    );
  }

  projectText(state: Uint8Array): string {
    const bytes = this.call((h) => this.exports.op_project_text(h[0]!.ptr, h[0]!.len), [state]);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }

  stateVector(state: Uint8Array): Uint8Array {
    return this.call((h) => this.exports.op_state_vector(h[0]!.ptr, h[0]!.len), [state]);
  }

  encodeDeltaSince(state: Uint8Array, sv: Uint8Array): Uint8Array {
    return this.call(
      (h) => this.exports.op_encode_delta_since(h[0]!.ptr, h[0]!.len, h[1]!.ptr, h[1]!.len),
      [state, sv],
    );
  }

  encodeState(state: Uint8Array): Uint8Array {
    return this.call((h) => this.exports.op_encode_state(h[0]!.ptr, h[0]!.len), [state]);
  }

  compact(state: Uint8Array): Uint8Array {
    return this.call((h) => this.exports.op_compact(h[0]!.ptr, h[0]!.len), [state]);
  }

  localEdits(
    state: Uint8Array,
    actor: number,
    edits: ReadonlyArray<LocalTextEdit>,
  ): CollabLocalEditsOut {
    if (!Number.isInteger(actor) || actor < 1 || actor > MAX_U32) {
      throw badInput("actor must be an integer in 1..2^32-1");
    }
    const payload = encodeLocalEditsPayload(edits);
    const out = this.call(
      (h) => this.exports.op_local_edits(h[0]!.ptr, h[0]!.len, actor >>> 0, h[1]!.ptr, h[1]!.len),
      [state, payload],
    );
    return decodeLocalEditsResult(out);
  }
}

/** Build a self-built golden fixture for startup self-testing (also used by tests). */
export function buildWasmSelfTestFixture(): {
  base: Uint8Array;
  deltaA: Uint8Array;
  deltaB: Uint8Array;
  applyOrder1: Uint8Array;
  applyOrder2: Uint8Array;
  expectedText: string;
  expectedState: Uint8Array;
  expectedSv: Uint8Array;
  expectedDeltaSince: Uint8Array;
  expectedCheckpoint: Uint8Array;
} {
  const base = tsCollabEngine.createState();
  const r1 = tsCollabEngine.localEdits(base, 1, [{ index: 0, deleteCount: 0, text: "Hello" }]);
  const r2 = tsCollabEngine.localEdits(base, 2, [{ index: 0, deleteCount: 0, text: "世界" }]);
  const applyOrder1 = tsCollabEngine.applyUpdate(tsCollabEngine.applyUpdate(base, r1.delta), r2.delta);
  const applyOrder2 = tsCollabEngine.applyUpdate(tsCollabEngine.applyUpdate(base, r2.delta), r1.delta);
  const expectedText = tsCollabEngine.projectText(applyOrder1);
  const expectedState = tsCollabEngine.encodeState(applyOrder1);
  const expectedSv = tsCollabEngine.stateVector(applyOrder1);
  const emptySv = tsCollabEngine.stateVector(base);
  const expectedDeltaSince = tsCollabEngine.encodeDeltaSince(applyOrder1, emptySv);
  const expectedCheckpoint = tsCollabEngine.compact(applyOrder1);
  return {
    base,
    deltaA: r1.delta,
    deltaB: r2.delta,
    applyOrder1,
    applyOrder2,
    expectedText,
    expectedState,
    expectedSv,
    expectedDeltaSince,
    expectedCheckpoint,
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function runSelfTest(engine: CollabTextEngine): void {
  const fx = buildWasmSelfTestFixture();
  const base = engine.createState();
  if (!bytesEqual(base, fx.base)) throw new Error("self-test: empty state mismatch");
  const s1 = engine.applyUpdate(engine.applyUpdate(base, fx.deltaA), fx.deltaB);
  const s2 = engine.applyUpdate(engine.applyUpdate(base, fx.deltaB), fx.deltaA);
  if (!bytesEqual(s1, s2)) throw new Error("self-test: convergence mismatch");
  if (engine.projectText(s1) !== fx.expectedText) throw new Error("self-test: projection mismatch");
  if (!bytesEqual(engine.encodeState(s1), fx.expectedState)) {
    throw new Error("self-test: normalized state mismatch");
  }
  if (!bytesEqual(engine.stateVector(s1), fx.expectedSv)) {
    throw new Error("self-test: state-vector mismatch");
  }
  const emptySv = engine.stateVector(base);
  if (!bytesEqual(engine.encodeDeltaSince(s1, emptySv), fx.expectedDeltaSince)) {
    throw new Error("self-test: deltaSince mismatch");
  }
  if (!bytesEqual(engine.compact(s1), fx.expectedCheckpoint)) {
    throw new Error("self-test: checkpoint mismatch");
  }
}

/** `COLLAB_WASM=on`: propagate bad input as-is, wrap any trap/runtime failure as `UNKNOWN`. */
class StrictWasmEngine implements CollabTextEngine {
  readonly name = "wasm" as const;
  readonly version = "1.0.0";

  constructor(private readonly inner: CollabTextEngine) {}

  private strict<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof CollabCoreError) throw err;
      throw new CollabCoreError(
        "UNKNOWN",
        `collab wasm runtime trap: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  createState(): Uint8Array {
    return this.strict(() => this.inner.createState());
  }
  applyUpdate(state: Uint8Array, update: Uint8Array): Uint8Array {
    return this.strict(() => this.inner.applyUpdate(state, update));
  }
  projectText(state: Uint8Array): string {
    return this.strict(() => this.inner.projectText(state));
  }
  stateVector(state: Uint8Array): Uint8Array {
    return this.strict(() => this.inner.stateVector(state));
  }
  encodeDeltaSince(state: Uint8Array, sv: Uint8Array): Uint8Array {
    return this.strict(() => this.inner.encodeDeltaSince(state, sv));
  }
  encodeState(state: Uint8Array): Uint8Array {
    return this.strict(() => this.inner.encodeState(state));
  }
  compact(state: Uint8Array): Uint8Array {
    return this.strict(() => this.inner.compact(state));
  }
  localEdits(
    state: Uint8Array,
    actor: number,
    edits: ReadonlyArray<LocalTextEdit>,
  ): CollabLocalEditsOut {
    return this.strict(() => this.inner.localEdits(state, actor, edits));
  }
}

/** Wrap a WASM engine so a runtime trap degrades sticky to TS in `auto` mode. */
class DegradingEngine implements CollabTextEngine {
  get name(): "ts" | "wasm" {
    return this.degraded ? "ts" : "wasm";
  }
  readonly version = "1.0.0";
  degraded = false;

  constructor(
    private readonly inner: CollabTextEngine,
    private readonly onTrap: (err: unknown) => void,
  ) {}

  private guard<T>(fn: () => T, fallback: () => T): T {
    if (this.degraded) return fallback();
    try {
      return fn();
    } catch (err) {
      if (err instanceof CollabCoreError && err.code === "BAD_INPUT") throw err;
      // Runtime trap / engine failure: degrade sticky to TS and return the equivalent TS result.
      this.onTrap(err);
      this.degraded = true;
      return fallback();
    }
  }

  createState(): Uint8Array {
    return this.guard(() => this.inner.createState(), () => tsCollabEngine.createState());
  }
  applyUpdate(state: Uint8Array, update: Uint8Array): Uint8Array {
    return this.guard(
      () => this.inner.applyUpdate(state, update),
      () => tsCollabEngine.applyUpdate(state, update),
    );
  }
  projectText(state: Uint8Array): string {
    return this.guard(
      () => this.inner.projectText(state),
      () => tsCollabEngine.projectText(state),
    );
  }
  stateVector(state: Uint8Array): Uint8Array {
    return this.guard(
      () => this.inner.stateVector(state),
      () => tsCollabEngine.stateVector(state),
    );
  }
  encodeDeltaSince(state: Uint8Array, sv: Uint8Array): Uint8Array {
    return this.guard(
      () => this.inner.encodeDeltaSince(state, sv),
      () => tsCollabEngine.encodeDeltaSince(state, sv),
    );
  }
  encodeState(state: Uint8Array): Uint8Array {
    return this.guard(
      () => this.inner.encodeState(state),
      () => tsCollabEngine.encodeState(state),
    );
  }
  compact(state: Uint8Array): Uint8Array {
    return this.guard(() => this.inner.compact(state), () => tsCollabEngine.compact(state));
  }
  localEdits(
    state: Uint8Array,
    actor: number,
    edits: ReadonlyArray<LocalTextEdit>,
  ): CollabLocalEditsOut {
    return this.guard(
      () => this.inner.localEdits(state, actor, edits),
      () => tsCollabEngine.localEdits(state, actor, edits),
    );
  }
}

let currentEngine: CollabTextEngine | null = null;
let currentDiagnostics: CollabEngineDiagnostics = {
  status: "ts_forced",
  requestedMode: "auto",
  wasmPath: null,
  fallbackReason: null,
  warnCount: 0,
  runtimeTrapCount: 0,
};

/** Select (and cache) the runtime CRDT engine according to `COLLAB_WASM`. */
export function selectCollabEngine(options: SelectCollabEngineOptions = {}): CollabTextEngine {
  if (currentEngine && options.mode === undefined && options.wasmPath === undefined) {
    return currentEngine;
  }
  const requestedMode = parseCollabWasmMode(options.mode ?? process.env.COLLAB_WASM);
  const wasmPath = resolveWasmPath(options.wasmPath);
  const warn = (message: string) => {
    currentDiagnostics.warnCount += 1;
    if (options.onWarn) options.onWarn(message);
    else if (typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn(`[collab-wasm] ${message}`);
    }
  };

  if (requestedMode === "off") {
    currentEngine = tsCollabEngine;
    currentDiagnostics = {
      status: "ts_forced",
      requestedMode,
      wasmPath,
      fallbackReason: null,
      warnCount: 0,
      runtimeTrapCount: 0,
    };
    return currentEngine;
  }

  const failMode = (reason: string, reasonDetail?: unknown) => {
    void reasonDetail;
    if (requestedMode === "on") {
      warn(`COLLAB_WASM=on probe failed: ${reason}`);
      currentEngine = tsCollabEngine;
      currentDiagnostics = {
        status: "ts_forced",
        requestedMode,
        wasmPath,
        fallbackReason: reason,
        warnCount: 1,
        runtimeTrapCount: currentDiagnostics.runtimeTrapCount,
      };
      throw new CollabCoreError("UNKNOWN", `collab wasm required (COLLAB_WASM=on): ${reason}`);
    }
    warn(`degraded to TS reference engine: ${reason}`);
    currentEngine = tsCollabEngine;
    currentDiagnostics = {
      status: "ts_fallback",
      requestedMode,
      wasmPath,
      fallbackReason: reason,
      warnCount: 1,
      runtimeTrapCount: currentDiagnostics.runtimeTrapCount,
    };
    return currentEngine;
  };

  let inner: WasmCollabEngine;
  try {
    const bytes = readFileSync(wasmPath);
    inner = new WasmCollabEngine(instantiateWasm(bytes));
    if (!options.skipSelfTest) runSelfTest(inner);
  } catch (err) {
    return failMode(err instanceof Error ? err.message : String(err), err);
  }

  if (requestedMode === "on") {
    currentEngine = new StrictWasmEngine(inner);
    currentDiagnostics = {
      status: "wasm_active",
      requestedMode,
      wasmPath,
      fallbackReason: null,
      warnCount: 0,
      runtimeTrapCount: currentDiagnostics.runtimeTrapCount,
    };
    return currentEngine;
  }

  // auto: wrap for sticky runtime degradation on traps.
  let wrapperRef: DegradingEngine | null = null;
  const degrading = new DegradingEngine(inner, (err) => {
    if (wrapperRef) wrapperRef.degraded = true;
    const reason = `runtime trap: ${err instanceof Error ? err.message : String(err)}`;
    currentDiagnostics.runtimeTrapCount += 1;
    currentDiagnostics = {
      ...currentDiagnostics,
      status: "ts_fallback",
      fallbackReason: reason,
    };
    currentEngine = tsCollabEngine;
    warn(`degraded to TS reference engine: ${reason}`);
  });
  wrapperRef = degrading;
  currentEngine = degrading;
  currentDiagnostics = {
    status: "wasm_active",
    requestedMode,
    wasmPath,
    fallbackReason: null,
    warnCount: 0,
    runtimeTrapCount: currentDiagnostics.runtimeTrapCount,
  };
  return currentEngine;
}

export function getCollabEngineDiagnostics(): CollabEngineDiagnostics {
  return { ...currentDiagnostics };
}

/** Test-only: clear the cached engine and diagnostics. */
export function resetCollabEngineForTests(): void {
  currentEngine = null;
  currentDiagnostics = {
    status: "ts_forced",
    requestedMode: "auto",
    wasmPath: null,
    fallbackReason: null,
    warnCount: 0,
    runtimeTrapCount: 0,
  };
}

