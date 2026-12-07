import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import ExpandedBlockRadioChoice from 'components/ExpandedBlockRadioChoice';

import ExpandedBlockRadioGroup, {
  type ExpandedBlockRadioGroupProps,
} from './ExpandedBlockRadioGroup';

function InteractiveRadioGroup(args: ExpandedBlockRadioGroupProps) {
  const [selected, setSelected] = useState(args.selected ?? 'public');
  const [prevSelected, setPrevSelected] = useState(args.selected);

  if (prevSelected !== args.selected) {
    setPrevSelected(args.selected);
    setSelected(args.selected ?? 'public');
  }

  return (
    <div style={{ width: '220px' }}>
      <ExpandedBlockRadioGroup {...args} selected={selected}>
        <ExpandedBlockRadioChoice
          value="private"
          onClick={() => setSelected('private')}
        >
          私密
        </ExpandedBlockRadioChoice>
        <ExpandedBlockRadioChoice
          value="public"
          onClick={() => setSelected('public')}
        >
          公开
        </ExpandedBlockRadioChoice>
        <ExpandedBlockRadioChoice
          value="public-with-password"
          onClick={() => setSelected('public-with-password')}
        >
          访问码
        </ExpandedBlockRadioChoice>
      </ExpandedBlockRadioGroup>
    </div>
  );
}

const meta = preview.meta({
  title: '气泡/组件/平铺块单选组',
  component: ExpandedBlockRadioGroup,
  argTypes: {
    selected: {
      name: '当前选中项',
      control: 'select',
      options: ['private', 'public', 'public-with-password'],
    },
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
    selected: 'public',
    children: null,
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => <InteractiveRadioGroup {...args} />,
  play: async ({ canvas, canvasElement, args, userEvent }) => {
    const privateOpt = canvas.getByText('私密');
    await userEvent.click(privateOpt);
    const choices = canvasElement.querySelectorAll<HTMLElement>(
      '.expanded-block-radio-choice',
    );
    await expect(choices[0]).toHaveClass('active');
    await expect(args.onClick).toHaveBeenCalled();

    const publicOpt = canvas.getByText('公开');
    await userEvent.click(publicOpt);
    await expect(choices[1]).toHaveClass('active');
  },
});
