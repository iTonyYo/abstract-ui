import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import YGutter from './YGutter';

const meta = preview.meta({
  title: '布局/纵向间距',
  component: YGutter,
  argTypes: {
    height: {
      name: '间距高度',
      description: '支持 CSS 长度字符串（如 "24px"）或像素数值',
      control: 'text',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    style: {
      name: '内联样式',
      control: 'object',
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    height: '24px',
    style: { backgroundColor: 'rgba(10, 132, 255, 0.25)' },
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <div style={{ width: '240px' }}>
      <div
        style={{
          height: '36px',
          backgroundColor: '#2C2C2E',
          borderRadius: '6px',
          lineHeight: '36px',
          textAlign: 'center',
          fontSize: '13px',
        }}
      >
        上方模块
      </div>
      <YGutter {...args} />
      <div
        style={{
          height: '36px',
          backgroundColor: '#2C2C2E',
          borderRadius: '6px',
          lineHeight: '36px',
          textAlign: 'center',
          fontSize: '13px',
        }}
      >
        下方模块
      </div>
    </div>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const gutter = canvasElement.querySelector<HTMLElement>('.y-gutter');
    await expect(gutter).not.toBeNull();
    await expect(gutter?.style.height).toBe(String(args.height));
    if (gutter) {
      await userEvent.click(gutter);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
