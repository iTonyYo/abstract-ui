import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import TiledPanel from './TiledPanel';

const meta = preview.meta({
  title: '组件/平铺面板',
  component: TiledPanel,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    className: {
      name: '背景类名',
      control: 'select',
      options: [
        'bg-test-fill-radial-gradient',
        'bg-test',
        'bg-test-2',
        'bg-aqua',
        'bg-aquamarine',
      ],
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
    className: 'bg-test-fill-radial-gradient',
    style: {
      position: 'fixed',
      top: 0,
      left: 0,
    },
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: ({ onClick, ...rest }) => (
    <TiledPanel
      {...rest}
      onClick={(event) => {
        // 避免 Storybook Actions 经 telejson 序列化 SyntheticEvent.view(window) 触碰已弃用的 window.fence
        (
          onClick as
            ((detail: { type: string; button: number }) => void) | undefined
        )?.({
          type: event.type,
          button: event.button,
        });
      }}
    />
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const panel = canvasElement.querySelector<HTMLElement>('.tiled-panel');
    await expect(panel).not.toBeNull();
    if (panel) {
      await userEvent.click(panel);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
