/**
 * Server-side zero-dependency loader for `taxonomy_core.wasm` (Batch 12).
 *
 * Uses only `node:fs`, `node:crypto`, and `node:url`. NEVER import this module from
 * `@guide/kernel/client` — browser/Worker callers use `instantiateTaxonomyWasmFromBytes()`
 * from `../roaring-index.ts` instead.
 *
 * Selection policy (`TAXONOMY_WASM=auto|on|off`, default `auto`):
 * - `off`: always pure TS reference engine (`tsTaxonomyBitmapEngine`).
 * - `on`: WASM required; integrity/probe/self-test failure throws immediately.
 * - `auto`: verifies SHA-256 checksum & runs a deterministic self-test; any failure or runtime
 *   trap logs a single warning and performs a sticky fallback to TS in this process.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  instantiateTaxonomyWasmFromBytes,
  isTaxonomyCallerInputError,
  RoaringTaxonomyIndex,
} from "../roaring-index.ts";
import {
  tsTaxonomyBitmapEngine,
  type TaxonomyBitmapEngine,
  type TaxonomyBitmapEngineHandle,
} from "../roaring-ts.ts";

export type TaxonomyWasmMode = "auto" | "on" | "off";
export type TaxonomyEngineStatus = "wasm_active" | "ts_fallback" | "ts_forced";

export interface TaxonomyEngineDiagnostics {
  status: TaxonomyEngineStatus;
  requestedMode: TaxonomyWasmMode;
  wasmPath: string | null;
  fallbackReason: string | null;
  warnCount: number;
  runtimeTrapCount: number;
}

export interface SelectTaxonomyEngineOptions {
  /** Override `TAXONOMY_WASM` env (`"auto" | "on" | "off"`). */
  mode?: TaxonomyWasmMode | (string & {});
  /** Override `.wasm` artifact path (`TAXONOMY_WASM_PATH`). */
  wasmPath?: string | null;
  /** Override `.sha256` checksum file path (defaults to `<wasmPath>.sha256`). */
  checksumPath?: string | null;
  /** Skip checksum verification (tests only). */
  skipChecksum?: boolean;
  /** Skip startup self-test (tests only). */
  skipSelfTest?: boolean;
  /** Warning callback (defaults to single `process.stderr` structured log line? Use no-op / stderr). */
  onWarn?: (message: string) => void;
}

export interface SelectedTaxonomyEngine {
  readonly engine: TaxonomyBitmapEngine;
  getDiagnostics(): TaxonomyEngineDiagnostics;
}

export function parseTaxonomyWasmMode(raw?: string | null): TaxonomyWasmMode {
  const normalized = (raw ?? "auto").trim().toLowerCase();
  if (normalized === "on" || normalized === "off" || normalized === "auto") {
    return normalized;
  }
  return "auto";
}

function defaultWasmPath(): string {
  return fileURLToPath(new URL('../../wasm/taxonomy_core.wasm', import.meta.url));
}

function parseExpectedSha256(content: string): string | null {
  const firstToken = content.trim().split(/\s+/)[0] ?? "";
  return /^[0-9a-f]{64}$/i.test(firstToken) ? firstToken.toLowerCase() : null;
}

function runSelfTest(engine: TaxonomyBitmapEngine): void {
  const idx = RoaringTaxonomyIndex.create({ engine });
  try {
    idx.ensurePath("__tag__/empty");
    idx.addResource("ws:self1", "__sys__/mine/draft");
    idx.addResource("ws:self1", "__tag__/a/b");
    idx.addResource("ws:self1", "__tag__/a/c");
    idx.addResource("ws:self2", "__sys__/mine/published");
    idx.addResource("ws:self2", "__tag__/a/b");
    if (idx.countNode("__tag__/a") !== 2) {
      throw new Error("self-test ancestor dedup count mismatch");
    }
    if (!idx.removeResource("ws:self1", "__tag__/a/b")) {
      throw new Error("self-test removeResource returned false");
    }
    if (idx.countNode("__tag__/a") !== 2) {
      throw new Error("self-test shared-ancestor early stop failed");
    }
    const facet = idx.queryFacet({ allOf: ["__tag__/a"], exclude: ["__sys__/mine/published"] });
    if (facet.total !== 1 || facet.handles[0] !== "ws:self1") {
      throw new Error("self-test facet query mismatch");
    }
    const snap = idx.exportSnapshot();
    const reimported = RoaringTaxonomyIndex.importSnapshot(snap, { engine: tsTaxonomyBitmapEngine });
    if (reimported.countNode("__tag__/a") !== 2 || reimported.countNode("__tag__/empty") !== 0) {
      throw new Error("self-test QPTX v1 cross-engine snapshot mismatch");
    }
  } finally {
    idx.dispose();
  }
}

/**
 * Select and initialize the Segment Trie + Roaring Bitmap engine with SHA-256 integrity checking
 * and sticky auto-fallback to `tsTaxonomyBitmapEngine`.
 */
export function selectTaxonomyEngine(
  options?: SelectTaxonomyEngineOptions,
): SelectedTaxonomyEngine {
  const requestedMode = parseTaxonomyWasmMode(
    options?.mode !== undefined ? String(options.mode) : process.env.TAXONOMY_WASM,
  );
  const warn =
    options?.onWarn ??
    ((message: string) => {
      process.stderr.write(`[taxonomy-wasm] ${message}\n`);
    });

  if (requestedMode === "off") {
    const diag: TaxonomyEngineDiagnostics = {
      status: "ts_forced",
      requestedMode,
      wasmPath: null,
      fallbackReason: null,
      warnCount: 0,
      runtimeTrapCount: 0,
    };
    return {
      engine: tsTaxonomyBitmapEngine,
      getDiagnostics: () => ({ ...diag }),
    };
  }

  const wasmPath =
    typeof options?.wasmPath === "string" && options.wasmPath.trim()
      ? options.wasmPath.trim()
      : process.env.TAXONOMY_WASM_PATH?.trim() || defaultWasmPath();
  const checksumPath =
    typeof options?.checksumPath === "string" && options.checksumPath.trim()
      ? options.checksumPath.trim()
      : `${wasmPath}.sha256`;

  const diag: TaxonomyEngineDiagnostics = {
    status: "wasm_active",
    requestedMode,
    wasmPath,
    fallbackReason: null,
    warnCount: 0,
    runtimeTrapCount: 0,
  };

  let rawWasmEngine: TaxonomyBitmapEngine;
  try {
    const bytes = new Uint8Array(readFileSync(wasmPath));
    if (!options?.skipChecksum) {
      const expected = parseExpectedSha256(readFileSync(checksumPath, "utf8"));
      if (!expected) {
        throw new Error(`Invalid checksum file: ${checksumPath}`);
      }
      const actual = createHash("sha256").update(bytes).digest("hex");
      if (actual !== expected) {
        throw new Error(`SHA-256 mismatch (expected=${expected}, actual=${actual})`);
      }
    }
    rawWasmEngine = instantiateTaxonomyWasmFromBytes(bytes);
    if (!options?.skipSelfTest) {
      runSelfTest(rawWasmEngine);
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (requestedMode === "on") {
      throw new Error(`TAXONOMY_WASM=on probe failed: ${reason}`);
    }
    diag.status = "ts_fallback";
    diag.fallbackReason = reason;
    diag.warnCount += 1;
    warn(`falling back to TS engine: ${reason}`);
    return {
      engine: tsTaxonomyBitmapEngine,
      getDiagnostics: () => ({ ...diag }),
    };
  }

  if (requestedMode === "on") {
    return {
      engine: rawWasmEngine,
      getDiagnostics: () => ({ ...diag }),
    };
  }

  // `auto` mode wrapper: on any runtime trap, permanently downgrade this selector to TS.
  const triggerStickyFallback = (err: unknown): void => {
    diag.runtimeTrapCount += 1;
    if (diag.status === "wasm_active") {
      diag.status = "ts_fallback";
      diag.fallbackReason = err instanceof Error ? err.message : String(err);
      diag.warnCount += 1;
      warn(`runtime trap, sticky fallback to TS: ${diag.fallbackReason}`);
    }
  };

  const wrapAutoHandle = (initial: TaxonomyBitmapEngineHandle): TaxonomyBitmapEngineHandle => {
    let current = initial;

    const migrateToTs = (origErr?: unknown): TaxonomyBitmapEngineHandle => {
      const prev = current;
      try {
        const snap = prev.exportSnapshot();
        const next = tsTaxonomyBitmapEngine.importSnapshot(snap);
        try {
          prev.free();
        } catch {
          // ignore free failure after trap
        }
        return next;
      } catch (exportErr) {
        try {
          prev.free();
        } catch {
          // ignore free failure after trap
        }
        if (origErr !== undefined) throw origErr;
        throw exportErr;
      }
    };

    const run = <T>(fn: (h: TaxonomyBitmapEngineHandle) => T): T => {
      if (diag.status !== "wasm_active" && current.backend === "wasm") {
        current = migrateToTs();
      }
      try {
        return fn(current);
      } catch (err) {
        if (isTaxonomyCallerInputError(err)) {
          throw err;
        }
        if (current.backend === "wasm") {
          triggerStickyFallback(err);
          current = migrateToTs(err);
          return fn(current);
        }
        throw err;
      }
    };

    return {
      get backend() {
        return current.backend;
      },
      free: () => current.free(),
      getDocs: () => run((h) => h.getDocs()),
      ensurePaths: (paths) => run((h) => h.ensurePaths(paths)),
      bindBatch: (bindings) => run((h) => h.bindBatch(bindings)),
      getDocId: (handle) => run((h) => h.getDocId(handle)),
      unbindByDocId: (docId, path) => run((h) => h.unbindByDocId(docId, path)),
      countNode: (path) => run((h) => h.countNode(path)),
      queryNode: (path) => run((h) => h.queryNode(path)),
      docTags: (docId) => run((h) => h.docTags(docId)),
      queryFacet: (query) => run((h) => h.queryFacet(query)),
      facetCounts: (base, cands) => run((h) => h.facetCounts(base, cands)),
      exportSnapshot: () => run((h) => h.exportSnapshot()),
    };
  };

  const guardedEngine: TaxonomyBitmapEngine = {
    get backend() {
      return diag.status === "wasm_active" ? "wasm" : "ts";
    },
    create() {
      if (diag.status !== "wasm_active") return tsTaxonomyBitmapEngine.create();
      try {
        return wrapAutoHandle(rawWasmEngine.create());
      } catch (err) {
        if (isTaxonomyCallerInputError(err)) throw err;
        triggerStickyFallback(err);
        return tsTaxonomyBitmapEngine.create();
      }
    },
    importSnapshot(bytes) {
      if (diag.status !== "wasm_active") return tsTaxonomyBitmapEngine.importSnapshot(bytes);
      try {
        return wrapAutoHandle(rawWasmEngine.importSnapshot(bytes));
      } catch (err) {
        if (isTaxonomyCallerInputError(err)) throw err;
        triggerStickyFallback(err);
        return tsTaxonomyBitmapEngine.importSnapshot(bytes);
      }
    },
  };

  return {
    engine: guardedEngine,
    getDiagnostics: () => ({ ...diag }),
  };
}
