import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import SingleLineText from './SingleLineText';

const meta = preview.meta({
  title: '组件/单行文本',
  component: SingleLineText,
  argTypes: {
    size: {
      name: '字号',
      control: 'text',
    },
    children: {
      name: '文本内容',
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
    size: '14px',
    style: { width: '180px' },
    children:
      '当外在的发展同内在的发展不能持衡时，加速的更多是外在事物单方面的累积，而非内外结合的产物。这边会导致逐物的问题。逐物时根本没法儿产生真正的效率，后果通常是：累死自己、耗尽资源、乌龙、迷惑于表象、失败。',
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvasElement, args, userEvent }) => {
    const textEl =
      canvasElement.querySelector<HTMLElement>('.single-line-text');
    await expect(textEl).not.toBeNull();
    await expect(textEl?.style.fontSize).toBe(args.size);
    await expect(textEl?.style.textOverflow).toBe('ellipsis');
    await expect(textEl?.style.whiteSpace).toBe('nowrap');
    if (textEl) {
      await userEvent.click(textEl);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
