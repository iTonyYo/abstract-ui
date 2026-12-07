import type { MouseEvent } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Image from 'kits/Image';

import CleanHref from './CleanHref';

// 无下划线的链接盒子
const meta = preview.meta({
  title: '组件/无痕迹的链接',
  component: CleanHref,
  argTypes: {
    to: {
      name: '链接地址',
      control: 'text',
    },
    size: {
      name: '尺寸',
      control: 'text',
    },
    children: {
      name: '内容',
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
    to: 'https://qipao.app',
    size: 'auto',
    onClick: fn((e: MouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
    }),
  },
});

export const TextContent = meta.story({
  name: '文字内容',
  args: {
    children: '关于',
  },
  play: async ({ canvas, args, userEvent }) => {
    const link = canvas.getByRole('link', { name: '关于' });
    await expect(link).toHaveAttribute('href', args.to);
    await userEvent.click(link);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const BlockContent = meta.story({
  name: '块元素内容',
  render: (args) => (
    <CleanHref {...args}>
      <div>返回</div>
    </CleanHref>
  ),
  play: async ({ canvas, args, userEvent }) => {
    const link = canvas.getByRole('link', { name: '返回' });
    await userEvent.click(link);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const ImageContent = meta.story({
  name: '图片内容',
  args: {
    className: 'clearfix',
  },
  render: (args) => (
    <CleanHref {...args}>
      <Image
        size="200px"
        src="https://picsum.photos/200"
        alt="示例"
        style={{ float: 'left' }}
      />
    </CleanHref>
  ),
  play: async ({ canvas, args, userEvent }) => {
    const img = canvas.getByAltText('示例');
    await userEvent.click(img);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
