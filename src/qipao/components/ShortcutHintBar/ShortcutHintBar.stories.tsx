import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import ShortcutHintBar from './ShortcutHintBar.tsx';

const meta = preview.meta({
  title: '气泡/组件/快捷键提示栏',
  component: ShortcutHintBar,
  argTypes: {
    items: {
      name: '提示项列表',
      control: 'object',
    },
  },
  args: {
    items: [
      { keys: ['Shift', '?'], label: '打开 / 关闭' },
      { keys: ['Esc'], label: '关闭' },
    ],
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <div style={{ width: '280px' }}>
      <ShortcutHintBar {...args} />
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Shift')).toBeInTheDocument();
    await expect(canvas.getByText('?')).toBeInTheDocument();
    await expect(canvas.getByText('Esc')).toBeInTheDocument();
    await expect(canvas.getByText('打开 / 关闭')).toBeInTheDocument();
  },
});
