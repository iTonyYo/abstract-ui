import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import ShrinkPanel from 'components/ShrinkPanel';

import CongruentGrid from 'layouts/CongruentGrid';

import CtxMenu from './CtxMenu';

const meta = preview.meta({
  title: '气泡/组件/右键面板按钮',
  component: CtxMenu,
  argTypes: {
    className: {
      name: '自定义类名',
      control: 'text',
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    onClick: fn(),
  },
});

export const SingleButton = meta.story({
  name: '右键按钮',
  play: async ({ canvasElement, args, userEvent }) => {
    const btn = canvasElement.querySelector<HTMLElement>('.ctx-menu');
    await expect(btn).not.toBeNull();
    if (btn) {
      await userEvent.hover(btn);
      await expect(btn).toHaveClass('hover');
      await userEvent.click(btn);
      await userEvent.unhover(btn);
      await expect(btn).not.toHaveClass('hover');
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const GridButtons = meta.story({
  name: '使用网格组织的右键按钮',
  render: (args) => (
    <ShrinkPanel radius="6px" padding="15px" bgColor="#2D2F2F">
      <CongruentGrid
        width="210px"
        rowHeight="112px"
        columnWidth="70px"
        style={{ backgroundColor: '#2D2F2F' }}
      >
        {Array.from({ length: 17 }, (_, idx) => (
          <CtxMenu key={idx} {...args} />
        ))}
      </CongruentGrid>
    </ShrinkPanel>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const btns = canvasElement.querySelectorAll<HTMLElement>('.ctx-menu');
    await expect(btns).toHaveLength(17);
    await userEvent.click(btns[0]);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
