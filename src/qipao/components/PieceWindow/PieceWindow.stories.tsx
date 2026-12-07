import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import PieceWindow from './PieceWindow';

const meta = preview.meta({
  title: '气泡/组件/小零件窗体',
  component: PieceWindow,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    w: {
      name: '窗口宽度',
      control: 'text',
    },
    h: {
      name: '窗口高度',
      control: 'text',
    },
    name: {
      name: '窗口标题',
      control: 'text',
    },
    defaultPosition: {
      name: '初始坐标 { x, y }',
      control: 'object',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    onClose: {
      description: '点击右上角关闭按钮时触发',
      table: { category: '事件' },
    },
  },
  args: {
    w: '280px',
    h: '280px',
    name: '小零件',
    defaultPosition: { x: 50, y: 40 },
    onClose: fn(),
  },
});

export const FixedSizeWindow = meta.story({
  name: '宽高固定的小零件窗口',
  play: async ({ canvas, canvasElement, args, userEvent }) => {
    await expect(canvas.getByText(args.name)).toBeInTheDocument();
    const closeBtn = canvasElement.querySelector<HTMLElement>(
      '.btn-close-piece-window',
    );
    await expect(closeBtn).not.toBeNull();
    if (closeBtn) {
      await userEvent.click(closeBtn);
    }
    await expect(args.onClose).toHaveBeenCalledTimes(1);
  },
});
