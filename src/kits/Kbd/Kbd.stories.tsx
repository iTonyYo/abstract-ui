import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import Kbd from './Kbd.tsx';

const meta = preview.meta({
  title: '组件/按键帽',
  component: Kbd,
  argTypes: {
    children: {
      name: '按键文案',
      control: 'text',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
  },
  args: {
    children: 'Shift',
  },
});

export const Default = meta.story({
  name: '单键展示',
  play: async ({ canvas, args }) => {
    const label = typeof args.children === 'string' ? args.children : 'Shift';
    await expect(canvas.getByText(label)).toBeInTheDocument();
  },
});

export const Combo = meta.story({
  name: '组合键示例',
  render: () => (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        color: '#8b8d8d',
      }}
    >
      <Kbd>Shift</Kbd>
      <span>+</span>
      <Kbd>?</Kbd>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Shift')).toBeInTheDocument();
    await expect(canvas.getByText('?')).toBeInTheDocument();
  },
});
