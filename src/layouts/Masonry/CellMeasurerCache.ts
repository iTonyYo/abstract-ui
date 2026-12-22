export const DEFAULT_HEIGHT = 30;
export const DEFAULT_WIDTH = 100;

export type KeyMapper = (rowIndex: number, columnIndex: number) => string;

export interface CellMeasurerCacheParams {
  defaultHeight?: number;
  defaultWidth?: number;
  fixedHeight?: boolean;
  fixedWidth?: boolean;
  keyMapper?: KeyMapper;
  minHeight?: number;
  minWidth?: number;
}

function defaultKeyMapper(rowIndex: number, columnIndex: number): string {
  return `${rowIndex}-${columnIndex}`;
}

/**
 * Caches measurements for a given cell.
 */
export default class CellMeasurerCache {
  private $cellHeightCache: Record<string, number> = {};

  private $cellWidthCache: Record<string, number> = {};

  private $columnWidthCache: Record<string, number> = {};

  private $rowHeightCache: Record<string, number> = {};

  private $columnCount = 0;

  private $rowCount = 0;

  private $hasFixedHeight: boolean;

  private $hasFixedWidth: boolean;

  private $minHeight: number;

  private $minWidth: number;

  private $keyMapper: KeyMapper;

  private $defaultHeight: number;

  private $defaultWidth: number;

  constructor(params: CellMeasurerCacheParams = {}) {
    const {
      defaultHeight,
      defaultWidth,
      fixedHeight,
      fixedWidth,
      keyMapper,
      minHeight,
      minWidth,
    } = params;

    this.$hasFixedHeight = fixedHeight === true;
    this.$hasFixedWidth = fixedWidth === true;
    this.$minHeight = minHeight || 0;
    this.$minWidth = minWidth || 0;
    this.$keyMapper = keyMapper || defaultKeyMapper;

    this.$defaultHeight = Math.max(
      this.$minHeight,
      typeof defaultHeight === 'number' ? defaultHeight : DEFAULT_HEIGHT,
    );
    this.$defaultWidth = Math.max(
      this.$minWidth,
      typeof defaultWidth === 'number' ? defaultWidth : DEFAULT_WIDTH,
    );
  }

  clear(rowIndex: number, columnIndex = 0): void {
    const key = this.$keyMapper(rowIndex, columnIndex);

    delete this.$cellHeightCache[key];
    delete this.$cellWidthCache[key];

    this.$updateCachedColumnAndRowSizes(rowIndex, columnIndex);
  }

  clearAll(): void {
    this.$cellHeightCache = {};
    this.$cellWidthCache = {};
    this.$columnWidthCache = {};
    this.$rowHeightCache = {};
    this.$rowCount = 0;
    this.$columnCount = 0;
  }

  columnWidth = ({ index }: { index: number }): number => {
    const key = this.$keyMapper(0, index);

    return Object.hasOwn(this.$columnWidthCache, key)
      ? this.$columnWidthCache[key]
      : this.$defaultWidth;
  };

  get defaultHeight(): number {
    return this.$defaultHeight;
  }

  get defaultWidth(): number {
    return this.$defaultWidth;
  }

  hasFixedHeight(): boolean {
    return this.$hasFixedHeight;
  }

  hasFixedWidth(): boolean {
    return this.$hasFixedWidth;
  }

  getHeight(rowIndex: number, columnIndex = 0): number {
    if (this.$hasFixedHeight) {
      return this.$defaultHeight;
    }

    const key = this.$keyMapper(rowIndex, columnIndex);

    return Object.hasOwn(this.$cellHeightCache, key)
      ? Math.max(this.$minHeight, this.$cellHeightCache[key])
      : this.$defaultHeight;
  }

  getWidth(rowIndex: number, columnIndex = 0): number {
    if (this.$hasFixedWidth) {
      return this.$defaultWidth;
    }

    const key = this.$keyMapper(rowIndex, columnIndex);

    return Object.hasOwn(this.$cellWidthCache, key)
      ? Math.max(this.$minWidth, this.$cellWidthCache[key])
      : this.$defaultWidth;
  }

  has(rowIndex: number, columnIndex = 0): boolean {
    const key = this.$keyMapper(rowIndex, columnIndex);

    return Object.hasOwn(this.$cellHeightCache, key);
  }

  rowHeight = ({ index }: { index: number }): number => {
    const key = this.$keyMapper(index, 0);

    return Object.hasOwn(this.$rowHeightCache, key)
      ? this.$rowHeightCache[key]
      : this.$defaultHeight;
  };

  set(
    rowIndex: number,
    columnIndex: number,
    width: number,
    height: number,
  ): void {
    const key = this.$keyMapper(rowIndex, columnIndex);
    const prevWidth =
      !this.$hasFixedWidth && Object.hasOwn(this.$cellWidthCache, key)
        ? Math.max(this.$minWidth, this.$cellWidthCache[key])
        : undefined;
    const prevHeight =
      !this.$hasFixedHeight && Object.hasOwn(this.$cellHeightCache, key)
        ? Math.max(this.$minHeight, this.$cellHeightCache[key])
        : undefined;

    if (columnIndex >= this.$columnCount) {
      this.$columnCount = columnIndex + 1;
    }

    if (rowIndex >= this.$rowCount) {
      this.$rowCount = rowIndex + 1;
    }

    // Size is cached per cell so we don't have to re-measure if cells are re-ordered.
    this.$cellHeightCache[key] = height;
    this.$cellWidthCache[key] = width;

    // 增量维护行列最大值（避免批量 set 时 O(N^2) 全量扫描）；仅当缩小旧最大值时回退扫描
    if (!this.$hasFixedWidth) {
      const effectiveWidth = Math.max(this.$minWidth, width);
      const columnKey = this.$keyMapper(0, columnIndex);
      const currentMaxWidth = Object.hasOwn(this.$columnWidthCache, columnKey)
        ? this.$columnWidthCache[columnKey]
        : 0;
      if (effectiveWidth >= currentMaxWidth) {
        this.$columnWidthCache[columnKey] = effectiveWidth;
      } else if (prevWidth !== undefined && prevWidth >= currentMaxWidth) {
        this.$updateCachedColumnWidth(columnIndex);
      }
    }

    if (!this.$hasFixedHeight) {
      const effectiveHeight = Math.max(this.$minHeight, height);
      const rowKey = this.$keyMapper(rowIndex, 0);
      const currentMaxHeight = Object.hasOwn(this.$rowHeightCache, rowKey)
        ? this.$rowHeightCache[rowKey]
        : 0;
      if (effectiveHeight >= currentMaxHeight) {
        this.$rowHeightCache[rowKey] = effectiveHeight;
      } else if (prevHeight !== undefined && prevHeight >= currentMaxHeight) {
        this.$updateCachedRowHeight(rowIndex);
      }
    }
  }

  private $updateCachedColumnWidth(columnIndex: number): void {
    let columnWidth = 0;
    for (let i = 0; i < this.$rowCount; i++) {
      columnWidth = Math.max(columnWidth, this.getWidth(i, columnIndex));
    }
    const columnKey = this.$keyMapper(0, columnIndex);
    this.$columnWidthCache[columnKey] = columnWidth;
  }

  private $updateCachedRowHeight(rowIndex: number): void {
    let rowHeight = 0;
    for (let i = 0; i < this.$columnCount; i++) {
      rowHeight = Math.max(rowHeight, this.getHeight(rowIndex, i));
    }
    const rowKey = this.$keyMapper(rowIndex, 0);
    this.$rowHeightCache[rowKey] = rowHeight;
  }

  private $updateCachedColumnAndRowSizes(
    rowIndex: number,
    columnIndex: number,
  ): void {
    if (!this.$hasFixedWidth) {
      this.$updateCachedColumnWidth(columnIndex);
    }
    if (!this.$hasFixedHeight) {
      this.$updateCachedRowHeight(rowIndex);
    }
  }
}
