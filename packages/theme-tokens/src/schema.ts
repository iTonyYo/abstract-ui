export type ThemeColorScheme = 'dark' | 'light';
export type ThemeStyle = 'default' | 'sketch';

export interface ThemeSurfaceTokens {
  readonly canvas: string;
  readonly app: string;
  readonly elevated: string;
  readonly keycap: string;
  readonly control: string;
  readonly controlHover: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly rail?: string;
  readonly list?: string;
  readonly cardSelected?: string;
  readonly hover?: string;
  readonly selection?: string;
  readonly wash?: string;
  readonly washHover?: string;
  readonly highlight?: string;
  readonly sheetSheen?: string;
}

export interface ThemeTextTokens {
  readonly primary: string;
  readonly regular: string;
  readonly secondary: string;
  readonly muted: string;
  readonly subtle: string;
}

export interface ThemeAccentTokens {
  readonly primary: string;
  readonly contrast: string;
  readonly focusRing: string;
  readonly soft?: string;
  readonly danger?: string;
  readonly dangerSoft?: string;
}

export interface ThemeCtaTokens {
  readonly bg: string;
  readonly ink: string;
  readonly shadow?: string;
  readonly highlight?: string;
}

export interface ThemeFontTokens {
  readonly sans?: string;
  readonly mono?: string;
  readonly hand?: string;
}

export interface ThemeRadiusTokens {
  readonly control: string;
  readonly kbd: string;
  readonly window: string;
  readonly button?: string;
  readonly buttonPrimary?: string;
  readonly card?: string;
  readonly pill?: string;
  readonly modal?: string;
  readonly segActive?: string;
}

export interface ThemeShadowTokens {
  readonly window: string;
  readonly control?: string;
  readonly cta?: string;
  readonly sheet?: string;
  readonly activeCard?: string;
  readonly segActive?: string;
}

/**
 * 视觉主题契约：所有可替换视觉风格只需实现该接口并提供对应
 * `[data-aui-theme="<id>"]` CSS Variables，原子组件与交互契约无需修改。
 */
export interface VisualTheme {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly colorScheme: ThemeColorScheme;
  readonly style?: ThemeStyle;
  readonly surface: ThemeSurfaceTokens;
  readonly text: ThemeTextTokens;
  readonly accent: ThemeAccentTokens;
  readonly cta?: ThemeCtaTokens;
  readonly font?: ThemeFontTokens;
  readonly radius: ThemeRadiusTokens;
  readonly shadow: ThemeShadowTokens;
}

export const DEFAULT_THEME_ID = 'default' as const;
export const SKETCH_LIGHT_THEME_ID = 'sketch-light' as const;
export const SKETCH_DARK_THEME_ID = 'sketch-dark' as const;

export const SYSTEM_FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif';
export const SYSTEM_FONT_MONO =
  'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace';
export const SYSTEM_FONT_HAND =
  '"Kaiti SC", "STKaiti", "LXGW WenKai", "PingFang SC", cursive, sans-serif';

function assignIfDefined(
  target: Record<string, string>,
  key: string,
  value: string | undefined,
): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

/**
 * 将视觉主题对象映射为标准 CSS Custom Properties 字典，供运行时动态切换或 SSR 注入。
 */
export function themeToCssVariables(
  theme: VisualTheme,
): Record<string, string> {
  const vars: Record<string, string> = {
    '--aui-surface-canvas': theme.surface.canvas,
    '--aui-surface-app': theme.surface.app,
    '--aui-surface-elevated': theme.surface.elevated,
    '--aui-surface-keycap': theme.surface.keycap,
    '--aui-surface-control': theme.surface.control,
    '--aui-surface-control-hover': theme.surface.controlHover,
    '--aui-surface-border': theme.surface.border,
    '--aui-surface-border-strong': theme.surface.borderStrong,
    '--aui-text-primary': theme.text.primary,
    '--aui-text-regular': theme.text.regular,
    '--aui-text-secondary': theme.text.secondary,
    '--aui-text-muted': theme.text.muted,
    '--aui-text-subtle': theme.text.subtle,
    '--aui-accent-primary': theme.accent.primary,
    '--aui-accent-contrast': theme.accent.contrast,
    '--aui-focus-ring': theme.accent.focusRing,
    '--aui-radius-control': theme.radius.control,
    '--aui-radius-kbd': theme.radius.kbd,
    '--aui-radius-window': theme.radius.window,
    '--aui-shadow-window': theme.shadow.window,
  };

  assignIfDefined(vars, '--aui-surface-rail', theme.surface.rail);
  assignIfDefined(vars, '--aui-surface-list', theme.surface.list);
  assignIfDefined(
    vars,
    '--aui-surface-card-selected',
    theme.surface.cardSelected,
  );
  assignIfDefined(vars, '--aui-surface-hover', theme.surface.hover);
  assignIfDefined(vars, '--aui-surface-selection', theme.surface.selection);
  assignIfDefined(vars, '--aui-wash', theme.surface.wash);
  assignIfDefined(vars, '--aui-wash-hover', theme.surface.washHover);
  assignIfDefined(vars, '--aui-highlight', theme.surface.highlight);
  assignIfDefined(vars, '--aui-sheet-sheen', theme.surface.sheetSheen);

  assignIfDefined(vars, '--aui-accent-soft', theme.accent.soft);
  assignIfDefined(vars, '--aui-danger', theme.accent.danger);
  assignIfDefined(vars, '--aui-danger-soft', theme.accent.dangerSoft);

  assignIfDefined(vars, '--aui-cta-bg', theme.cta?.bg);
  assignIfDefined(vars, '--aui-cta-ink', theme.cta?.ink);
  assignIfDefined(vars, '--aui-cta-shadow', theme.cta?.shadow);
  assignIfDefined(vars, '--aui-cta-highlight', theme.cta?.highlight);

  assignIfDefined(vars, '--aui-font-sans', theme.font?.sans);
  assignIfDefined(vars, '--aui-font-mono', theme.font?.mono);
  assignIfDefined(vars, '--aui-font-hand', theme.font?.hand);

  assignIfDefined(vars, '--aui-radius-button', theme.radius.button);
  assignIfDefined(
    vars,
    '--aui-radius-button-primary',
    theme.radius.buttonPrimary,
  );
  assignIfDefined(vars, '--aui-radius-card', theme.radius.card);
  assignIfDefined(vars, '--aui-radius-pill', theme.radius.pill);
  assignIfDefined(vars, '--aui-radius-modal', theme.radius.modal);
  assignIfDefined(vars, '--aui-radius-seg-active', theme.radius.segActive);

  assignIfDefined(vars, '--aui-shadow-control', theme.shadow.control);
  assignIfDefined(vars, '--aui-shadow-cta', theme.shadow.cta);
  assignIfDefined(vars, '--aui-shadow-sheet', theme.shadow.sheet);
  assignIfDefined(vars, '--aui-shadow-active-card', theme.shadow.activeCard);
  assignIfDefined(vars, '--aui-shadow-seg-active', theme.shadow.segActive);

  return vars;
}
