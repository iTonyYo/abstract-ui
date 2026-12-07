import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Alert from './Alert';

const meta = preview.meta({
  title: '气泡/组件/警示',
  component: Alert,
  argTypes: {
    padding: {
      name: '内边距',
      control: 'text',
    },
    children: {
      name: '消息',
      control: 'text',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    padding: '16px 16px',
    children: '验证码不存在',
    onClick: fn(),
  },
});

export const Message = meta.story({
  name: '提示信息',
  play: async ({ canvas, args, userEvent }) => {
    const message =
      typeof args.children === 'string' ? args.children : '验证码不存在';
    const alertText = canvas.getByText(message);
    await expect(alertText).toBeInTheDocument();
    await userEvent.click(alertText);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
