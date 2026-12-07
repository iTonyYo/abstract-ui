import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import InputGroupSingleChar, {
  type InputGroupSingleCharCompletePayload,
} from './InputGroupSingleChar';

const meta = preview.meta({
  title: '组件/单字符输入组',
  component: InputGroupSingleChar,
  argTypes: {
    charCount: {
      name: '字符位数',
      control: { type: 'range', min: 4, max: 12, step: 1 },
    },
    width: {
      name: '总宽度 (px)',
      control: { type: 'range', min: 200, max: 680, step: 10 },
    },
    gap: {
      name: '输入框间距 (px)',
      control: { type: 'range', min: 2, max: 24, step: 1 },
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    inputClass: {
      name: '子输入框类名',
      control: 'text',
    },
    // oxlint-disable-next-line unicorn/no-thenable -- InputGroupSingleChar 公共 prop 命名为 then
    then: {
      description:
        '全部填写完成后触发，入参含 value 与 actions({ retype, reset })',
      table: { category: '事件' },
    },
  },
  args: {
    charCount: 10,
    width: 520,
    gap: 8,
    // oxlint-disable-next-line unicorn/no-thenable -- InputGroupSingleChar 公共 prop 命名为 then
    then: fn(({ actions }: InputGroupSingleCharCompletePayload) => {
      setTimeout(() => {
        actions.reset();
      }, 1200);
    }),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvas, args }) => {
    const inputs = canvas.getAllByRole<HTMLInputElement>('textbox');
    await expect(inputs).toHaveLength(args.charCount);
    await expect(inputs.every((input) => input.value === '')).toBe(true);
  },
});

export const CompleteAndResetDemo = meta.story({
  name: '交互演示：完整输入并重置',
  args: {
    // oxlint-disable-next-line unicorn/no-thenable -- InputGroupSingleChar 公共 prop 命名为 then
    then: fn(({ actions }: InputGroupSingleCharCompletePayload) => {
      actions.reset();
    }),
  },
  play: async ({ canvas, args, userEvent }) => {
    const inputs = canvas.getAllByRole<HTMLInputElement>('textbox');
    await expect(inputs).toHaveLength(args.charCount);

    const sample = '1234567890'.slice(0, args.charCount);
    for (let i = 0; i < sample.length; i += 1) {
      await userEvent.type(inputs[i], sample[i]);
    }

    await expect(args.then).toHaveBeenCalledWith(
      expect.objectContaining({
        value: sample,
      }),
    );

    const resetInputs = canvas.getAllByRole<HTMLInputElement>('textbox');
    await expect(resetInputs.every((input) => input.value === '')).toBe(true);
  },
});
