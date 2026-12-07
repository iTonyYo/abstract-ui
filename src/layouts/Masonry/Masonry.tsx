/**
 * 堆砌布局，
 *
 * - [X] 给定数据
 *
 * - [X] 动态测量砖的高度
 *
 * - [X] 给定行间距
 *
 * - [ ] 第一行有上间距，最后一行有下间距
 *
 * - [ ] `卸载` 后再渲染时，记住上次滚动位置
 *
 * - [ ] 删（逐个）
 *
 * - [ ] 增（从顶部增加）
 *
 * - [ ] 增（从末尾增加）
 *
 * - [X] 在 CSR 项目下使用
 *
 * - [X] 在 Next.js 框架下使用
 */

import { Component, type CSSProperties, type ReactNode } from 'react';
import cn from 'classnames';

import merge from 'lodash-es/merge.js';

import floor from 'utilities/floor';
import stubArray from 'utilities/stubArray';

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
  style: CSSProperties;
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
  let min = cols[0];
  for (const col of cols) {
    if (col.height < min.height) {
      min = col;
    }
  }
  return min;
}

function getMaxColumn(cols: ColumnState[]): ColumnState | undefined {
  let max = cols[0];
  for (const col of cols) {
    if (col.height > max.height) {
      max = col;
    }
  }
  return max;
}

/**
 * TODO: 监听容器尺寸变化
 */
class Masonry extends Component<MasonryProps, MasonryState> {
  private remeasureFrame: number | null = null;

  constructor(props: MasonryProps) {
    super(props);
    this.state = { layoutRevision: 0 };
  }

  /**
   * 首次挂载完成后，子级 `<Measure />` 的 `useEffect` 会把实测高度写入 `cache`，
   * 通过微任务/帧回调触发二次排版，避免在生命周期预提交阶段调用 `forceUpdate`。
   */
  componentDidMount(): void {
    this.scheduleRemeasure();
  }

  componentDidUpdate(prevProps: MasonryProps): void {
    if (
      prevProps.identity !== this.props.identity ||
      prevProps.cellCount !== this.props.cellCount ||
      prevProps.columnWidth !== this.props.columnWidth
    ) {
      this.scheduleRemeasure();
    }
  }

  componentWillUnmount(): void {
    if (
      this.remeasureFrame !== null &&
      typeof cancelAnimationFrame === 'function'
    ) {
      cancelAnimationFrame(this.remeasureFrame);
      this.remeasureFrame = null;
    }
  }

  scheduleRemeasure = (): void => {
    const trigger = () => {
      this.remeasureFrame = null;
      this.setState((prev) => ({ layoutRevision: prev.layoutRevision + 1 }));
    };

    if (typeof requestAnimationFrame === 'function') {
      if (this.remeasureFrame !== null) {
        cancelAnimationFrame(this.remeasureFrame);
      }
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
      columnCount: propColumnCount,
      cache,
      cellCount,
    } = this.props;

    let columnCount = propColumnCount
      ? propColumnCount
      : floor((initialWidth + gap) / (columnWidth + gap));

    if (maxColumns && columnCount > maxColumns) {
      columnCount = maxColumns;
    }

    columnCount = Math.max(1, columnCount);

    const cols = stubArray() as ColumnState[];
    for (let i = 0; i < columnCount; i++) {
      cols.push({ height: 0, index: i });
    }

    const brickPositions = stubArray() as BrickPosition[];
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
      className = '',
      children,
      cellRenderer,
    } = this.props;
    const content: MasonryCellRenderer =
      children || cellRenderer || (() => null);
    const { masonryWidth, masonryHeight, brickPositions } =
      this.computeLayout();

    const childs = stubArray() as ReactNode[];
    for (let index = 0; index < cellCount; index++) {
      childs.push(
        content({
          key: `-${index}`,
          cellIndex: index,
          style: merge<CSSProperties, BrickPosition, CSSProperties>(
            {},
            brickPositions[index],
            {
              width: columnWidth,
            },
          ),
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
