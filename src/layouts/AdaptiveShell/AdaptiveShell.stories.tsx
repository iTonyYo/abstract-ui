import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import DrawerToggleButton from 'components/DrawerToggleButton';
import Scrim from 'components/Scrim';
import AdaptiveShell from './AdaptiveShell';

const meta = preview.meta({
  title: '布局/自适应布局壳',
  component: AdaptiveShell,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    sidebarVisible: {
      name: '显示侧栏',
      control: 'boolean',
    },
    sidebarMode: {
      name: '侧栏形态',
      control: { type: 'inline-radio' },
      options: ['docked', 'drawer'],
    },
    sidebarWidth: {
      name: '停靠侧栏宽 (px)',
      control: { type: 'range', min: 220, max: 380, step: 10 },
    },
    main: { control: false },
    sidebar: { control: false },
    drawerTrigger: { control: false },
    drawerBackdrop: { control: false },
  },
  args: {
    sidebarVisible: true,
    sidebarMode: 'docked',
    sidebarWidth: 280,
    main: null,
  },
});

export const DockedDesktop = meta.story({
  name: '桌面常驻侧栏',
  render: (args) => (
    <div style={{ width: '100%', height: '320px', position: 'relative' }}>
      <AdaptiveShell
        {...args}
        main={
          <div style={{ padding: 24, color: '#F5F5F7', fontSize: 14 }}>
            主内容区域（自动预留右侧停靠宽度）
          </div>
        }
        sidebar={
          <div
            style={{
              height: '100%',
              padding: 20,
              background: '#121212',
              color: '#A1A1A6',
              fontSize: 14,
            }}
          >
            常驻侧边栏
          </div>
        }
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const dock = canvasElement.querySelector<HTMLElement>(
      '.adaptive-shell-sidebar-dock',
    );
    await expect(dock).not.toBeNull();
  },
});

export const MobileDrawer = meta.story({
  name: '移动端抽屉收纳',
  args: {
    sidebarMode: 'drawer',
  },
  render: (args) => {
    const [open, setOpen] = useState(false);

    return (
      <div style={{ width: '100%', height: '320px', position: 'relative' }}>
        <AdaptiveShell
          {...args}
          drawerOpen={open}
          onDrawerClose={() => setOpen(false)}
          drawerBackdrop={<Scrim onClick={() => setOpen(false)} />}
          drawerTrigger={
            <DrawerToggleButton
              expanded={open}
              onClick={() => setOpen((v) => !v)}
            />
          }
          main={
            <div style={{ padding: 24, color: '#F5F5F7', fontSize: 14 }}>
              主内容区 100% 宽度，点击右上角按钮唤出抽屉
            </div>
          }
          sidebar={
            <div
              style={{
                height: '100%',
                padding: 20,
                background: '#121212',
                color: '#F5F5F7',
                fontSize: 14,
              }}
            >
              抽屉侧边栏
            </div>
          }
        />
      </div>
    );
  },
  play: async ({ canvasElement, userEvent }) => {
    const trigger = canvasElement.querySelector<HTMLButtonElement>(
      '.drawer-toggle-button',
    );
    await expect(trigger).not.toBeNull();
    if (trigger) {
      await userEvent.click(trigger);
      const panel = canvasElement.querySelector<HTMLElement>(
        '.slide-over-drawer-panel',
      );
      await expect(panel).toHaveClass('is-open');
    }
  },
});
