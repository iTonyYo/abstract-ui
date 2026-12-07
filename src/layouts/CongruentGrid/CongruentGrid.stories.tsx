import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import CongruentGrid from './CongruentGrid';
import DiyCell from './DiyCell';

const styleFill = {
  width: '100%',
  height: '100%',
  boxSizing: 'border-box' as const,
  background:
    'linear-gradient(145deg, rgba(44, 44, 46, 0.96) 0%, rgba(34, 34, 38, 0.98) 100%)',
  border: '1px solid rgba(255, 255, 255, 0.08)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: 'rgba(245, 245, 247, 0.55)',
  fontSize: '13px',
  fontWeight: 500,
  fontVariantNumeric: 'tabular-nums',
};
const createCells = (count = 9, offset = 0) =>
  Array.from({ length: count }, (_, idx) => (
    <div key={offset + idx} style={styleFill}>
      {offset + idx + 1}
    </div>
  ));

const meta = preview.meta({
  title: '布局/全等网格',
  component: CongruentGrid,
  argTypes: {
    width: {
      name: '整体宽度',
      control: 'text',
    },
    rowHeight: {
      name: '单元格高度',
      control: 'text',
    },
    columnWidth: {
      name: '单元格宽度',
      control: 'text',
    },
    children: {
      control: false,
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    width: '210px',
    rowHeight: '112px',
    columnWidth: '70px',
    children: null,
    onClick: fn(),
  },
});

export const Tiled = meta.story({
  name: '平铺',
  parameters: {
    layout: 'fullscreen',
  },
  args: {
    width: '100%',
    rowHeight: '112px',
    columnWidth: '33.333333%',
  },
  render: (args) => <CongruentGrid {...args}>{createCells(9)}</CongruentGrid>,
  play: async ({ canvasElement, args, userEvent }) => {
    const grid = canvasElement.querySelector<HTMLElement>('.congruent-grid');
    await expect(grid).not.toBeNull();
    await expect(grid?.children).toHaveLength(9);
    if (grid) {
      await userEvent.click(grid);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const FixedWidth = meta.story({
  name: '固定宽度',
  args: {
    width: '210px',
    rowHeight: '112px',
    columnWidth: '70px',
  },
  render: (args) => <CongruentGrid {...args}>{createCells(9)}</CongruentGrid>,
  play: async ({ canvasElement, args, userEvent }) => {
    const grid = canvasElement.querySelector<HTMLElement>('.congruent-grid');
    await expect(grid?.style.width).toBe(args.width);
    await expect(grid?.children).toHaveLength(9);
    if (grid) {
      await userEvent.click(grid);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const CustomCell = meta.story({
  name: '自定义网格单元',
  args: {
    width: '210px',
    rowHeight: '112px',
    columnWidth: '70px',
  },
  render: (args) => (
    <CongruentGrid {...args}>
      {createCells(4, 0)}
      <DiyCell
        className="diy-cell"
        style={{
          position: 'relative',
          background: 'linear-gradient(135deg, #0A84FF 0%, #5E5CE6 100%)',
          boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.18)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#F5F5F7',
          fontSize: '12px',
          fontWeight: 600,
        }}
      >
        自定义
      </DiyCell>
      {createCells(4, 5)}
    </CongruentGrid>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const diyCell = canvasElement.querySelector<HTMLElement>('.diy-cell');
    await expect(diyCell).not.toBeNull();
    if (diyCell) {
      await userEvent.click(diyCell);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
