import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import ExpandedBlockRadioChoice from 'components/ExpandedBlockRadioChoice';
import ExpandedBlockRadioGroup from 'components/ExpandedBlockRadioGroup';
import OptionCaption from 'components/OptionCaption';

import SettingSection, { type SettingSectionProps } from './SettingSection.tsx';

function SettingSectionDemo(args: SettingSectionProps) {
  const [selected, setSelected] = useState('alpha');

  return (
    <div style={{ width: '280px' }}>
      <SettingSection {...args}>
        <ExpandedBlockRadioGroup
          selected={selected}
          gap="6px"
          onChange={setSelected}
        >
          <ExpandedBlockRadioChoice value="alpha" align="start">
            <OptionCaption label="选项一" description="常规选项说明" />
          </ExpandedBlockRadioChoice>
          <ExpandedBlockRadioChoice value="beta" align="start">
            <OptionCaption label="选项二" description="备选配置说明" />
          </ExpandedBlockRadioChoice>
        </ExpandedBlockRadioGroup>
      </SettingSection>
    </div>
  );
}

const meta = preview.meta({
  title: '气泡/组件/设置项分区',
  component: SettingSection,
  argTypes: {
    label: {
      name: '分区标题',
      control: 'text',
    },
    hint: {
      name: '辅助说明',
      control: 'text',
    },
    children: {
      control: false,
    },
  },
  args: {
    label: '通用配置分区',
    hint: '由字段标签、辅助说明与任意表单控件槽位组合而成',
    children: null,
  },
});

export const Default = meta.story({
  name: '组合单选组示例',
  render: (args) => <SettingSectionDemo {...args} />,
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText('通用配置分区')).toBeInTheDocument();
    const optionTwo = canvas.getByText('选项二');
    await userEvent.click(optionTwo);
    await expect(
      canvas.getByRole('radio', { checked: true }),
    ).toHaveTextContent('选项二');
  },
});
