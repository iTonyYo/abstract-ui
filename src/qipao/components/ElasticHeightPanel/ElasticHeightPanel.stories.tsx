import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import Circle from 'kits/Circle';

import ElasticHeightPanel from './ElasticHeightPanel';
import './Demo.css';

const meta = preview.meta({
  title: '组件/弹性高度面板',
  component: ElasticHeightPanel,
  argTypes: {
    size: {
      name: '宽高极限',
      description: '格式："宽 极限高度"，例如 "244px 500px"',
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
    children: {
      control: false,
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    size: '244px 500px',
    className: 'scroll-panel-corner-radius-6',
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <ElasticHeightPanel {...args}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '12px',
          padding: '16px 0',
        }}
      >
        {Array.from({ length: 10 }, (_, idx) => (
          <Circle
            key={idx}
            size="88px"
            style={{
              background: '#3A3A3C',
              boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.1)',
            }}
          />
        ))}
      </div>
    </ElasticHeightPanel>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const panel = canvasElement.querySelector<HTMLElement>(
      '.elastic-height-panel',
    );
    await expect(panel).not.toBeNull();
    await expect(panel?.querySelectorAll('.circle')).toHaveLength(10);
    if (panel) {
      await userEvent.click(panel);
    }
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
