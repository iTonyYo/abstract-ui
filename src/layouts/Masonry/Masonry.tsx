/**
 * 堆砌布局，
 *
 * - [X] 给定数据
 * - [X] 动态测量砖的高度（原生 ResizeObserver + 无闪烁按帧重排）
 * - [X] 给定行间距与流式列宽
 * - [X] 在 CSR / Next.js 框架下使用
 */

import { Component, type CSSProperties, type ReactNode } from 'react';
import cn from 'classnames';

import floor from 'utilities/floor';
import type CellMeasurerCache from './CellMeasurerCache';
import './Masonry.css';

interface ColumnState {
  height: number;
  index: number;
}

interface BrickPosition {
  top: number;
  left: number;
}

export interface MasonryCellRenderArgs {
  key: string;
  cellIndex: number;
  columnWidth: number;
  style: CSSProperties;
  remeasure: () => void;
}

export type MasonryCellRenderer = (args: MasonryCellRenderArgs) => ReactNode;

export interface MasonryProps {
  cache: CellMeasurerCache;
  className?: string;
  identity?: string;
  columnCount?: number;
  maxColumns?: number;
  cellCount: number;
  children?: MasonryCellRenderer;
  cellRenderer?: MasonryCellRenderer;
  initialWidth: number;
  columnWidth: number;
  gap?: number;
}

interface MasonryState {
  layoutRevision: number;
}

function getMinColumn(cols: ColumnState[]): ColumnState {
  if (cols.length === 0) return { height: 0, index: 0 };
  let min = cols[0];
  for (const col of cols) {
    if (col.height < min.height) {
      min = col;
    }
  }
  return min;
}

function getMaxColumn(cols: ColumnState[]): ColumnState | undefined {
  if (cols.length === 0) return undefined;
  let max = cols[0];
  for (const col of cols) {
    if (col.height > max.height) {
      max = col;
    }
  }
  return max;
}

class Masonry extends Component<MasonryProps, MasonryState> {
  private remeasureFrame: number | null = null;
  private isMounted = false;

  constructor(props: MasonryProps) {
    super(props);
    this.state = { layoutRevision: 0 };
  }

  /**
   * 首次挂载提交阶段：子级 <Measure /> 的 useLayoutEffect 已将实测高度写入 cache，
   * 通过微任务在浏览器首次绘制前完成精确排布（零首帧跳闪，同时遵循 no-did-mount-set-state）。
   */
  componentDidMount(): void {
    this.isMounted = true;
    if (this.props.cellCount > 0) {
      queueMicrotask(() => {
        if (!this.isMounted) {
          return;
        }
        this.setState((prev) => ({ layoutRevision: prev.layoutRevision + 1 }));
      });
    }
  }

  /**
   * columnWidth 流式变化时绝不清缓存，沿用既有高度平滑过渡；
   * 仅由真实发生换行高度变化的 <Measure /> 通过 ResizeObserver 局部更新并按帧重排。
   */
  componentDidUpdate(prevProps: MasonryProps): void {
    if (
      prevProps.identity !== this.props.identity ||
      prevProps.cellCount !== this.props.cellCount
    ) {
      this.scheduleRemeasure();
    }
  }

  componentWillUnmount(): void {
    this.isMounted = false;
    if (
      this.remeasureFrame !== null &&
      typeof cancelAnimationFrame === 'function'
    ) {
      cancelAnimationFrame(this.remeasureFrame);
      this.remeasureFrame = null;
    }
  }

  scheduleRemeasure = (): void => {
    if (!this.isMounted || this.remeasureFrame !== null) {
      return;
    }

    const trigger = () => {
      this.remeasureFrame = null;
      if (!this.isMounted) {
        return;
      }
      this.setState((prev) => ({ layoutRevision: prev.layoutRevision + 1 }));
    };

    if (typeof requestAnimationFrame === 'function') {
      this.remeasureFrame = requestAnimationFrame(trigger);
    } else {
      queueMicrotask(trigger);
    }
  };

  computeLayout(): {
    masonryWidth: number;
    masonryHeight: number;
    brickPositions: BrickPosition[];
  } {
    const {
      initialWidth,
      maxColumns = 0,
      gap = 0,
      columnWidth,
      columnCount: propColumnCount = 0,
      cache,
      cellCount,
    } = this.props;

    let columnCount =
      propColumnCount > 0
        ? propColumnCount
        : columnWidth + gap > 0
          ? floor((initialWidth + gap) / (columnWidth + gap))
          : 1;

    if (maxColumns > 0 && columnCount > maxColumns) {
      columnCount = maxColumns;
    }

    columnCount = Math.max(1, columnCount);

    const cols: ColumnState[] = [];
    for (let i = 0; i < columnCount; i++) {
      cols.push({ height: 0, index: i });
    }

    const brickPositions: BrickPosition[] = [];
    for (let index = 0; index < cellCount; index++) {
      const col = getMinColumn(cols);
      const left = col.index * (columnWidth + gap);
      const topGutter = col.height ? gap : 0;
      const top = col.height + topGutter;

      col.height += cache.getHeight(index, 0) + topGutter;
      brickPositions.push({ top, left });
    }

    const masonryWidth = columnCount * columnWidth + (columnCount - 1) * gap;
    const masonryHeight = getMaxColumn(cols)?.height ?? 0;

    return { masonryWidth, masonryHeight, brickPositions };
  }

  render(): ReactNode {
    const {
      cellCount,
      columnWidth,
      identity = '',
      className = '',
      children,
      cellRenderer,
    } = this.props;
    const content: MasonryCellRenderer =
      children || cellRenderer || (() => null);
    const { masonryWidth, masonryHeight, brickPositions } =
      this.computeLayout();

    const childs: ReactNode[] = [];
    for (let index = 0; index < cellCount; index++) {
      const pos = brickPositions[index] ?? { top: 0, left: 0 };
      childs.push(
        content({
          key: `${identity}-${index}`,
          cellIndex: index,
          columnWidth,
          remeasure: this.scheduleRemeasure,
          style: {
            ...pos,
            width: columnWidth,
          },
        }),
      );
    }

    return (
      <div
        className={cn('masonry', className)}
        style={{
          width: masonryWidth,
          height: masonryHeight,
        }}
      >
        {childs}
      </div>
    );
  }
}

export default Masonry;
