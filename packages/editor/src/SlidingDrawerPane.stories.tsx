import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect } from 'storybook/test';
import { SlidingDrawerPane } from './SlidingDrawerPane.tsx';
import './editor.css';

const meta = preview.meta({
  title: '组件/抽屉滑轨面板',
  component: SlidingDrawerPane,
  parameters: { layout: 'fullscreen' },
  args: {
    open: true,
    width: 260,
    side: 'left',
  },
});

function DemoShell() {
  const [openLeft, setOpenLeft] = useState(true);
  const [openMid, setOpenMid] = useState(true);

  return (
    <div style={{ display: 'flex', height: 320, background: '#2e2f32', color: '#e8eaed' }}>
      <SlidingDrawerPane
        open={openLeft}
        width={220}
        side="left"
        label="标签栏"
        style={{ background: '#202124', borderInlineEnd: '1px solid rgba(255,255,255,0.08)' }}
      >
        <div style={{ padding: 14, fontSize: 13 }}>标签树内容（收起不换行、平滑位移动画）</div>
      </SlidingDrawerPane>
      <SlidingDrawerPane
        open={openMid}
        width={240}
        side="left"
        label="列表栏"
        style={{ background: '#252629', borderInlineEnd: '1px solid rgba(255,255,255,0.08)' }}
      >
        <div style={{ padding: 14, fontSize: 13 }}>文档列表内容</div>
      </SlidingDrawerPane>
      <main style={{ flex: 1, padding: 16, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <button type="button" onClick={() => setOpenLeft((v) => !v)}>
          {openLeft ? '收起左栏' : '展开左栏'}
        </button>
        <button type="button" onClick={() => setOpenMid((v) => !v)}>
          {openMid ? '收起中栏' : '展开中栏'}
        </button>
      </main>
    </div>
  );
}

export const DualSlidingPanes = meta.story({
  name: '双栏抽屉位移收起',
  render: () => <DemoShell />,
  play: async ({ canvas, userEvent }) => {
    const btn = canvas.getByText('收起左栏');
    await userEvent.click(btn);
    await expect(canvas.getByText('展开左栏')).toBeInTheDocument();
  },
});
