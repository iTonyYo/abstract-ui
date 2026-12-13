import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import DrawerToggleButton from 'components/DrawerToggleButton';
import Scrim from 'components/Scrim';
import SlideOverDrawer from './SlideOverDrawer';

const meta = preview.meta({
  title: '布局/侧滑抽屉',
  component: SlideOverDrawer,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    open: {
      name: '展开状态',
      control: 'boolean',
    },
    width: {
      name: '抽屉宽度 (px)',
      control: { type: 'range', min: 220, max: 420, step: 10 },
    },
    label: {
      name: '无障碍标签',
      control: 'text',
    },
    onClose: {
      table: { category: '事件' },
    },
    backdrop: {
      control: false,
    },
    children: {
      control: false,
    },
  },
  args: {
    open: false,
    width: 300,
    label: '清单抽屉',
    onClose: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => {
    const [open, setOpen] = useState(args.open);
    const handleClose = () => {
      setOpen(false);
      args.onClose();
    };

    return (
      <div style={{ padding: 24 }}>
        <DrawerToggleButton
          expanded={open}
          onClick={() => setOpen((v) => !v)}
        />
        <SlideOverDrawer
          {...args}
          open={open}
          onClose={handleClose}
          backdrop={<Scrim onClick={handleClose} />}
        >
          <div
            style={{
              height: '100%',
              padding: 20,
              background: '#121212',
              color: '#F5F5F7',
              fontSize: 14,
            }}
          >
            抽屉内容区域（支持点击遮罩或按 Escape 关闭）
          </div>
        </SlideOverDrawer>
      </div>
    );
  },
  play: async ({ canvasElement, userEvent }) => {
    const toggle = canvasElement.querySelector<HTMLButtonElement>(
      '.drawer-toggle-button',
    );
    const panel = canvasElement.querySelector<HTMLElement>(
      '.slide-over-drawer-panel',
    );
    await expect(toggle).not.toBeNull();
    await expect(panel).not.toBeNull();
    if (toggle) {
      await userEvent.click(toggle);
      await expect(panel).toHaveClass('is-open');
    }
  },
});
