import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
import {
  isRawPhotoUrl,
  isSafeLiveUrl,
  parseBearImageLine,
  setBearImageAlign,
  setBearImageFullWidth,
  setBearImageWidth,
  type BearImageAlign,
} from '@qipao/markdown';
import { useResolvedAssetUrl } from './asset-url-resolver.ts';
import { AttachmentBlock } from './AttachmentBlock.tsx';
import {
  buildProgressiveImageUrls,
  buildSizedSvgPlaceholder,
  hasPrefetchedImage,
  markPrefetchedImage,
  subscribeImagePrefetched,
  type ImageMediaMeta,
} from './image-prefetch.ts';
import { DEFAULT_EDITOR_LABELS, type EditorLabels } from './types.ts';
import { isVideoMediaUrl } from './elements/element-media-utils.ts';
import { ElementBlockSlot } from './elements/ElementBlockSlot.tsx';
import { Tier1VideoBlock } from './elements/tier1-loaders.tsx';

export type ImageDimTuple = readonly [number, number];
export type ImageDimEntry = ImageDimTuple | { w: number; h: number };
export type ImageDimMap = Readonly<Record<string, ImageDimEntry>>;

export interface ImageBlockProps {
  raw: string;
  readOnly?: boolean;
  /** Other image widths in the document for Bear-style magnetic snap. */
  snapWidths?: ReadonlyArray<number>;
  /** Optional server-supplied natural image dimensions (`url -> [width, height]`) for zero-CLS SSR placeholders. */
  imageDims?: ImageDimMap;
  /** Optional server-supplied progressive derivative metadata (AVIF -> WebP -> JPG/PNG). */
  mediaMeta?: ImageMediaMeta;
  /** Defer assigning `src` until near viewport or silently prefetched (auto-enabled for image-heavy notes). */
  deferOffscreen?: boolean;
  labels?: EditorLabels;
  onChange: (nextRaw: string) => void;
  onDelete?: () => void;
  onTag?: (anchorEl: HTMLElement) => void;
  onOpenGallery?: () => void;
  tagCount?: number;
  onTagBadgeClick?: (anchorEl: HTMLElement) => void;
}

import { registerElementSessionCacheClearer } from './elements/mermaid-cache.ts';
import { useElementHost } from './elements/element-host-context.tsx';

const SNAP_TOLERANCE_PX = 10;
const MAX_IMAGE_META_CACHE = 1000;
const IMAGE_META_STORAGE_KEY = 'qipao-editor-img-meta-v1';
const IMAGE_META_FLUSH_DEBOUNCE_MS = 250;
const imageMetaCache = new Map<string, { w: number; h: number }>();
let hydratedMetaCache = false;
let metaFlushTimer: ReturnType<typeof setTimeout> | null = null;
let pagehideHookRegistered = false;

function flushImageMetaCacheToDisk(): void {
  if (metaFlushTimer !== null) {
    clearTimeout(metaFlushTimer);
    metaFlushTimer = null;
  }
  if (typeof window === 'undefined') return;
  try {
    const compact: Record<string, [number, number]> = {};
    for (const [k, v] of imageMetaCache.entries()) {
      compact[k] = [v.w, v.h];
    }
    window.localStorage.setItem(IMAGE_META_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // ignore storage quota errors
  }
}

function scheduleImageMetaCacheFlush(): void {
  if (typeof window === 'undefined') return;
  if (!pagehideHookRegistered) {
    pagehideHookRegistered = true;
    window.addEventListener('pagehide', () => {
      if (metaFlushTimer !== null) flushImageMetaCacheToDisk();
    });
  }
  if (metaFlushTimer !== null) clearTimeout(metaFlushTimer);
  metaFlushTimer = setTimeout(() => {
    flushImageMetaCacheToDisk();
  }, IMAGE_META_FLUSH_DEBOUNCE_MS);
}

registerElementSessionCacheClearer(() => {
  if (metaFlushTimer !== null) {
    clearTimeout(metaFlushTimer);
    metaFlushTimer = null;
  }
  imageMetaCache.clear();
  hydratedMetaCache = false;
});

function normalizeDimEntry(entry: ImageDimEntry | undefined): { w: number; h: number } | undefined {
  if (!entry) return undefined;
  if (Array.isArray(entry)) {
    const w = Number(entry[0]);
    const h = Number(entry[1]);
    return w > 0 && h > 0 ? { w: Math.round(w), h: Math.round(h) } : undefined;
  }
  const obj = entry as { w: number; h: number };
  return obj.w > 0 && obj.h > 0 ? { w: Math.round(obj.w), h: Math.round(obj.h) } : undefined;
}

/** Seed in-memory cache with server-known image dimensions (safe during SSR and client boot). */
export function seedImageMetaCache(dims: ImageDimMap | undefined): void {
  if (!dims) return;
  for (const [src, entry] of Object.entries(dims)) {
    const norm = normalizeDimEntry(entry);
    if (!src || !norm) continue;
    if (imageMetaCache.size >= MAX_IMAGE_META_CACHE && !imageMetaCache.has(src)) {
      const oldest = imageMetaCache.keys().next().value;
      if (oldest !== undefined) imageMetaCache.delete(oldest);
    }
    imageMetaCache.set(src, norm);
  }
}

export function resolveCachedImageMeta(
  src: string,
  imageDims?: ImageDimMap,
  allowDiskCache = true,
): { w: number; h: number } | undefined {
  if (allowDiskCache) ensureImageMetaCacheHydrated();
  const fromProp = imageDims ? normalizeDimEntry(imageDims[src]) : undefined;
  if (fromProp) return fromProp;
  return allowDiskCache ? imageMetaCache.get(src) : undefined;
}

function ensureImageMetaCacheHydrated(): void {
  if (hydratedMetaCache) return;
  hydratedMetaCache = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(IMAGE_META_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v) && v.length === 2 && Number(v[0]) > 0 && Number(v[1]) > 0) {
        if (imageMetaCache.size >= MAX_IMAGE_META_CACHE && !imageMetaCache.has(k)) {
          break;
        }
        imageMetaCache.set(k, { w: Math.round(Number(v[0])), h: Math.round(Number(v[1])) });
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function rememberImageMeta(
  src: string,
  w: number,
  h: number,
  persistToDisk = true,
): void {
  if (!src || w <= 0 || h <= 0 || !persistToDisk) return;
  ensureImageMetaCacheHydrated();
  const rw = Math.round(w);
  const rh = Math.round(h);
  const prev = imageMetaCache.get(src);
  if (prev && prev.w === rw && prev.h === rh) return;
  if (imageMetaCache.size >= MAX_IMAGE_META_CACHE && !imageMetaCache.has(src)) {
    const oldest = imageMetaCache.keys().next().value;
    if (oldest !== undefined) imageMetaCache.delete(oldest);
  }
  imageMetaCache.set(src, { w: rw, h: rh });
  scheduleImageMetaCacheFlush();
}

export function removeImageMetaEntries(urls: ReadonlyArray<string>): void {
  if (!urls.length) return;
  ensureImageMetaCacheHydrated();
  let changed = false;
  for (const url of urls) {
    if (!url) continue;
    if (imageMetaCache.delete(url)) changed = true;
  }
  if (changed) flushImageMetaCacheToDisk();
}

export function ImageBlock({
  raw,
  readOnly = false,
  snapWidths = [],
  imageDims,
  mediaMeta,
  deferOffscreen = false,
  labels = DEFAULT_EDITOR_LABELS,
  onChange,
  onDelete,
  onTag,
  onOpenGallery,
  tagCount = 0,
  onTagBadgeClick,
}: ImageBlockProps) {
  const elementHost = useElementHost();
  const isProtected = Boolean(elementHost?.isProtected);
  if (!isProtected) ensureImageMetaCacheHydrated();
  const parsed = parseBearImageLine(raw);
  const src = parsed && isSafeLiveUrl(parsed.src) ? parsed.src : null;
  const isDelegated = Boolean(
    src &&
      parsed &&
      (isVideoMediaUrl(src) ||
        isVideoMediaUrl(parsed.alt) ||
        isRawPhotoUrl(src) ||
        isRawPhotoUrl(parsed.alt)),
  );
  const resolvedMedia = useResolvedAssetUrl(isDelegated ? null : src);
  const effectiveSrc = resolvedMedia.url;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevLayoutBeforeFullRef = useRef<{ width?: number; align?: BearImageAlign } | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [decodedSrc, setDecodedSrc] = useState<string | null>(null);
  const [erroredSrc, setErroredSrc] = useState<string | null>(null);
  const [retryState, setRetryState] = useState<{ src: string; count: number }>({ src: '', count: 0 });
  const [activatedSrc, setActivatedSrc] = useState<string | null>(() =>
    !deferOffscreen || (src && hasPrefetchedImage(src)) ? src : null,
  );
  const [isInViewport, setIsInViewport] = useState(false);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
      setDragWidth(null);
    };
  }, [src]);

  const shouldLoadSrc = Boolean(
    src && effectiveSrc && (!deferOffscreen || activatedSrc === src || hasPrefetchedImage(src)),
  );

  useIsomorphicLayoutEffect(() => {
    if (!src || !deferOffscreen || shouldLoadSrc) return;
    const unsub = subscribeImagePrefetched(src, () => {
      setActivatedSrc(src);
    });
    const el = boxRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setActivatedSrc(src);
      return unsub;
    }
    // Check synchronously before paint so visible images activate immediately without flashing placeholders,
    // while keeping offscreen images deferred on image-heavy notes (e.g. 70+ high-res photos).
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || 900;
    if (rect.bottom >= -900 && rect.top <= vh + 900) {
      if (rect.bottom >= -200 && rect.top <= vh + 200) setIsInViewport(true);
      setActivatedSrc(src);
      return unsub;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsInViewport(
              entry.intersectionRatio > 0 ||
                (entry.boundingClientRect.top < vh && entry.boundingClientRect.bottom > 0),
            );
            setActivatedSrc(src);
            io.disconnect();
            break;
          }
        }
      },
      { rootMargin: '900px 0px', threshold: 0.01 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      unsub();
    };
  }, [deferOffscreen, shouldLoadSrc, src]);

  useLayoutEffect(() => {
    if (!src || !shouldLoadSrc) return;
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0 && el.currentSrc && !el.currentSrc.startsWith('data:image/svg+xml')) {
      rememberImageMeta(src, el.naturalWidth, el.naturalHeight, !isProtected);
      markPrefetchedImage(src);
      setDecodedSrc(src);
      setErroredSrc((cur) => (cur === src ? null : cur));
    }
  }, [isProtected, shouldLoadSrc, src]);

  if (!parsed || !src) {
    return <span className="qe-syntax">{raw}</span>;
  }

  if (isVideoMediaUrl(src) || isVideoMediaUrl(parsed.alt)) {
    return (
      <ElementBlockSlot
        elementId="qipao.video"
        minHeight={120}
        readOnly={readOnly}
        onDelete={onDelete}
      >
        <Tier1VideoBlock
          raw={raw}
          readOnly={readOnly}
          snapWidths={snapWidths}
          labels={labels}
          onChange={onChange}
          onDelete={onDelete}
          onTag={onTag}
          tagCount={tagCount}
          onTagBadgeClick={onTagBadgeClick}
        />
      </ElementBlockSlot>
    );
  }

  if (isRawPhotoUrl(src) || isRawPhotoUrl(parsed.alt)) {
    const fallbackName = parsed.alt || src.split('/').pop()?.split('?')[0] || 'RAW 照片';
    return (
      <AttachmentBlock
        name={fallbackName}
        href={src}
        raw={raw}
        readOnly={readOnly}
        snapWidths={snapWidths}
        labels={labels}
        onChange={onChange}
        onDelete={onDelete}
        onTag={onTag}
        tagCount={tagCount}
        onTagBadgeClick={onTagBadgeClick}
      />
    );
  }

  const cachedMeta = resolveCachedImageMeta(src, imageDims, !isProtected);
  const hasDecoded = decodedSrc === src;
  const isErrored = erroredSrc === src;
  const align: BearImageAlign = parsed.fullWidth ? 'left' : (parsed.align ?? 'center');
  const isFullWidth = parsed.fullWidth === true;
  const displayWidth = dragWidth ?? (isFullWidth ? undefined : parsed.width);
  const boxStyle: React.CSSProperties | undefined = (() => {
    const targetW =
      dragWidth !== null
        ? `${dragWidth}px`
        : isFullWidth
          ? '100%'
          : displayWidth
            ? `${displayWidth}px`
            : cachedMeta
              ? `${cachedMeta.w}px`
              : undefined;
    const ratioVal = cachedMeta ? `${cachedMeta.w} / ${cachedMeta.h}` : undefined;
    if (!targetW && !ratioVal) return undefined;
    return {
      ...(targetW ? { width: targetW, maxWidth: '100%' } : {}),
      ...(ratioVal ? { aspectRatio: ratioVal } : {}),
    };
  })();
  const imgStyle: React.CSSProperties | undefined = (() => {
    const fillBox = Boolean(
      dragWidth !== null || isFullWidth || displayWidth || cachedMeta,
    );
    const ratioVal = cachedMeta ? `${cachedMeta.w} / ${cachedMeta.h}` : undefined;
    if (!fillBox && !ratioVal && !onOpenGallery) return undefined;
    return {
      ...(fillBox ? { width: '100%', height: 'auto' } : {}),
      ...(ratioVal ? { aspectRatio: ratioVal } : {}),
      ...(onOpenGallery ? { cursor: 'zoom-in' } : {}),
    };
  })();

  const startResize = (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (readOnly) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.button !== 0) return;
    resizeCleanupRef.current?.();
    const pointerId = ev.pointerId;
    const handle = ev.currentTarget;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events
    }
    const startX = ev.clientX;
    const initialW = imgRef.current?.getBoundingClientRect().width || parsed.width || 360;
    const isRtl =
      typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

    let latest = Math.round(initialW);
    setDragWidth(latest);

    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      const rawDx = isRtl ? startX - moveEv.clientX : moveEv.clientX - startX;
      const dx = align === 'right' ? -rawDx : align === 'center' ? rawDx * 2 : rawDx;
      let nextW = Math.max(80, Math.min(1200, Math.round(initialW + dx)));
      for (const candidate of snapWidths) {
        if (Math.abs(nextW - candidate) <= SNAP_TOLERANCE_PX) {
          nextW = candidate;
          break;
        }
      }
      latest = nextW;
      setDragWidth(nextW);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      } catch {
        // ignore synthetic events
      }
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
    };

    const onUp = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      cleanup();
      setDragWidth(null);
      onChange(setBearImageWidth(raw, latest));
    };

    const onCancel = (cancelEv: PointerEvent) => {
      if (cancelEv.pointerId !== pointerId) return;
      cleanup();
      setDragWidth(null);
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const isBlobResolved = Boolean(effectiveSrc && effectiveSrc.startsWith('blob:'));
  const retryCount = src && retryState.src === src ? retryState.count : 0;
  const retryEffectiveSrc =
    effectiveSrc && !isBlobResolved && retryCount > 0
      ? `${effectiveSrc}${effectiveSrc.includes('?') ? '&' : '?'}_r=${retryCount}`
      : effectiveSrc;
  const prog = buildProgressiveImageUrls(retryEffectiveSrc ?? src, mediaMeta, 1600);
  const sizesAttr = isFullWidth
    ? '100vw'
    : displayWidth
      ? `(max-width: ${displayWidth + 80}px) 100vw, ${displayWidth}px`
      : '(max-width: 820px) 100vw, 800px';

  const imgEl = (
    <img
      ref={imgRef}
      src={
        shouldLoadSrc && retryEffectiveSrc
          ? !isBlobResolved && prog.hasProgressive
            ? prog.fallbackSrc
            : retryEffectiveSrc
          : buildSizedSvgPlaceholder(cachedMeta?.w, cachedMeta?.h)
      }
      srcSet={shouldLoadSrc && !isBlobResolved && prog.hasProgressive ? prog.fallbackSrcSet : undefined}
      sizes={shouldLoadSrc && !isBlobResolved && prog.hasProgressive ? sizesAttr : undefined}
      data-deferred-src={shouldLoadSrc ? undefined : src}
      alt={parsed.alt}
      width={cachedMeta?.w}
      height={cachedMeta?.h}
      className={`qe-image-el${!hasDecoded ? ' is-loading' : ''}`}
      style={imgStyle}
      title={onOpenGallery ? '点击以画廊打开' : undefined}
      loading={!deferOffscreen || isInViewport ? 'eager' : 'lazy'}
      decoding={!deferOffscreen || isInViewport ? 'sync' : 'async'}
      fetchPriority={shouldLoadSrc ? (isInViewport ? 'high' : 'auto') : 'low'}
      onClick={
        onOpenGallery
          ? (ev) => {
              if (ev.detail > 1) return;
              ev.preventDefault();
              ev.stopPropagation();
              onOpenGallery();
            }
          : undefined
      }
      onLoad={(ev) => {
        if (!shouldLoadSrc) return;
        const el = ev.currentTarget;
        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
          rememberImageMeta(src, el.naturalWidth, el.naturalHeight, !isProtected);
          markPrefetchedImage(src);
        }
        setDecodedSrc(src);
        setErroredSrc((cur) => (cur === src ? null : cur));
      }}
      onError={() => {
        if (!shouldLoadSrc) return;
        const cleanPath = (effectiveSrc ?? src).split(/[?#]/)[0] ?? '';
        if (!isBlobResolved && cleanPath.endsWith('.qpe') && retryCount < 3) {
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          const delayMs = retryCount === 0 ? 260 : retryCount === 1 ? 700 : 1500;
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            setRetryState({ src, count: retryCount + 1 });
          }, delayMs);
          return;
        }
        setErroredSrc(src);
      }}
    />
  );

  return (
    <div
      ref={boxRef}
      className={`qe-image-box${dragWidth !== null ? ' is-resizing' : ''}`}
      style={boxStyle}
      data-md-image=""
      data-align={align}
      data-full-width={isFullWidth ? 'true' : undefined}
    >
      {isErrored ? (
        <div
          className="qe-image-fallback"
          style={imgStyle}
          role="img"
          aria-label={parsed.alt || '图片加载失败'}
        >
          <span>{parsed.alt || '图片暂不可用'}</span>
        </div>
      ) : (
        <picture
          style={{
            display: 'block',
            width: '100%',
            ...(cachedMeta ? { aspectRatio: `${cachedMeta.w} / ${cachedMeta.h}` } : {}),
          }}
        >
          {shouldLoadSrc && !isBlobResolved && prog.hasProgressive && prog.avifSrcSet && (
            <source type="image/avif" srcSet={prog.avifSrcSet} sizes={sizesAttr} />
          )}
          {shouldLoadSrc && !isBlobResolved && prog.hasProgressive && prog.webpSrcSet && (
            <source type="image/webp" srcSet={prog.webpSrcSet} sizes={sizesAttr} />
          )}
          {imgEl}
        </picture>
      )}
      {tagCount > 0 && (
        <button
          type="button"
          className="qe-image-tag-chip"
          data-md-image-tag-chip=""
          aria-label={`查看图片标签（${tagCount}）`}
          title={`已关联 ${tagCount} 组标签`}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            (onTagBadgeClick ?? onTag)?.(ev.currentTarget);
          }}
        >
          <span aria-hidden="true">#</span>
          <span>{tagCount}</span>
        </button>
      )}
      {!readOnly && onTag && (
        <button
          type="button"
          className={`qe-image-tag-btn${onDelete ? ' has-delete' : ''}`}
          data-md-image-tag=""
          aria-label={labels.tagImage ?? '给图片贴标签'}
          title={labels.tagImage ?? '给图片贴标签'}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            onTag(ev.currentTarget);
          }}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M2.5 8.5V3a.5.5 0 0 1 .5-.5h5.5L13.5 7.5a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 0 1-1.4 0L2.5 8.5Z" />
            <circle cx="5.75" cy="5.75" r="0.9" fill="currentColor" stroke="none" />
          </svg>
        </button>
      )}
      {!readOnly && onDelete && (
        <button
          type="button"
          className="qe-image-delete-btn"
          data-md-image-delete=""
          aria-label={labels.deleteImage ?? '删除图片'}
          title={labels.deleteImage ?? '删除图片'}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            onDelete();
          }}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      )}
      {(!readOnly || onOpenGallery) && (
        <div
          className="qe-image-align-bar"
          role="toolbar"
          aria-label="图片操作"
          data-md-image-align-bar=""
        >
          {!readOnly && (
            <>
              {(
                [
                  {
                    key: 'left' as const,
                    label: '左对齐',
                    icon: (
                      <>
                        <path d="M2.5 3.5h11" />
                        <path d="M2.5 7h7" />
                        <path d="M2.5 10.5h9" />
                        <path d="M2.5 13.5h5" />
                      </>
                    ),
                  },
                  {
                    key: 'center' as const,
                    label: '水平居中',
                    icon: (
                      <>
                        <path d="M2.5 3.5h11" />
                        <path d="M4.5 7h7" />
                        <path d="M3.5 10.5h9" />
                        <path d="M5.5 13.5h5" />
                      </>
                    ),
                  },
                  {
                    key: 'right' as const,
                    label: '右对齐',
                    icon: (
                      <>
                        <path d="M2.5 3.5h11" />
                        <path d="M6.5 7h7" />
                        <path d="M4.5 10.5h9" />
                        <path d="M8.5 13.5h5" />
                      </>
                    ),
                  },
                ] as const
              ).map((item) => {
                const active = !isFullWidth && align === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`qe-image-align-btn${active ? ' is-active' : ''}`}
                    data-md-image-align={item.key}
                    aria-label={item.label}
                    aria-pressed={active}
                    title={item.label}
                    onMouseDown={(ev) => ev.preventDefault()}
                    onClick={(ev) => {
                      ev.preventDefault();
                      ev.stopPropagation();
                      onChange(setBearImageAlign(raw, item.key));
                    }}
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      {item.icon}
                    </svg>
                  </button>
                );
              })}
              <span className="qe-image-align-sep" aria-hidden="true" />
              <button
                type="button"
                className={`qe-image-align-btn${isFullWidth ? ' is-active' : ''}`}
                data-md-image-full-width=""
                aria-label={isFullWidth ? '缩回原宽' : '铺满笔记宽度'}
                aria-pressed={isFullWidth}
                title={isFullWidth ? '缩回原宽' : '铺满笔记宽度'}
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  if (!isFullWidth) {
                    prevLayoutBeforeFullRef.current = {
                      ...(parsed.width !== undefined ? { width: parsed.width } : {}),
                      ...(parsed.align !== undefined ? { align: parsed.align } : {}),
                    };
                    onChange(setBearImageFullWidth(raw, true));
                    return;
                  }
                  const saved = prevLayoutBeforeFullRef.current;
                  prevLayoutBeforeFullRef.current = null;
                  let next = setBearImageFullWidth(raw, false);
                  if (saved?.width !== undefined) {
                    next = setBearImageWidth(next, saved.width);
                    if (saved.align && saved.align !== 'center') {
                      next = setBearImageAlign(next, saved.align);
                    }
                  } else {
                    const curW = boxRef.current?.getBoundingClientRect().width || 0;
                    const naturallyNarrow =
                      curW > 0 && cachedMeta !== undefined && cachedMeta.w < curW * 0.9;
                    if (!naturallyNarrow) {
                      const fallbackW =
                        curW > 0 ? Math.round(Math.max(240, Math.min(480, curW * 0.65))) : 480;
                      next = setBearImageWidth(next, fallbackW);
                    }
                    if (saved?.align && saved.align !== 'center') {
                      next = setBearImageAlign(next, saved.align);
                    }
                  }
                  onChange(next);
                }}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2 3v10M14 3v10" />
                  <path d="M5 8h6M6.5 6.2 4.7 8l1.8 1.8M9.5 6.2 11.3 8l-1.8 1.8" />
                </svg>
              </button>
            </>
          )}
          {onOpenGallery && (
            <>
              {!readOnly && <span className="qe-image-align-sep" aria-hidden="true" />}
              <button
                type="button"
                className="qe-image-align-btn"
                data-md-image-gallery=""
                aria-label="打开画廊浏览"
                title="在画廊中浏览整篇笔记图片"
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  onOpenGallery();
                }}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="2.2" y="3.2" width="9.2" height="9.2" rx="1.8" />
                  <path d="M5.4 10.6 7.8 8l2 2.2M13.8 5.4v6.2a2 2 0 0 1-2 2H5.6" />
                  <circle cx="5.2" cy="6.1" r="0.85" fill="currentColor" stroke="none" />
                </svg>
              </button>
            </>
          )}
        </div>
      )}
      {!readOnly && (
        <button
          type="button"
          className="qe-image-resize-handle"
          aria-label={labels.resizeImage}
          title={labels.resizeImage}
          onPointerDown={startResize}
        />
      )}
      {dragWidth !== null && (
        <span className="qe-image-width-badge">{dragWidth}px</span>
      )}
    </div>
  );
}
