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
      const inner = createWasmCollabEngine(bindCollabWasmInstance(instance));
      runBrowserSelfTest(inner);
      return wrapDegradingCollabEngine(inner, (err) => {
        options.onWarn?.(`collab-wasm runtime trap, falling back to TS: ${String(err)}`);
      });
    } catch (err) {
      options.onWarn?.(`collab-wasm load failed, using TS fallback: ${String(err)}`);
      return tsCollabEngine;
    }
  })();
  if (!options.wasmUrl && !options.verifyIntegrity) cachedBrowserEngine = loader;
  return loader;
}
