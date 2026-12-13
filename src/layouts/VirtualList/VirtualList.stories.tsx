import { useRef, useState } from 'react';
import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import VirtualList, { type VirtualListHandle } from './VirtualList';

const meta = preview.meta({
  title: '布局/虚拟列表',
  component: VirtualList,
  argTypes: {
    count: {
      name: '条目总数',
      control: { type: 'range', min: 0, max: 50000, step: 100 },
    },
    itemSize: {
      name: '单行高度 (px)',
      control: { type: 'range', min: 28, max: 72, step: 2 },
    },
    gap: {
      name: '行间距 (px)',
      control: { type: 'range', min: 0, max: 16, step: 1 },
    },
    overscan: {
      name: '缓冲区行数',
      control: { type: 'range', min: 0, max: 20, step: 1 },
    },
    initialViewportHeight: {
      name: '初始视口高度 (px)',
      control: { type: 'range', min: 160, max: 600, step: 20 },
    },
    children: { control: false },
    stickyIndices: { control: false },
    getItemKey: { control: false },
    header: { control: false },
    footer: { control: false },
    listRef: { control: false },
  },
  args: {
    count: 10000,
    itemSize: 40,
    gap: 4,
    overscan: 6,
    initialViewportHeight: 320,
    children: () => null,
  },
});

export const Default = meta.story({
  name: '万级固定行高',
  render: (args) => {
    const fixedSize = typeof args.itemSize === 'number' ? args.itemSize : 40;
    return (
      <VirtualList
        count={args.count}
        itemSize={fixedSize}
        gap={args.gap}
        overscan={args.overscan}
        initialViewportHeight={args.initialViewportHeight}
        style={{
          width: '360px',
          height: `${args.initialViewportHeight ?? 320}px`,
          padding: '6px',
          borderRadius: '10px',
          background: '#1C1C1E',
          border: '1px solid rgba(255, 255, 255, 0.12)',
        }}
      >
        {({ index }) => (
          <div
            style={{
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 12px',
              borderRadius: '6px',
              background: '#2C2C2E',
              color: '#F5F5F7',
              fontSize: '13px',
            }}
          >
            <span>条目 #{index + 1}</span>
            <span style={{ opacity: 0.6, fontSize: '11px' }}>
              offset {index * (fixedSize + (args.gap ?? 0))}px
            </span>
          </div>
        )}
      </VirtualList>
    );
  },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('.aui-virtual-list');
    await expect(root).not.toBeNull();
    const rows = canvasElement.querySelectorAll('[data-virtual-index]');
    await expect(rows.length).toBeGreaterThan(0);
    await expect(rows.length).toBeLessThan(60);
  },
});

function StickyVirtualListDemo() {
  const listRef = useRef<VirtualListHandle | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(42);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          type="button"
          onClick={() =>
            listRef.current?.scrollToIndex(selectedIndex, { align: 'center' })
          }
          style={{
            padding: '5px 10px',
            borderRadius: '6px',
            border: '1px solid rgba(255,255,255,0.2)',
            background: '#2C2C2E',
            color: '#F5F5F7',
            cursor: 'pointer',
            fontSize: '12px',
          }}
        >
          定位当前选中项 (#{selectedIndex + 1})
        </button>
        <button
          type="button"
          onClick={() => listRef.current?.scrollToOffset(0)}
          style={{
            padding: '5px 10px',
            borderRadius: '6px',
            border: '1px solid rgba(255,255,255,0.2)',
            background: '#2C2C2E',
            color: '#F5F5F7',
            cursor: 'pointer',
            fontSize: '12px',
          }}
        >
          回到顶部
        </button>
      </div>
      <VirtualList
        listRef={listRef}
        count={600}
        itemSize={34}
        gap={2}
        overscan={6}
        initialViewportHeight={280}
        stickyIndices={[selectedIndex]}
        style={{
          width: '320px',
          height: '280px',
          padding: '6px',
          borderRadius: '10px',
          background: '#1C1C1E',
          border: '1px solid rgba(255, 255, 255, 0.12)',
        }}
      >
        {({ index, isSticky }) => (
          <button
            type="button"
            onClick={() => setSelectedIndex(index)}
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 10px',
              borderRadius: '6px',
              border: 'none',
              cursor: 'pointer',
              background: isSticky ? '#EA514E' : '#2C2C2E',
              color: '#F5F5F7',
              fontSize: '13px',
              fontWeight: isSticky ? 600 : 400,
            }}
          >
            <span>清单 #{index + 1}</span>
            <span style={{ fontSize: '11px', opacity: 0.8 }}>
              {isSticky ? '已选中 · 吸顶吸底' : `${600 - index}`}
            </span>
          </button>
        )}
      </VirtualList>
    </div>
  );
}

export const StickySelectedRow = meta.story({
  name: '原生 Sticky 吸顶吸底选中行',
  render: () => <StickyVirtualListDemo />,
  play: async ({ canvasElement }) => {
    const sticky = canvasElement.querySelector<HTMLElement>(
      '[data-virtual-sticky="true"]',
    );
    await expect(sticky).not.toBeNull();
    await expect(sticky?.getAttribute('data-virtual-index')).toBe('42');
    await expect(sticky?.style.position).toBe('sticky');
  },
});

export const VariableHeight = meta.story({
  name: '变高多行内容动态测量',
  render: () => (
    <VirtualList
      count={400}
      itemSize={(index) => (index % 3 === 0 ? 58 : 36)}
      gap={4}
      overscan={5}
      initialViewportHeight={280}
      measureItems
      style={{
        width: '340px',
        height: '280px',
        padding: '6px',
        borderRadius: '10px',
        background: '#1C1C1E',
        border: '1px solid rgba(255, 255, 255, 0.12)',
      }}
    >
      {({ index }) => (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: '6px',
            background: '#2C2C2E',
            color: '#F5F5F7',
            fontSize: '12.5px',
            lineHeight: 1.4,
          }}
        >
          <div>目录 #{index + 1}</div>
          {index % 3 === 0 ? (
            <div style={{ fontSize: '11px', opacity: 0.65, marginTop: '2px' }}>
              书签栏 / 工程研究 / 深层归档路径示例
            </div>
          ) : null}
        </div>
      )}
    </VirtualList>
  ),
  play: async ({ canvasElement }) => {
    const rows = canvasElement.querySelectorAll('[data-virtual-index]');
    await expect(rows.length).toBeGreaterThan(0);
    await expect(rows.length).toBeLessThan(35);
  },
});
