import { DEFAULT_THEME_ID, type VisualTheme } from '../schema.ts';

/**
 * Abstract UI 默认视觉风格（暗色沉静高对比表面）。
 * 后续新增其他视觉风格时，按相同 VisualTheme 契约新增独立主题目录并注册，
 * 不与跨主题结构契约耦合。
 */
export const DEFAULT_VISUAL_THEME: VisualTheme = {
  id: DEFAULT_THEME_ID,
  name: '默认视觉风格（Default）',
  description: '暗色沉静基底、微弱明度阶梯、极窄圆角与克制主强调色',
  colorScheme: 'dark',
  surface: {
    canvas: '#000000',
    app: '#1c1c1e',
    elevated: '#2d2f2f',
    keycap: '#3a3c3c',
    control: '#444646',
    controlHover: '#505252',
    border: '#3c3e3e',
    borderStrong: '#555757',
  },
  text: {
    primary: '#f5f5f7',
    regular: '#e7e7e7',
    secondary: '#a1a2a2',
    muted: '#8b8d8d',
    subtle: '#7c7e7e',
  },
  accent: {
    primary: '#ea514e',
    contrast: '#ffffff',
    focusRing: '#ffffff',
  },
  radius: {
    control: '3px',
    kbd: '4px',
    window: '6px',
  },
  shadow: {
    window: 'inset 0 0 1px #737474, 0px 10px 30px #000000',
  },
} as const;
