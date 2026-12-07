import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import ExpandedBlockRadioChoice from './ExpandedBlockRadioChoice';

const meta = preview.meta({
  title: '气泡/组件/平铺块单选项',
  component: ExpandedBlockRadioChoice,
  argTypes: {
    value: {
      name: '选项值',
      control: 'text',
    },
    children: {
      name: '选项文案',
      control: 'text',
    },
    className: {
      name: '类名（含 active 态）',
      control: 'select',
      options: ['', 'active'],
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    value: 'public',
    children: '公开',
    className: '',
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <div style={{ width: '220px' }}>
      <ExpandedBlockRadioChoice {...args} />
    </div>
  ),
  play: async ({ canvas, args, userEvent }) => {
    const label = typeof args.children === 'string' ? args.children : '公开';
    const option = canvas.getByText(label);
    await expect(option).toBeInTheDocument();
    await userEvent.click(option);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});

export const Active = meta.story({
  name: '选中态',
  args: {
    className: 'active',
  },
  render: (args) => (
    <div style={{ width: '220px' }}>
      <ExpandedBlockRadioChoice {...args} />
    </div>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const option = canvasElement.querySelector<HTMLElement>(
      '.expanded-block-radio-choice',
    );
    await expect(option).toHaveClass('active');
    if (option) {
      await userEvent.click(option);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
