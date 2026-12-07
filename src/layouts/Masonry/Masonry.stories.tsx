import type { MouseEvent } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Measure from 'layouts/Measure';
import CellMeasurerCache from 'layouts/Masonry/CellMeasurerCache';

import Brick from 'components/Brick';

import collections from 'components/Brick/collections';

import Masonry from './Masonry';

const MeasurerCache = new CellMeasurerCache({
  defaultWidth: 228,
  fixedWidth: true,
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
      control: { type: 'range', min: 300, max: 1400, step: 20 },
    },
    columnWidth: {
      name: '列宽 (px)',
      control: { type: 'range', min: 180, max: 320, step: 4 },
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
      {({ key, cellIndex, style }) => (
        <Measure
          onMeasure={({ clientHeight }) => {
            // 此处每个 0 代表的都是 columnIndex
            if (!MeasurerCache.has(cellIndex, 0)) {
              MeasurerCache.set(
                cellIndex,
                0,
                MeasurerCache.defaultWidth,
                clientHeight,
              );
            }
          }}
          key={key}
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
    const cells = canvasElement.querySelectorAll<HTMLElement>('.masonry .cell');
    await expect(cells).toHaveLength(args.cellCount);
    const firstLink = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    if (firstLink) {
      await userEvent.click(firstLink);
      await expect(onBrickClick).toHaveBeenCalled();
    }
  },
});
