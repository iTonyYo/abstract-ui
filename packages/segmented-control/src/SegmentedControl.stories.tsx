import { useState } from 'react';
import { expect, fn, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { SegmentedControl } from './SegmentedControl.tsx';

const meta = preview.meta({
  title: '原子/SegmentedControl',
  component: SegmentedControl,
  args: {
    ariaLabel: '阅读宽度',
    options: [
      { label: '窄栏', value: 'narrow' },
      { label: '适中', value: 'medium' },
      { label: '宽幅', value: 'wide' },
    ],
    value: 'medium',
    onChange: fn(),
  },
});

export const Interactive = meta.story({
  render: (args) => {
    const [val, setVal] = useState(String(args.value));
    return (
      <div className="flex w-[320px] flex-col gap-[12px] p-[20px]">
        <SegmentedControl
          {...args}
          value={val}
          onChange={(next) => {
            setVal(String(next));
            args.onChange(next);
          }}
        />
        <SegmentedControl
          ariaLabel="等宽权限"
          equal
          options={[
            { label: '只读', value: 'viewer' },
            { label: '协作编辑', value: 'editor' },
          ]}
          value="viewer"
          onChange={() => {}}
        />
      </div>
    );
  },
  play: async ({ canvas, args }) => {
    const wideBtn = canvas.getByRole('button', { name: '宽幅' });
    await userEvent.click(wideBtn);
    await expect(args.onChange).toHaveBeenCalledWith('wide');
    await expect(wideBtn).toHaveAttribute('aria-pressed', 'true');
  },
});
