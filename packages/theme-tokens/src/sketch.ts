import {
  SKETCH_DARK_THEME_ID,
  SKETCH_LIGHT_THEME_ID,
  SYSTEM_FONT_HAND,
  SYSTEM_FONT_MONO,
  type VisualTheme,
} from './schema.ts';

const SKETCH_RADII = {
  control: '14px 10px 15px 11px / 11px 14px 10px 13px',
  kbd: '8px 6px 9px 7px / 7px 8px 6px 8px',
  window: '26px 21px 28px 22px / 22px 27px 21px 25px',
  button: '14px 10px 15px 11px / 11px 14px 10px 13px',
  buttonPrimary: '16px 12px 18px 13px / 13px 17px 12px 16px',
  card: '16px 12px 17px 13px / 13px 16px 12px 15px',
  pill: '999px',
  modal: '26px 21px 28px 22px / 22px 27px 21px 25px',
  segActive: '11px 8px 12px 9px / 9px 11px 8px 10px',
} as const;

/**
 * 官方第二视觉主题（亮）：手绘美术素纸 + 钢笔蓝墨 + 非对称纸张圆角。
 */
export const SKETCH_LIGHT_VISUAL_THEME: VisualTheme = {
  id: SKETCH_LIGHT_THEME_ID,
  name: '手绘素纸（Sketch Light）',
  description: '美术素纸底、钢笔蓝墨强调、手绘非对称圆角与柔和多层纸张投影',
  colorScheme: 'light',
  style: 'sketch',
  surface: {
    canvas: '#f4f4f1',
    app: '#fafaf8',
    elevated: '#ffffff',
    keycap: '#eff0ed',
    control: '#ffffff',
    controlHover: '#e7e9e6',
    border: 'rgba(26, 29, 32, 0.11)',
    borderStrong: 'rgba(26, 29, 32, 0.24)',
    rail: '#fafaf8',
    list: '#fafaf8',
    cardSelected: '#ffffff',
    hover: '#e7e9e6',
    selection: 'rgba(43, 100, 122, 0.16)',
    wash: 'rgba(43, 100, 122, 0.11)',
    washHover: 'rgba(43, 100, 122, 0.19)',
    highlight: 'rgba(43, 100, 122, 0.16)',
    sheetSheen: 'rgba(255, 255, 255, 0.85)',
  },
  text: {
    primary: '#1a1d20',
    regular: '#525962',
    secondary: '#525962',
    muted: '#616973',
    subtle: '#616973',
  },
  accent: {
    primary: '#2b647a',
    contrast: '#fafaf8',
    focusRing: '#2b647a',
    soft: 'rgba(43, 100, 122, 0.11)',
    danger: '#b91c1c',
    dangerSoft: 'rgba(185, 28, 28, 0.1)',
  },
  cta: {
    bg: '#1e2226',
    ink: '#fafaf8',
    shadow: 'rgba(26, 29, 32, 0.22)',
    highlight: 'rgba(255, 255, 255, 0.12)',
  },
  font: {
    sans: SYSTEM_FONT_HAND,
    mono: SYSTEM_FONT_MONO,
    hand: SYSTEM_FONT_HAND,
  },
  radius: SKETCH_RADII,
  shadow: {
    window:
      '0 0.5px 1.5px rgba(18, 22, 26, 0.05), 0 2px 4px rgba(18, 22, 26, 0.04), 0 5px 10px rgba(18, 22, 26, 0.032), 0 11px 22px rgba(18, 22, 26, 0.028), 0 22px 44px rgba(18, 22, 26, 0.022), 0 38px 76px rgba(18, 22, 26, 0.018), 0 60px 120px rgba(18, 22, 26, 0.014)',
    control: '0 2px 0 rgba(26, 29, 32, 0.16)',
    cta: 'inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 2px 0 rgba(26, 29, 32, 0.22)',
    sheet:
      '0 0.5px 1.5px rgba(18, 22, 26, 0.05), 0 2px 4px rgba(18, 22, 26, 0.04), 0 5px 10px rgba(18, 22, 26, 0.032), 0 11px 22px rgba(18, 22, 26, 0.028), 0 22px 44px rgba(18, 22, 26, 0.022), 0 38px 76px rgba(18, 22, 26, 0.018), 0 60px 120px rgba(18, 22, 26, 0.014)',
    activeCard:
      'inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 12px 28px -18px rgba(18, 22, 26, 0.28)',
    segActive:
      'inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 1px 2px rgba(18, 22, 26, 0.12)',
  },
} as const;

/**
 * 官方第二视觉主题（暗）：深黑曜石画纸 + 银白粉笔 + 冰川月蓝。
 */
export const SKETCH_DARK_VISUAL_THEME: VisualTheme = {
  id: SKETCH_DARK_THEME_ID,
  name: '手绘黑曜（Sketch Dark）',
  description: '深黑曜石画纸、银白粉笔、冰川月蓝强调与非对称手绘投影',
  colorScheme: 'dark',
  style: 'sketch',
  surface: {
    canvas: '#050608',
    app: '#0b0c0e',
    elevated: '#16181c',
    keycap: '#1e2127',
    control: '#16181c',
    controlHover: '#1e2127',
    border: 'rgba(242, 244, 247, 0.085)',
    borderStrong: 'rgba(242, 244, 247, 0.2)',
    rail: '#0b0c0e',
    list: '#0b0c0e',
    cardSelected: '#16181c',
    hover: '#1e2127',
    selection: 'rgba(126, 188, 212, 0.22)',
    wash: 'rgba(126, 188, 212, 0.14)',
    washHover: 'rgba(126, 188, 212, 0.24)',
    highlight: 'rgba(126, 188, 212, 0.22)',
    sheetSheen: 'rgba(255, 255, 255, 0.075)',
  },
  text: {
    primary: '#f2f4f7',
    regular: '#9fa7b2',
    secondary: '#9fa7b2',
    muted: '#959fad',
    subtle: '#959fad',
  },
  accent: {
    primary: '#7ebcd4',
    contrast: '#0d0f12',
    focusRing: '#7ebcd4',
    soft: 'rgba(126, 188, 212, 0.14)',
    danger: '#f87171',
    dangerSoft: 'rgba(248, 113, 113, 0.15)',
  },
  cta: {
    bg: '#f1f3f6',
    ink: '#0d0f12',
    shadow: 'rgba(0, 0, 0, 0.55)',
    highlight: 'rgba(255, 255, 255, 0.85)',
  },
  font: {
    sans: SYSTEM_FONT_HAND,
    mono: SYSTEM_FONT_MONO,
    hand: SYSTEM_FONT_HAND,
  },
  radius: SKETCH_RADII,
  shadow: {
    window:
      '0 0.5px 1.5px rgba(0, 0, 0, 0.22), 0 2px 4px rgba(0, 0, 0, 0.14), 0 5px 10px rgba(0, 0, 0, 0.11), 0 11px 22px rgba(0, 0, 0, 0.095), 0 22px 44px rgba(0, 0, 0, 0.08), 0 38px 76px rgba(0, 0, 0, 0.068), 0 60px 120px rgba(0, 0, 0, 0.055)',
    control: '0 2px 0 rgba(0, 0, 0, 0.55)',
    cta: 'inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 2px 0 rgba(0, 0, 0, 0.55)',
    sheet:
      '0 0.5px 1.5px rgba(0, 0, 0, 0.22), 0 2px 4px rgba(0, 0, 0, 0.14), 0 5px 10px rgba(0, 0, 0, 0.11), 0 11px 22px rgba(0, 0, 0, 0.095), 0 22px 44px rgba(0, 0, 0, 0.08), 0 38px 76px rgba(0, 0, 0, 0.068), 0 60px 120px rgba(0, 0, 0, 0.055)',
    activeCard:
      'inset 0 1px 0 rgba(255, 255, 255, 0.075), 0 12px 28px -18px rgba(0, 0, 0, 0.72)',
    segActive:
      'inset 0 1px 0 rgba(255, 255, 255, 0.075), 0 1px 2px rgba(0, 0, 0, 0.25)',
  },
} as const;
