/**
 * Background progressive image prefetching sorted by distance to viewport center.
 */

import { useEffect, useMemo } from 'react';
import { rememberImageMeta } from '../../ImageBlock.tsx';
import {
  buildProgressiveImageUrls,
  markPrefetchedImage,
  startBackgroundImagePrefetch,
  type ImageMediaMetaMap,
} from '../../image-prefetch.ts';
import type { GalleryImageItem } from '../../ImageGalleryCarousel.tsx';

export function useBackgroundImagePrefetch(
  editorRef: React.RefObject<HTMLDivElement | null>,
  galleryImages: ReadonlyArray<GalleryImageItem>,
  imageMediaMeta?: ImageMediaMetaMap,
): void {
  const prefetchUrlKey = useMemo(
    () => Array.from(new Set(galleryImages.map((g) => g.src))).join('\0'),
    [galleryImages],
  );

  useEffect(() => {
    if (!prefetchUrlKey) return;
    const baseUrls = prefetchUrlKey.split('\0').filter(Boolean);
    const displayToBase = new Map<string, string>();
    const targetUrls = baseUrls.map((u) => {
      const target = buildProgressiveImageUrls(u, imageMediaMeta?.[u], 1600).preferredPrefetchSrc;
      displayToBase.set(target, u);
      return target;
    });
    return startBackgroundImagePrefetch(targetUrls, {
      concurrency: 2,
      onDimensions: (targetUrl, w, h) => {
        const base = displayToBase.get(targetUrl) ?? targetUrl;
        rememberImageMeta(base, w, h);
        markPrefetchedImage(base);
      },
      orderUrls: (pending) => {
        const root = editorRef.current;
        if (!root) return pending;
        const centerY = (window.innerHeight || 900) * 0.5;
        const distMap = new Map<string, number>();
        const els = root.querySelectorAll<HTMLElement>(
          '[data-md-image] img, img[data-deferred-src]',
        );
        for (const el of els) {
          const u = el.getAttribute('data-deferred-src') || el.getAttribute('src') || '';
          if (!u) continue;
          const base = displayToBase.get(u) ?? u;
          if (distMap.has(base)) continue;
          const r = el.getBoundingClientRect();
          const midY = (r.top + r.bottom) * 0.5;
          distMap.set(base, Math.abs(midY - centerY));
        }
        return [...pending].sort((a, b) => {
          const ba = displayToBase.get(a) ?? a;
          const bb = displayToBase.get(b) ?? b;
          return (distMap.get(ba) ?? Infinity) - (distMap.get(bb) ?? Infinity);
        });
      },
    });
  }, [editorRef, imageMediaMeta, prefetchUrlKey]);
}
