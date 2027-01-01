/**
 * Browser WASM lossless image pre-optimizer backed by `/wasm/image_opt_core.wasm`.
 * Verifies the sibling `.sha256` integrity digest before instantiating WASM and falls back
 * gracefully to `null` (or `<canvas>` thumbnail extraction) when WASM is disabled (e.g.
 * iOS Lockdown Mode) or integrity check fails.
 */

interface ImageOptWasmExports {
  memory: WebAssembly.Memory;
  abi_version(): number;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  clear_out?(): void;
  optimize_lossless(ptr: number, len: number): number;
}

const MAX_CLIENT_WASM_BYTES = 32 * 1024 * 1024;
const TRANSIENT_RETRY_MS = 5000;
let wasmPromise: Promise<ImageOptWasmExports | null> | null = null;
let wasmRetryAfterMs = 0;

async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  if (!globalThis.crypto?.subtle?.digest) return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const view = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < view.byteLength; i += 1) {
    out += view[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

async function verifyWasmIntegrity(
  wasmUrl: string,
  bytes: Uint8Array,
): Promise<'ok' | 'transient' | 'mismatch'> {
  try {
    const hashRes = await fetch(`${wasmUrl}.sha256`);
    if (!hashRes.ok) {
      return hashRes.status === 408 || hashRes.status === 429 || hashRes.status >= 500
        ? 'transient'
        : 'mismatch';
    }
    const expectedRaw = (await hashRes.text()).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    if (!/^[0-9a-f]{64}$/.test(expectedRaw)) return 'mismatch';
    const actual = await sha256Hex(bytes);
    return actual === expectedRaw ? 'ok' : 'mismatch';
  } catch (err) {
    return err instanceof TypeError ? 'transient' : 'mismatch';
  }
}

function loadImageOptWasm(): Promise<ImageOptWasmExports | null> {
  if (typeof WebAssembly === 'undefined' || typeof fetch !== 'function') {
    return Promise.resolve(null);
  }
  if (!wasmPromise && Date.now() < wasmRetryAfterMs) {
    return Promise.resolve(null);
  }
  wasmPromise ??= (async () => {
    const url = '/wasm/image_opt_core.wasm';
    try {
      const res = await fetch(url);
      if (!res.ok) {
        wasmPromise = null;
        wasmRetryAfterMs = Date.now() + TRANSIENT_RETRY_MS;
        return null;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const integrity = await verifyWasmIntegrity(url, bytes);
      if (integrity !== 'ok') {
        if (integrity === 'transient') {
          wasmPromise = null;
          wasmRetryAfterMs = Date.now() + TRANSIENT_RETRY_MS;
        }
        return null;
      }
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports as unknown as ImageOptWasmExports;
      if (ex.abi_version() !== 1) return null;
      return ex;
    } catch {
      wasmPromise = null;
      wasmRetryAfterMs = Date.now() + TRANSIENT_RETRY_MS;
      return null;
    }
  })();
  return wasmPromise;
}

export async function optimizeImageLosslessWasm(
  bytes: Uint8Array,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CLIENT_WASM_BYTES) return null;
  const ex = await loadImageOptWasm();
  if (!ex) return null;
  const ptr = ex.alloc(bytes.byteLength);
  if (!ptr) return null;
  try {
    new Uint8Array(ex.memory.buffer, ptr, bytes.byteLength).set(bytes);
    const code = ex.optimize_lossless(ptr, bytes.byteLength);
    if (code !== 1) return null;
    const oPtr = ex.out_ptr();
    const oLen = ex.out_len();
    if (!oPtr || oLen <= 0 || oLen >= bytes.byteLength) return null;
    return new Uint8Array(ex.memory.buffer, oPtr, oLen).slice() as Uint8Array<ArrayBuffer>;
  } catch {
    return null;
  } finally {
    ex.clear_out?.();
    ex.dealloc(ptr, bytes.byteLength);
  }
}

/**
 * Pure browser `<canvas>` fallback when `image_opt_core.wasm` is unavailable (e.g. WASM disabled).
 * Extracts natural dimensions and optionally produces a resized WebP thumbnail Blob.
 */
export async function extractImageMetaAndThumbCanvas(
  file: Blob,
  maxEdge = 800,
): Promise<{ width: number; height: number; thumbnailBlob: Blob | null } | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const dims = await new Promise<{ width: number; height: number; img: HTMLImageElement } | null>(
      (resolve) => {
        const img = new Image();
        img.onload = () => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            resolve({ width: img.naturalWidth, height: img.naturalHeight, img });
          } else {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = objectUrl;
      },
    );
    if (!dims) return null;
    const scale = Math.min(1, maxEdge / Math.max(dims.width, dims.height));
    const tw = Math.max(1, Math.round(dims.width * scale));
    const th = Math.max(1, Math.round(dims.height * scale));
    const canvas = document.createElement('canvas');
    try {
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { width: dims.width, height: dims.height, thumbnailBlob: null };
      ctx.drawImage(dims.img, 0, 0, tw, th);
      const thumbnailBlob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((blob) => resolve(blob), 'image/webp', 0.82);
      });
      return { width: dims.width, height: dims.height, thumbnailBlob };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
