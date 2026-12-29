import { expect, fn, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { SelectField } from './SelectField.tsx';

const meta = preview.meta({
  title: '原子/SelectField',
  component: SelectField,
  args: {
    'aria-label': '协作权限',
    defaultValue: 'viewer',
    onChange: fn(),
  },
});

export const Default = meta.story({
  render: (args) => (
    <div className="flex items-center gap-[12px] p-[20px]">
      <SelectField {...args}>
        <option value="viewer">只读访客</option>
        <option value="editor">可协作编辑</option>
      </SelectField>
      <SelectField aria-label="排序方式" size="sm" defaultValue="updated">
        <option value="updated">按更新时间</option>
        <option value="title">按标题</option>
      </SelectField>
    </div>
  ),
  play: async ({ canvas, args }) => {
    const sel = canvas.getByLabelText('协作权限');
    await userEvent.selectOptions(sel, 'editor');
    await expect(sel).toHaveValue('editor');
    await expect(args.onChange).toHaveBeenCalledTimes(1);
  },
});
