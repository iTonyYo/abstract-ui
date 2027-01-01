import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  isSafeLiveUrl,
  parseMarkdownDocument,
  type DocBlock,
} from '@qipao/markdown';
import {
  getCachedBearImageLine,
  getCachedInlineLiveTokens,
} from './editor/model/render-meta.ts';
import {
  useAssetUrlResolver,
  useResolvedAssetUrl,
  type DownloadAssetFn,
  type ResolveAssetUrlFn,
} from './asset-url-resolver.ts';
import {
  buildProgressiveImageUrls,
  type ImageMediaMetaMap,
} from './image-prefetch.ts';
import { isVideoMediaUrl } from './elements/element-media-utils.ts';
import { getOverlayNodeTopStackZ } from './elements/useElementSurfacePortal.ts';

export interface GalleryImageItem {
  /** Unique key within the current note (handles repeated URLs). */
  key: string;
  src: string;
  alt: string;
  blockIndex: number;
  occurrence: number;
  width?: number;
}

/**
 * Extract every safe image embedded in pre-parsed Markdown blocks in reading order.
 */
export function extractImagesFromBlocks(blocks: ReadonlyArray<DocBlock>): GalleryImageItem[] {
  const items: GalleryImageItem[] = [];
  const occurrences = new Map<string, number>();

  const pushImage = (src: string, alt: string, blockIndex: number, width?: number) => {
    if (!isSafeLiveUrl(src) || isVideoMediaUrl(src) || isVideoMediaUrl(alt)) return;
    const occ = occurrences.get(src) ?? 0;
    occurrences.set(src, occ + 1);
    items.push({
      key: `${src}#${occ}`,
      src,
      alt: alt.trim(),
      blockIndex,
      occurrence: occ,
      ...(width !== undefined ? { width } : {}),
    });
  };

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    if (block.kind === 'code' || block.kind === 'comment' || block.kind === 'hr') {
      continue;
    }
    if (block.kind === 'image') {
      const img = getCachedBearImageLine(block.raw);
      if (img) pushImage(img.src, img.alt, i, img.width);
      continue;
    }
    if (!block.raw.includes('![')) continue;
    const tokens = getCachedInlineLiveTokens(block.raw);
    const visit = (nodes: typeof tokens) => {
      for (const n of nodes) {
        if (n.type === 'imageRef') {
          pushImage(n.src, n.alt, i, n.width);
        } else if ('children' in n && Array.isArray(n.children)) {
          visit(n.children);
        }
      }
    };
    visit(tokens);
  }

  return items;
}

/**
 * Extract every safe image embedded in a Markdown document in reading order,
 * including both standalone image blocks and inline/multi-image Bear lines.
 */
export function extractMarkdownImages(markdown: string): GalleryImageItem[] {
  return extractImagesFromBlocks(parseMarkdownDocument(markdown ?? '').blocks);
}

function deriveLabel(item: GalleryImageItem, index: number): string {
  if (item.alt) return item.alt;
  const clean = item.src.split(/[?#]/)[0] ?? '';
  const tail = clean.slice(clean.lastIndexOf('/') + 1);
  if (tail && tail.length <= 42) return tail;
  return `图片 ${index + 1}`;
}

export interface ImageGalleryCarouselProps {
  images: ReadonlyArray<GalleryImageItem>;
  activeIndex: number;
  /** Optional server-supplied progressive derivative metadata (AVIF -> WebP -> JPG/PNG + lossless original). */
  imageMediaMeta?: ImageMediaMetaMap;
  onActiveIndexChange: (nextIndex: number) => void;
  /** Optional key to remember horizontal filmstrip scroll position across close/reopen. */
  scrollStorageKey?: string;
  /** Optional handler invoked when clicking empty stage backdrop without dragging (useful for fullscreen mode). */
  onBackdropClick?: () => void;
  /** Optional action to close/locate the active photo inside the note body. */
  onJumpToImage?: (item: GalleryImageItem) => void;
  /** Optional async asset URL resolver (fallback when Service Worker is unavailable). */
  resolveAssetUrl?: ResolveAssetUrlFn;
  /** Optional handler to decrypt & download original files when Service Worker is unavailable. */
  onDownloadAsset?: DownloadAssetFn;
  className?: string;
}

interface StoredFilmstripState {
  scrollLeft: number;
  lastIndex: number;
}

import { registerElementSessionCacheClearer } from './elements/mermaid-cache.ts';

const MAX_SCROLL_CACHE = 80;
let sessionClearGen = 0;
const filmstripScrollCache = new Map<string, StoredFilmstripState>();
registerElementSessionCacheClearer(() => {
  filmstripScrollCache.clear();
  sessionClearGen += 1;
});

function readFilmstripScroll(key: string | undefined): StoredFilmstripState | null {
  if (!key) return null;
  const cached = filmstripScrollCache.get(key);
  if (cached) return cached;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { scrollLeft?: unknown; lastIndex?: unknown };
    if (
      typeof parsed.scrollLeft === 'number' &&
      Number.isFinite(parsed.scrollLeft) &&
      parsed.scrollLeft >= 0 &&
      typeof parsed.lastIndex === 'number' &&
      Number.isFinite(parsed.lastIndex)
    ) {
      const state = { scrollLeft: parsed.scrollLeft, lastIndex: Math.round(parsed.lastIndex) };
      if (filmstripScrollCache.size >= MAX_SCROLL_CACHE && !filmstripScrollCache.has(key)) {
        const oldest = filmstripScrollCache.keys().next().value;
        if (oldest !== undefined) filmstripScrollCache.delete(oldest);
      }
      filmstripScrollCache.set(key, state);
      return state;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeFilmstripScroll(key: string | undefined, state: StoredFilmstripState): void {
  if (!key) return;
  const next: StoredFilmstripState = {
    scrollLeft: Math.max(0, Math.round(state.scrollLeft)),
    lastIndex: state.lastIndex,
  };
  if (filmstripScrollCache.size >= MAX_SCROLL_CACHE && !filmstripScrollCache.has(key)) {
    const oldest = filmstripScrollCache.keys().next().value;
    if (oldest !== undefined) filmstripScrollCache.delete(oldest);
  }
  filmstripScrollCache.set(key, next);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function computeCenteredScrollLeft(strip: HTMLElement, thumb: HTMLElement): number {
  const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
  const raw = thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2;
  return Math.max(0, Math.min(maxScroll, Math.round(raw)));
}

function isThumbComfortablyVisible(
  thumb: HTMLElement,
  scrollLeft: number,
  stripWidth: number,
): boolean {
  const left = thumb.offsetLeft;
  const right = left + thumb.offsetWidth;
  return left >= scrollLeft + 8 && right <= scrollLeft + stripWidth - 8;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  width: number;
  moved: boolean;
}

function ResolvedGalleryImg({
  src,
  fallbackSrc,
  alt,
  loading,
  overrideResolver,
}: {
  src: string;
  fallbackSrc: string;
  alt: string;
  loading: 'eager' | 'lazy';
  overrideResolver?: ResolveAssetUrlFn;
}) {
  const ctx = useAssetUrlResolver();
  const resolver = overrideResolver ?? ctx.resolveAssetUrl;
  const resolved = useResolvedAssetUrl(resolver ? src : null, resolver);
  const imgSrc = resolver ? resolved.url : fallbackSrc;
  if (!imgSrc) return null;
  return <img src={imgSrc} alt={alt} draggable={false} decoding="async" loading={loading} />;
}

/**
 * Stacked-card swipe carousel (Swiper Cards effect) paired with a Lightroom-inspired
 * bottom filmstrip thumbnail ribbon. GPU-composited (`translate3d` + `rotate` + `scale`).
 */
export function ImageGalleryCarousel({
  images,
  activeIndex,
  imageMediaMeta,
  onActiveIndexChange,
  scrollStorageKey,
  onBackdropClick,
  onJumpToImage,
  resolveAssetUrl,
  onDownloadAsset,
  className,
}: ImageGalleryCarouselProps) {
  const ctx = useAssetUrlResolver();
  const effectiveDownloadAsset = onDownloadAsset ?? ctx.onDownloadAsset;
  const count = images.length;
  const safeIndex = count === 0 ? 0 : Math.max(0, Math.min(count - 1, activeIndex));
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const filmstripRef = useRef<HTMLDivElement | null>(null);
  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const initializedKeyRef = useRef<string | null>(null);
  const focusThumbOnIndexRef = useRef(false);
  const userScrolledRef = useRef(false);
  const latestIndexRef = useRef(safeIndex);
  useLayoutEffect(() => {
    latestIndexRef.current = safeIndex;
    if (thumbRefs.current.length > count) {
      thumbRefs.current.length = count;
    }
  }, [count, safeIndex]);
  const scrollSaveTimerRef = useRef<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressBackdropClickRef = useRef(false);
  const [dragX, setDragX] = useState(0);
  const [dragStageW, setDragStageW] = useState(560);
  const [isDragging, setIsDragging] = useState(false);

  const stepTo = useCallback(
    (next: number) => {
      if (count === 0) return;
      const clamped = Math.max(0, Math.min(count - 1, next));
      if (clamped !== safeIndex) onActiveIndexChange(clamped);
    },
    [count, onActiveIndexChange, safeIndex],
  );

  // Position filmstrip BEFORE first paint:
  // - On open (or doc switch): restore saved scrollLeft only if it still cleanly displays the
  //   clicked photo; otherwise jump instantaneously (no slide-from-0 animation) to center `safeIndex`.
  // - On subsequent in-gallery navigation: smoothly scroll to center the newly active thumbnail.
  useLayoutEffect(() => {
    const strip = filmstripRef.current;
    const thumb = thumbRefs.current[safeIndex];
    if (!strip || !thumb || count <= 1) return;

    const mountToken = scrollStorageKey ?? '__ephemeral__';
    if (initializedKeyRef.current !== mountToken) {
      initializedKeyRef.current = mountToken;
      userScrolledRef.current = false;
      const saved = readFilmstripScroll(scrollStorageKey);
      const canRestore =
        saved !== null &&
        saved.lastIndex === safeIndex &&
        strip.clientWidth > 0 &&
        isThumbComfortablyVisible(thumb, saved.scrollLeft, strip.clientWidth);
      const targetLeft = canRestore
        ? Math.max(0, Math.min(Math.max(0, strip.scrollWidth - strip.clientWidth), saved!.scrollLeft))
        : computeCenteredScrollLeft(strip, thumb);
      strip.scrollLeft = targetLeft;
      writeFilmstripScroll(scrollStorageKey, { scrollLeft: targetLeft, lastIndex: safeIndex });

      // Re-verify once after parent PieceWindow applies any persisted resized width.
      const prevW = strip.clientWidth;
      const raf = window.requestAnimationFrame(() => {
        if (userScrolledRef.current || !filmstripRef.current || !thumbRefs.current[safeIndex]) return;
        const curStrip = filmstripRef.current;
        const curThumb = thumbRefs.current[safeIndex]!;
        if (curStrip.clientWidth !== prevW) {
          const adjusted = canRestore && isThumbComfortablyVisible(curThumb, saved!.scrollLeft, curStrip.clientWidth)
            ? saved!.scrollLeft
            : computeCenteredScrollLeft(curStrip, curThumb);
          curStrip.scrollLeft = adjusted;
          writeFilmstripScroll(scrollStorageKey, { scrollLeft: adjusted, lastIndex: safeIndex });
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }

    const nextLeft = computeCenteredScrollLeft(strip, thumb);
    if (typeof strip.scrollTo === 'function') {
      strip.scrollTo({ left: nextLeft, behavior: 'smooth' });
    } else {
      strip.scrollLeft = nextLeft;
    }
    writeFilmstripScroll(scrollStorageKey, { scrollLeft: nextLeft, lastIndex: safeIndex });
  }, [count, safeIndex, scrollStorageKey]);

  // Flush final filmstrip scroll position on unmount so reopening restores the exact spot.
  useEffect(() => {
    const strip = filmstripRef.current;
    const mountGen = sessionClearGen;
    return () => {
      if (scrollSaveTimerRef.current !== null) {
        window.clearTimeout(scrollSaveTimerRef.current);
        scrollSaveTimerRef.current = null;
      }
      if (strip && scrollStorageKey && sessionClearGen === mountGen) {
        writeFilmstripScroll(scrollStorageKey, {
          scrollLeft: strip.scrollLeft,
          lastIndex: latestIndexRef.current,
        });
      }
    };
  }, [scrollStorageKey]);

  useEffect(() => {
    if (!focusThumbOnIndexRef.current) return;
    focusThumbOnIndexRef.current = false;
    thumbRefs.current[safeIndex]?.focus({ preventScroll: true });
  }, [safeIndex]);

  // Keyboard navigation while gallery is mounted (← / → / Home / End).
  useEffect(() => {
    if (count === 0) return;
    const isInteractiveVisible = (el: HTMLElement) => {
      if (el.getClientRects().length === 0 || el.closest('[inert]')) return false;
      const cs = window.getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.opacity !== '0' && cs.pointerEvents !== 'none';
    };
    const isOccludedByOverlay = (root: HTMLElement | null): boolean => {
      if (!root) return false;
      const blockers = document.querySelectorAll<HTMLElement>(
        '[data-vault-gate="1"], [data-launcher-palette="1"]',
      );
      for (const b of blockers) {
        if (isInteractiveVisible(b)) return true;
      }
      const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]');
      for (const dlg of dialogs) {
        if (!dlg.contains(root) && isInteractiveVisible(dlg)) return true;
      }
      const myWin = root.closest<HTMLElement>('.qpw-window');
      if (myWin) {
        const myZ = getOverlayNodeTopStackZ(myWin);
        const wins = document.querySelectorAll<HTMLElement>('.qpw-window');
        for (const w of wins) {
          if (w === myWin || !isInteractiveVisible(w)) continue;
          const wZ = getOverlayNodeTopStackZ(w);
          if (
            wZ > myZ ||
            (wZ === myZ &&
              Boolean(myWin.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING))
          ) {
            return true;
          }
        }
      }
      return false;
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        ev.key !== 'ArrowLeft' &&
        ev.key !== 'ArrowRight' &&
        ev.key !== 'Home' &&
        ev.key !== 'End'
      ) {
        return;
      }
      if (isOccludedByOverlay(rootRef.current)) return;
      const isRtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
      const focusThumbIfInStrip = (targetIdx: number) => {
        const clamped = Math.max(0, Math.min(count - 1, targetIdx));
        if (clamped !== safeIndex && filmstripRef.current?.contains(document.activeElement)) {
          focusThumbOnIndexRef.current = true;
        }
        stepTo(clamped);
      };
      if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        focusThumbIfInStrip(safeIndex + (isRtl ? 1 : -1));
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        focusThumbIfInStrip(safeIndex + (isRtl ? -1 : 1));
      } else if (ev.key === 'Home') {
        ev.preventDefault();
        focusThumbIfInStrip(0);
      } else if (ev.key === 'End') {
        ev.preventDefault();
        focusThumbIfInStrip(count - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [count, safeIndex, stepTo]);

  if (count === 0) {
    return (
      <div className={`qe-gallery-empty${className ? ` ${className}` : ''}`}>
        当前笔记暂无图片
      </div>
    );
  }

  const activeItem = images[safeIndex]!;
  // Positive dragProgress = dragging right (pulling prev card forward); negative = dragging left (next forward).
  const dragProgress = isDragging ? Math.max(-1.15, Math.min(1.15, dragX / Math.max(240, dragStageW * 0.58))) : 0;

  const handlePointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0 || count <= 1) return;
    if ((ev.target as HTMLElement | null)?.closest('button')) return;
    ev.preventDefault();
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // ignore synthetic events lacking pointer capture
    }
    const measuredW = stageRef.current?.clientWidth || 560;
    dragRef.current = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      startTime: performance.now(),
      width: measuredW,
      moved: false,
    };
    setDragStageW(measuredW);
    setIsDragging(true);
    setDragX(0);
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== ev.pointerId) return;
    const dx = ev.clientX - drag.startX;
    if (Math.abs(dx) > 4) drag.moved = true;
    // Soft rubber-band resistance at the first and last card boundaries.
    const atStart = safeIndex === 0 && dx > 0;
    const atEnd = safeIndex === count - 1 && dx < 0;
    setDragX(atStart || atEnd ? dx * 0.28 : dx);
  };

  const finishDrag = (ev: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== ev.pointerId) return;
    const isCancel = ev.type === 'pointercancel';
    const dx = ev.clientX - drag.startX;
    const dt = Math.max(16, performance.now() - drag.startTime);
    const vx = dx / dt;
    const threshold = Math.min(110, drag.width * 0.2);
    dragRef.current = null;
    setIsDragging(false);
    setDragX(0);
    if (drag.moved) {
      suppressBackdropClickRef.current = true;
      window.setTimeout(() => {
        suppressBackdropClickRef.current = false;
      }, 0);
    }
    if (isCancel || !drag.moved) return;
    if ((dx < -threshold || (vx < -0.45 && dx < -28)) && safeIndex < count - 1) {
      stepTo(safeIndex + 1);
    } else if ((dx > threshold || (vx > 0.45 && dx > 28)) && safeIndex > 0) {
      stepTo(safeIndex - 1);
    }
  };

  const visibleRadius = 3;

  return (
    <div
      ref={rootRef}
      className={`qe-gallery${className ? ` ${className}` : ''}`}
      role="region"
      aria-roledescription="画廊轮播"
      aria-label="笔记图片画廊"
      data-md-gallery=""
    >
      <div
        ref={stageRef}
        className={`qe-gallery-stage${isDragging ? ' is-dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={(ev) => {
          if (!onBackdropClick || suppressBackdropClickRef.current) return;
          const target = ev.target as HTMLElement | null;
          if (ev.target === ev.currentTarget || target?.classList.contains('qe-gallery-deck')) {
            onBackdropClick();
          }
        }}
      >
        <div className="qe-gallery-deck">
          {images.map((item, idx) => {
            const rel = idx - safeIndex;
            if (Math.abs(rel) > visibleRadius + (isDragging ? 1 : 0)) return null;

            const d = rel + dragProgress;
            const absD = Math.abs(d);
            const isFront = idx === safeIndex;

            let tx = 0;
            let ty = 0;
            let rot = 0;
            let scale = 1;
            let opacity = 1;
            let zIndex = 30 - Math.round(absD * 4);

            if (isFront && isDragging) {
              // Active card tilts and swings away like a physical card deck (Swiper Cards feel).
              tx = dragProgress * 62;
              ty = Math.min(12, Math.abs(dragProgress) * 10);
              rot = Math.max(-13, Math.min(13, dragProgress * 12.5));
              scale = Math.max(0.87, 1 - Math.min(0.13, Math.abs(dragProgress) * 0.12));
              zIndex = Math.abs(dragProgress) > 0.55 ? 24 : 40;
            } else {
              const sign = d === 0 ? 0 : d > 0 ? 1 : -1;
              const clampedAbs = Math.min(3.4, absD);
              tx = sign * (clampedAbs <= 1 ? clampedAbs * 7.6 : 7.6 + (clampedAbs - 1) * 5.0);
              ty = 0;
              rot = sign * (clampedAbs <= 1 ? clampedAbs * 2.6 : 2.6 + (clampedAbs - 1) * 1.8);
              scale = Math.max(0.72, 1 - clampedAbs * 0.095);
              opacity = Math.max(0, 1 - Math.max(0, clampedAbs - 0.6) * 0.22);
              if (clampedAbs > 3.1) opacity = 0;
              if (rel === 0) zIndex = 40;
            }

            const cardStyle: React.CSSProperties = {
              transform: `translate3d(${tx.toFixed(2)}%, ${ty.toFixed(2)}%, 0) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(4)})`,
              opacity: Number(opacity.toFixed(3)),
              zIndex,
            };

            return (
              <div
                key={item.key}
                className={`qe-gallery-card${isFront ? ' is-active' : ''}`}
                data-gallery-card-index={idx}
                aria-hidden={!isFront}
                style={cardStyle}
                onClick={(ev) => {
                  if (!isFront && !dragRef.current?.moved) {
                    ev.stopPropagation();
                    stepTo(idx);
                  }
                }}
              >
                {(() => {
                  const meta = imageMediaMeta?.[item.src];
                  const prog = buildProgressiveImageUrls(item.src, meta, 2400);
                  // Gallery stage always defaults to the lossless-optimized full-res master (not raw upload).
                  return (
                    <ResolvedGalleryImg
                      src={item.src}
                      fallbackSrc={prog.losslessSrc}
                      alt={item.alt || deriveLabel(item, idx)}
                      loading="eager"
                      overrideResolver={resolveAssetUrl}
                    />
                  );
                })()}
              </div>
            );
          })}
        </div>

        {count > 1 && (
          <>
            <button
              type="button"
              className="qe-gallery-nav is-prev"
              data-gallery-prev=""
              disabled={safeIndex === 0}
              aria-label="上一张"
              title="上一张 (←)"
              onClick={() => stepTo(safeIndex - 1)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 3.2 5.2 8l4.8 4.8" />
              </svg>
            </button>
            <button
              type="button"
              className="qe-gallery-nav is-next"
              data-gallery-next=""
              disabled={safeIndex === count - 1}
              aria-label="下一张"
              title="下一张 (→)"
              onClick={() => stepTo(safeIndex + 1)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m6 3.2 4.8 4.8L6 12.8" />
              </svg>
            </button>
          </>
        )}
      </div>

      <div className="qe-gallery-meta">
        <div className="qe-gallery-meta-left">
          <span className="qe-gallery-counter" data-gallery-counter="">
            {safeIndex + 1} / {count}
          </span>
          <span className="qe-gallery-caption" title={deriveLabel(activeItem, safeIndex)}>
            {deriveLabel(activeItem, safeIndex)}
          </span>
        </div>
        <div className="qe-gallery-actions">
          {activeItem.src.startsWith('/api/uploads/files/') && (
            <a
              className="qe-gallery-jump-btn"
              data-gallery-download-original=""
              href={buildProgressiveImageUrls(activeItem.src, imageMediaMeta?.[activeItem.src], 2400).downloadOriginalSrc}
              download={deriveLabel(activeItem, safeIndex)}
              title="下载未压缩原始文件"
              onClick={(ev) => {
                if (effectiveDownloadAsset) {
                  ev.preventDefault();
                  void effectiveDownloadAsset(activeItem.src, deriveLabel(activeItem, safeIndex));
                }
              }}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 2.5v7.5m0 0-3-3m3 3 3-3" />
                <path d="M3 12.5h10" />
              </svg>
              <span>下载原图</span>
            </a>
          )}
          {onJumpToImage && (
            <button
              type="button"
              className="qe-gallery-jump-btn"
              data-gallery-jump=""
              onClick={() => onJumpToImage(activeItem)}
              title="定位到正文中的这张图片"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="8" cy="8" r="5" />
                <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
              </svg>
              <span>定位</span>
            </button>
          )}
        </div>
      </div>

      {count > 1 && (
        <div
          ref={filmstripRef}
          className="qe-gallery-filmstrip"
          data-gallery-filmstrip=""
          role="group"
          aria-label="图片缩略图"
          onScroll={(ev) => {
            userScrolledRef.current = true;
            const left = ev.currentTarget.scrollLeft;
            if (!scrollStorageKey) return;
            if (scrollSaveTimerRef.current !== null) {
              window.clearTimeout(scrollSaveTimerRef.current);
            }
            scrollSaveTimerRef.current = window.setTimeout(() => {
              scrollSaveTimerRef.current = null;
              writeFilmstripScroll(scrollStorageKey, {
                scrollLeft: left,
                lastIndex: latestIndexRef.current,
              });
            }, 90);
          }}
        >
          {images.map((item, idx) => {
            const active = idx === safeIndex;
            return (
              <button
                key={item.key}
                ref={(el) => {
                  thumbRefs.current[idx] = el;
                }}
                type="button"
                tabIndex={active ? 0 : -1}
                aria-pressed={active}
                aria-label={`切换到第 ${idx + 1} 张：${deriveLabel(item, idx)}`}
                data-gallery-thumb-index={idx}
                className={`qe-gallery-thumb${active ? ' is-active' : ''}`}
                onClick={() => stepTo(idx)}
              >
                <ResolvedGalleryImg
                  src={item.src}
                  fallbackSrc={buildProgressiveImageUrls(item.src, imageMediaMeta?.[item.src], 800).thumbSrc}
                  alt=""
                  loading="lazy"
                  overrideResolver={resolveAssetUrl}
                />
                <span className="qe-gallery-thumb-idx">{idx + 1}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
