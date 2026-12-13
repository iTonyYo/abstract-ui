import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import ExpandedBlockRadioChoice from 'components/ExpandedBlockRadioChoice';
import OptionCaption from 'components/OptionCaption';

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
    columns: {
      name: '列数',
      control: { type: 'range', min: 1, max: 3, step: 1 },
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

function TwoColumnMatrixDemo() {
  const [selected, setSelected] = useState('opt-1');
  const options = [
    { value: 'opt-1', label: '维度 A：正序', desc: '从高到低排列' },
    { value: 'opt-2', label: '维度 A：倒序', desc: '从低到高排列' },
    { value: 'opt-3', label: '维度 B：正序', desc: '由近及远排列' },
    { value: 'opt-4', label: '维度 B：倒序', desc: '由远及近排列' },
  ];

  return (
    <div style={{ width: '372px' }}>
      <ExpandedBlockRadioGroup
        aria-label="双列成对单选组"
        selected={selected}
        columns={2}
        gap="6px"
        onChange={setSelected}
      >
        {options.map((opt) => (
          <ExpandedBlockRadioChoice
            key={opt.value}
            value={opt.value}
            align="start"
          >
            <OptionCaption label={opt.label} description={opt.desc} />
          </ExpandedBlockRadioChoice>
        ))}
      </ExpandedBlockRadioGroup>
    </div>
  );
}

export const TwoColumnGrid = meta.story({
  name: '双列网格（成对选项矩阵）',
  render: () => <TwoColumnMatrixDemo />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const group = canvasElement.querySelector<HTMLElement>(
      '.expanded-block-radio-group-grid',
    );
    await expect(group).not.toBeNull();
    const target = canvas.getByText('维度 B：倒序');
    await userEvent.click(target);
    const radios =
      canvasElement.querySelectorAll<HTMLElement>('[role="radio"]');
    await expect(radios[3]).toHaveAttribute('aria-checked', 'true');
  },
});
