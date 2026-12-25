/**
 * Browser WASM lossless image pre-optimizer backed by `/wasm/image_opt_core.wasm`.
 * Strips redundant metadata/bloat segments strictly without touching pixels, ICC profiles,
 * alpha transparency, non-default EXIF orientation, or animations.
 * Falls back gracefully to `null` if WASM cannot load or if the image is already optimal.
 */

interface ImageOptWasmExports {
  memory: WebAssembly.Memory;
  abi_version(): number;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  optimize_lossless(ptr: number, len: number): number;
}

const MAX_CLIENT_WASM_BYTES = 32 * 1024 * 1024;
let wasmPromise: Promise<ImageOptWasmExports | null> | null = null;

function loadImageOptWasm(): Promise<ImageOptWasmExports | null> {
  if (typeof WebAssembly === 'undefined' || typeof fetch !== 'function') {
    return Promise.resolve(null);
  }
  wasmPromise ??= (async () => {
    try {
      const res = await fetch('/wasm/image_opt_core.wasm');
      if (!res.ok) return null;
      const bytes = await res.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports as unknown as ImageOptWasmExports;
      if (ex.abi_version() !== 1) return null;
      return ex;
    } catch {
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
    ex.dealloc(ptr, bytes.byteLength);
  }
}

export async function buildLosslessUploadBlob(file: File): Promise<File | null> {
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) return null;
  if (file.size === 0 || file.size > MAX_CLIENT_WASM_BYTES) return null;
  try {
    const raw = new Uint8Array(await file.arrayBuffer());
    const optimized = await optimizeImageLosslessWasm(raw);
    if (!optimized || optimized.byteLength >= raw.byteLength) return null;
    return new File([optimized], file.name, { type: file.type, lastModified: file.lastModified });
  } catch {
    return null;
  }
}
