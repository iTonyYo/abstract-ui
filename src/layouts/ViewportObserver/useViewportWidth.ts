import { useCallback, useSyncExternalStore } from 'react';

function subscribeViewportWidth(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  window.addEventListener('resize', onStoreChange, { passive: true });
  window.addEventListener('orientationchange', onStoreChange, {
    passive: true,
  });

  return () => {
    window.removeEventListener('resize', onStoreChange);
    window.removeEventListener('orientationchange', onStoreChange);
  };
}

function getViewportWidthSnapshot(): number {
  return typeof window === 'undefined' ? 0 : window.innerWidth;
}

export function useViewportWidth(initialWidth = 0): number {
  const getServerSnapshot = useCallback(() => initialWidth, [initialWidth]);

  return useSyncExternalStore(
    subscribeViewportWidth,
    getViewportWidthSnapshot,
    getServerSnapshot,
  );
}

export default useViewportWidth;
