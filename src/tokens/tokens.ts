import {
  DESKTOP_SIDEBAR_WIDTH,
  SIDEBAR_DOCK_MIN_WIDTH,
  TABLET_SIDEBAR_WIDTH,
  VIEWPORT_BREAKPOINTS,
} from 'layouts/Responsive';

export const SURFACE_TOKENS = {
  canvas: '#000000',
  app: '#1c1c1e',
  elevated: '#2d2f2f',
  keycap: '#3a3c3c',
  control: '#444646',
  controlHover: '#505252',
  border: '#3c3e3e',
  borderStrong: '#555757',
} as const;

export const TEXT_TOKENS = {
  primary: '#f5f5f7',
  regular: '#e7e7e7',
  secondary: '#a1a2a2',
  muted: '#8b8d8d',
  subtle: '#7c7e7e',
} as const;

export const ACCENT_TOKENS = {
  primary: '#ea514e',
  contrast: '#ffffff',
  focusRing: '#ffffff',
} as const;

export const RADIUS_TOKENS = {
  control: '3px',
  kbd: '4px',
  window: '6px',
} as const;

export const Z_INDEX_TOKENS = {
  base: 0,
  drawerTrigger: 1000,
  drawer: 2000,
  pieceWindow: 10000,
  centerOverlay: 10050,
} as const;

export const MOTION_TOKENS = {
  easeStandard: 'cubic-bezier(0.22, 1, 0.36, 1)',
  durationFastMs: 140,
  durationOverlayMs: 160,
  durationDrawerMs: 240,
} as const;

export const GEOMETRY_TOKENS = {
  breakpoints: VIEWPORT_BREAKPOINTS,
  sidebarDockMinWidth: SIDEBAR_DOCK_MIN_WIDTH,
  desktopSidebarWidth: DESKTOP_SIDEBAR_WIDTH,
  tabletSidebarWidth: TABLET_SIDEBAR_WIDTH,
  desktopCardWidth: 228,
  desktopMaxColumns: 5,
  mobileCardMargin: 16,
  masonryGap: 16,
} as const;

export interface ShortcutConvention {
  combo: string;
  displayKeys: readonly string[];
  role: string;
  scope: string;
}

/**
 * 个人 UX 快捷键选型约定（仅作可执行契约常量，原子组件本身不硬编码具体快捷键）。
 */
export const SHORTCUT_CONVENTIONS: readonly ShortcutConvention[] = [
  {
    combo: 'shift+?',
    displayKeys: ['Shift', '?'],
    role: '打开 / 关闭居中偏好设置浮窗（替代主界面常驻齿轮按钮）',
    scope: '全局非输入区域，兼容美式键盘与中文输入法全角「？」',
  },
  {
    combo: 'escape',
    displayKeys: ['Esc'],
    role: '关闭当前居中模态浮窗或侧滑抽屉',
    scope: '浮层开启时全局生效（含输入框聚焦态）',
  },
] as const;

export const DESIGN_TOKENS = {
  surface: SURFACE_TOKENS,
  text: TEXT_TOKENS,
  accent: ACCENT_TOKENS,
  radius: RADIUS_TOKENS,
  zIndex: Z_INDEX_TOKENS,
  motion: MOTION_TOKENS,
  geometry: GEOMETRY_TOKENS,
  shortcuts: SHORTCUT_CONVENTIONS,
} as const;
