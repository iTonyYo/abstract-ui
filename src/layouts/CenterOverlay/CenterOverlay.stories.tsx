import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Scrim from 'components/Scrim';
import WindowFrame, { WINDOW_FRAME_DRAG_HANDLE } from 'components/WindowFrame';
import PaddingBox from 'layouts/PaddingBox';

import CenterOverlay from './CenterOverlay.tsx';

const meta = preview.meta({
  title: '布局/居中遮罩层',
  component: CenterOverlay,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    open: {
      name: '是否展开',
      control: 'boolean',
    },
    label: {
      name: '无障碍标题',
      control: 'text',
    },
    draggable: {
      name: '是否允许拖拽',
      control: 'boolean',
    },
    dragHandle: {
      name: '拖拽手柄选择器',
      control: 'text',
    },
    backdrop: {
      control: false,
    },
    children: {
      control: false,
    },
    onClose: {
      table: { category: '事件' },
    },
  },
  args: {
    open: true,
    label: '示例浮窗',
    draggable: false,
    dragHandle: WINDOW_FRAME_DRAG_HANDLE,
    onClose: fn(),
  },
});

export const Default = meta.story({
  name: '可拖拽居中模态弹层',
  render: (args) => (
    <CenterOverlay
      {...args}
      dragCancel=".btn-close-piece-window, button, input, textarea, select, a, [contenteditable='true']"
      backdrop={<Scrim onClick={args.onClose} />}
    >
      <WindowFrame
        width="300px"
        title="可拖拽居中浮窗"
        draggableHandle
        onClose={args.onClose}
      >
        <PaddingBox padding="20px">
          <div style={{ color: '#c4c4c4', fontSize: '13px', lineHeight: 1.55 }}>
            按住上方标题栏即可在视口安全区内拖拽；支持点击遮罩或按 Escape
            关闭，重开自动居中复位。
          </div>
        </PaddingBox>
      </WindowFrame>
    </CenterOverlay>
  ),
  play: async ({ canvas, canvasElement, args, userEvent }) => {
    await expect(canvas.getByRole('dialog')).toBeInTheDocument();
    await expect(
      canvasElement.querySelector('.center-overlay-draggable.react-draggable'),
    ).not.toBeNull();
    await expect(
      canvasElement.querySelector('.title-bar.is-draggable'),
    ).not.toBeNull();

    const scrim = canvasElement.querySelector<HTMLElement>('.scrim');
    await expect(scrim).not.toBeNull();
    if (scrim) {
      await userEvent.click(scrim);
    }
    await expect(args.onClose).toHaveBeenCalledTimes(1);
  },
});

export const StaticModal = meta.story({
  name: '静态不可拖拽弹层',
  args: {
    draggable: false,
    dragHandle: undefined,
  },
  render: (args) => (
    <CenterOverlay {...args} backdrop={<Scrim onClick={args.onClose} />}>
      <WindowFrame width="300px" title="静态浮窗" onClose={args.onClose}>
        <PaddingBox padding="20px">
          <div style={{ color: '#c4c4c4', fontSize: '13px' }}>
            不传入 draggable / dragHandle 时保持纯静态居中展示，零拖拽包装开销。
          </div>
        </PaddingBox>
      </WindowFrame>
    </CenterOverlay>
  ),
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('dialog')).toBeInTheDocument();
    await expect(
      canvasElement.querySelector('.center-overlay-draggable'),
    ).toBeNull();
  },
});
