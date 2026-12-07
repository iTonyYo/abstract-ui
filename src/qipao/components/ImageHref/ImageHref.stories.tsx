import type { MouseEvent } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import ImageHref from './ImageHref';

import './ImageHref.stories.css';

const meta = preview.meta({
  title: '组件/图片链接',
  component: ImageHref,
  argTypes: {
    src: {
      name: '图片地址',
      control: 'text',
    },
    to: {
      name: '跳转地址',
      control: 'text',
    },
    size: {
      name: '尺寸',
      control: 'text',
    },
    alt: {
      name: '替代文本',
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
    src: 'https://picsum.photos/200',
    to: 'https://qipao.app',
    size: '200px',
    alt: '示例图片链接',
    className: 'image-href-demo',
    onClick: fn((e: MouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
    }),
  },
});

export const ImageLink = meta.story({
  name: '图片',
  play: async ({ canvas, args, userEvent }) => {
    const link = canvas.getByRole('link');
    await expect(link).toHaveAttribute('href', args.to);
    await userEvent.click(link);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
