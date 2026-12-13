import type { ReactNode } from 'react';
import { resolveViewportTier, type ViewportTier } from 'layouts/Responsive';
import { useViewportWidth } from './useViewportWidth';

export interface ViewportSnapshot {
  width: number;
  tier: ViewportTier;
}

export interface ViewportObserverProps {
  /** 可选的 SSR 首屏已知视口宽度（px），保证服务端与水合首帧零档位跳变 */
  initialWidth?: number;
  children: (viewport: ViewportSnapshot) => ReactNode;
}

function ViewportObserver({
  initialWidth = 0,
  children,
}: ViewportObserverProps) {
  const width = useViewportWidth(initialWidth);
  const tier = width > 0 ? resolveViewportTier(width) : 'desktop';

  return <>{children({ width, tier })}</>;
}

export default ViewportObserver;
