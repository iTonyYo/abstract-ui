import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Scrim from 'components/Scrim';
import WindowFrame from 'components/WindowFrame';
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
    onClose: fn(),
  },
});

export const Default = meta.story({
  name: '居中模态弹层',
  render: (args) => (
    <CenterOverlay {...args} backdrop={<Scrim onClick={args.onClose} />}>
      <WindowFrame width="300px" title="居中浮窗" onClose={args.onClose}>
        <PaddingBox padding="20px">
          <div style={{ color: '#c4c4c4', fontSize: '13px' }}>
            居中定位层本身不含任何业务语义，支持点击遮罩或按 Escape 关闭。
          </div>
        </PaddingBox>
      </WindowFrame>
    </CenterOverlay>
  ),
  play: async ({ canvas, canvasElement, args, userEvent }) => {
    await expect(canvas.getByRole('dialog')).toBeInTheDocument();
    const scrim = canvasElement.querySelector<HTMLElement>('.scrim');
    await expect(scrim).not.toBeNull();
    if (scrim) {
      await userEvent.click(scrim);
    }
    await expect(args.onClose).toHaveBeenCalledTimes(1);
  },
});
