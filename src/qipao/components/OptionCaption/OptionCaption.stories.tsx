import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import OptionCaption from './OptionCaption.tsx';

const meta = preview.meta({
  title: '气泡/组件/双行选项文案',
  component: OptionCaption,
  argTypes: {
    label: {
      name: '主文案',
      control: 'text',
    },
    description: {
      name: '副说明',
      control: 'text',
    },
  },
  args: {
    label: '主选项标题',
    description: '简短的辅助说明文案，可按需省略',
  },
});

export const Default = meta.story({
  name: '带副说明',
  render: (args) => (
    <div style={{ width: '240px', color: '#e7e7e7' }}>
      <OptionCaption {...args} />
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('主选项标题')).toBeInTheDocument();
    await expect(
      canvas.getByText('简短的辅助说明文案，可按需省略'),
    ).toBeInTheDocument();
  },
});
