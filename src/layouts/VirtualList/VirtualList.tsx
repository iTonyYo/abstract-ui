import {
  useImperativeHandle,
  useMemo,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type Key,
  type ReactNode,
  type Ref,
  type UIEvent,
} from 'react';

import {
  normalizeStickyIndices,
  useVirtualWindow,
  type VirtualListScrollAlign,
} from './useVirtualWindow';

export interface VirtualListHandle {
  /** Scroll the container so `index` becomes visible under the requested alignment */
  scrollToIndex: (
    index: number,
    options?: { align?: VirtualListScrollAlign; behavior?: ScrollBehavior },
  ) => void;
  /** Scroll the container to a specific vertical pixel offset */
  scrollToOffset: (offset: number, behavior?: ScrollBehavior) => void;
  /** Direct access to the underlying scrollable DOM element */
  getScrollElement: () => HTMLDivElement | null;
}

export interface VirtualListItemRenderArgs {
  readonly index: number;
  readonly offset: number;
  readonly size: number;
  readonly isSticky: boolean;
}

export interface VirtualListProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'children'
> {
  /** Total number of virtualized items */
  count: number;
  /** Fixed row height (px) for O(1) fast path, or estimated/known height per index */
  itemSize: number | ((index: number) => number);
  /** Vertical gap between adjacent rows (px), default 0 */
  gap?: number;
  /** Extra rows kept mounted above and below the viewport, default 5 */
  overscan?: number;
  /** Initial viewport height (px) before ResizeObserver reports real size, default 360 */
  initialViewportHeight?: number;
  /** Measure mounted row heights dynamically via a shared ResizeObserver */
  measureItems?: boolean;
  /**
   * Indices kept continuously mounted in normal flow with native CSS `position: sticky`
   * (`top: 0; bottom: 0`), preserving exact logical DOM order with zero scrollbar drag jitter.
   */
  stickyIndices?: readonly number[];
  /** Z-index for sticky item slots (default 4) */
  stickyZIndex?: number;
  /** Stable React key extractor per item index */
  getItemKey?: (index: number) => Key;
  /** Optional content rendered directly inside the scroll container above the virtualized list */
  header?: ReactNode;
  /** Optional content rendered directly inside the scroll container below the virtualized list */
  footer?: ReactNode;
  /** Optional extra className for each virtualized window slice */
  windowClassName?: string;
  /** Optional imperative handle ref (React 19 ref prop) */
  listRef?: Ref<VirtualListHandle>;
  /** Scroll top change callback */
  onScrollOffsetChange?: (scrollTop: number) => void;
  /** Render function invoked only for mounted rows (visible window + sticky slots) */
  children: (args: VirtualListItemRenderArgs) => ReactNode;
}

function joinClassNames(
  ...parts: Array<string | false | null | undefined>
): string {
  return parts.filter(Boolean).join(' ');
}

function VirtualList({
  count,
  itemSize,
  gap = 0,
  overscan = 5,
  initialViewportHeight = 360,
  measureItems = false,
  stickyIndices,
  stickyZIndex = 4,
  getItemKey,
  header,
  footer,
  className,
  windowClassName,
  style,
  listRef,
  onScroll,
  onScrollOffsetChange,
  children,
  ...restProps
}: VirtualListProps) {
  const scrollElementRef = useRef<HTMLDivElement | null>(null);
  const spacerElementRef = useRef<HTMLDivElement | null>(null);

  const safeGap = Math.max(0, gap);
  const {
    startIndex,
    endIndex,
    totalHeight,
    getItemOffset,
    getItemSize,
    handleScroll,
    scrollToIndex,
    scrollToOffset,
    measureRowRef,
  } = useVirtualWindow({
    count,
    itemSize,
    gap: safeGap,
    overscan,
    initialViewportHeight,
    measureItems,
    scrollElementRef,
    spacerElementRef,
  });

  useImperativeHandle(
    listRef,
    () => ({
      scrollToIndex,
      scrollToOffset,
      getScrollElement: () => scrollElementRef.current,
    }),
    [scrollToIndex, scrollToOffset],
  );

  const sortedStickyIndices = useMemo(
    () => normalizeStickyIndices(stickyIndices, count),
    [stickyIndices, count],
  );

  const handleContainerScroll = (event: UIEvent<HTMLDivElement>) => {
    const nextScrollTop = event.currentTarget.scrollTop;
    handleScroll(nextScrollTop);
    onScrollOffsetChange?.(nextScrollTop);
    onScroll?.(event);
  };

  const resolveKey = (index: number): Key =>
    getItemKey ? getItemKey(index) : index;

  const renderWindowSlice = (
    sliceStart: number,
    sliceEnd: number,
    sliceKey: string,
  ): ReactNode => {
    if (sliceStart >= sliceEnd) {
      return null;
    }
    const sliceOffset = getItemOffset(sliceStart);
    const rows: ReactNode[] = [];
    for (let index = sliceStart; index < sliceEnd; index += 1) {
      const size = getItemSize(index);
      const offset = getItemOffset(index);
      const itemKey = resolveKey(index);
      const content = children({
        index,
        offset,
        size,
        isSticky: false,
      });

      if (measureItems) {
        rows.push(
          <div
            key={itemKey}
            ref={measureRowRef(index)}
            data-virtual-index={index}
            style={{ width: '100%', flexShrink: 0 }}
          >
            {content}
          </div>,
        );
      } else {
        rows.push(
          <div
            key={itemKey}
            data-virtual-index={index}
            style={{ width: '100%', height: `${size}px`, flexShrink: 0 }}
          >
            {content}
          </div>,
        );
      }
    }

    const windowStyle: CSSProperties = {
      position: 'absolute',
      top: 0,
      insetInlineStart: 0,
      insetInlineEnd: 0,
      display: 'flex',
      flexDirection: 'column',
      gap: safeGap > 0 ? `${safeGap}px` : undefined,
      transform: `translateY(${sliceOffset}px)`,
      willChange: 'transform',
      zIndex: 1,
    };

    return (
      <div
        key={sliceKey}
        className={joinClassNames('aui-virtual-list-window', windowClassName)}
        style={windowStyle}
      >
        {rows}
      </div>
    );
  };

  // Interleave virtualized window slices and normal-flow sticky slots in strictly ascending
  // index order so DOM order, Tab order, and native GPU-composited `position: sticky` all align.
  const spacerChildren: ReactNode[] = [];
  if (count > 0) {
    let sliceCursor = startIndex;
    let flowCursorY = 0;

    for (let i = 0; i < sortedStickyIndices.length; i += 1) {
      const stickyIndex = sortedStickyIndices[i]!;
      const beforeEnd = Math.min(stickyIndex, endIndex);
      if (sliceCursor < beforeEnd) {
        spacerChildren.push(
          renderWindowSlice(
            sliceCursor,
            beforeEnd,
            `slice-before-${stickyIndex}`,
          ),
        );
      }
      sliceCursor = Math.max(sliceCursor, stickyIndex + 1);

      const stickyOffset = getItemOffset(stickyIndex);
      const stickySize = getItemSize(stickyIndex);
      const spacerHeight = Math.max(0, stickyOffset - flowCursorY);
      if (spacerHeight > 0) {
        spacerChildren.push(
          <div
            key={`sticky-spacer-${stickyIndex}`}
            className="aui-virtual-list-sticky-spacer"
            aria-hidden="true"
            style={{
              height: `${spacerHeight}px`,
              width: '100%',
              pointerEvents: 'none',
              flexShrink: 0,
            }}
          />,
        );
      }

      const itemKey = resolveKey(stickyIndex);
      spacerChildren.push(
        <div
          key={`sticky-item-${String(itemKey)}`}
          ref={measureItems ? measureRowRef(stickyIndex) : undefined}
          className="aui-virtual-list-sticky-item"
          data-virtual-index={stickyIndex}
          data-virtual-sticky="true"
          style={{
            position: 'sticky',
            top: 0,
            bottom: 0,
            zIndex: stickyZIndex,
            width: '100%',
            height: measureItems ? undefined : `${stickySize}px`,
            flexShrink: 0,
          }}
        >
          {children({
            index: stickyIndex,
            offset: stickyOffset,
            size: stickySize,
            isSticky: true,
          })}
        </div>,
      );

      flowCursorY = stickyOffset + stickySize;
    }

    if (sliceCursor < endIndex) {
      spacerChildren.push(
        renderWindowSlice(sliceCursor, endIndex, 'slice-tail'),
      );
    }
  }

  const containerStyle: CSSProperties = {
    overflowY: 'auto',
    position: 'relative',
    ...style,
  };

  return (
    <div
      ref={scrollElementRef}
      className={joinClassNames('aui-virtual-list', className)}
      data-virtual-count={count}
      style={containerStyle}
      onScroll={handleContainerScroll}
      {...restProps}
    >
      {header}
      {count > 0 ? (
        <div
          ref={spacerElementRef}
          className="aui-virtual-list-spacer"
          style={{
            position: 'relative',
            width: '100%',
            height: `${totalHeight}px`,
            flexShrink: 0,
          }}
        >
          {spacerChildren}
        </div>
      ) : null}
      {footer}
    </div>
  );
}

export default VirtualList;
