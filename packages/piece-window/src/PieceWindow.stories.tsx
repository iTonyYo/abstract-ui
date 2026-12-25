import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect } from 'storybook/test';
import { PieceWindow } from './PieceWindow.tsx';
import { usePieceStack } from './usePieceStack.ts';
import './piece-window.css';

const meta = preview.meta({
  title: '组件/小零件底座',
  component: PieceWindow,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    title: { name: '标题', control: 'text' },
    titleAlign: {
      name: '标题对齐',
      control: 'inline-radio',
      options: ['center', 'start'],
    },
    width: { name: '宽度', control: 'text' },
    modal: { name: '遮罩模态', control: 'boolean' },
  },
  args: {
    title: '小零件',
    titleAlign: 'center',
    width: 380,
    modal: false,
    portal: false,
  },
});

export const SingleDraggable = meta.story({
  name: '单窗体自由拖拽',
  args: {
    title: '导入文档',
    defaultPosition: { x: 64, y: 52 },
  },
  render: (args) => (
    <div style={{ position: 'relative', minHeight: 360, background: '#202124' }}>
      <PieceWindow {...args} style={{ position: 'absolute' }}>
        <div
          style={{
            border: '1px dashed rgba(255,255,255,0.18)',
            borderRadius: 10,
            padding: '28px 16px',
            textAlign: 'center',
            color: '#a0a5ab',
            fontSize: 13,
          }}
        >
          拖入 .md / .bear / .bear2bk 文件，或点击选择
        </div>
        <p style={{ margin: '12px 0 0', fontSize: 12, color: '#a0a5ab' }}>
          按住标题栏可任意拖拽，双击标题栏恢复居中。
        </p>
      </PieceWindow>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('导入文档')).toBeInTheDocument();
  },
});

function MultiPieceDemo() {
  const stack = usePieceStack({ baseZIndex: 100 });
  const toggle = (id: string) => {
    if (stack.isOpen(id)) stack.closePiece(id);
    else stack.openPiece(id);
  };

  return (
    <div
      style={{
        position: 'relative',
        minHeight: 440,
        padding: 20,
        background: '#202124',
        color: '#e8eaed',
      }}
    >
      <div style={{ display: 'flex', gap: 8 }}>
        {[
          { id: 'import', label: '导入文档' },
          { id: 'share', label: '共享权限' },
          { id: 'prefs', label: '偏好设置' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => toggle(item.id)}
            style={{
              height: 32,
              padding: '0 12px',
              borderRadius: 8,
              border: '1px solid rgba(255,255,255,0.16)',
              background: stack.isOpen(item.id) ? '#363739' : '#2e2f32',
              color: '#e8eaed',
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            {stack.isOpen(item.id) ? `关闭 ${item.label}` : `打开 ${item.label}`}
          </button>
        ))}
      </div>

      {stack.isOpen('import') && (
        <PieceWindow
          id="import"
          title="导入文档"
          width={340}
          portal={false}
          style={{ position: 'absolute' }}
          defaultPosition={{ x: 40, y: 80 }}
          zIndex={stack.zIndexOf('import')}
          isTopmost={stack.isTopmost('import')}
          onFocus={() => stack.focusPiece('import')}
          onClose={() => stack.closePiece('import')}
        >
          <div style={{ fontSize: 13, color: '#a0a5ab' }}>
            点击任意小零件都会自动置顶；按 Esc 只会关闭当前最顶层。
          </div>
        </PieceWindow>
      )}

      {stack.isOpen('share') && (
        <PieceWindow
          id="share"
          title="共享权限"
          width={340}
          portal={false}
          style={{ position: 'absolute' }}
          defaultPosition={{ x: 180, y: 120 }}
          zIndex={stack.zIndexOf('share')}
          isTopmost={stack.isTopmost('share')}
          onFocus={() => stack.focusPiece('share')}
          onClose={() => stack.closePiece('share')}
        >
          <div style={{ fontSize: 13, color: '#a0a5ab' }}>
            可同时打开多个小零件并列操作，完全不阻塞背景编辑区。
          </div>
        </PieceWindow>
      )}

      {stack.isOpen('prefs') && (
        <PieceWindow
          id="prefs"
          title="偏好设置"
          width={320}
          portal={false}
          style={{ position: 'absolute' }}
          defaultPosition={{ x: 320, y: 160 }}
          zIndex={stack.zIndexOf('prefs')}
          isTopmost={stack.isTopmost('prefs')}
          onFocus={() => stack.focusPiece('prefs')}
          onClose={() => stack.closePiece('prefs')}
        >
          <div style={{ fontSize: 13, color: '#a0a5ab' }}>
            移到一边即可实时预览背景主题与排版变化。
          </div>
        </PieceWindow>
      )}
    </div>
  );
}

export const MultiPieceStack = meta.story({
  name: '多小零件层叠与置顶',
  render: () => <MultiPieceDemo />,
});

function LightThemeDemo() {
  const [open, setOpen] = useState(true);
  return (
    <div
      data-theme="light"
      style={{ position: 'relative', minHeight: 360, padding: 20, background: '#f1f3f4' }}
    >
      {!open && (
        <button type="button" onClick={() => setOpen(true)}>
          重新打开
        </button>
      )}
      {open && (
        <PieceWindow
          title="Chrome 浅色小零件"
          width={360}
          portal={false}
          style={{ position: 'absolute' }}
          defaultPosition={{ x: 80, y: 60 }}
          onClose={() => setOpen(false)}
        >
          <div style={{ fontSize: 13, color: '#5f6368' }}>
            自动适配深浅主题与宿主 CSS 变量。
          </div>
        </PieceWindow>
      )}
    </div>
  );
}

export const LightChromeSurface = meta.story({
  name: '浅色主题',
  render: () => <LightThemeDemo />,
});
