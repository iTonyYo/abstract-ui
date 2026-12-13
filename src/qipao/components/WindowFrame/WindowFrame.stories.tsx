import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import PaddingBox from 'layouts/PaddingBox';

import WindowFrame from './WindowFrame.tsx';

const meta = preview.meta({
  title: '气泡/组件/窗体外壳',
  component: WindowFrame,
  argTypes: {
    width: {
      name: '宽度',
      control: 'text',
    },
    height: {
      name: '高度',
      control: 'text',
    },
    title: {
      name: '标题',
      control: 'text',
    },
    draggableHandle: {
      name: '标题栏显示拖拽手势',
      control: 'boolean',
    },
    onClose: {
      table: { category: '事件' },
    },
  },
  args: {
    width: '300px',
    title: '窗体外壳',
    draggableHandle: false,
    onClose: fn(),
  },
});

export const Default = meta.story({
  name: '纯外观窗体外壳',
  render: (args) => (
    <WindowFrame {...args}>
      <PaddingBox padding="20px">
        <div style={{ color: '#c4c4c4', fontSize: '13px' }}>
          只负责圆角深色外壳与标题栏，定位与拖拽完全交给外层布局容器。
        </div>
      </PaddingBox>
    </WindowFrame>
  ),
  play: async ({ canvas, canvasElement, args, userEvent }) => {
    await expect(canvas.getByText(args.title)).toBeInTheDocument();
    const closeBtn = canvasElement.querySelector<HTMLElement>(
      '.btn-close-piece-window',
    );
    await expect(closeBtn).not.toBeNull();
    if (closeBtn) {
      await userEvent.click(closeBtn);
    }
    await expect(args.onClose).toHaveBeenCalledTimes(1);
  },
});

export const DraggableTitleHandle = meta.story({
  name: '带拖拽标题栏手势',
  args: {
    title: '可拖拽窗体外壳',
    draggableHandle: true,
  },
  render: (args) => (
    <WindowFrame {...args}>
      <PaddingBox padding="20px">
        <div style={{ color: '#c4c4c4', fontSize: '13px' }}>
          启用 draggableHandle 后标题栏显示移动手势，可配合 DraggableBox 或
          CenterOverlay 使用。
        </div>
      </PaddingBox>
    </WindowFrame>
  ),
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText('可拖拽窗体外壳')).toBeInTheDocument();
    await expect(
      canvasElement.querySelector('.title-bar.is-draggable'),
    ).not.toBeNull();
  },
});
