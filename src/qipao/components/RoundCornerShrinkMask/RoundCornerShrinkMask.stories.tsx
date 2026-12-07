import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';
import SimpleBar from 'simplebar-react';
import 'simplebar-react/dist/simplebar.min.css';

import ShrinkPanel from 'components/ShrinkPanel';
import CtxMenu from 'components/CtxMenu';

import CongruentGrid from 'layouts/CongruentGrid';

import RoundCornerShrinkMask from './RoundCornerShrinkMask';

const meta = preview.meta({
  title: '组件/圆角收缩遮罩',
  component: RoundCornerShrinkMask,
  argTypes: {
    radius: {
      name: '圆角半径',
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
    radius: '6px',
    style: { backgroundColor: '#2D2F2F' },
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <RoundCornerShrinkMask {...args}>
      <SimpleBar style={{ maxHeight: 384, width: 240 }}>
        <ShrinkPanel radius={args.radius} padding="15px" bgColor="#2D2F2F">
          <CongruentGrid
            width="210px"
            rowHeight="112px"
            columnWidth="70px"
            style={{ backgroundColor: '#2D2F2F' }}
          >
            {Array.from({ length: 17 }, (_, idx) => (
              <CtxMenu key={idx} />
            ))}
          </CongruentGrid>
        </ShrinkPanel>
      </SimpleBar>
    </RoundCornerShrinkMask>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const mask = canvasElement.querySelector<HTMLElement>(
      '.round-corner-shrink-mask',
    );
    await expect(mask).not.toBeNull();
    await expect(mask?.style.borderRadius).toBe(args.radius);
    if (mask) {
      await userEvent.click(mask);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
