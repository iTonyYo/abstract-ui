/**
 * Browser-safe zero-`node:*` loader for `taxonomy_core.wasm`.
 */

import { instantiateTaxonomyWasmFromBytes } from '../roaring-index.ts';
import { tsTaxonomyBitmapEngine, type TaxonomyBitmapEngine } from '../roaring-ts.ts';

let cachedEngine: Promise<TaxonomyBitmapEngine> | null = null;
let cachedVerifiedEngine: Promise<TaxonomyBitmapEngine> | null = null;

export interface LoadBrowserTaxonomyEngineOptions {
  wasmUrl?: string;
  /** Verify sibling `<wasmUrl>.sha256` digest via WebCrypto before instantiating WASM. */
  verifyIntegrity?: boolean;
  onWarn?: (message: string) => void;
}

async function verifyTaxonomyWasmDigest(
  url: string,
  bytes: Uint8Array,
  onStage?: (stage: 'fetch' | 'verify') => void,
): Promise<void> {
  if (!globalThis.crypto?.subtle?.digest) {
    throw new Error('WebCrypto subtle.digest unavailable for WASM integrity verification');
  }
  onStage?.('fetch');
  const hashRes = await fetch(`${url}.sha256`);
  if (!hashRes.ok) {
    throw new Error(`HTTP ${hashRes.status} fetching ${url}.sha256`);
  }
  const expected = (await hashRes.text()).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  onStage?.('verify');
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
  if (!options.wasmUrl) {
    if (options.verifyIntegrity && cachedVerifiedEngine) return cachedVerifiedEngine;
    if (!options.verifyIntegrity && cachedEngine) return cachedEngine;
  }
  const cacheSlot: 'verified' | 'default' | null = options.wasmUrl
    ? null
    : options.verifyIntegrity
      ? 'verified'
      : 'default';
  let loader!: Promise<TaxonomyBitmapEngine>;
  loader = (async (): Promise<TaxonomyBitmapEngine> => {
    const url = options.wasmUrl ?? '/wasm/taxonomy_core.wasm';
    let stage: 'fetch' | 'verify' | 'instantiate' = 'fetch';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      stage = 'verify';
      if (options.verifyIntegrity) {
        await verifyTaxonomyWasmDigest(url, bytes, (s) => {
          stage = s;
        });
      }
      stage = 'instantiate';
      return instantiateTaxonomyWasmFromBytes(bytes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isSha256Fetch404 = /^HTTP 404 fetching .*\.sha256$/.test(msg);
      const isNonRetryableHttp =
        /^HTTP 4\d\d fetching /.test(msg) &&
        !/^HTTP (?:408|429) fetching /.test(msg) &&
        !isSha256Fetch404;
      const isTransientFetch =
        (stage === 'fetch' && !isNonRetryableHttp) ||
        (stage === 'fetch' && err instanceof TypeError) ||
        /^HTTP (?:408|429|5\d\d) fetching /.test(msg) ||
        (stage === 'fetch' && /network|timeout|abort/i.test(msg));
      if (isTransientFetch) {
        if (cacheSlot === 'verified' && cachedVerifiedEngine === loader) cachedVerifiedEngine = null;
        if (cacheSlot === 'default' && cachedEngine === loader) cachedEngine = null;
      }
      options.onWarn?.(`taxonomy-wasm load failed, falling back to TS: ${String(err)}`);
      return tsTaxonomyBitmapEngine;
    }
  })();
  if (cacheSlot === 'verified') cachedVerifiedEngine = loader;
  else if (cacheSlot === 'default') cachedEngine = loader;
  return loader;
}

export function resetBrowserTaxonomyEngineForTests(): void {
  cachedEngine = null;
  cachedVerifiedEngine = null;
}
