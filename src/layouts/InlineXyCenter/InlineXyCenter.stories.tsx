import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import InlineXyCenter from './InlineXyCenter';

const meta = preview.meta({
  title: '布局/内联水平、垂直居中',
  component: InlineXyCenter,
  argTypes: {
    children: {
      name: '内联内容',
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
    children: '居中内联文案',
    style: {
      width: '240px',
      height: '80px',
      backgroundColor: '#2C2C2E',
      color: '#F5F5F7',
      borderRadius: '8px',
      fontSize: '14px',
    },
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvas, args, userEvent }) => {
    const label =
      typeof args.children === 'string' ? args.children : '居中内联文案';
    const text = canvas.getByText(label);
    await expect(text).toBeInTheDocument();
    await userEvent.click(text);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
