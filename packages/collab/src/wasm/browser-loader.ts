/**
 * Browser-safe zero-`node:*` loader for `collab_core.wasm`.
 * Fetches via URL (`fetch` + `WebAssembly.compileStreaming` with fallback), verifies ABI/format
 * and golden self-test, and sticky-falls back to pure TS on any error or runtime trap.
 */

import {
  bindCollabWasmInstance,
  COLLAB_WASM_ABI_VERSION,
  COLLAB_WASM_GPCR_FORMAT_VERSION,
  collabBytesEqual,
  createWasmCollabEngine,
  tsCollabEngine,
  wrapDegradingCollabEngine,
  type CollabTextEngine,
} from '../core/engine.ts';

export { COLLAB_WASM_ABI_VERSION, COLLAB_WASM_GPCR_FORMAT_VERSION };

function runBrowserSelfTest(engine: CollabTextEngine): void {
  const base = tsCollabEngine.createState();
  const r1 = tsCollabEngine.localEdits(base, 1, [{ index: 0, deleteCount: 0, text: 'Hello' }]);
  const r2 = tsCollabEngine.localEdits(base, 2, [{ index: 0, deleteCount: 0, text: '世界' }]);
  const expected = tsCollabEngine.applyUpdate(tsCollabEngine.applyUpdate(base, r1.delta), r2.delta);
  const actual = engine.applyUpdate(engine.applyUpdate(engine.createState(), r2.delta), r1.delta);
  if (!collabBytesEqual(actual, expected)) {
    throw new Error('collab wasm browser self-test mismatch');
  }
}

export interface LoadBrowserCollabEngineOptions {
  wasmUrl?: string;
  /** Verify sibling `<wasmUrl>.sha256` digest via WebCrypto before instantiating WASM (default: false unless opted in). */
  verifyIntegrity?: boolean;
  onWarn?: (message: string) => void;
}

const cachedBrowserEngines = new Map<string, Promise<CollabTextEngine>>();

/** Instantiate `collab_core.wasm` in browser/Worker with sticky fallback to pure TS. */
export async function loadBrowserCollabEngine(
  options: LoadBrowserCollabEngineOptions = {},
): Promise<CollabTextEngine> {
  const url = options.wasmUrl ?? '/wasm/collab_core.wasm';
  const cacheKey = `${url}|${options.verifyIntegrity ? '1' : '0'}`;
  const existing = cachedBrowserEngines.get(cacheKey);
  if (existing) return existing;
  const loader = (async (): Promise<CollabTextEngine> => {
    let stage: 'fetch' | 'verify' | 'instantiate' = 'fetch';
    try {
      let mod: WebAssembly.Module;
      if (options.verifyIntegrity) {
        if (!globalThis.crypto?.subtle?.digest) {
          stage = 'verify';
          throw new Error('WebCrypto subtle.digest unavailable for WASM integrity verification');
        }
        const [response, hashRes] = await Promise.all([fetch(url), fetch(`${url}.sha256`)]);
        if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
        if (!hashRes.ok) throw new Error(`HTTP ${hashRes.status} fetching ${url}.sha256`);
        const [bytesBuf, hashText] = await Promise.all([response.arrayBuffer(), hashRes.text()]);
        stage = 'verify';
        const expected = hashText.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
        if (!/^[0-9a-f]{64}$/.test(expected)) {
          throw new Error(`invalid sha256 manifest at ${url}.sha256`);
        }
        const bytes = new Uint8Array(bytesBuf);
        const digest = await globalThis.crypto.subtle.digest('SHA-256', bytesBuf);
        const actual = Array.from(new Uint8Array(digest), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join('');
        if (actual !== expected) {
          throw new Error(`collab wasm integrity mismatch: expected ${expected}, got ${actual}`);
        }
        stage = 'instantiate';
        mod = await WebAssembly.compile(bytes);
      } else {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
        if (typeof WebAssembly.compileStreaming === 'function') {
          try {
            stage = 'instantiate';
            mod = await WebAssembly.compileStreaming(response.clone());
          } catch {
            stage = 'fetch';
            const raw = await response.arrayBuffer();
            stage = 'instantiate';
            mod = await WebAssembly.compile(raw);
          }
        } else {
          const raw = await response.arrayBuffer();
          stage = 'instantiate';
          mod = await WebAssembly.compile(raw);
        }
      }
      stage = 'instantiate';
      const instance = await WebAssembly.instantiate(mod, {});
      const inner = createWasmCollabEngine(bindCollabWasmInstance(instance));
      runBrowserSelfTest(inner);
      return wrapDegradingCollabEngine(inner, (err) => {
        options.onWarn?.(`collab-wasm runtime trap, falling back to TS: ${String(err)}`);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTransientFetch =
        stage === 'fetch' &&
        (err instanceof TypeError ||
          /^HTTP (?:408|429|5\d\d) fetching /.test(msg) ||
          /network|timeout|abort/i.test(msg));
      if (isTransientFetch) {
        cachedBrowserEngines.delete(cacheKey);
      }
      options.onWarn?.(`collab-wasm load failed, using TS fallback: ${String(err)}`);
      return tsCollabEngine;
    }
  })();
  cachedBrowserEngines.set(cacheKey, loader);
  return loader;
}
