import type { ReactNode } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Circle from 'kits/Circle';
import XyCenter from 'layouts/XyCenter';

import SvgPublic24Px from './public-24px.svg';
import SvgClose24Px from './close-24px.svg';
import SvgEdit24Px from './create-24px.svg';
import SvgIcon from './SvgIcon';

function Box({ children }: { children: ReactNode }) {
  return (
    <Circle
      size="50px"
      style={{
        position: 'relative',
        background: '#2C2C2E',
        boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.12)',
      }}
    >
      <XyCenter>{children}</XyCenter>
    </Circle>
  );
}

const meta = preview.meta({
  title: '气泡/组件/矢量图标',
  component: SvgIcon,
  argTypes: {
    src: {
      name: '图标资源',
      options: [SvgPublic24Px, SvgClose24Px, SvgEdit24Px],
      control: {
        type: 'select',
        labels: {
          [SvgPublic24Px]: '公开',
          [SvgClose24Px]: '关闭',
          [SvgEdit24Px]: '编辑',
        },
      },
    },
    size: {
      name: '图标尺寸',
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
    src: SvgPublic24Px,
    size: '24px',
    onClick: fn(),
  },
});

export const PublicIcon = meta.story({
  name: '公开',
  args: {
    src: SvgPublic24Px,
    size: '24px',
    className: 'icon-public',
  },
  render: (args) => (
    <Box>
      <SvgIcon {...args} />
    </Box>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const icon = canvasElement.querySelector<HTMLElement>('.svg-icon');
    await expect(icon).not.toBeNull();
    await expect(icon?.style.width).toBe(args.size);
    if (icon) {
      await userEvent.click(icon);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const CloseIcon = meta.story({
  name: '关闭',
  args: {
    src: SvgClose24Px,
    size: '12px',
    className: 'icon-close',
  },
  render: (args) => (
    <Box>
      <SvgIcon {...args} />
    </Box>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const icon = canvasElement.querySelector<HTMLElement>('.svg-icon');
    await expect(icon?.style.width).toBe(args.size);
    if (icon) {
      await userEvent.click(icon);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const EditIcon = meta.story({
  name: '编辑',
  args: {
    src: SvgEdit24Px,
    size: '12px',
    className: 'icon-edit',
  },
  render: (args) => (
    <Box>
      <SvgIcon {...args} />
    </Box>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const icon = canvasElement.querySelector<HTMLElement>('.svg-icon');
    await expect(icon?.style.width).toBe(args.size);
    if (icon) {
      await userEvent.click(icon);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
