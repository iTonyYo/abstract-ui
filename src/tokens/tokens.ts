import { DEFAULT_VISUAL_THEME } from 'themes/default';
import {
  GEOMETRY_TOKENS,
  MOTION_TOKENS,
  QUIET_UI_CONVENTIONS,
  SHORTCUT_CONVENTIONS,
  STRUCTURAL_CONTRACTS,
  Z_INDEX_TOKENS,
} from './contracts.ts';

/**
 * 默认视觉风格下的色板与圆角投影（隶属 themes/default，后续切换主题时整体替换）。
 */
export const SURFACE_TOKENS = DEFAULT_VISUAL_THEME.surface;
export const TEXT_TOKENS = DEFAULT_VISUAL_THEME.text;
export const ACCENT_TOKENS = DEFAULT_VISUAL_THEME.accent;
export const RADIUS_TOKENS = DEFAULT_VISUAL_THEME.radius;
export const SHADOW_TOKENS = DEFAULT_VISUAL_THEME.shadow;

export {
  GEOMETRY_TOKENS,
  MOTION_TOKENS,
  QUIET_UI_CONVENTIONS,
  SHORTCUT_CONVENTIONS,
  STRUCTURAL_CONTRACTS,
  Z_INDEX_TOKENS,
};
export type { QuietUiConventions, ShortcutConvention } from './contracts.ts';

export const DESIGN_TOKENS = {
  theme: DEFAULT_VISUAL_THEME,
  surface: SURFACE_TOKENS,
  text: TEXT_TOKENS,
  accent: ACCENT_TOKENS,
  radius: RADIUS_TOKENS,
  shadow: SHADOW_TOKENS,
  contracts: STRUCTURAL_CONTRACTS,
  zIndex: Z_INDEX_TOKENS,
  motion: MOTION_TOKENS,
  geometry: GEOMETRY_TOKENS,
  shortcuts: SHORTCUT_CONVENTIONS,
  quietUi: QUIET_UI_CONVENTIONS,
} as const;
