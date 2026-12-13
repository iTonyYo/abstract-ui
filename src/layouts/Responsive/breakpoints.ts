export type ViewportTier = 'mobile' | 'tablet-sm' | 'tablet-lg' | 'desktop';

export const VIEWPORT_BREAKPOINTS = {
  /** 小平板起点（600px ~ 839px：折叠屏展开、8 寸平板、iPad Mini 竖屏） */
  tabletSm: 600,
  /** 大平板起点（840px ~ 1199px：iPad Air/Pro 竖/横屏、小笔记本） */
  tabletLg: 840,
  /** 桌面端起点（>= 1200px） */
  desktop: 1200,
} as const;

/** 视口宽度低于此值时，侧边栏收纳为抽屉；达到或超过此值时常驻右侧 */
export const SIDEBAR_DOCK_MIN_WIDTH = 1024;

export const DESKTOP_SIDEBAR_WIDTH = 337;
export const TABLET_SIDEBAR_WIDTH = 280;

export function resolveViewportTier(width: number): ViewportTier {
  if (width >= VIEWPORT_BREAKPOINTS.desktop) {
    return 'desktop';
  }
  if (width >= VIEWPORT_BREAKPOINTS.tabletLg) {
    return 'tablet-lg';
  }
  if (width >= VIEWPORT_BREAKPOINTS.tabletSm) {
    return 'tablet-sm';
  }
  return 'mobile';
}

export function isDrawerSidebarViewport(viewportWidth: number): boolean {
  if (viewportWidth <= 0) {
    return false;
  }
  return viewportWidth < SIDEBAR_DOCK_MIN_WIDTH;
}

export function resolveSidebarWidth(viewportWidth: number): number {
  if (viewportWidth <= 0) {
    return DESKTOP_SIDEBAR_WIDTH;
  }
  if (viewportWidth < SIDEBAR_DOCK_MIN_WIDTH) {
    return 0;
  }
  if (viewportWidth < VIEWPORT_BREAKPOINTS.desktop) {
    return TABLET_SIDEBAR_WIDTH;
  }
  return DESKTOP_SIDEBAR_WIDTH;
}
