import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import AdaptiveShell from 'layouts/AdaptiveShell';
import PaddingBox from 'layouts/PaddingBox';
import {
  isDrawerSidebarViewport,
  resolveMasonryTrack,
  resolveSidebarWidth,
} from 'layouts/Responsive';
import ResponsiveTrack from 'layouts/ResponsiveTrack';
import ButtonOpenCollection from 'components/ButtonOpenCollection';
import DrawerToggleButton from 'components/DrawerToggleButton';
import List from 'components/List';
import Scrim from 'components/Scrim';

interface AdaptiveWorkspacePatternProps {
  simulatedViewportWidth: number;
}

const SAMPLE_NAV = [
  { id: 'n1', title: '分组 Alpha' },
  { id: 'n2', title: '分组 Beta' },
  { id: 'n3', title: '分组 Gamma' },
  { id: 'n4', title: '分组 Delta' },
];

const SAMPLE_CARDS = [
  { id: 'c1', title: '流式卡片 01', height: 96 },
  { id: 'c2', title: '流式卡片 02', height: 124 },
  { id: 'c3', title: '流式卡片 03', height: 88 },
  { id: 'c4', title: '流式卡片 04', height: 112 },
  { id: 'c5', title: '流式卡片 05', height: 100 },
  { id: 'c6', title: '流式卡片 06', height: 92 },
];

function AdaptiveWorkspacePattern({
  simulatedViewportWidth,
}: AdaptiveWorkspacePatternProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeId, setActiveId] = useState(SAMPLE_NAV[0].id);

  const useDrawer = isDrawerSidebarViewport(simulatedViewportWidth);
  const sidebarWidth = resolveSidebarWidth(simulatedViewportWidth);
  const mainWidth = Math.max(
    320,
    simulatedViewportWidth - (useDrawer ? 0 : sidebarWidth),
  );
  const track = resolveMasonryTrack(mainWidth, {
    baseColumnWidth: 228,
    baseGap: 16,
  });

  const activeIndex = Math.max(
    0,
    SAMPLE_NAV.findIndex((item) => item.id === activeId),
  );

  return (
    <div
      style={{
        width: `${simulatedViewportWidth}px`,
        maxWidth: '100%',
        height: '440px',
        margin: '0 auto',
        position: 'relative',
        border: '1px solid #303234',
        overflow: 'hidden',
        background: '#000',
      }}
    >
      <AdaptiveShell
        sidebarVisible
        sidebarMode={useDrawer ? 'drawer' : 'docked'}
        sidebarWidth={sidebarWidth}
        drawerOpen={useDrawer && drawerOpen}
        onDrawerClose={() => setDrawerOpen(false)}
        drawerBackdrop={<Scrim onClick={() => setDrawerOpen(false)} />}
        drawerTrigger={
          <DrawerToggleButton
            expanded={drawerOpen}
            onClick={() => setDrawerOpen((prev) => !prev)}
          />
        }
        sidebar={
          <List
            collections={SAMPLE_NAV}
            activeIndex={activeIndex}
            className="align-right"
          >
            {({ index, getHighlight, rowData }) => (
              <PaddingBox padding="6px 18px" key={rowData.id}>
                <ButtonOpenCollection
                  className={index === getHighlight() ? 'highlight' : ''}
                  onClick={() => {
                    setActiveId(rowData.id);
                    setDrawerOpen(false);
                  }}
                >
                  {rowData.title}
                </ButtonOpenCollection>
              </PaddingBox>
            )}
          </List>
        }
        main={
          <div style={{ padding: '20px 0', overflowY: 'auto', height: '100%' }}>
            <ResponsiveTrack
              insetX={track.insetX}
              contentWidth={track.contentWidth}
            >
              <div
                data-testid="track-summary"
                style={{
                  marginBottom: '14px',
                  fontSize: '12px',
                  color: '#8b8d8d',
                }}
              >
                档位：{track.tier} · {track.columnCount} 列 · 列宽{' '}
                {Math.round(track.columnWidth)}px · 视觉留白 {track.insetX}px
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${track.columnCount}, ${track.columnWidth}px)`,
                  gap: `${track.gap}px`,
                }}
              >
                {SAMPLE_CARDS.map((card) => (
                  <div
                    key={card.id}
                    style={{
                      height: `${card.height}px`,
                      borderRadius: '6px',
                      background: '#222426',
                      border: '1px solid #323437',
                      padding: '14px',
                      boxSizing: 'border-box',
                      color: '#e7e7e7',
                      fontSize: '13px',
                    }}
                  >
                    {card.title}
                  </div>
                ))}
              </div>
            </ResponsiveTrack>
          </div>
        }
      />
    </div>
  );
}

const meta = preview.meta({
  title: '范式/自适应工作台与瀑布流',
  component: AdaptiveWorkspacePattern,
  parameters: {
    layout: 'padded',
  },
  argTypes: {
    simulatedViewportWidth: {
      name: '模拟视口宽度 (px)',
      control: { type: 'range', min: 360, max: 1680, step: 20 },
    },
  },
  args: {
    simulatedViewportWidth: 1560,
  },
});

export const DesktopDocked = meta.story({
  name: '桌面常驻侧栏（1560px）',
  args: {
    simulatedViewportWidth: 1560,
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByTestId('track-summary')).toHaveTextContent(
      '列宽 228px',
    );
    await expect(
      canvasElement.querySelector('.adaptive-shell-sidebar-dock'),
    ).not.toBeNull();
  },
});

export const MobileSingleColumn = meta.story({
  name: '移动端单列流式与抽屉（390px）',
  args: {
    simulatedViewportWidth: 390,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await expect(canvas.getByTestId('track-summary')).toHaveTextContent(
      'mobile · 1 列',
    );
    const trigger = canvasElement.querySelector<HTMLButtonElement>(
      '.drawer-toggle-button',
    );
    await expect(trigger).not.toBeNull();
    if (trigger) {
      await userEvent.click(trigger);
      await expect(
        canvasElement.querySelector('.slide-over-drawer-panel.is-open'),
      ).not.toBeNull();
    }
  },
});
