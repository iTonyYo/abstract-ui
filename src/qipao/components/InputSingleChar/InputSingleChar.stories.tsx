import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import InputSingleChar from './InputSingleChar';

const meta = preview.meta({
  title: '组件/单字符输入框',
  component: InputSingleChar,
  argTypes: {
    defaultValue: {
      name: '默认字符',
      control: 'text',
    },
    tabIndex: {
      name: '索引序号',
      control: { type: 'number', min: 0, max: 20 },
    },
    focus: {
      name: '自动聚焦',
      control: 'boolean',
    },
    error: {
      name: '报错态',
      control: 'boolean',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    afterChange: {
      description: '输入变更后回调',
      table: { category: '事件' },
    },
    onDelete: {
      description: '空值按 Backspace 回调',
      table: { category: '事件' },
    },
    onPaste: {
      description: '粘贴多字符时回调',
      table: { category: '事件' },
    },
  },
  args: {
    defaultValue: '',
    tabIndex: 0,
    focus: false,
    error: false,
    afterChange: fn(),
    onDelete: fn(),
    onPaste: fn(),
  },
});

export const SingleCharInput = meta.story({
  name: '单字符输入框',
  render: (args) => (
    <div style={{ width: '52px', height: '52px' }}>
      <InputSingleChar {...args} />
    </div>
  ),
  play: async ({ canvas }) => {
    const input = canvas.getByRole('textbox');
    await expect(input).toBeInTheDocument();
  },
});

export const TypingAndDeleteDemo = meta.story({
  name: '交互演示：输入与退格',
  render: (args) => (
    <div style={{ width: '52px', height: '52px' }}>
      <InputSingleChar {...args} />
    </div>
  ),
  play: async ({ canvas, args, userEvent }) => {
    const input = canvas.getByRole('textbox');
    await userEvent.clear(input);
    await userEvent.type(input, 'A');
    await expect(input).toHaveValue('A');
    await expect(args.afterChange).toHaveBeenCalledWith(
      expect.objectContaining({
        value: 'A',
        nextIndex: (args.tabIndex ?? 0) + 1,
      }),
    );

    await userEvent.keyboard('{Backspace}{Backspace}');
    await expect(input).toHaveValue('');
    await expect(args.onDelete).toHaveBeenCalledWith({
      tabIndex: args.tabIndex ?? 0,
    });
  },
});

export const ErrorState = meta.story({
  name: '报错状态',
  args: {
    error: true,
    defaultValue: '',
  },
  render: (args) => (
    <div style={{ width: '52px', height: '52px' }}>
      <InputSingleChar {...args} />
    </div>
  ),
  play: async ({ canvas }) => {
    const input = canvas.getByRole('textbox');
    await expect(input).toHaveClass('error');
  },
});
