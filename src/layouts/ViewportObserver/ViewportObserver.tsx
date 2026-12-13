import type { ReactNode } from 'react';
import { resolveViewportTier, type ViewportTier } from 'layouts/Responsive';
import { useViewportWidth } from './useViewportWidth';

export interface ViewportSnapshot {
  width: number;
  tier: ViewportTier;
}

export interface ViewportObserverProps {
  children: (viewport: ViewportSnapshot) => ReactNode;
}

function ViewportObserver({ children }: ViewportObserverProps) {
  const width = useViewportWidth();
  const tier = width > 0 ? resolveViewportTier(width) : 'desktop';

  return <>{children({ width, tier })}</>;
}

export default ViewportObserver;
