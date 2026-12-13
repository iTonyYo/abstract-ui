import { DEFAULT_VISUAL_THEME } from './default/index.ts';
import { DEFAULT_THEME_ID, type VisualTheme } from './schema.ts';

/**
 * 已注册视觉主题表。当前仅内置默认视觉风格（default），
 * 后续新增其他视觉风格时在此扩展注册即可。
 */
export const THEME_REGISTRY: Readonly<Record<string, VisualTheme>> = {
  [DEFAULT_THEME_ID]: DEFAULT_VISUAL_THEME,
};

export function resolveTheme(themeId?: string): VisualTheme {
  if (themeId && Object.hasOwn(THEME_REGISTRY, themeId)) {
    return THEME_REGISTRY[themeId];
  }
  return DEFAULT_VISUAL_THEME;
}

export function listThemes(): readonly VisualTheme[] {
  return Object.values(THEME_REGISTRY);
}
