import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect, fn, waitFor } from 'storybook/test';

import Kbd from 'kits/Kbd';

import HotkeyTrigger, { type HotkeyTriggerProps } from './HotkeyTrigger.tsx';

function HotkeyDemo(args: HotkeyTriggerProps) {
  const [count, setCount] = useState(0);

  return (
    <div style={{ color: '#e7e7e7', fontSize: '13px' }}>
      <HotkeyTrigger
        {...args}
        onTrigger={(event) => {
          setCount((prev) => prev + 1);
          args.onTrigger(event);
        }}
      />
      <span>按下 </span>
      <Kbd>Shift</Kbd>
      <span> + </span>
      <Kbd>?</Kbd>
      <span> 已触发：</span>
      <strong data-testid="hotkey-count">{count}</strong>
      <span> 次</span>
    </div>
  );
}

const meta = preview.meta({
  title: '布局/快捷键触发',
  component: HotkeyTrigger,
  argTypes: {
    combo: {
      name: '快捷键组合',
      control: 'text',
    },
    enabled: {
      name: '启用监听',
      control: 'boolean',
    },
    allowInInput: {
      name: '输入框内允许触发',
      control: 'boolean',
    },
    onTrigger: {
      table: { category: '事件' },
    },
  },
  args: {
    combo: 'shift+?',
    enabled: true,
    allowInInput: false,
    onTrigger: fn(),
  },
});

export const Default = meta.story({
  name: 'Shift + ? 触发',
  render: (args) => <HotkeyDemo {...args} />,
  play: async ({ canvas, args }) => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '?',
        code: 'Slash',
        shiftKey: true,
        bubbles: true,
      }),
    );
    await waitFor(async () => {
      await expect(canvas.getByTestId('hotkey-count')).toHaveTextContent('1');
      await expect(args.onTrigger).toHaveBeenCalledTimes(1);
    });
  },
});
