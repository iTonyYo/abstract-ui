import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import Kbd from 'kits/Kbd';
import FieldLabel from 'components/FieldLabel';
import YGutter from 'layouts/YGutter';
import { DEFAULT_VISUAL_THEME } from 'themes/index';
import {
  GEOMETRY_TOKENS,
  MOTION_TOKENS,
  SHORTCUT_CONVENTIONS,
  Z_INDEX_TOKENS,
} from 'tokens/contracts';

function SectionHeader({
  badge,
  title,
  description,
}: {
  badge: string;
  title: string;
  description: string;
}) {
  return (
    <div
      style={{
        paddingBottom: '12px',
        borderBottom: '1px solid #303234',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'wrap',
        }}
      >
        <span
          style={{
            display: 'inline-block',
            padding: '2px 7px',
            borderRadius: '4px',
            background: '#2d2f2f',
            border: '1px solid #484a4d',
            color: '#e7e7e7',
            fontSize: '11px',
            fontFamily: 'ui-monospace, Menlo, monospace',
          }}
        >
          {badge}
        </span>
        <h2
          style={{
            margin: 0,
            fontSize: '16px',
            fontWeight: 600,
            color: '#f5f5f7',
          }}
        >
          {title}
        </h2>
      </div>
      <p
        style={{
          margin: '6px 0 0',
          fontSize: '12px',
          color: '#8b8d8d',
          lineHeight: 1.55,
        }}
      >
        {description}
      </p>
    </div>
  );
}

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
  const theme = DEFAULT_VISUAL_THEME;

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
      <SectionHeader
        badge={`theme: ${theme.id} · ${theme.colorScheme}`}
        title={`可替换视觉主题层 — ${theme.name}`}
        description="以下色板、圆角与阴影隶属当前默认视觉风格（src/themes/default/）；后续扩展其他视觉风格时仅需实现 VisualTheme 契约并注册新主题，无需改动原子组件与跨主题结构契约。"
      />

      <YGutter height="18px" />
      <ColorRow
        title="表面层级（theme.surface）"
        entries={Object.entries(theme.surface)}
      />

      <YGutter height="20px" />
      <ColorRow
        title="文本与品牌强调（theme.text / theme.accent）"
        entries={[
          ...Object.entries(theme.text),
          ...Object.entries(theme.accent).map(([k, v]): [string, string] => [
            `accent.${k}`,
            v,
          ]),
        ]}
      />

      <YGutter height="20px" />
      <section>
        <FieldLabel>圆角与阴影（theme.radius / theme.shadow）</FieldLabel>
        <YGutter height="8px" />
        <div
          style={{
            background: '#252728',
            border: '1px solid #3c3e3e',
            borderRadius: '6px',
            padding: '12px',
            color: '#a1a2a2',
            fontSize: '12px',
          }}
        >
          圆角：控件 {theme.radius.control} / 按键帽 {theme.radius.kbd} / 窗体{' '}
          {theme.radius.window} · 窗体阴影：
          <code style={{ color: '#e7e7e7' }}>{theme.shadow.window}</code>
        </div>
      </section>

      <YGutter height="36px" />
      <SectionHeader
        badge="theme-invariant · tokens/contracts"
        title="跨主题结构契约（不随视觉皮肤变化）"
        description="响应式断点、z-index 层级阶梯、动效节奏与快捷键选型属于结构与交互骨架，在所有视觉主题下保持一致。"
      />

      <YGutter height="18px" />
      <section>
        <FieldLabel>几何、层级与动效（GEOMETRY / Z_INDEX / MOTION）</FieldLabel>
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
            <div style={{ color: '#f5f5f7', fontWeight: 500 }}>层级契约</div>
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
              居中模态永远高于普通可拖拽工作窗体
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

      <YGutter height="22px" />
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
  name: '默认视觉主题与跨主题结构契约',
  play: async ({ canvas }) => {
    await expect(canvas.getByText('theme: default · dark')).toBeInTheDocument();
    await expect(canvas.getByText('#ea514e')).toBeInTheDocument();
    await expect(
      canvas.getByText('theme-invariant · tokens/contracts'),
    ).toBeInTheDocument();
    await expect(canvas.getByText('Shift')).toBeInTheDocument();
    await expect(canvas.getByText('Esc')).toBeInTheDocument();
  },
});
