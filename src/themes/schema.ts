export type ThemeColorScheme = 'dark' | 'light';

export interface ThemeSurfaceTokens {
  readonly canvas: string;
  readonly app: string;
  readonly elevated: string;
  readonly keycap: string;
  readonly control: string;
  readonly controlHover: string;
  readonly border: string;
  readonly borderStrong: string;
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
}

export interface ThemeRadiusTokens {
  readonly control: string;
  readonly kbd: string;
  readonly window: string;
}

export interface ThemeShadowTokens {
  readonly window: string;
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
  readonly surface: ThemeSurfaceTokens;
  readonly text: ThemeTextTokens;
  readonly accent: ThemeAccentTokens;
  readonly radius: ThemeRadiusTokens;
  readonly shadow: ThemeShadowTokens;
}

export const DEFAULT_THEME_ID = 'default' as const;

/**
 * 将视觉主题对象映射为标准 CSS Custom Properties 字典，供运行时动态切换或 SSR 注入。
 */
export function themeToCssVariables(
  theme: VisualTheme,
): Record<string, string> {
  return {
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
}
