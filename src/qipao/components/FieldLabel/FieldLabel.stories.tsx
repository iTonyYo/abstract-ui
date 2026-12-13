import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import FieldLabel from './FieldLabel.tsx';

const meta = preview.meta({
  title: '气泡/组件/字段标签',
  component: FieldLabel,
  argTypes: {
    children: {
      name: '标签文案',
      control: 'text',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
  },
  args: {
    children: '当前访问权限',
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvas, args }) => {
    const label =
      typeof args.children === 'string' ? args.children : '当前访问权限';
    await expect(canvas.getByText(label)).toBeInTheDocument();
  },
});
