/**
 * High-performance smart lazy loading + silent low-priority background prefetch for image-heavy notes.
 *
 * Strategy:
 * - Tier 0 (immediate): `ImageBlock` defers `src` on image-heavy notes (`>= SMART_LAZY_IMAGE_THRESHOLD`)
 *   and uses `IntersectionObserver` (`rootMargin: 900px`) to load visible & near-viewport photos right away.
 * - Tier 1 (silent background): Once `window.load` finishes (so the browser tab spinner stops immediately),
 *   remaining offscreen images are warmed through a bounded low-concurrency idle queue ordered outward
 *   from the current viewport, pausing while the tab is hidden and respecting `Save-Data` / 2G.
 */

export const SMART_LAZY_IMAGE_THRESHOLD = 6;
export const TRANSPARENT_IMAGE_PLACEHOLDER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";

/**
 * Build a zero-cost transparent SVG placeholder carrying the exact intrinsic `width`/`height`/`viewBox`
 * so SSR HTML reserves the final layout box before any CSS aspect-ratio or image decode completes.
 */
export function buildSizedSvgPlaceholder(width?: number, height?: number): string {
  const w = width && Number.isFinite(width) && width > 0 ? Math.round(width) : 0;
  const h = height && Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
  if (w > 0 && h > 0) {
    return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'/%3E`;
  }
  return TRANSPARENT_IMAGE_PLACEHOLDER;
}

export type ImageVariantFormat = 'avif' | 'webp' | 'jpeg' | 'png';

export interface ImageMediaMeta {
  hasAlpha: boolean;
  isAnimated: boolean;
  status: 'pending' | 'ready' | 'skipped' | 'failed';
  originalBytes: number;
  losslessBytes: number;
  widths: number[];
  formatsByTier: Record<string, ImageVariantFormat[]>;
}

export type ImageMediaMetaMap = Readonly<Record<string, ImageMediaMeta>>;

export interface ProgressiveImageUrls {
  hasProgressive: boolean;
  avifSrcSet?: string;
  webpSrcSet?: string;
  fallbackSrcSet?: string;
  fallbackSrc: string;
  displaySrc: string;
  thumbSrc: string;
  losslessSrc: string;
  downloadOriginalSrc: string;
  preferredPrefetchSrc: string;
}

export function buildImageVariantUrl(
  src: string,
  params: Record<string, string | number>,
): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    qs.set(k, String(v));
  }
  const sep = src.includes('?') ? '&' : '?';
  return `${src}${sep}${qs.toString()}`;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 100 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Build progressive `AVIF -> WebP -> JPG/PNG` URLs and responsive `srcSet` strings
 * for server-managed `/api/uploads/files/<key>` assets, gracefully falling back to `src`.
 */
export function buildProgressiveImageUrls(
  src: string,
  meta?: ImageMediaMeta,
  preferGalleryWidth: 800 | 1600 | 2400 = 1600,
): ProgressiveImageUrls {
  const isManaged = src.startsWith('/api/uploads/files/');
  if (!isManaged) {
    return {
      hasProgressive: false,
      fallbackSrc: src,
      displaySrc: src,
      thumbSrc: src,
      losslessSrc: src,
      downloadOriginalSrc: src,
      preferredPrefetchSrc: src,
    };
  }
  const losslessSrc = buildImageVariantUrl(src, { variant: 'lossless' });
  const downloadOriginalSrc = buildImageVariantUrl(src, { variant: 'original', download: 1 });
  if (!meta || meta.isAnimated || meta.status !== 'ready') {
    return {
      hasProgressive: false,
      fallbackSrc: src,
      displaySrc: src,
      thumbSrc: src,
      losslessSrc,
      downloadOriginalSrc,
      preferredPrefetchSrc: src,
    };
  }

  const widths = meta.widths ?? [];
  const formatsByTier = meta.formatsByTier ?? {};
  const fbFmt: ImageVariantFormat = meta.hasAlpha ? 'png' : 'jpeg';

  const makeSrcSet = (fmt: ImageVariantFormat, fmtParam: string): string | undefined => {
    const parts: string[] = [];
    for (const w of widths) {
      const fmts = formatsByTier[String(w)] ?? [];
      if (fmts.includes(fmt)) {
        parts.push(`${buildImageVariantUrl(src, { w, fmt: fmtParam })} ${w}w`);
      }
    }
    return parts.length > 0 ? parts.join(', ') : undefined;
  };

  const avifSrcSet = makeSrcSet('avif', 'avif');
  const webpSrcSet = makeSrcSet('webp', 'webp');
  const fallbackSrcSet = makeSrcSet(fbFmt, 'fallback');

  const fullFormats = formatsByTier.full ?? [];
  const pickedGalleryW =
    widths.length === 0
      ? null
      : widths.find((w) => w >= preferGalleryWidth) ?? widths[widths.length - 1]!;
  const thumbW = widths.includes(800) ? 800 : widths[0] ?? null;
  const displaySrc = pickedGalleryW
    ? buildImageVariantUrl(src, { w: pickedGalleryW, fmt: 'auto' })
    : fullFormats.length > 0
      ? buildImageVariantUrl(src, { w: 'full', fmt: 'auto' })
      : losslessSrc;
  const thumbSrc = thumbW
    ? buildImageVariantUrl(src, { w: thumbW, fmt: 'auto' })
    : displaySrc;
  const fallbackSrc = pickedGalleryW
    ? buildImageVariantUrl(src, { w: pickedGalleryW, fmt: 'fallback' })
    : losslessSrc;

  return {
    hasProgressive: Boolean(avifSrcSet || webpSrcSet || fallbackSrcSet || fullFormats.length > 0),
    ...(avifSrcSet ? { avifSrcSet } : {}),
    ...(webpSrcSet ? { webpSrcSet } : {}),
    ...(fallbackSrcSet ? { fallbackSrcSet } : {}),
    fallbackSrc,
    displaySrc,
    thumbSrc,
    losslessSrc,
    downloadOriginalSrc,
    preferredPrefetchSrc: displaySrc,
  };
}

const MAX_PREFETCHED_URLS = 1000;
const prefetchedUrls = new Set<string>();
const urlListeners = new Map<string, Set<() => void>>();

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

export function hasPrefetchedImage(src: string): boolean {
  return prefetchedUrls.has(src);
}

export function markPrefetchedImage(src: string): void {
  if (!src) return;
  if (prefetchedUrls.has(src)) return;
  if (prefetchedUrls.size >= MAX_PREFETCHED_URLS) {
    const oldest = prefetchedUrls.values().next().value;
    if (oldest !== undefined) prefetchedUrls.delete(oldest);
  }
  prefetchedUrls.add(src);
  const listeners = urlListeners.get(src);
  if (listeners) {
    urlListeners.delete(src);
    for (const cb of listeners) {
      try {
        cb();
      } catch {
        // ignore listener errors
      }
    }
  }
}

export function subscribeImagePrefetched(src: string, cb: () => void): () => void {
  if (!src || prefetchedUrls.has(src)) {
    cb();
    return () => {};
  }
  let set = urlListeners.get(src);
  if (!set) {
    set = new Set();
    urlListeners.set(src, set);
  }
  set.add(cb);
  return () => {
    const cur = urlListeners.get(src);
    if (!cur) return;
    cur.delete(cb);
    if (cur.size === 0) urlListeners.delete(src);
  };
}

function shouldSkipBackgroundPrefetch(): boolean {
  if (typeof navigator === 'undefined') return true;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g';
}

export interface BackgroundPrefetchOptions {
  /** Max simultaneous background image downloads (default: 2). */
  concurrency?: number;
  /** Optional hook to prioritize URLs closest to the current reading position. */
  orderUrls?: (pending: string[]) => string[];
  /** Optional hook to cache decoded natural dimensions for zero-CLS layout. */
  onDimensions?: (src: string, width: number, height: number) => void;
  /** Skip waiting for `window.load` (used by unit tests). */
  skipLoadWait?: boolean;
  /** Override image loader (used by unit tests). */
  loadImage?: (src: string) => Promise<{ w: number; h: number } | null>;
}

function defaultLoadImage(src: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (dims: { w: number; h: number } | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(dims);
    };
    const timer = window.setTimeout(() => finish(null), 25_000);
    img.decoding = 'async';
    try {
      (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'low';
    } catch {
      // ignore unsupported fetchPriority
    }
    img.onload = () => {
      const dims = img.naturalWidth > 0 && img.naturalHeight > 0
        ? { w: img.naturalWidth, h: img.naturalHeight }
        : null;
      // Warm HTTP cache only: calling img.decode() on dozens of offscreen AVIFs
      // evicts visible images from Chromium's decoded-bitmap cache and causes blank flashes.
      finish(dims);
    };
    img.onerror = () => finish(null);
    img.src = src;
  });
}

function scheduleIdle(fn: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof win.requestIdleCallback === 'function') {
    const id = win.requestIdleCallback(fn, { timeout: 1200 });
    return () => win.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 120);
  return () => window.clearTimeout(id);
}

/**
 * Start a cancellable silent background image prefetch queue.
 * Never blocks initial page load (`window.load`), pauses while hidden, and caps concurrency.
 */
export function startBackgroundImagePrefetch(
  rawUrls: ReadonlyArray<string>,
  options: BackgroundPrefetchOptions = {},
): () => void {
  if (typeof window === 'undefined' || shouldSkipBackgroundPrefetch()) return () => {};
  const seen = new Set<string>();
  const pending: string[] = [];
  for (const url of rawUrls) {
    if (!url || seen.has(url) || prefetchedUrls.has(url)) continue;
    seen.add(url);
    pending.push(url);
  }
  if (pending.length === 0) return () => {};

  const concurrency = Math.max(1, Math.min(options.concurrency ?? 2, 4));
  const loader = options.loadImage ?? defaultLoadImage;
  let cancelled = false;
  let started = false;
  let active = 0;
  let cancelIdle: (() => void) | null = null;

  const isHidden = () =>
    typeof document !== 'undefined' && document.visibilityState === 'hidden';

  const pump = () => {
    cancelIdle = null;
    if (cancelled || isHidden()) return;
    if (pending.length === 0) return;
    if (options.orderUrls && pending.length > 1) {
      const reordered = options.orderUrls(pending);
      pending.splice(0, pending.length, ...reordered);
    }
    while (!cancelled && !isHidden() && active < concurrency && pending.length > 0) {
      const nextUrl = pending.shift()!;
      if (prefetchedUrls.has(nextUrl)) continue;
      active += 1;
      void loader(nextUrl)
        .then((dims) => {
          if (dims && options.onDimensions) {
            options.onDimensions(nextUrl, dims.w, dims.h);
          }
          if (dims) markPrefetchedImage(nextUrl);
        })
        .catch(() => {
          // ignore transient prefetch failure; viewport observer will retry on demand
        })
        .finally(() => {
          active -= 1;
          if (!cancelled && !isHidden() && pending.length > 0) {
            cancelIdle?.();
            cancelIdle = scheduleIdle(pump);
          }
        });
    }
  };

  const begin = () => {
    if (cancelled || started) return;
    started = true;
    cancelIdle = scheduleIdle(pump);
  };

  const onVisibility = () => {
    if (cancelled || !started) return;
    if (isHidden()) {
      cancelIdle?.();
      cancelIdle = null;
    } else if (pending.length > 0 && active < concurrency && !cancelIdle) {
      cancelIdle = scheduleIdle(pump);
    }
  };

  document.addEventListener('visibilitychange', onVisibility);
  if (options.skipLoadWait || document.readyState === 'complete') {
    begin();
  } else {
    window.addEventListener('load', begin, { once: true });
  }

  return () => {
    cancelled = true;
    cancelIdle?.();
    cancelIdle = null;
    pending.length = 0;
    window.removeEventListener('load', begin);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
