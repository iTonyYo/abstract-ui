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
    positioning: {
      name: '定位模式',
      control: 'inline-radio',
      options: ['absolute', 'relative'],
    },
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
    positioning: 'absolute',
    width: '220px',
    defaultPosition: { x: 32, y: 32 },
    handle: '.drag-handle',
  },
});

export const Default = meta.story({
  name: '绝对定位手柄拖拽',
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
          绝对定位模式：适合按屏幕坐标打开的悬浮工作小零件。
        </div>
      </div>
    </DraggableBox>
  ),
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText('按住此处拖拽')).toBeInTheDocument();
    const box = canvasElement.querySelector<HTMLElement>('.react-draggable');
    await expect(box?.style.position).toBe('absolute');
  },
});

export const RelativeCentered = meta.story({
  name: '相对定位（居中后拖拽）',
  args: {
    positioning: 'relative',
    bounds: 'parent',
  },
  render: (args) => (
    <div
      style={{
        position: 'relative',
        width: '100%',
        minHeight: '320px',
        padding: '16px',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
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
            居中入场 · 按住拖拽
          </div>
          <div
            style={{ padding: '16px 12px', color: '#a1a2a2', fontSize: '12px' }}
          >
            相对定位模式：由外层 Flex 居中排版，拖拽仅施加相对 transform 偏移。
          </div>
        </div>
      </DraggableBox>
    </div>
  ),
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText('居中入场 · 按住拖拽')).toBeInTheDocument();
    const box = canvasElement.querySelector<HTMLElement>('.react-draggable');
    await expect(box?.style.position).toBe('relative');
  },
});
