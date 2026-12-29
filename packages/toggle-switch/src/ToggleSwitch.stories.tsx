import { useState } from 'react';
import { expect, fn, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { ToggleSwitch } from './ToggleSwitch.tsx';

const meta = preview.meta({
  title: '原子/ToggleSwitch',
  component: ToggleSwitch,
  args: {
    'aria-label': '公开分享链接',
    checked: false,
    onCheckedChange: fn(),
  },
});

export const Interactive = meta.story({
  render: (args) => {
    const [on, setOn] = useState(args.checked);
    return (
      <div className="flex items-center gap-[16px] p-[20px]">
        <ToggleSwitch
          {...args}
          checked={on}
          onCheckedChange={(next) => {
            setOn(next);
            args.onCheckedChange(next);
          }}
        />
        <ToggleSwitch
          aria-label="小号已开启"
          size="sm"
          checked
          onCheckedChange={() => {}}
        />
        <ToggleSwitch
          aria-label="禁用态"
          checked={false}
          disabled
          onCheckedChange={() => {}}
        />
      </div>
    );
  },
  play: async ({ canvas, args }) => {
    const sw = canvas.getByRole('switch', { name: '公开分享链接' });
    await expect(sw).toHaveAttribute('data-state', 'unchecked');
    await userEvent.click(sw);
    await expect(args.onCheckedChange).toHaveBeenCalledWith(true);
    await expect(sw).toHaveAttribute('data-state', 'checked');
  },
});
