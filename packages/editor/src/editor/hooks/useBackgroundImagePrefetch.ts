/**
 * Background progressive image prefetching sorted by distance to viewport center.
 */

import { useEffect, useMemo } from 'react';
import { useAssetUrlResolver } from '../../asset-url-resolver.ts';
import { rememberImageMeta } from '../../ImageBlock.tsx';
import { useElementHost } from '../../elements/element-host-context.tsx';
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
  const { resolveAssetUrl } = useAssetUrlResolver();
  const elementHost = useElementHost();
  const isProtected = Boolean(elementHost?.isProtected);
  const prefetchUrlKey = useMemo(
    () => Array.from(new Set(galleryImages.map((g) => g.src))).join('\0'),
    [galleryImages],
  );

  useEffect(() => {
    if (!prefetchUrlKey) return;
    const baseUrls = prefetchUrlKey.split('\0').filter(Boolean);
    const displayToBase = new Map<string, string>();
    const targetUrls: string[] = [];
    let cancelled = false;
    const revokes: Array<() => void> = [];
    let stopPrefetch: (() => void) | undefined;

    void (async () => {
      for (const u of baseUrls) {
        if (cancelled) break;
        let effective = u;
        const isProtectedEndpoint =
          u.startsWith('/api/uploads/files/') || u.startsWith('/api/public/share/');
        if (isProtectedEndpoint && resolveAssetUrl) {
          const res = await Promise.resolve(resolveAssetUrl(u)).catch(() => null);
          if (!res) continue;
          if (cancelled) {
            if (typeof res !== 'string') res.revoke?.();
            break;
          }
          if (typeof res === 'string') {
            effective = res;
          } else {
            revokes.push(() => res.revoke?.());
            effective = res.url;
          }
          // Skip raw background `new Image()` prefetching for unresolved `.qpe` ciphertext.
          if (effective.startsWith('blob:')) {
            markPrefetchedImage(u);
            continue;
          }
        } else if (u.toLowerCase().includes('.qpe')) {
          continue;
        }
        const target = buildProgressiveImageUrls(effective, imageMediaMeta?.[u], 1600).preferredPrefetchSrc;
        displayToBase.set(target, u);
        targetUrls.push(target);
      }
      if (cancelled || targetUrls.length === 0) return;
      stopPrefetch = startBackgroundImagePrefetch(targetUrls, {
        concurrency: 2,
        onDimensions: (targetUrl, w, h) => {
          const base = displayToBase.get(targetUrl) ?? targetUrl;
          rememberImageMeta(base, w, h, !isProtected);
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
    })();

    return () => {
      cancelled = true;
      stopPrefetch?.();
      for (const r of revokes) r();
    };
  }, [editorRef, imageMediaMeta, isProtected, prefetchUrlKey, resolveAssetUrl]);
}
