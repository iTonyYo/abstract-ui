import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import DrawerToggleButton from './DrawerToggleButton';

const meta = preview.meta({
  title: '气泡/组件/抽屉开关按钮',
  component: DrawerToggleButton,
  argTypes: {
    expanded: {
      name: '展开态',
      control: 'boolean',
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    expanded: false,
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => {
    const [expanded, setExpanded] = useState(args.expanded);

    return (
      <DrawerToggleButton
        {...args}
        expanded={expanded}
        onClick={(e) => {
          setExpanded((v) => !v);
          args.onClick?.(e);
        }}
      />
    );
  },
  play: async ({ canvasElement, args, userEvent }) => {
    const btn = canvasElement.querySelector<HTMLButtonElement>(
      '.drawer-toggle-button',
    );
    await expect(btn).not.toBeNull();
    await expect(btn?.getAttribute('aria-expanded')).toBe('false');
    if (btn) {
      await userEvent.click(btn);
      await expect(btn.getAttribute('aria-expanded')).toBe('true');
      await expect(args.onClick).toHaveBeenCalled();
    }
  },
});
