import { createContext, useContext, useEffect, useState } from 'react';

export interface ResolvedAssetUrl {
  url: string;
  revoke?: () => void;
}

/**
 * Resolves a canonical relative asset URL (e.g. `/api/uploads/files/<key>`) into a
 * renderable DOM URL (such as an ephemeral `blob:` URL when Service Worker streaming
 * decryption is unavailable) WITHOUT ever mutating the Markdown source string.
 */
export type ResolveAssetUrlFn = (
  canonicalUrl: string,
  signal?: AbortSignal,
) => Promise<ResolvedAssetUrl | string | null> | ResolvedAssetUrl | string | null;

/**
 * Optional handler invoked when clicking "下载" on an attachment/image in environments
 * where Service Worker cannot intercept navigation downloads to decrypt ciphertext on the fly.
 */
export type DownloadAssetFn = (
  canonicalUrl: string,
  fileName: string,
) => Promise<void> | void;

export interface AssetUrlResolverContextValue {
  resolveAssetUrl?: ResolveAssetUrlFn;
  onDownloadAsset?: DownloadAssetFn;
}

export const AssetUrlResolverContext = createContext<AssetUrlResolverContextValue>({});

export function useAssetUrlResolver(): AssetUrlResolverContextValue {
  return useContext(AssetUrlResolverContext);
}

/**
 * Resolve a canonical asset URL via context/prop resolver.
 * Returns the original `canonicalUrl` synchronously when no resolver is configured
 * (zero overhead for plaintext / Service-Worker-enabled paths).
 */
export function useResolvedAssetUrl(
  canonicalUrl: string | null,
  overrideResolver?: ResolveAssetUrlFn,
  retryKey = 0,
): { url: string | null; resolving: boolean } {
  const ctx = useContext(AssetUrlResolverContext);
  const resolver = overrideResolver ?? ctx.resolveAssetUrl;
  const needsAsync = Boolean(
    canonicalUrl &&
      resolver &&
      (canonicalUrl.startsWith('/api/uploads/files/') ||
        canonicalUrl.startsWith('/api/public/share/')),
  );

  const [resolved, setResolved] = useState<{
    src: string;
    retryKey: number;
    url: string | null;
  } | null>(null);

  useEffect(() => {
    if (!canonicalUrl || !needsAsync || !resolver) {
      return;
    }
    const ac = new AbortController();
    let cleanup: (() => void) | undefined;
    let active = true;

    void (async () => {
      try {
        const result = await resolver(canonicalUrl, ac.signal);
        if (!active || ac.signal.aborted) {
          if (result && typeof result === 'object' && result.revoke) {
            result.revoke();
          }
          return;
        }
        if (!result) {
          setResolved({ src: canonicalUrl, retryKey, url: null });
          return;
        }
        if (typeof result === 'string') {
          setResolved({ src: canonicalUrl, retryKey, url: result });
        } else {
          cleanup = result.revoke;
          setResolved({ src: canonicalUrl, retryKey, url: result.url });
        }
      } catch {
        if (active && !ac.signal.aborted) {
          setResolved({ src: canonicalUrl, retryKey, url: null });
        }
      }
    })();

    return () => {
      active = false;
      ac.abort();
      if (cleanup) cleanup();
    };
  }, [canonicalUrl, needsAsync, resolver, retryKey]);

  if (!canonicalUrl) return { url: null, resolving: false };
  if (!needsAsync) return { url: canonicalUrl, resolving: false };
  if (resolved && resolved.src === canonicalUrl && resolved.retryKey === retryKey) {
    return { url: resolved.url, resolving: false };
  }
  return { url: null, resolving: true };
}
