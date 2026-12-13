import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import DraggableBox from './DraggableBox.tsx';

const meta = preview.meta({
  title: '布局/可拖拽容器',
  component: DraggableBox,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    width: {
      name: '宽度',
      control: 'text',
    },
    height: {
      name: '高度',
      control: 'text',
    },
    handle: {
      name: '拖拽手柄选择器',
      control: 'text',
    },
    defaultPosition: {
      name: '初始坐标 { x, y }',
      control: 'object',
    },
  },
  args: {
    width: '220px',
    defaultPosition: { x: 32, y: 32 },
    handle: '.drag-handle',
  },
});

export const Default = meta.story({
  name: '手柄拖拽容器',
  render: (args) => (
    <DraggableBox {...args}>
      <div
        style={{
          border: '1px solid #444646',
          borderRadius: '6px',
          background: '#2d2f2f',
          overflow: 'hidden',
        }}
      >
        <div
          className="drag-handle"
          style={{
            cursor: 'move',
            padding: '8px 12px',
            background: '#383a3a',
            color: '#e7e7e7',
            fontSize: '12px',
          }}
        >
          按住此处拖拽
        </div>
        <div
          style={{ padding: '16px 12px', color: '#a1a2a2', fontSize: '12px' }}
        >
          纯定位与拖拽能力容器，不绑定具体窗体外观。
        </div>
      </div>
    </DraggableBox>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('按住此处拖拽')).toBeInTheDocument();
  },
});
