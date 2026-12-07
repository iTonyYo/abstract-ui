import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Circle from './Circle';

const meta = preview.meta({
  title: '组件/圆',
  component: Circle,
  argTypes: {
    size: {
      name: '直径',
      description: '圆形宽高与圆角直径（支持任意 CSS 长度值）',
      control: 'text',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    style: {
      name: '内联样式',
      control: 'object',
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    size: '150px',
    style: { background: '#0A84FF' },
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvasElement, args, userEvent }) => {
    const circle = canvasElement.querySelector<HTMLElement>('.circle');
    await expect(circle).not.toBeNull();
    await expect(circle?.style.width).toBe(args.size);
    await expect(circle?.style.height).toBe(args.size);
    if (circle) {
      await userEvent.click(circle);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const SizeScale = meta.story({
  name: '多尺寸对比',
  render: (args) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
      <Circle
        size="50px"
        style={{ background: '#64D2FF' }}
        onClick={args.onClick}
      />
      <Circle
        size="120px"
        style={{ background: '#0A84FF' }}
        onClick={args.onClick}
      />
      <Circle
        size="190px"
        style={{ background: '#5E5CE6' }}
        onClick={args.onClick}
      />
    </div>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const circles = canvasElement.querySelectorAll<HTMLElement>('.circle');
    await expect(circles).toHaveLength(3);
    await userEvent.click(circles[0]);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
