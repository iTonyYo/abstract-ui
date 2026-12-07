import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import PaddingBox from './PaddingBox';

const meta = preview.meta({
  title: '布局/内边距盒子',
  component: PaddingBox,
  argTypes: {
    width: {
      name: '宽度',
      control: 'text',
    },
    height: {
      name: '高度',
      control: 'text',
    },
    padding: {
      name: '内边距',
      control: 'text',
    },
    children: {
      name: '内容',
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
    width: '480px',
    height: 'auto',
    padding: '18px 56px',
    style: {
      backgroundColor: '#2C2C2E',
      color: '#F5F5F7',
      borderRadius: '8px',
    },
    children:
      '当外在的发展同内在的发展不能持衡时，加速的更多是外在事物单方面的累积，而非内外结合的产物。这边会导致逐物的问题。逐物时根本没法儿产生真正的效率，后果通常是：累死自己、耗尽资源、乌龙、迷惑于表象、失败。',
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvasElement, args, userEvent }) => {
    const box = canvasElement.querySelector<HTMLElement>('.padding-box');
    await expect(box).not.toBeNull();
    await expect(box?.style.padding).toBe(args.padding);
    if (box) {
      await userEvent.click(box);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
