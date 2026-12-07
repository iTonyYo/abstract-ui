import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Image from './Image';

const meta = preview.meta({
  title: '组件/图片',
  component: Image,
  argTypes: {
    src: {
      name: '图片地址',
      control: 'text',
    },
    size: {
      name: '尺寸',
      description:
        '单值表示正方形（如 "200px"），双值表示宽高（如 "240px 160px"）',
      control: 'text',
    },
    alt: {
      name: '替代文本',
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
    src: 'https://picsum.photos/200',
    size: '200px',
    alt: '示例图片',
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvas, args, userEvent }) => {
    const img = canvas.getByAltText(args.alt ?? '示例图片');
    await expect(img).toBeInTheDocument();
    await expect(img).toHaveStyle({ width: '200px', height: '200px' });
    await userEvent.click(img);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
