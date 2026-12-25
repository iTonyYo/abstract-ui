/**
 * Browser-safe zero-`node:*` loader for `taxonomy_core.wasm`.
 */

import { instantiateTaxonomyWasmFromBytes } from '../roaring-index.ts';
import { tsTaxonomyBitmapEngine, type TaxonomyBitmapEngine } from '../roaring-ts.ts';

let cachedEngine: Promise<TaxonomyBitmapEngine> | null = null;

export interface LoadBrowserTaxonomyEngineOptions {
  wasmUrl?: string;
  onWarn?: (message: string) => void;
}

export async function loadBrowserTaxonomyEngine(
  options: LoadBrowserTaxonomyEngineOptions = {},
): Promise<TaxonomyBitmapEngine> {
  if (!options.wasmUrl && cachedEngine) return cachedEngine;
  const loader = (async (): Promise<TaxonomyBitmapEngine> => {
    const url = options.wasmUrl ?? '/wasm/taxonomy_core.wasm';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      return instantiateTaxonomyWasmFromBytes(bytes);
    } catch (err) {
      options.onWarn?.(`taxonomy-wasm load failed, falling back to TS: ${String(err)}`);
      return tsTaxonomyBitmapEngine;
    }
  })();
  if (!options.wasmUrl) cachedEngine = loader;
  return loader;
}

export function resetBrowserTaxonomyEngineForTests(): void {
  cachedEngine = null;
}
