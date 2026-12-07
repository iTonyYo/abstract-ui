import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import CtxMenu from 'components/CtxMenu';

import CtxMenuPanel from './CtxMenuPanel';

const meta = preview.meta({
  title: '气泡/组件/右键面板',
  component: CtxMenuPanel,
  argTypes: {
    className: {
      name: '自定义类名',
      control: 'text',
    },
    children: {
      control: false,
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    className: 'collection-context-menu',
    children: null,
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <CtxMenuPanel {...args}>
      {Array.from({ length: 17 }, (_, idx) => (
        <CtxMenu key={idx} />
      ))}
    </CtxMenuPanel>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const panel = canvasElement.querySelector<HTMLElement>('.ctx-menu-panel');
    await expect(panel).not.toBeNull();
    const btns = canvasElement.querySelectorAll<HTMLElement>('.ctx-menu');
    await expect(btns).toHaveLength(17);
    await userEvent.click(btns[0]);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
