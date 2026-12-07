import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Stack from 'layouts/Stack';
import Circle from 'kits/Circle';

const meta = preview.meta({
  title: '布局/层叠',
  component: Stack,
  argTypes: {
    size: {
      name: '尺寸',
      description:
        '单值表示正方形（如 "250px"），双值表示宽高（如 "300px 200px"）',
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
    children: {
      control: false,
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    size: '250px',
    children: null,
    onClick: fn(),
  },
});

export const TwoCircles = meta.story({
  name: '两层圆',
  render: (args) => (
    <div className="clearfix">
      <Circle size={args.size ?? '250px'} className="left bg-test" />
      <Circle size={args.size ?? '250px'} className="left bg-test-2" />

      <Stack {...args} className="left">
        <Circle size={args.size ?? '250px'} className="bg-test" />
        <Circle size={args.size ?? '250px'} className="bg-test-2" />
      </Stack>
    </div>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const stack = canvasElement.querySelector<HTMLElement>('.stack');
    await expect(stack).not.toBeNull();
    const layers = stack?.querySelectorAll('.layer');
    await expect(layers).toHaveLength(2);
    if (stack) {
      await userEvent.click(stack);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
