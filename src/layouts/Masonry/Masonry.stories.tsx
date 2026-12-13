import type { MouseEvent } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Measure from 'layouts/Measure';
import CellMeasurerCache from 'layouts/Masonry/CellMeasurerCache';
import { resolveMasonryTrack } from 'layouts/Responsive';
import ResponsiveTrack from 'layouts/ResponsiveTrack';

import Brick from 'components/Brick';

import collections from 'components/Brick/collections';

import Masonry from './Masonry';

const MeasurerCache = new CellMeasurerCache({
  defaultWidth: 228,
  fixedWidth: false,
  fixedHeight: false,
});

const ResponsiveCache = new CellMeasurerCache({
  defaultWidth: 228,
  fixedWidth: false,
  fixedHeight: false,
});

const onBrickClick = fn((e: MouseEvent<HTMLAnchorElement>) => {
  e.preventDefault();
});

const meta = preview.meta({
  title: '布局/瀑布流',
  component: Masonry,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    cellCount: {
      name: '卡片数量',
      control: { type: 'range', min: 1, max: 300, step: 1 },
    },
    maxColumns: {
      name: '最大列数',
      control: { type: 'range', min: 1, max: 5, step: 1 },
    },
    initialWidth: {
      name: '初始容器宽度 (px)',
      control: { type: 'range', min: 320, max: 1440, step: 16 },
    },
    columnWidth: {
      name: '列宽 (px)',
      control: { type: 'range', min: 180, max: 420, step: 4 },
    },
    gap: {
      name: '间距 (px)',
      control: { type: 'range', min: 0, max: 40, step: 2 },
    },
    identity: {
      name: '数据标识',
      control: 'text',
    },
    cache: {
      control: false,
    },
    children: {
      control: false,
    },
    cellRenderer: {
      control: false,
    },
  },
  args: {
    cache: MeasurerCache,
    identity: 'njYdsoW',
    cellCount: 300,
    maxColumns: 3,
    initialWidth: 1000,
    columnWidth: 228,
    gap: 18,
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <Masonry {...args}>
      {({ key, cellIndex, columnWidth, style, remeasure }) => (
        <Measure
          onMeasure={({ clientHeight }) => {
            if (clientHeight <= 0) return;
            const prevHeight = MeasurerCache.has(cellIndex, 0)
              ? MeasurerCache.getHeight(cellIndex, 0)
              : -1;
            if (prevHeight !== clientHeight) {
              MeasurerCache.set(cellIndex, 0, columnWidth, clientHeight);
              remeasure();
            }
          }}
          key={key}
          data-masonry-index={cellIndex}
          className="clearfix cell"
          style={style}
        >
          <Brick
            data={collections[cellIndex % collections.length]}
            className="left"
            onClick={onBrickClick}
          />
        </Measure>
      )}
    </Masonry>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const masonry = canvasElement.querySelector<HTMLElement>('.masonry');
    await expect(masonry).not.toBeNull();
    await expect(masonry).toHaveAttribute('data-masonry-ready', 'true');
    const cells = canvasElement.querySelectorAll<HTMLElement>('.masonry .cell');
    await expect(cells).toHaveLength(args.cellCount);
    const firstLink = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    if (firstLink) {
      await userEvent.click(firstLink);
      await expect(onBrickClick).toHaveBeenCalled();
    }
  },
});

export const Responsive = meta.story({
  name: '自适应轨道（手机 / 大小平板 / 桌面）',
  args: {
    cache: ResponsiveCache,
    identity: 'responsive-demo',
    cellCount: 16,
    initialWidth: 390,
    columnWidth: 228,
    gap: 16,
    maxColumns: 5,
  },
  render: (args) => {
    const track = resolveMasonryTrack(args.initialWidth, {
      baseColumnWidth: args.columnWidth,
      baseGap: args.gap,
      maxColumns: args.maxColumns,
    });

    return (
      <div
        style={{
          width: `${args.initialWidth}px`,
          margin: '0 auto',
          background: '#000',
          paddingTop: `${track.paddingTop}px`,
          paddingBottom: `${track.paddingBottom}px`,
        }}
      >
        <ResponsiveTrack
          insetX={track.insetX}
          contentWidth={track.contentWidth}
        >
          <Masonry
            cache={ResponsiveCache}
            identity={args.identity}
            cellCount={args.cellCount}
            columnCount={track.columnCount}
            maxColumns={args.maxColumns}
            initialWidth={track.contentWidth}
            columnWidth={track.columnWidth}
            gap={track.gap}
          >
            {({ key, cellIndex, columnWidth, style, remeasure }) => (
              <Measure
                onMeasure={({ clientHeight }) => {
                  if (clientHeight <= 0) return;
                  const prevHeight = ResponsiveCache.has(cellIndex, 0)
                    ? ResponsiveCache.getHeight(cellIndex, 0)
                    : -1;
                  if (prevHeight !== clientHeight) {
                    ResponsiveCache.set(
                      cellIndex,
                      0,
                      columnWidth,
                      clientHeight,
                    );
                    remeasure();
                  }
                }}
                key={key}
                data-masonry-index={cellIndex}
                className="clearfix cell"
                style={style}
              >
                <Brick
                  data={collections[cellIndex % collections.length]}
                  className="left"
                  onClick={onBrickClick}
                />
              </Measure>
            )}
          </Masonry>
        </ResponsiveTrack>
      </div>
    );
  },
  play: async ({ canvasElement, args }) => {
    const track = canvasElement.querySelector<HTMLElement>('.responsive-track');
    const masonry = canvasElement.querySelector<HTMLElement>('.masonry');
    const cells = canvasElement.querySelectorAll<HTMLElement>('.masonry .cell');
    await expect(track).not.toBeNull();
    await expect(masonry).toHaveAttribute('data-masonry-ready', 'true');
    await expect(cells).toHaveLength(args.cellCount);
  },
});
