import type { ReactNode } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Circle from 'kits/Circle';
import XyCenter from 'layouts/XyCenter';

import BitmapIcon from './BitmapIcon';

import icon from './icon.png';
import icon2x from './icon@2x.png';

function Box({ children }: { children: ReactNode }) {
  return (
    <Circle size="50px" style={{ position: 'relative', background: '#363636' }}>
      <XyCenter>{children}</XyCenter>
    </Circle>
  );
}

const meta = preview.meta({
  title: '气泡/组件/位图图标',
  component: BitmapIcon,
  argTypes: {
    size: {
      name: '图标尺寸',
      description: '单值表示正方形，双值表示宽高（如 "28px 22px"）',
      control: 'text',
    },
    src: {
      name: '1x 图片地址',
      control: 'text',
    },
    xsrc: {
      name: '2x Retina 图片地址',
      control: 'text',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    size: '28px 22px',
    src: icon,
    xsrc: icon2x,
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <Box>
      <BitmapIcon {...args} />
    </Box>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const iconEl = canvasElement.querySelector<HTMLElement>('.bitmap-icon');
    await expect(iconEl).not.toBeNull();
    await expect(iconEl?.style.width).toBe('28px');
    await expect(iconEl?.style.height).toBe('22px');
    if (iconEl) {
      await userEvent.click(iconEl);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
