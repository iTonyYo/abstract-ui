import type { MouseEvent } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import ButtonOpenCollection from './ButtonOpenCollection';

const meta = preview.meta({
  title: '气泡/组件/切换清单的按钮',
  component: ButtonOpenCollection,
  argTypes: {
    children: {
      name: '清单名称',
      control: 'text',
    },
    showNotifer: {
      name: '显示更新小红点',
      control: 'boolean',
    },
    showLogo: {
      name: '显示右侧图标',
      control: 'boolean',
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
    className: 'default',
    children: '上次打开的清单',
    showNotifer: true,
    showLogo: true,
    onClick: fn(),
    onContextMenu: fn((e: MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
    }),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvas, canvasElement, args, userEvent }) => {
    const text =
      typeof args.children === 'string' ? args.children : '上次打开的清单';
    const label = canvas.getByText(text);
    await expect(label).toBeInTheDocument();
    await expect(
      canvasElement.querySelector('.clcn-updated-notifier'),
    ).not.toBeNull();
    await expect(canvasElement.querySelector('.clcn-logo')).not.toBeNull();
    await userEvent.click(label);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const NoUpdate = meta.story({
  name: '没有更新',
  args: {
    showNotifer: false,
    showLogo: true,
  },
  play: async ({ canvas, canvasElement, args, userEvent }) => {
    const text =
      typeof args.children === 'string' ? args.children : '上次打开的清单';
    await expect(
      canvasElement.querySelector('.clcn-updated-notifier'),
    ).toBeNull();
    await expect(canvasElement.querySelector('.clcn-logo')).not.toBeNull();
    await userEvent.click(canvas.getByText(text));
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const NoLogo = meta.story({
  name: '没有标志',
  args: {
    showNotifer: false,
    showLogo: false,
  },
  play: async ({ canvas, canvasElement, args, userEvent }) => {
    const text =
      typeof args.children === 'string' ? args.children : '上次打开的清单';
    await expect(
      canvasElement.querySelector('.clcn-updated-notifier'),
    ).toBeNull();
    await expect(canvasElement.querySelector('.clcn-logo')).toBeNull();
    await userEvent.click(canvas.getByText(text));
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
