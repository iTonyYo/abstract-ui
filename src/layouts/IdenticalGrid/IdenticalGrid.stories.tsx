import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';
import times from 'lodash-es/times.js';

import IGItem from 'layouts/IGItem';

import IdenticalGrid from './IdenticalGrid';

import './demo.css';

const meta = preview.meta({
  title: '布局/等距、等比例缩放',
  component: IdenticalGrid,
  argTypes: {
    width: {
      name: '网格宽度 (px)',
      control: { type: 'range', min: 160, max: 640, step: 10 },
    },
    columnCount: {
      name: '列数',
      control: { type: 'range', min: 2, max: 12, step: 1 },
    },
    gap: {
      name: '间距 (px)',
      control: { type: 'range', min: 0, max: 32, step: 1 },
    },
    className: {
      name: '自定义类名',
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
    gap: 16,
    columnCount: 6,
    width: 380,
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <IdenticalGrid {...args}>
      {times(16, (index) => (
        <IGItem key={`${index}-`} className="inputting">
          <div
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '8px',
              background: 'linear-gradient(135deg, #0A84FF 0%, #5E5CE6 100%)',
              boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.16)',
            }}
          />
        </IGItem>
      ))}
    </IdenticalGrid>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const grid = canvasElement.querySelector<HTMLElement>('.identical-grid');
    await expect(grid).not.toBeNull();
    await expect(grid?.children).toHaveLength(16);
    if (grid) {
      await userEvent.click(grid);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const NumberGroup = meta.story({
  name: '示例：一组数字',
  args: {
    gap: 4,
    columnCount: 12,
    width: 490,
    className: 'demo-numbers-group',
  },
  render: (args) => (
    <IdenticalGrid {...args}>
      {times(10, (index) => (
        <IGItem key={`${index}-`}>{index}</IGItem>
      ))}
    </IdenticalGrid>
  ),
  play: async ({ canvas, args, userEvent }) => {
    const first = canvas.getByText('0');
    const last = canvas.getByText('9');
    await expect(first).toBeInTheDocument();
    await expect(last).toBeInTheDocument();
    await userEvent.click(first);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
