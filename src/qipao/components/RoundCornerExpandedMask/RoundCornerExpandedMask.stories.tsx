import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import RoundCornerExpandedMask from './RoundCornerExpandedMask';

const meta = preview.meta({
  title: '组件/圆角平铺遮罩',
  component: RoundCornerExpandedMask,
  argTypes: {
    radius: {
      name: '圆角半径',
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
    children: {
      control: false,
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    radius: '12px',
    style: { width: '240px', height: '140px' },
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <RoundCornerExpandedMask {...args}>
      <div className="bg-test" style={{ width: '100%', height: '100%' }} />
    </RoundCornerExpandedMask>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const mask = canvasElement.querySelector<HTMLElement>(
      '.round-corner-expanded-mask',
    );
    await expect(mask).not.toBeNull();
    await expect(mask?.style.borderRadius).toBe(args.radius);
    if (mask) {
      await userEvent.click(mask);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
