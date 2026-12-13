import { useSyncExternalStore } from 'react';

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

function getServerViewportWidthSnapshot(): number {
  return 0;
}

export function useViewportWidth(): number {
  return useSyncExternalStore(
    subscribeViewportWidth,
    getViewportWidthSnapshot,
    getServerViewportWidthSnapshot,
  );
}

export default useViewportWidth;
