import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import ShrinkPanel from './ShrinkPanel';

const meta = preview.meta({
  title: '组件/收缩面板',
  component: ShrinkPanel,
  argTypes: {
    radius: {
      name: '圆角半径',
      control: 'text',
    },
    padding: {
      name: '内边距',
      control: 'text',
    },
    bgColor: {
      name: '背景色',
      control: 'color',
    },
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
    radius: '6px',
    padding: '15px',
    bgColor: '#2D2F2F',
    children: null,
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <ShrinkPanel {...args}>
      <div
        style={{
          width: '100px',
          height: '100px',
          borderRadius: '8px',
          background: 'linear-gradient(135deg, #0A84FF 0%, #64D2FF 100%)',
          boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.2)',
        }}
      />
    </ShrinkPanel>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const panel = canvasElement.querySelector<HTMLElement>('.shrink-panel');
    await expect(panel).not.toBeNull();
    await expect(panel?.style.borderRadius).toBe(args.radius);
    await expect(panel?.style.padding).toBe(args.padding);
    if (panel) {
      await userEvent.click(panel);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
