/**
 * 堆砌布局，
 *
 * - [X] 给定数据
 * - [X] 动态测量砖的高度（首帧未测完禁绘 + 提交阶段同步排布 + ResizeObserver 微任务 flushSync 零叠卡）
 * - [X] 给定行间距与流式列宽
 * - [X] 在 CSR / SSR / Next.js 框架下零闪烁使用
 */

import { Component, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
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
  settledLayoutKey: string | null;
}

function buildLayoutKey(identity: string, cellCount: number): string {
  return `${identity}:${cellCount}`;
}

function areAllCellsMeasured(
  cache: CellMeasurerCache,
  cellCount: number,
): boolean {
  for (let index = 0; index < cellCount; index++) {
    if (!cache.has(index, 0)) {
      return false;
    }
  }
  return true;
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
  private remeasureScheduled = false;
  private isMounted = false;
  private pendingMeasureDuringCommit = false;
  private commitEpoch = 0;

  constructor(props: MasonryProps) {
    super(props);
    const layoutKey = buildLayoutKey(props.identity ?? '', props.cellCount);
    const initiallyReady =
      props.cellCount === 0 ||
      areAllCellsMeasured(props.cache, props.cellCount);
    this.state = {
      layoutRevision: 0,
      settledLayoutKey: initiallyReady ? layoutKey : null,
    };
  }

  /**
   * 首次挂载提交阶段：子级 <Measure /> 的 useLayoutEffect 已将实测高度同步写入 cache，
   * 在浏览器首次 Paint 前同步完成精确排布并切为 data-masonry-ready="true"，彻底消除默认高度叠卡闪烁。
   */
  componentDidMount(): void {
    this.isMounted = true;
    const layoutKey = buildLayoutKey(
      this.props.identity ?? '',
      this.props.cellCount,
    );
    if (
      this.props.cellCount > 0 &&
      (this.state.settledLayoutKey !== layoutKey ||
        this.pendingMeasureDuringCommit)
    ) {
      this.pendingMeasureDuringCommit = false;
      this.commitEpoch += 1;
      // 必须在首次绘制前同步提交实测高度，禁止让帧到异步任务（否则浏览器会实绘默认高度叠卡帧）
      // oxlint-disable-next-line react/no-did-mount-set-state
      this.setState((prev) => ({
        layoutRevision: prev.layoutRevision + 1,
        settledLayoutKey: layoutKey,
      }));
    }
  }

  /**
   * columnWidth 流式变化时绝不清缓存，沿用既有高度平滑过渡；
   * 切换数据源（identity 或 cellCount 变化）时在提交阶段同步完成首轮精确排版。
   */
  componentDidUpdate(prevProps: MasonryProps): void {
    const layoutKey = buildLayoutKey(
      this.props.identity ?? '',
      this.props.cellCount,
    );
    if (
      prevProps.identity !== this.props.identity ||
      prevProps.cellCount !== this.props.cellCount
    ) {
      this.pendingMeasureDuringCommit = false;
      this.commitEpoch += 1;
      if (this.props.cellCount > 0) {
        // 切换数据源时在绘制前同步落盘新实测高度，杜绝切集合闪现叠卡墙
        // oxlint-disable-next-line react/no-did-update-set-state
        this.setState((prev) => ({
          layoutRevision: prev.layoutRevision + 1,
          settledLayoutKey: layoutKey,
        }));
      }
    }
  }

  componentWillUnmount(): void {
    this.isMounted = false;
    this.remeasureScheduled = false;
    this.pendingMeasureDuringCommit = false;
  }

  /**
   * 通过微任务合批同一帧 ResizeObserver 测量上报，并以 flushSync 在浏览器 Paint 前完成重排，
   * 杜绝并发调度让帧导致的单帧重叠闪烁。
   */
  scheduleRemeasure = (): void => {
    if (!this.isMounted) {
      this.pendingMeasureDuringCommit = true;
      return;
    }
    if (this.remeasureScheduled) {
      return;
    }

    const scheduledEpoch = this.commitEpoch;
    this.remeasureScheduled = true;
    queueMicrotask(() => {
      this.remeasureScheduled = false;
      if (!this.isMounted || scheduledEpoch !== this.commitEpoch) {
        return;
      }
      const commit = () => {
        this.setState((prev) => ({ layoutRevision: prev.layoutRevision + 1 }));
      };
      try {
        flushSync(commit);
      } catch {
        commit();
      }
    });
  };

  computeLayout(): {
    columnCount: number;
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

    return { columnCount, masonryWidth, masonryHeight, brickPositions };
  }

  render(): ReactNode {
    const {
      cache,
      cellCount,
      columnWidth,
      gap = 0,
      identity = '',
      className = '',
      children,
      cellRenderer,
    } = this.props;
    const layoutKey = buildLayoutKey(identity, cellCount);
    const isReady =
      cellCount === 0 ||
      this.state.settledLayoutKey === layoutKey ||
      areAllCellsMeasured(cache, cellCount);
    const content: MasonryCellRenderer =
      children || cellRenderer || (() => null);
    const { columnCount, masonryWidth, masonryHeight, brickPositions } =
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
        data-masonry-ready={isReady ? 'true' : 'false'}
        data-masonry-identity={identity}
        data-masonry-columns={columnCount}
        data-masonry-column-width={columnWidth}
        data-masonry-gap={gap}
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
