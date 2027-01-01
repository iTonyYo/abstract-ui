import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { extractNoteOutline } from './NoteInspector.tsx';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface ScrollRailProps {
  scrollContainerRef: RefObject<HTMLElement | null>;
  markdown?: string;
  docKey?: string | null;
  hidden?: boolean;
  /** Minimum scrollHeight / clientHeight ratio required to reveal the rail (default 1.5). */
  overflowRatio?: number;
  /** Called right before user starts scrubbing or clicking the rail (e.g. pause auto-scroll). */
  onScrubStart?: () => void;
  /** Show frosted percentage + heading preview bubble while hovering/dragging (default false). */
  showPreview?: boolean;
  /** Optional SSR-supplied initial state to guarantee zero refresh flicker/jump. */
  initialOverflowing?: boolean;
  initialProgress?: number;
  initialViewportRatio?: number;
  /** Receives measured geometry snapshots so hosts can persist exact SSR cookies. */
  onMeasureSnapshot?: (snap: { overflowing: boolean; progress: number; viewportRatio: number }) => void;
}

interface RailTick {
  key: string;
  ratio: number;
  level: number;
  text: string;
}

const MIN_OVERFLOW_PX = 120;
const MAX_TICKS = 40;
const MIN_THUMB_PX = 24;
const MAX_THUMB_PX = 72;

export function observeScrollContainerGeometry(
  el: HTMLElement,
  measure: () => void,
  onLayoutMutation?: () => void,
): () => void {
  let rafId: number | null = null;
  const scheduleMeasure = () => {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      measure();
    });
  };
  measure();
  el.addEventListener('scroll', scheduleMeasure, { passive: true });
  el.addEventListener('qipao:scroll-sync', measure);
  let ro: ResizeObserver | null = null;
  let observedChild: Element | null = el.firstElementChild;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => {
      scheduleMeasure();
      onLayoutMutation?.();
    });
    ro.observe(el);
    if (observedChild) ro.observe(observedChild);
  }
  let mo: MutationObserver | null = null;
  if (typeof MutationObserver !== 'undefined') {
    mo = new MutationObserver(() => {
      const nextChild = el.firstElementChild;
      if (ro && nextChild !== observedChild) {
        if (observedChild) ro.unobserve(observedChild);
        observedChild = nextChild;
        if (observedChild) ro.observe(observedChild);
      }
      scheduleMeasure();
      onLayoutMutation?.();
    });
    mo.observe(el, { childList: true });
  }
  window.addEventListener('resize', scheduleMeasure, { passive: true });
  return () => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    el.removeEventListener('scroll', scheduleMeasure);
    el.removeEventListener('qipao:scroll-sync', measure);
    mo?.disconnect();
    ro?.disconnect();
    window.removeEventListener('resize', scheduleMeasure);
  };
}

/**
 * Fixed-height (~300px) proportional vertical scrubber rail mapped across the entire document.
 * Renders subtle heading notch ticks, shows a frosted preview HUD on hover/drag,
 * and supports smooth click-to-jump plus 1:1 pointer-capture scrubbing.
 */
export const ScrollRail = memo(function ScrollRail({
  scrollContainerRef,
  markdown,
  docKey,
  hidden = false,
  overflowRatio = 1.5,
  onScrubStart,
  showPreview = false,
  initialOverflowing = false,
  initialProgress = 0,
  initialViewportRatio = 0.25,
  onMeasureSnapshot,
}: ScrollRailProps) {
  const clampedInitProgress = Math.max(0, Math.min(1, Number.isFinite(initialProgress) ? initialProgress : 0));
  const clampedInitVr = Math.max(0.02, Math.min(1, Number.isFinite(initialViewportRatio) ? initialViewportRatio : 0.25));
  const [isOverflowing, setIsOverflowing] = useState(initialOverflowing);
  const [progress, setProgress] = useState(clampedInitProgress);
  const [viewportRatio, setViewportRatio] = useState(clampedInitVr);
  const [trackHeight, setTrackHeight] = useState(300);
  const [dragging, setDragging] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{ ratio: number; y: number } | null>(null);
  const [ticks, setTicks] = useState<RailTick[]>([]);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const grabOffsetRef = useRef<number | null>(null);
  const onScrubStartRef = useRef(onScrubStart);
  const onMeasureSnapshotRef = useRef(onMeasureSnapshot);
  useLayoutEffect(() => {
    onScrubStartRef.current = onScrubStart;
    onMeasureSnapshotRef.current = onMeasureSnapshot;
  }, [onScrubStart, onMeasureSnapshot]);
  const lastSnapKeyRef = useRef('');

  // Throttle outline extraction during rapid typing to avoid 60Hz regex scans & forced reflows.
  const [debouncedMarkdown, setDebouncedMarkdown] = useState(markdown);
  useEffect(() => {
    if (!showPreview) return;
    if (markdown === debouncedMarkdown) return;
    const t = window.setTimeout(() => setDebouncedMarkdown(markdown), 260);
    return () => window.clearTimeout(t);
  }, [debouncedMarkdown, markdown, showPreview]);

  const outlineHeadings = useMemo(() => {
    if (!showPreview || !debouncedMarkdown) return [];
    return extractNoteOutline(debouncedMarkdown)
      .filter((h) => h.level <= 3)
      .slice(0, MAX_TICKS);
  }, [showPreview, debouncedMarkdown]);

  const outlineHeadingsRef = useRef(outlineHeadings);
  useIsomorphicLayoutEffect(() => {
    outlineHeadingsRef.current = outlineHeadings;
  }, [outlineHeadings]);

  const measureTicks = useCallback(() => {
    const el = scrollContainerRef.current;
    const headings = outlineHeadingsRef.current;
    if (!el || hidden || headings.length === 0) {
      setTicks((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const total = Math.max(1, el.scrollHeight);
    const elRect = el.getBoundingClientRect();
    const next: RailTick[] = [];
    for (const h of headings) {
      const node = el.querySelector<HTMLElement>(`[data-block-index="${h.blockIndex}"]`);
      if (!node) continue;
      const top = node.getBoundingClientRect().top - elRect.top + el.scrollTop;
      const ratio = Math.max(0, Math.min(1, top / total));
      next.push({
        key: `${h.blockIndex}-${h.text}`,
        ratio,
        level: h.level,
        text: h.text,
      });
    }
    setTicks(next);
  }, [scrollContainerRef, hidden]);

  const measure = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || hidden) {
      setIsOverflowing(false);
      return;
    }
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const over =
      el.clientHeight > 0 &&
      maxScroll >= MIN_OVERFLOW_PX &&
      el.scrollHeight > el.clientHeight * overflowRatio;
    setIsOverflowing(over);
    if (!over) {
      if (lastSnapKeyRef.current !== '0') {
        lastSnapKeyRef.current = '0';
        onMeasureSnapshotRef.current?.({ overflowing: false, progress: 0, viewportRatio: 1 });
      }
      return;
    }
    const nextVr = Math.max(0.02, Math.min(1, el.clientHeight / Math.max(1, el.scrollHeight)));
    const nextProgress = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    setViewportRatio(nextVr);
    setProgress(nextProgress);
    const snapKey = `1:${Math.round(nextProgress * 1000)}:${Math.round(nextVr * 1000)}`;
    if (snapKey !== lastSnapKeyRef.current) {
      lastSnapKeyRef.current = snapKey;
      onMeasureSnapshotRef.current?.({ overflowing: true, progress: nextProgress, viewportRatio: nextVr });
    }
    if (trackRef.current) {
      const h = trackRef.current.getBoundingClientRect().height;
      if (h > 0) setTrackHeight(h);
    }
  }, [scrollContainerRef, hidden, overflowRatio]);

  // Use `useEffect` so sibling scrollContainerRef targets declared after <ScrollRail>
  // are guaranteed attached before subscribing in React 18/19.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let tickTimer: number | null = null;
    const scheduleTicks = () => {
      if (!showPreview) return;
      if (tickTimer !== null) window.clearTimeout(tickTimer);
      tickTimer = window.setTimeout(() => {
        tickTimer = null;
        measureTicks();
      }, 120);
    };
    scheduleTicks();
    const detach = observeScrollContainerGeometry(el, measure, scheduleTicks);
    return () => {
      if (tickTimer !== null) window.clearTimeout(tickTimer);
      detach();
    };
  }, [scrollContainerRef, docKey, hidden, measure, measureTicks, showPreview]);

  useEffect(() => {
    if (!showPreview) return;
    const t = window.setTimeout(measureTicks, 80);
    return () => window.clearTimeout(t);
  }, [measureTicks, outlineHeadings, showPreview]);

  useIsomorphicLayoutEffect(() => {
    if (!isOverflowing) return;
    if (trackRef.current) {
      const h = trackRef.current.getBoundingClientRect().height;
      if (h > 0) setTrackHeight(h);
    }
    if (showPreview) measureTicks();
  }, [isOverflowing, measureTicks, showPreview]);

  const thumbHeight = Math.round(
    Math.max(MIN_THUMB_PX, Math.min(MAX_THUMB_PX, trackHeight * viewportRatio)),
  );
  const travel = Math.max(1, trackHeight - thumbHeight);
  const thumbTop = Math.round(progress * travel);

  const clientYToRatio = useCallback(
    (clientY: number, grabOffset: number | null): number => {
      const track = trackRef.current;
      if (!track) return progress;
      const rect = track.getBoundingClientRect();
      const h = rect.height > 0 ? rect.height : trackHeight;
      const maxTravel = Math.max(1, h - thumbHeight);
      const offset = grabOffset ?? thumbHeight / 2;
      const desiredTop = clientY - rect.top - offset;
      return Math.max(0, Math.min(1, desiredTop / maxTravel));
    },
    [progress, trackHeight, thumbHeight],
  );

  const applyScrollRatio = useCallback(
    (ratio: number, behavior: ScrollBehavior) => {
      const el = scrollContainerRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (maxScroll <= 0) return;
      const nextTop = Math.round(maxScroll * Math.max(0, Math.min(1, ratio)));
      if (behavior === 'smooth') {
        el.scrollTo({ top: nextTop, behavior: 'smooth' });
      } else {
        el.scrollTop = nextTop;
      }
      setProgress(Math.max(0, Math.min(1, nextTop / maxScroll)));
    },
    [scrollContainerRef],
  );

  const onPointerDown = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0) return;
    const track = trackRef.current;
    if (!track) return;
    ev.preventDefault();
    onScrubStartRef.current?.();
    const rect = track.getBoundingClientRect();
    const relY = ev.clientY - rect.top;
    const hitThumb = relY >= thumbTop && relY <= thumbTop + thumbHeight;
    grabOffsetRef.current = hitThumb ? relY - thumbTop : thumbHeight / 2;
    draggingRef.current = true;
    setDragging(true);
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // ignore synthetic pointer events in tests
    }
    const ratio = clientYToRatio(ev.clientY, grabOffsetRef.current);
    applyScrollRatio(ratio, hitThumb ? 'auto' : 'smooth');
    setHoverInfo({ ratio, y: Math.max(10, Math.min(trackHeight - 10, relY)) });
  };

  const onPointerMove = (ev: ReactPointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const relY = ev.clientY - rect.top;
    if (draggingRef.current) {
      const ratio = clientYToRatio(ev.clientY, grabOffsetRef.current);
      applyScrollRatio(ratio, 'auto');
      setHoverInfo({
        ratio,
        y: Math.max(10, Math.min((rect.height || trackHeight) - 10, relY)),
      });
      return;
    }
    const hoverRatio = clientYToRatio(ev.clientY, thumbHeight / 2);
    setHoverInfo({
      ratio: hoverRatio,
      y: Math.max(10, Math.min((rect.height || trackHeight) - 10, relY)),
    });
  };

  const endDrag = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    grabOffsetRef.current = null;
    setDragging(false);
    try {
      if (ev.currentTarget.hasPointerCapture(ev.pointerId)) {
        ev.currentTarget.releasePointerCapture(ev.pointerId);
      }
    } catch {
      // ignore synthetic pointer events
    }
  };

  const onKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) {
      return;
    }
    const el = scrollContainerRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (maxScroll <= 0) return;
    if (ev.key === 'Home') {
      ev.preventDefault();
      onScrubStartRef.current?.();
      applyScrollRatio(0, 'smooth');
    } else if (ev.key === 'End') {
      ev.preventDefault();
      onScrubStartRef.current?.();
      applyScrollRatio(1, 'smooth');
    } else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      onScrubStartRef.current?.();
      const delta = (ev.key === 'ArrowDown' ? 1 : -1) * 0.05;
      applyScrollRatio(progress + delta, 'auto');
    } else if (ev.key === 'PageUp' || ev.key === 'PageDown') {
      ev.preventDefault();
      onScrubStartRef.current?.();
      const delta = ((ev.key === 'PageDown' ? 1 : -1) * el.clientHeight * 0.85) / maxScroll;
      applyScrollRatio(progress + delta, 'smooth');
    }
  };

  const previewHeading = useMemo(() => {
    if (!hoverInfo || ticks.length === 0) return null;
    const targetRatio = dragging ? progress : hoverInfo.ratio;
    let best: RailTick | null = null;
    for (const t of ticks) {
      if (t.ratio <= targetRatio + 0.02) best = t;
      else break;
    }
    return best?.text ?? ticks[0]?.text ?? null;
  }, [dragging, hoverInfo, progress, ticks]);

  if (hidden || !isOverflowing) return null;

  const pct = Math.round(progress * 100);
  const previewPct = hoverInfo ? Math.round((dragging ? progress : hoverInfo.ratio) * 100) : pct;

  return (
    <div
      className={`qe-scroll-rail${dragging ? ' is-dragging' : ''}`}
      data-scroll-rail=""
      role="scrollbar"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="文档快速滚动条"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={() => {
        if (!draggingRef.current) setHoverInfo(null);
      }}
      onKeyDown={onKeyDown}
    >
      <div ref={trackRef} className="qe-scroll-rail-track">
        <span
          className="qe-scroll-rail-thumb"
          style={{ height: `${thumbHeight}px`, transform: `translateY(${thumbTop}px)` }}
          aria-hidden="true"
        />
      </div>

      {showPreview && hoverInfo && (
        <div
          className="qe-scroll-rail-hud"
          style={{ top: `${Math.round(hoverInfo.y)}px` }}
          aria-hidden="true"
        >
          <span className="qe-scroll-rail-pct">{previewPct}%</span>
          {previewHeading && <span className="qe-scroll-rail-title">{previewHeading}</span>}
        </div>
      )}
    </div>
  );
});
