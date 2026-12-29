import { DEFAULT_VISUAL_THEME } from './default.ts';
import {
  DEFAULT_THEME_ID,
  SKETCH_DARK_THEME_ID,
  SKETCH_LIGHT_THEME_ID,
  type VisualTheme,
} from './schema.ts';
import {
  SKETCH_DARK_VISUAL_THEME,
  SKETCH_LIGHT_VISUAL_THEME,
} from './sketch.ts';

/**
 * 已注册官方视觉主题表：default + sketch-light + sketch-dark。
 */
export const THEME_REGISTRY: Readonly<Record<string, VisualTheme>> = {
  [DEFAULT_THEME_ID]: DEFAULT_VISUAL_THEME,
  [SKETCH_LIGHT_THEME_ID]: SKETCH_LIGHT_VISUAL_THEME,
  [SKETCH_DARK_THEME_ID]: SKETCH_DARK_VISUAL_THEME,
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
