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

import { Component } from 'react';
import PropTypes from 'prop-types';
import cn from 'classnames';

import merge from 'lodash-es/merge.js';

import floor from 'utilities/floor';
import stubArray from 'utilities/stubArray';

import './Masonry.css';

function getMinColumn(cols) {
  let min = cols[0];
  for (const col of cols) {
    if (col.height < min.height) {
      min = col;
    }
  }
  return min;
}

function getMaxColumn(cols) {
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
class Masonry extends Component {
  constructor(props) {
    super(props);
    this.state = { layoutRevision: 0 };
    this.remeasureFrame = null;
  }

  /**
   * 首次挂载完成后，子级 `<Measure />` 的 `useEffect` 会把实测高度写入 `cache`，
   * 通过微任务/帧回调触发二次排版，避免在生命周期预提交阶段调用 `forceUpdate`。
   */
  componentDidMount() {
    this.scheduleRemeasure();
  }

  componentDidUpdate(prevProps) {
    if (prevProps.identity !== this.props.identity) {
      this.scheduleRemeasure();
    }
  }

  componentWillUnmount() {
    if (
      this.remeasureFrame !== null &&
      typeof cancelAnimationFrame === 'function'
    ) {
      cancelAnimationFrame(this.remeasureFrame);
      this.remeasureFrame = null;
    }
  }

  scheduleRemeasure = () => {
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

  computeLayout() {
    const {
      initialWidth,
      maxColumns,
      gap,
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

    const cols = stubArray();
    for (let i = 0; i < columnCount; i++) {
      cols.push({ height: 0, index: i });
    }

    const brickPositions = stubArray();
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

  render() {
    const { cellCount, columnWidth, className, children, cellRenderer } =
      this.props;
    const content = children || cellRenderer || (() => null);
    const { masonryWidth, masonryHeight, brickPositions } =
      this.computeLayout();

    const childs = stubArray();
    for (let index = 0; index < cellCount; index++) {
      childs.push(
        content({
          key: `-${index}`,
          cellIndex: index,
          style: merge({}, brickPositions[index], {
            width: columnWidth,
          }),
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

  static defaultProps = {
    className: '',
    identity: '',
    maxColumns: 0,
    gap: 0,
  };

  static propTypes = {
    className: PropTypes.string,

    identity: PropTypes.string,

    columnCount: PropTypes.number,
    maxColumns: PropTypes.number,
    cellCount: PropTypes.number.isRequired,

    children: PropTypes.func,
    cellRenderer: PropTypes.func,

    initialWidth: PropTypes.number.isRequired,
    columnWidth: PropTypes.number.isRequired,
    gap: PropTypes.number,
  };
}

export default Masonry;
