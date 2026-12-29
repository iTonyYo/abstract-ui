import { expect, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { TextInput } from './TextInput.tsx';

const meta = preview.meta({
  title: '原子/TextInput',
  component: TextInput,
  args: {
    placeholder: '搜索笔记标题或正文…',
    size: 'md',
  },
});

export const States = meta.story({
  render: (args) => (
    <div className="flex w-[280px] flex-col gap-[10px] p-[20px]">
      <TextInput {...args} />
      <TextInput size="sm" placeholder="紧凑输入（sm）" />
      <TextInput placeholder="校验错误态" invalid defaultValue="bad-input" />
      <TextInput placeholder="禁用态" disabled />
    </div>
  ),
  play: async ({ canvas }) => {
    const input = canvas.getByPlaceholderText('搜索笔记标题或正文…');
    await userEvent.type(input, '架构');
    await expect(input).toHaveValue('架构');
  },
});
