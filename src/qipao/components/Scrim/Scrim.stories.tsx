import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Scrim from './Scrim';

const meta = preview.meta({
  title: '气泡/组件/遮罩层',
  component: Scrim,
  argTypes: {
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <div
      style={{
        position: 'relative',
        width: 280,
        height: 140,
        background: 'linear-gradient(135deg, #2d2f2f, #4a4e4e)',
        borderRadius: 10,
        overflow: 'hidden',
      }}
    >
      <Scrim {...args} />
    </div>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const el = canvasElement.querySelector<HTMLElement>('.scrim');
    await expect(el).not.toBeNull();
    if (el) {
      await userEvent.click(el);
      await expect(args.onClick).toHaveBeenCalled();
    }
  },
});
