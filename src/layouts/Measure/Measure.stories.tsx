import preview from '#.storybook/preview';
import { expect, fn, waitFor } from 'storybook/test';

import Measure, { type MeasureResult } from './Measure';

const meta = preview.meta({
  title: '布局/尺寸测量',
  component: Measure,
  argTypes: {
    children: {
      name: '待测内容',
      control: 'text',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    style: {
      name: '内联样式',
      control: 'object',
    },
    onMeasure: {
      description: '测量完成回调，返回 { clientHeight }',
      table: { category: '事件' },
    },
  },
  args: {
    children: '挂载后自动回调 clientHeight，可在 Actions 面板查看测量结果',
    style: {
      top: 0,
      left: 0,
      width: '100%',
      boxSizing: 'border-box',
      padding: '16px',
      backgroundColor: '#2C2C2E',
      color: '#F5F5F7',
      borderRadius: '8px',
      border: '1px solid rgba(255, 255, 255, 0.1)',
      fontSize: '14px',
      lineHeight: 1.6,
    },
    onMeasure: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <div style={{ position: 'relative', width: '280px', height: '84px' }}>
      <Measure {...args} />
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const el = canvasElement.querySelector<HTMLElement>('.measure');
    await expect(el).not.toBeNull();
    const spy = args.onMeasure as ReturnType<typeof fn>;
    await waitFor(async () => {
      await expect(spy).toHaveBeenCalled();
    });
    const firstArg = spy.mock.calls[0]?.[0] as MeasureResult | undefined;
    await expect(typeof firstArg?.clientHeight).toBe('number');
    await expect(firstArg?.clientHeight ?? 0).toBeGreaterThan(0);
  },
});
