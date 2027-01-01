/**
 * Zero-dependency hand-written loader for the self-built CRDT WASM core
 * (`collab_core.wasm`, ADR 0006 §7). Uses only `WebAssembly` + `node:fs`; no
 * wasm-bindgen runtime, no npm packages.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseCollabWasmMode, type CollabWasmMode } from "../types.ts";
import { CollabCoreError } from "../core/errors.ts";
import {
  bindCollabWasmInstance,
  COLLAB_WASM_ABI_VERSION,
  COLLAB_WASM_GPCR_FORMAT_VERSION,
  collabBytesEqual,
  createWasmCollabEngine,
  encodeLocalEditsPayload,
  tsCollabEngine,
  wrapDegradingCollabEngine,
  type CollabLocalEditsOut,
  type CollabTextEngine,
} from "../core/engine.ts";
import type { LocalTextEdit } from "../core/rga.ts";

export { COLLAB_WASM_ABI_VERSION, COLLAB_WASM_GPCR_FORMAT_VERSION, encodeLocalEditsPayload };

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

function defaultWasmPath(): string {
  return fileURLToPath(new URL("../../wasm/collab_core.wasm", import.meta.url));
}

function resolveWasmPath(override?: string | null): string {
  if (typeof override === "string" && override.trim()) return override;
  const envPath = process.env.COLLAB_WASM_PATH;
  if (typeof envPath === "string" && envPath.trim()) return envPath;
  return defaultWasmPath();
}

function instantiateWasm(bytes: Uint8Array): CollabTextEngine {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const instance = new WebAssembly.Instance(new WebAssembly.Module(buffer), {});
  return createWasmCollabEngine(bindCollabWasmInstance(instance));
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
  return {
    base,
    deltaA: r1.delta,
    deltaB: r2.delta,
    applyOrder1,
    applyOrder2,
    expectedText: tsCollabEngine.projectText(applyOrder1),
    expectedState: tsCollabEngine.encodeState(applyOrder1),
    expectedSv: tsCollabEngine.stateVector(applyOrder1),
    expectedDeltaSince: tsCollabEngine.encodeDeltaSince(applyOrder1, tsCollabEngine.stateVector(base)),
    expectedCheckpoint: tsCollabEngine.compact(applyOrder1),
  };
}

function runSelfTest(engine: CollabTextEngine): void {
  const fx = buildWasmSelfTestFixture();
  const base = engine.createState();
  if (!collabBytesEqual(base, fx.base)) throw new Error("self-test: empty state mismatch");
  const s1 = engine.applyUpdate(engine.applyUpdate(base, fx.deltaA), fx.deltaB);
  const s2 = engine.applyUpdate(engine.applyUpdate(base, fx.deltaB), fx.deltaA);
  if (!collabBytesEqual(s1, s2)) throw new Error("self-test: convergence mismatch");
  if (engine.projectText(s1) !== fx.expectedText) throw new Error("self-test: projection mismatch");
  if (!collabBytesEqual(engine.encodeState(s1), fx.expectedState)) {
    throw new Error("self-test: normalized state mismatch");
  }
  if (!collabBytesEqual(engine.stateVector(s1), fx.expectedSv)) {
    throw new Error("self-test: state-vector mismatch");
  }
  const emptySv = engine.stateVector(base);
  if (!collabBytesEqual(engine.encodeDeltaSince(s1, emptySv), fx.expectedDeltaSince)) {
    throw new Error("self-test: deltaSince mismatch");
  }
  if (!collabBytesEqual(engine.compact(s1), fx.expectedCheckpoint)) {
    throw new Error("self-test: checkpoint mismatch");
  }
}

/** `COLLAB_WASM=on`: propagate bad input as-is, wrap any trap/runtime failure as `UNKNOWN`. */
function wrapStrictWasmEngine(inner: CollabTextEngine): CollabTextEngine {
  const strict = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof CollabCoreError) throw err;
      throw new CollabCoreError(
        "UNKNOWN",
        `collab wasm runtime trap: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };
  return {
    name: "wasm",
    version: "1.0.0",
    createState: () => strict(() => inner.createState()),
    applyUpdate: (s, u) => strict(() => inner.applyUpdate(s, u)),
    projectText: (s) => strict(() => inner.projectText(s)),
    stateVector: (s) => strict(() => inner.stateVector(s)),
    encodeDeltaSince: (s, sv) => strict(() => inner.encodeDeltaSince(s, sv)),
    encodeState: (s) => strict(() => inner.encodeState(s)),
    compact: (s) => strict(() => inner.compact(s)),
    localEdits: (s: Uint8Array, a: number, e: ReadonlyArray<LocalTextEdit>): CollabLocalEditsOut =>
      strict(() => inner.localEdits(s, a, e)),
  };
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

  let inner: CollabTextEngine;
  try {
    inner = instantiateWasm(readFileSync(wasmPath));
    if (!options.skipSelfTest) runSelfTest(inner);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (requestedMode === "on") {
      warn(`COLLAB_WASM=on probe failed: ${reason}`);
      currentEngine = null;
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
    currentEngine = tsCollabEngine;
    warn(`degraded to TS reference engine: ${reason}`);
    currentDiagnostics = {
      status: "ts_fallback",
      requestedMode,
      wasmPath,
      fallbackReason: reason,
      warnCount: 1,
      runtimeTrapCount: currentDiagnostics.runtimeTrapCount,
    };
    return currentEngine;
  }

  if (requestedMode === "on") {
    currentEngine = wrapStrictWasmEngine(inner);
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

  currentEngine = wrapDegradingCollabEngine(inner, (err) => {
    const reason = `runtime trap: ${err instanceof Error ? err.message : String(err)}`;
    currentDiagnostics = {
      ...currentDiagnostics,
      status: "ts_fallback",
      fallbackReason: reason,
      runtimeTrapCount: currentDiagnostics.runtimeTrapCount + 1,
    };
    currentEngine = tsCollabEngine;
    warn(`degraded to TS reference engine: ${reason}`);
  });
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
