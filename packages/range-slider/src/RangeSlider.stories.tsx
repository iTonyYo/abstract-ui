import { useState } from 'react';
import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { RangeSlider } from './RangeSlider.tsx';

const meta = preview.meta({
  title: '原子/RangeSlider',
  component: RangeSlider,
  args: {
    'aria-label': '正文栏宽',
    min: 520,
    max: 1200,
    step: 20,
    defaultValue: 760,
  },
});

export const Interactive = meta.story({
  render: (args) => {
    const [val, setVal] = useState(Number(args.defaultValue ?? 760));
    return (
      <div className="flex w-[280px] items-center gap-[12px] p-[20px]">
        <RangeSlider
          {...args}
          value={val}
          onChange={(e) => setVal(Number(e.target.value))}
          className="flex-1"
        />
        <span className="w-[46px] text-right text-[12px] tabular-nums text-aui-muted">
          {val}px
        </span>
      </div>
    );
  },
  play: async ({ canvas }) => {
    const slider = canvas.getByRole('slider', { name: '正文栏宽' });
    await expect(slider).toBeVisible();
    await expect(slider).toHaveValue('760');
  },
});
