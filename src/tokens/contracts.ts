import {
  DESKTOP_SIDEBAR_WIDTH,
  SIDEBAR_DOCK_MIN_WIDTH,
  TABLET_SIDEBAR_WIDTH,
  VIEWPORT_BREAKPOINTS,
} from 'layouts/Responsive';

/**
 * 跨主题分层 z-index 契约（主题无关）。
 */
export const Z_INDEX_TOKENS = {
  base: 0,
  drawerTrigger: 1000,
  drawer: 2000,
  pieceWindow: 10000,
  centerOverlay: 10050,
} as const;

/**
 * 跨主题动效节奏契约（主题无关）。
 */
export const MOTION_TOKENS = {
  easeStandard: 'cubic-bezier(0.22, 1, 0.36, 1)',
  durationFastMs: 140,
  durationOverlayMs: 160,
  durationDrawerMs: 240,
} as const;

/**
 * 跨主题响应式几何与瀑布流轨道契约（主题无关）。
 */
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
 * 跨主题 UX 快捷键选型约定（仅作可执行契约常量，原子组件本身不硬编码具体快捷键）。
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

export interface QuietUiConventions {
  /** 结构/虚线已表达空态时省略冗余零计数文案（如避免逐行显示「0 项」） */
  omitZeroCountLabels: boolean;
  /** 仅当存在不同于序号本身的自定义标题时才渲染独立序号徽标 */
  suppressRedundantIdentityBadge: boolean;
  /** 次要行操作显隐策略：细指针下原地交叉淡入淡出，零隐形占宽；触屏保持并行可见 */
  hoverRevealMode: 'in-place-crossfade';
  /** 悬停显隐作用域：绑定到标题行/条目自身，避免阅读子内容时闪烁 */
  hoverRevealScope: 'header-only';
  /** 次要辅助状态提示锚定方式：Flex 纵向容器内 margin-top: auto 贴底，不用不透明 sticky 割裂玻璃层 */
  auxiliaryHintAnchor: 'flex-foot';
  /** 连续空槽推荐间距（px） */
  emptySlotSpacingPx: number;
  /** 非空分组与其后内容推荐间距（px） */
  populatedSectionGapPx: number;
  /** 卡片头部与子行共享的右侧逻辑内边距基准线（px） */
  sharedEndDatumPaddingPx: number;
}

/**
 * 跨主题信号经济与视觉静默契约（主题无关、业务无关，参见 src/guides/05-QuietInformationDensity.mdx）。
 */
export const QUIET_UI_CONVENTIONS: QuietUiConventions = {
  omitZeroCountLabels: true,
  suppressRedundantIdentityBadge: true,
  hoverRevealMode: 'in-place-crossfade',
  hoverRevealScope: 'header-only',
  auxiliaryHintAnchor: 'flex-foot',
  emptySlotSpacingPx: 8,
  populatedSectionGapPx: 16,
  sharedEndDatumPaddingPx: 14,
} as const;

export const STRUCTURAL_CONTRACTS = {
  zIndex: Z_INDEX_TOKENS,
  motion: MOTION_TOKENS,
  geometry: GEOMETRY_TOKENS,
  shortcuts: SHORTCUT_CONVENTIONS,
  quietUi: QUIET_UI_CONVENTIONS,
} as const;
