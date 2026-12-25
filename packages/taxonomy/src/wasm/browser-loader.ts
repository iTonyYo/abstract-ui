/**
 * Browser-safe zero-`node:*` loader for `taxonomy_core.wasm`.
 */

import { instantiateTaxonomyWasmFromBytes } from '../roaring-index.ts';
import { tsTaxonomyBitmapEngine, type TaxonomyBitmapEngine } from '../roaring-ts.ts';

let cachedEngine: Promise<TaxonomyBitmapEngine> | null = null;

export interface LoadBrowserTaxonomyEngineOptions {
  wasmUrl?: string;
  /** Verify sibling `<wasmUrl>.sha256` digest via WebCrypto before instantiating WASM. */
  verifyIntegrity?: boolean;
  onWarn?: (message: string) => void;
}

async function verifyTaxonomyWasmDigest(url: string, bytes: Uint8Array): Promise<void> {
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
    throw new Error(`taxonomy wasm integrity mismatch: expected ${expected}, got ${actual}`);
  }
}

export async function loadBrowserTaxonomyEngine(
  options: LoadBrowserTaxonomyEngineOptions = {},
): Promise<TaxonomyBitmapEngine> {
  if (!options.wasmUrl && !options.verifyIntegrity && cachedEngine) return cachedEngine;
  const loader = (async (): Promise<TaxonomyBitmapEngine> => {
    const url = options.wasmUrl ?? '/wasm/taxonomy_core.wasm';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (options.verifyIntegrity) {
        await verifyTaxonomyWasmDigest(url, bytes);
      }
      return instantiateTaxonomyWasmFromBytes(bytes);
    } catch (err) {
      options.onWarn?.(`taxonomy-wasm load failed, falling back to TS: ${String(err)}`);
      return tsTaxonomyBitmapEngine;
    }
  })();
  if (!options.wasmUrl && !options.verifyIntegrity) cachedEngine = loader;
  return loader;
}

export function resetBrowserTaxonomyEngineForTests(): void {
  cachedEngine = null;
}
