import type { MouseEvent } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Brick from './Brick';
import collections from './collections';

import './Brick.css';
import './Demo.css';

const meta = preview.meta({
  title: '气泡/组件/砖块',
  component: Brick,
  argTypes: {
    data: {
      name: '砖块数据',
      description: '包含 title、cover、description、sturl',
      control: 'object',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    onClick: {
      table: { category: '事件' },
    },
    onContextMenu: {
      table: { category: '事件' },
    },
  },
  args: {
    data: collections[0],
    className: 'brick-demo',
    onClick: fn((e: MouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
    }),
    onContextMenu: fn((e: MouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
    }),
  },
});

export const Full = meta.story({
  name: '完整',
  args: {
    data: collections[0],
  },
  play: async ({ canvasElement, args, userEvent }) => {
    const link = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    await expect(link).not.toBeNull();
    await expect(link).toHaveClass('has-cover', 'has-title', 'has-description');
    if (link) {
      await userEvent.click(link);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const NoTitle = meta.story({
  name: '无标题',
  args: {
    data: collections[1],
  },
  play: async ({ canvasElement }) => {
    const link = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    await expect(link).toHaveClass('has-cover', 'no-title', 'has-description');
  },
});

export const NoCover = meta.story({
  name: '无封面',
  args: {
    data: collections[2],
  },
  play: async ({ canvasElement }) => {
    const link = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    await expect(link).toHaveClass('no-cover', 'has-title', 'has-description');
  },
});

export const NoDescription = meta.story({
  name: '无描述',
  args: {
    data: collections[3],
  },
  play: async ({ canvasElement }) => {
    const link = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    await expect(link).toHaveClass('has-cover', 'has-title', 'no-description');
  },
});

export const OnlyTitle = meta.story({
  name: '只有标题',
  args: {
    data: collections[4],
  },
  play: async ({ canvasElement }) => {
    const link = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    await expect(link).toHaveClass('no-cover', 'has-title', 'no-description');
  },
});

export const OnlyCover = meta.story({
  name: '只有封面',
  args: {
    data: collections[5],
  },
  play: async ({ canvasElement }) => {
    const link = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    await expect(link).toHaveClass('has-cover', 'no-title', 'no-description');
  },
});

export const OnlyDescription = meta.story({
  name: '只有描述',
  args: {
    data: collections[6],
  },
  play: async ({ canvasElement }) => {
    const link = canvasElement.querySelector<HTMLAnchorElement>('.brick');
    await expect(link).toHaveClass('no-cover', 'no-title', 'has-description');
  },
});
