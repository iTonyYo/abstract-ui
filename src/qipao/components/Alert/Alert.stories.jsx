import preview from '#.storybook/preview';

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
  },
});

export const Message = meta.story({
  name: '提示信息',
  args: {
    padding: '16px 16px',
    children: '验证码不存在',
  },
});
