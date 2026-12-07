import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import './Expanded2ColsLayout.css';

import Expanded2ColsLayout from './Expanded2ColsLayout';

const meta = preview.meta({
  title: '布局/X轴平铺两列布局',
  component: Expanded2ColsLayout,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    split: {
      name: '左列分割比例',
      description: '范围 0~1，左列占 split，右列占 1 - split',
      control: { type: 'range', min: 0.1, max: 0.9, step: 0.02 },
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
    split: 0.68,
    className: 'expanded-two-cols-layout-stories',
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <Expanded2ColsLayout {...args}>
      <p className="bg-aquamarine" />
      <p className="bg-aqua" />
    </Expanded2ColsLayout>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const root = canvasElement.querySelector<HTMLElement>(
      '.expanded-two-cols-layout',
    );
    const leftCol = root?.querySelector<HTMLElement>('.left');
    const rightCol = root?.querySelector<HTMLElement>('.right');
    await expect(leftCol?.style.width).toBe(`${(args.split ?? 0.5) * 100}%`);
    await expect(rightCol).not.toBeNull();
    if (root) {
      await userEvent.click(root);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
