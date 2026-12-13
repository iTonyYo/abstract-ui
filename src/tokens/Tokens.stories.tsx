import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import Kbd from 'kits/Kbd';
import FieldLabel from 'components/FieldLabel';
import YGutter from 'layouts/YGutter';
import {
  ACCENT_TOKENS,
  GEOMETRY_TOKENS,
  MOTION_TOKENS,
  RADIUS_TOKENS,
  SHORTCUT_CONVENTIONS,
  SURFACE_TOKENS,
  TEXT_TOKENS,
  Z_INDEX_TOKENS,
} from 'tokens/tokens';

function ColorRow({
  title,
  entries,
}: {
  title: string;
  entries: readonly [string, string][];
}) {
  return (
    <section>
      <FieldLabel>{title}</FieldLabel>
      <YGutter height="8px" />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(156px, 1fr))',
          gap: '10px',
        }}
      >
        {entries.map(([name, value]) => (
          <div
            key={name}
            style={{
              background: '#252728',
              border: '1px solid #3c3e3e',
              borderRadius: '6px',
              padding: '10px',
            }}
          >
            <div
              style={{
                height: '32px',
                borderRadius: '3px',
                background: value,
                border: '1px solid rgba(255, 255, 255, 0.14)',
              }}
            />
            <div
              style={{
                marginTop: '8px',
                fontSize: '12px',
                color: '#f5f5f7',
                fontWeight: 500,
              }}
            >
              {name}
            </div>
            <div
              style={{
                marginTop: '2px',
                fontSize: '11px',
                color: '#8b8d8d',
                fontFamily: 'ui-monospace, Menlo, monospace',
              }}
            >
              {value}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function TokenShowcase() {
  return (
    <div
      style={{
        width: '100%',
        maxWidth: '840px',
        margin: '0 auto',
        padding: '28px 32px 48px',
        boxSizing: 'border-box',
        color: '#e7e7e7',
        fontSize: '13px',
        lineHeight: 1.5,
      }}
    >
      <ColorRow
        title="表面层级（SURFACE_TOKENS）"
        entries={Object.entries(SURFACE_TOKENS)}
      />
      <YGutter height="24px" />
      <ColorRow
        title="文本与品牌强调（TEXT_TOKENS / ACCENT_TOKENS）"
        entries={[
          ...Object.entries(TEXT_TOKENS),
          ...Object.entries(ACCENT_TOKENS).map(([k, v]): [string, string] => [
            `accent.${k}`,
            v,
          ]),
        ]}
      />
      <YGutter height="24px" />
      <section>
        <FieldLabel>
          几何、圆角、层级与动效（GEOMETRY / Z_INDEX / MOTION）
        </FieldLabel>
        <YGutter height="8px" />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '10px',
          }}
        >
          <div
            style={{
              background: '#252728',
              border: '1px solid #3c3e3e',
              borderRadius: '6px',
              padding: '12px',
            }}
          >
            <div style={{ color: '#f5f5f7', fontWeight: 500 }}>响应式断点</div>
            <div
              style={{ marginTop: '6px', color: '#a1a2a2', fontSize: '12px' }}
            >
              mobile &lt; {GEOMETRY_TOKENS.breakpoints.tabletSm}px · tablet-sm ≥{' '}
              {GEOMETRY_TOKENS.breakpoints.tabletSm}px · tablet-lg ≥{' '}
              {GEOMETRY_TOKENS.breakpoints.tabletLg}px · desktop ≥{' '}
              {GEOMETRY_TOKENS.breakpoints.desktop}px
            </div>
            <div
              style={{ marginTop: '4px', color: '#8b8d8d', fontSize: '12px' }}
            >
              侧边栏停靠 ≥ {GEOMETRY_TOKENS.sidebarDockMinWidth}px · 桌面卡片{' '}
              {GEOMETRY_TOKENS.desktopCardWidth}px（上限{' '}
              {GEOMETRY_TOKENS.desktopMaxColumns} 列）
            </div>
          </div>

          <div
            style={{
              background: '#252728',
              border: '1px solid #3c3e3e',
              borderRadius: '6px',
              padding: '12px',
            }}
          >
            <div style={{ color: '#f5f5f7', fontWeight: 500 }}>
              层级与圆角契约
            </div>
            <div
              style={{ marginTop: '6px', color: '#a1a2a2', fontSize: '12px' }}
            >
              drawerTrigger {Z_INDEX_TOKENS.drawerTrigger} → drawer{' '}
              {Z_INDEX_TOKENS.drawer} → pieceWindow {Z_INDEX_TOKENS.pieceWindow}{' '}
              → centerOverlay {Z_INDEX_TOKENS.centerOverlay}
            </div>
            <div
              style={{ marginTop: '4px', color: '#8b8d8d', fontSize: '12px' }}
            >
              圆角：控件 {RADIUS_TOKENS.control} / 按键帽 {RADIUS_TOKENS.kbd} /
              窗体 {RADIUS_TOKENS.window}
            </div>
          </div>

          <div
            style={{
              background: '#252728',
              border: '1px solid #3c3e3e',
              borderRadius: '6px',
              padding: '12px',
            }}
          >
            <div style={{ color: '#f5f5f7', fontWeight: 500 }}>动效节奏</div>
            <div
              style={{ marginTop: '6px', color: '#a1a2a2', fontSize: '12px' }}
            >
              曲线：{MOTION_TOKENS.easeStandard}
            </div>
            <div
              style={{ marginTop: '4px', color: '#8b8d8d', fontSize: '12px' }}
            >
              控件 {MOTION_TOKENS.durationFastMs}ms / 浮窗{' '}
              {MOTION_TOKENS.durationOverlayMs}ms / 抽屉{' '}
              {MOTION_TOKENS.durationDrawerMs}ms
            </div>
          </div>
        </div>
      </section>

      <YGutter height="24px" />
      <section>
        <FieldLabel>快捷键选型契约（SHORTCUT_CONVENTIONS）</FieldLabel>
        <YGutter height="8px" />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {SHORTCUT_CONVENTIONS.map((item) => (
            <div
              key={item.combo}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                background: '#252728',
                border: '1px solid #3c3e3e',
                borderRadius: '6px',
                padding: '10px 12px',
              }}
            >
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                {item.displayKeys.map((keyLabel, idx) => (
                  <span
                    key={`${item.combo}-${keyLabel}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    {idx > 0 ? (
                      <span style={{ color: '#7c7e7e' }}>+</span>
                    ) : null}
                    <Kbd>{keyLabel}</Kbd>
                  </span>
                ))}
              </div>
              <div style={{ flex: 1, minWidth: '220px' }}>
                <div style={{ color: '#f5f5f7', fontSize: '12px' }}>
                  {item.role}
                </div>
                <div style={{ color: '#8b8d8d', fontSize: '11px' }}>
                  {item.scope}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

const meta = preview.meta({
  title: '令牌/设计令牌总览',
  component: TokenShowcase,
  globals: {
    backgrounds: { value: 'dark', grid: false },
  },
  parameters: {
    layout: 'fullscreen',
  },
});

export const Overview = meta.story({
  name: '色板、几何、层级与快捷键契约',
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('表面层级（SURFACE_TOKENS）'),
    ).toBeInTheDocument();
    await expect(canvas.getByText('#ea514e')).toBeInTheDocument();
    await expect(canvas.getByText('Shift')).toBeInTheDocument();
    await expect(canvas.getByText('Esc')).toBeInTheDocument();
  },
});
