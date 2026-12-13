import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import ResponsiveTrack from './ResponsiveTrack';

const meta = preview.meta({
  title: '布局/响应式轨道',
  component: ResponsiveTrack,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    insetX: {
      name: '左右留白 (px)',
      control: { type: 'range', min: 0, max: 64, step: 4 },
    },
    contentWidth: {
      name: '内容道宽 (px)',
      control: { type: 'range', min: 200, max: 1204, step: 16 },
    },
    children: {
      control: false,
    },
  },
  args: {
    insetX: 16,
    contentWidth: 358,
  },
});

export const Default = meta.story({
  name: '移动端全幅留白轨道',
  render: (args) => (
    <div style={{ width: '390px', margin: '24px auto', background: '#000' }}>
      <ResponsiveTrack {...args} style={{ paddingTop: 16, paddingBottom: 16 }}>
        <div
          style={{
            padding: '18px',
            borderRadius: '10px',
            background: '#2d2f2f',
            color: '#e7e7e7',
            fontSize: '14px',
          }}
        >
          外层结构 100% 宽度，内层按 insetX 与 contentWidth 居中对齐
        </div>
      </ResponsiveTrack>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const track = canvasElement.querySelector<HTMLElement>('.responsive-track');
    const lane = canvasElement.querySelector<HTMLElement>(
      '.responsive-track-lane',
    );
    await expect(track).not.toBeNull();
    await expect(lane).not.toBeNull();
    await expect(lane?.style.width).toBe('358px');
  },
});
