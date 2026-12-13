import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';

export type VirtualListScrollAlign = 'auto' | 'start' | 'center' | 'end';

export interface VirtualRange {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly totalHeight: number;
}

export interface VirtualLayoutMetrics {
  readonly count: number;
  readonly totalHeight: number;
  readonly getOffset: (index: number) => number;
  readonly getSize: (index: number) => number;
}

/**
 * Resolve visible `[startIndex, endIndex)` for uniform fixed-height lists in O(1).
 */
export function resolveFixedVirtualRange(
  count: number,
  itemSize: number,
  gap: number,
  scrollOffset: number,
  viewportHeight: number,
  overscan: number,
): VirtualRange {
  if (count <= 0) {
    return { startIndex: 0, endIndex: 0, totalHeight: 0 };
  }
  const safeItemSize = Math.max(1, itemSize);
  const safeGap = Math.max(0, gap);
  const stride = safeItemSize + safeGap;
  const totalHeight = count * stride - safeGap;
  const clampedScroll = Math.max(0, scrollOffset);
  const safeViewport = Math.max(1, viewportHeight);
  const safeOverscan = Math.max(0, overscan);

  const rawStart = Math.floor(clampedScroll / stride);
  const rawEnd = Math.ceil((clampedScroll + safeViewport) / stride);

  return {
    startIndex: Math.max(0, Math.min(count, rawStart - safeOverscan)),
    endIndex: Math.max(0, Math.min(count, rawEnd + safeOverscan)),
    totalHeight,
  };
}

/**
 * Binary search the first item whose bottom edge (`offsets[i] + sizes[i]`) exceeds `targetOffset`.
 */
function findFirstVisibleIndex(
  offsets: Float64Array,
  sizes: Float64Array,
  count: number,
  targetOffset: number,
): number {
  let low = 0;
  let high = count - 1;
  let result = count;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    const itemBottom = (offsets[mid] ?? 0) + (sizes[mid] ?? 0);
    if (itemBottom > targetOffset) {
      result = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return result;
}

/**
 * Binary search the exclusive end index for the first item whose top offset >= `viewportBottom`.
 */
function findEndVisibleIndex(
  offsets: Float64Array,
  count: number,
  viewportBottom: number,
): number {
  let low = 0;
  let high = count - 1;
  let result = count;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    if ((offsets[mid] ?? 0) >= viewportBottom) {
      result = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return result;
}

/**
 * Resolve visible `[startIndex, endIndex)` for variable-height lists via O(log N) binary search.
 */
export function resolveVariableVirtualRange(
  offsets: Float64Array,
  sizes: Float64Array,
  count: number,
  totalHeight: number,
  scrollOffset: number,
  viewportHeight: number,
  overscan: number,
): VirtualRange {
  if (count <= 0) {
    return { startIndex: 0, endIndex: 0, totalHeight: 0 };
  }
  const clampedScroll = Math.max(0, scrollOffset);
  const safeViewport = Math.max(1, viewportHeight);
  const safeOverscan = Math.max(0, overscan);

  const rawStart = findFirstVisibleIndex(offsets, sizes, count, clampedScroll);
  const rawEnd = findEndVisibleIndex(
    offsets,
    count,
    clampedScroll + safeViewport,
  );

  return {
    startIndex: Math.max(0, Math.min(count, rawStart - safeOverscan)),
    endIndex: Math.max(0, Math.min(count, rawEnd + safeOverscan)),
    totalHeight,
  };
}

/**
 * Compute target container `scrollTop` to bring an item into view under the requested alignment.
 */
export function computeScrollOffsetForIndex(params: {
  itemOffset: number;
  itemSize: number;
  baseOffset: number;
  currentScrollTop: number;
  viewportHeight: number;
  totalScrollableHeight: number;
  align: VirtualListScrollAlign;
}): number {
  const {
    itemOffset,
    itemSize,
    baseOffset,
    currentScrollTop,
    viewportHeight,
    totalScrollableHeight,
    align,
  } = params;
  const absoluteTop = baseOffset + itemOffset;
  const absoluteBottom = absoluteTop + itemSize;
  const maxScrollTop = Math.max(0, totalScrollableHeight - viewportHeight);

  let target = currentScrollTop;
  if (align === 'start') {
    target = absoluteTop;
  } else if (align === 'end') {
    target = absoluteBottom - viewportHeight;
  } else if (align === 'center') {
    target = absoluteTop - (viewportHeight - itemSize) / 2;
  } else {
    // 'auto': minimal movement only if the row sits outside [currentScrollTop, currentScrollTop + viewportHeight].
    if (absoluteTop < currentScrollTop) {
      target = absoluteTop;
    } else if (absoluteBottom > currentScrollTop + viewportHeight) {
      target = absoluteBottom - viewportHeight;
    }
  }

  return Math.max(0, Math.min(maxScrollTop, Math.round(target)));
}

/**
 * Normalize sticky indices into a strictly ascending, unique, in-bounds array.
 */
export function normalizeStickyIndices(
  stickyIndices: readonly number[] | undefined,
  count: number,
): number[] {
  if (!stickyIndices || stickyIndices.length === 0 || count <= 0) {
    return [];
  }
  const seen = new Set<number>();
  const valid: number[] = [];
  for (let i = 0; i < stickyIndices.length; i += 1) {
    const raw = stickyIndices[i];
    if (
      typeof raw === 'number' &&
      Number.isInteger(raw) &&
      raw >= 0 &&
      raw < count &&
      !seen.has(raw)
    ) {
      seen.add(raw);
      valid.push(raw);
    }
  }
  valid.sort((a, b) => a - b);
  return valid;
}

export interface UseVirtualWindowOptions {
  count: number;
  itemSize: number | ((index: number) => number);
  gap?: number;
  overscan?: number;
  initialViewportHeight?: number;
  measureItems?: boolean;
  scrollElementRef: RefObject<HTMLDivElement | null>;
  spacerElementRef: RefObject<HTMLDivElement | null>;
}

export interface UseVirtualWindowResult {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly totalHeight: number;
  readonly viewportHeight: number;
  readonly scrollTop: number;
  readonly getItemOffset: (index: number) => number;
  readonly getItemSize: (index: number) => number;
  readonly handleScroll: (nextScrollTop: number) => void;
  readonly scrollToIndex: (
    index: number,
    options?: { align?: VirtualListScrollAlign; behavior?: ScrollBehavior },
  ) => void;
  readonly scrollToOffset: (offset: number, behavior?: ScrollBehavior) => void;
  readonly measureRowRef: (
    index: number,
  ) => (node: HTMLDivElement | null) => void;
}

export function useVirtualWindow({
  count,
  itemSize,
  gap = 0,
  overscan = 5,
  initialViewportHeight = 360,
  measureItems = false,
  scrollElementRef,
  spacerElementRef,
}: UseVirtualWindowOptions): UseVirtualWindowResult {
  const safeGap = Math.max(0, gap);
  const safeOverscan = Math.max(0, overscan);
  const isVariableMode = measureItems || typeof itemSize === 'function';

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(initialViewportHeight);
  const [spacerOffsetTop, setSpacerOffsetTop] = useState(0);
  const [measuredSizes, setMeasuredSizes] = useState<
    ReadonlyMap<number, number>
  >(() => new Map());

  const observedNodesRef = useRef<Map<Element, number>>(new Map());
  const nodeByIndexRef = useRef<Map<number, Element>>(new Map());
  const rowObserverRef = useRef<ResizeObserver | null>(null);
  const hasItems = count > 0;

  // Observe scroll container viewport height and optional header offset above spacer.
  useEffect(() => {
    const scrollEl = scrollElementRef.current;
    const spacerEl = spacerElementRef.current;
    if (!scrollEl) {
      return undefined;
    }

    const syncGeometry = () => {
      const nextHeight = scrollEl.clientHeight;
      if (nextHeight > 0) {
        setViewportHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      }
      if (spacerEl) {
        const nextOffsetTop = spacerEl.offsetTop;
        setSpacerOffsetTop((prev) =>
          prev === nextOffsetTop ? prev : nextOffsetTop,
        );
      }
    };

    syncGeometry();

    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === scrollEl) {
          const measured = entry.contentRect.height;
          if (measured > 0) {
            setViewportHeight((prev) => (prev === measured ? prev : measured));
          }
        }
      }
      if (spacerEl) {
        const nextOffsetTop = spacerEl.offsetTop;
        setSpacerOffsetTop((prev) =>
          prev === nextOffsetTop ? prev : nextOffsetTop,
        );
      }
    });
    observer.observe(scrollEl);
    if (spacerEl) {
      observer.observe(spacerEl);
    }
    return () => {
      observer.disconnect();
    };
  }, [scrollElementRef, spacerElementRef, hasItems]);

  // Shared single ResizeObserver for dynamic multi-line row height measurement.
  useEffect(() => {
    if (!measureItems || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const updates: Array<[number, number]> = [];
      for (const entry of entries) {
        const index = observedNodesRef.current.get(entry.target);
        if (index === undefined) {
          continue;
        }
        const rectHeight = entry.target.getBoundingClientRect().height;
        const measured = Math.round(
          rectHeight > 0 ? rectHeight : entry.contentRect.height,
        );
        if (measured > 0) {
          updates.push([index, measured]);
        }
      }
      if (updates.length > 0) {
        setMeasuredSizes((prev) => {
          let next: Map<number, number> | null = null;
          for (const [index, height] of updates) {
            if (prev.get(index) !== height) {
              if (!next) {
                next = new Map(prev);
              }
              next.set(index, height);
            }
          }
          return next ?? prev;
        });
      }
    });
    rowObserverRef.current = observer;
    for (const node of observedNodesRef.current.keys()) {
      observer.observe(node);
    }
    return () => {
      observer.disconnect();
      if (rowObserverRef.current === observer) {
        rowObserverRef.current = null;
      }
    };
  }, [measureItems]);

  const measureRowRef = useCallback(
    (index: number) => (node: HTMLDivElement | null) => {
      if (!measureItems) {
        return;
      }
      const observer = rowObserverRef.current;
      const prevNode = nodeByIndexRef.current.get(index);
      if (prevNode && prevNode !== node) {
        observer?.unobserve(prevNode);
        observedNodesRef.current.delete(prevNode);
        nodeByIndexRef.current.delete(index);
      }
      if (!node) {
        return;
      }
      nodeByIndexRef.current.set(index, node);
      observedNodesRef.current.set(node, index);
      observer?.observe(node);
      const measured = Math.round(node.getBoundingClientRect().height);
      if (measured > 0) {
        setMeasuredSizes((prev) => {
          if (prev.get(index) === measured) {
            return prev;
          }
          const next = new Map(prev);
          next.set(index, measured);
          return next;
        });
      }
    },
    [measureItems],
  );

  // Variable layout prefix sums (only allocated in variable/measured mode).
  const variableMetrics = useMemo(() => {
    if (!isVariableMode || count <= 0) {
      return null;
    }
    const offsets = new Float64Array(count);
    const sizes = new Float64Array(count);
    let cursor = 0;

    for (let i = 0; i < count; i += 1) {
      const measured = measureItems ? measuredSizes.get(i) : undefined;
      const estimated = typeof itemSize === 'function' ? itemSize(i) : itemSize;
      const size = Math.max(1, measured ?? estimated);
      offsets[i] = cursor;
      sizes[i] = size;
      cursor += size + (i < count - 1 ? safeGap : 0);
    }

    return {
      offsets,
      sizes,
      totalHeight: cursor,
    };
  }, [isVariableMode, count, itemSize, safeGap, measureItems, measuredSizes]);

  const fixedItemSize =
    typeof itemSize === 'number' ? Math.max(1, itemSize) : 1;
  const fixedStride = fixedItemSize + safeGap;
  const effectiveScrollOffset = Math.max(0, scrollTop - spacerOffsetTop);

  const range = useMemo<VirtualRange>(() => {
    if (variableMetrics) {
      return resolveVariableVirtualRange(
        variableMetrics.offsets,
        variableMetrics.sizes,
        count,
        variableMetrics.totalHeight,
        effectiveScrollOffset,
        viewportHeight,
        safeOverscan,
      );
    }
    return resolveFixedVirtualRange(
      count,
      fixedItemSize,
      safeGap,
      effectiveScrollOffset,
      viewportHeight,
      safeOverscan,
    );
  }, [
    variableMetrics,
    count,
    fixedItemSize,
    safeGap,
    effectiveScrollOffset,
    viewportHeight,
    safeOverscan,
  ]);

  const getItemOffset = useCallback(
    (index: number): number => {
      if (index <= 0 || count <= 0) {
        return 0;
      }
      const clamped = Math.min(index, count - 1);
      if (variableMetrics) {
        return variableMetrics.offsets[clamped] ?? 0;
      }
      return clamped * fixedStride;
    },
    [count, variableMetrics, fixedStride],
  );

  const getItemSize = useCallback(
    (index: number): number => {
      if (count <= 0) {
        return fixedItemSize;
      }
      const clamped = Math.max(0, Math.min(index, count - 1));
      if (variableMetrics) {
        return variableMetrics.sizes[clamped] ?? fixedItemSize;
      }
      return fixedItemSize;
    },
    [count, variableMetrics, fixedItemSize],
  );

  const handleScroll = useCallback(
    (nextScrollTop: number) => {
      const spacerEl = spacerElementRef.current;
      if (spacerEl) {
        const nextOffsetTop = spacerEl.offsetTop;
        setSpacerOffsetTop((prev) =>
          prev === nextOffsetTop ? prev : nextOffsetTop,
        );
      }
      setScrollTop((prev) => (prev === nextScrollTop ? prev : nextScrollTop));
    },
    [spacerElementRef],
  );

  const scrollToOffset = useCallback(
    (offset: number, behavior: ScrollBehavior = 'auto') => {
      const scrollEl = scrollElementRef.current;
      const clamped = Math.max(0, offset);
      if (scrollEl) {
        if (behavior === 'smooth' && typeof scrollEl.scrollTo === 'function') {
          scrollEl.scrollTo({ top: clamped, behavior });
        } else {
          scrollEl.scrollTop = clamped;
        }
      }
      setScrollTop((prev) => (prev === clamped ? prev : clamped));
    },
    [scrollElementRef],
  );

  const scrollToIndex = useCallback(
    (
      index: number,
      options?: { align?: VirtualListScrollAlign; behavior?: ScrollBehavior },
    ) => {
      if (count <= 0) {
        return;
      }
      const clampedIndex = Math.max(0, Math.min(count - 1, index));
      const scrollEl = scrollElementRef.current;
      const spacerEl = spacerElementRef.current;
      const baseOffset = spacerEl ? spacerEl.offsetTop : spacerOffsetTop;
      const liveViewport =
        scrollEl && scrollEl.clientHeight > 0
          ? scrollEl.clientHeight
          : viewportHeight;
      const liveScrollTop = scrollEl ? scrollEl.scrollTop : scrollTop;
      const totalScrollableHeight = Math.max(
        scrollEl?.scrollHeight ?? 0,
        baseOffset + range.totalHeight,
      );

      const nextScrollTop = computeScrollOffsetForIndex({
        itemOffset: getItemOffset(clampedIndex),
        itemSize: getItemSize(clampedIndex),
        baseOffset,
        currentScrollTop: liveScrollTop,
        viewportHeight: liveViewport,
        totalScrollableHeight,
        align: options?.align ?? 'auto',
      });

      scrollToOffset(nextScrollTop, options?.behavior ?? 'auto');
    },
    [
      count,
      scrollElementRef,
      spacerElementRef,
      spacerOffsetTop,
      viewportHeight,
      scrollTop,
      range.totalHeight,
      getItemOffset,
      getItemSize,
      scrollToOffset,
    ],
  );

  return {
    startIndex: range.startIndex,
    endIndex: range.endIndex,
    totalHeight: range.totalHeight,
    viewportHeight,
    scrollTop,
    getItemOffset,
    getItemSize,
    handleScroll,
    scrollToIndex,
    scrollToOffset,
    measureRowRef,
  };
}
