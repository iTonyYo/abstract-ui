import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import XyCenter from 'layouts/XyCenter';
import Stack from 'layouts/Stack';

import Circle from 'kits/Circle';

const meta = preview.meta({
  title: '布局/水平、垂直居中',
  component: XyCenter,
  argTypes: {
    className: {
      name: '自定义类名',
      control: 'text',
    },
    children: {
      control: false,
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    onClick: fn(),
  },
});

export const CenteredCircle = meta.story({
  name: '圆点处的小圆',
  render: (args) => (
    <Stack size="250px">
      <Circle size="250px" className="bg-test" />

      <XyCenter {...args}>
        <Circle size="128px" className="bg-test-2" />
      </XyCenter>
    </Stack>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const center = canvasElement.querySelector<HTMLElement>('.xy-center');
    await expect(center).not.toBeNull();
    if (center) {
      await userEvent.click(center);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
