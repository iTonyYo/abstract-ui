import floor from 'utilities/floor';
import { resolveViewportTier, type ViewportTier } from './breakpoints';

export interface MasonryTrackOptions {
  /** 桌面端单列基准宽度（默认 228px） */
  baseColumnWidth?: number;
  /** 桌面端与平板端基准列间距（默认 16px） */
  baseGap?: number;
  /** 最大列数上限（默认 5） */
  maxColumns?: number;
}

export interface MasonryTrackMetrics {
  ready: boolean;
  tier: ViewportTier;
  columnCount: number;
  columnWidth: number;
  gap: number;
  insetX: number;
  contentWidth: number;
  paddingTop: number;
  paddingBottom: number;
  headerGap: number;
  fluid: boolean;
}

const DEFAULT_BASE_COLUMN_WIDTH = 228;
const DEFAULT_BASE_GAP = 16;
const DEFAULT_MAX_COLUMNS = 5;
const MIN_MOBILE_CARD_WIDTH = 200;

export function resolveMasonryTrack(
  containerWidth: number,
  options: MasonryTrackOptions = {},
): MasonryTrackMetrics {
  const baseColumnWidth = Math.max(
    1,
    options.baseColumnWidth ?? DEFAULT_BASE_COLUMN_WIDTH,
  );
  const baseGap = Math.max(0, options.baseGap ?? DEFAULT_BASE_GAP);
  const maxColumns = Math.max(1, options.maxColumns ?? DEFAULT_MAX_COLUMNS);

  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return {
      ready: false,
      tier: 'desktop',
      columnCount: 1,
      columnWidth: baseColumnWidth,
      gap: baseGap,
      insetX: 32,
      contentWidth: baseColumnWidth,
      paddingTop: 105,
      paddingBottom: 180,
      headerGap: 48,
      fluid: false,
    };
  }

  const tier = resolveViewportTier(containerWidth);

  if (tier === 'mobile') {
    const insetX = 16;
    const gap = Math.min(baseGap, 14);
    const availableWidth = Math.max(
      MIN_MOBILE_CARD_WIDTH,
      floor(containerWidth - insetX * 2),
    );
    const columnWidth = Math.min(availableWidth, floor(containerWidth));

    return {
      ready: true,
      tier,
      columnCount: 1,
      columnWidth,
      gap,
      insetX,
      contentWidth: columnWidth,
      paddingTop: 36,
      paddingBottom: 80,
      headerGap: 24,
      fluid: true,
    };
  }

  if (tier === 'tablet-sm') {
    const insetX = 24;
    const gap = baseGap;
    const availableWidth = Math.max(
      baseColumnWidth,
      floor(containerWidth - insetX * 2),
    );
    const columnCount = Math.min(2, maxColumns);
    const columnWidth = floor(
      (availableWidth - (columnCount - 1) * gap) / columnCount,
    );
    const contentWidth = columnCount * columnWidth + (columnCount - 1) * gap;

    return {
      ready: true,
      tier,
      columnCount,
      columnWidth,
      gap,
      insetX,
      contentWidth,
      paddingTop: 56,
      paddingBottom: 100,
      headerGap: 32,
      fluid: true,
    };
  }

  if (tier === 'tablet-lg') {
    const insetX = 32;
    const gap = baseGap;
    const availableWidth = Math.max(
      baseColumnWidth,
      floor(containerWidth - insetX * 2),
    );
    const fittedCols = floor((availableWidth + gap) / (baseColumnWidth + gap));
    const columnCount = Math.min(maxColumns, 4, Math.max(3, fittedCols));
    const columnWidth = floor(
      (availableWidth - (columnCount - 1) * gap) / columnCount,
    );
    const contentWidth = columnCount * columnWidth + (columnCount - 1) * gap;

    return {
      ready: true,
      tier,
      columnCount,
      columnWidth,
      gap,
      insetX,
      contentWidth,
      paddingTop: 72,
      paddingBottom: 120,
      headerGap: 40,
      fluid: true,
    };
  }

  const insetX = 32;
  const gap = baseGap;
  const availableWidth = Math.max(
    baseColumnWidth,
    floor(containerWidth - insetX * 2),
  );
  const fittedCols = floor((availableWidth + gap) / (baseColumnWidth + gap));
  const columnCount = Math.min(maxColumns, Math.max(1, fittedCols));
  const contentWidth = columnCount * baseColumnWidth + (columnCount - 1) * gap;

  return {
    ready: true,
    tier,
    columnCount,
    columnWidth: baseColumnWidth,
    gap,
    insetX,
    contentWidth,
    paddingTop: 105,
    paddingBottom: 180,
    headerGap: 48,
    fluid: false,
  };
}
