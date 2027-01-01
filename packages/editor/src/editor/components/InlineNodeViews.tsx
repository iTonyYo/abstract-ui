/**
 * Safe inline node renderer & deferred smart inline image (zero raw HTML injection, safe URL whitelist).
 * Split from legacy `block-views.tsx`.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isSafeLiveUrl, type LiveInlineNode } from '@qipao/markdown';
import { useResolvedAssetUrl } from '../../asset-url-resolver.ts';
import { scrollToHeadingSlug } from '../../ActiveLiveBlock.tsx';
import { isElementEnabledInHost, useElementHost } from '../../elements/element-host-context.tsx';
import { SafeMathFormula } from '../../elements/tier1-loaders.tsx';
import { rememberImageMeta, resolveCachedImageMeta, type ImageDimMap } from '../../ImageBlock.tsx';
import {
  buildSizedSvgPlaceholder,
  hasPrefetchedImage,
  markPrefetchedImage,
  subscribeImagePrefetched,
} from '../../image-prefetch.ts';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function InlineMathNode({ tex, rawStart, rawEnd }: { tex: string; rawStart: number; rawEnd: number }) {
  const host = useElementHost();
  if (!isElementEnabledInHost(host, 'qipao.math')) {
    return (
      <span className="qe-math-inline is-disabled" data-rs={rawStart} data-re={rawEnd}>
        ${tex}$
      </span>
    );
  }
  return (
    <SafeMathFormula tex={tex} displayMode={false} rawStart={rawStart} rawEnd={rawEnd} />
  );
}

export interface InlineRenderHandlers {
  onWikiLinkClick?: (
    target: string,
    meta?: { inPopup?: boolean; anchor?: Element | null },
  ) => void;
  isWikiLinkResolved?: (target: string) => boolean;
  onTagClick?: (tagPath: string) => void;
  onFootnoteJump?: (id: string) => void;
  onInlineImageClick?: (src: string, alt: string) => void;
  imageDims?: ImageDimMap;
  deferOffscreen?: boolean;
}

export function InlineSmartImage({
  src,
  alt,
  width,
  imageDims,
  deferOffscreen,
  rs,
  re,
  onClick,
}: {
  src: string;
  alt: string;
  width?: number;
  imageDims?: ImageDimMap;
  deferOffscreen: boolean;
  rs: number;
  re: number;
  onClick?: (ev: React.MouseEvent<HTMLImageElement>) => void;
}) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const host = useElementHost();
  const isProtected = Boolean(host?.isProtected);
  const resolvedMedia = useResolvedAssetUrl(src);
  const effectiveSrc = resolvedMedia.url;
  const [activatedSrc, setActivatedSrc] = useState<string | null>(() =>
    !deferOffscreen || hasPrefetchedImage(src) ? src : null,
  );
  const shouldLoadSrc = Boolean(
    effectiveSrc && (!deferOffscreen || activatedSrc === src || hasPrefetchedImage(src)),
  );

  useIsomorphicLayoutEffect(() => {
    if (!deferOffscreen || shouldLoadSrc) return;
    const unsub = subscribeImagePrefetched(src, () => setActivatedSrc(src));
    const el = imgRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setActivatedSrc(src);
      return unsub;
    }
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || 900;
    if (rect.bottom >= -900 && rect.top <= vh + 900) {
      setActivatedSrc(src);
      return unsub;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setActivatedSrc(src);
          io.disconnect();
        }
      },
      { rootMargin: '900px 0px', threshold: 0.01 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      unsub();
    };
  }, [deferOffscreen, shouldLoadSrc, src]);

  const inlineMeta = resolveCachedImageMeta(src, imageDims, !isProtected);
  const inlineStyle: React.CSSProperties | undefined =
    width || inlineMeta
      ? {
          ...(width
            ? { width: `${width}px`, maxWidth: '100%' }
            : inlineMeta
              ? { width: `${inlineMeta.w}px`, maxWidth: '100%' }
              : {}),
          ...(inlineMeta ? { aspectRatio: `${inlineMeta.w} / ${inlineMeta.h}`, height: 'auto' } : {}),
        }
      : undefined;

  return (
    <img
      ref={imgRef}
      src={shouldLoadSrc && effectiveSrc ? effectiveSrc : buildSizedSvgPlaceholder(inlineMeta?.w, inlineMeta?.h)}
      data-deferred-src={shouldLoadSrc ? undefined : src}
      alt={alt}
      width={inlineMeta?.w}
      height={inlineMeta?.h}
      className="qe-inline-image"
      data-rs={rs}
      data-re={re}
      style={inlineStyle}
      loading="lazy"
      decoding={deferOffscreen ? 'async' : 'sync'}
      onLoad={(ev) => {
        if (!shouldLoadSrc) return;
        const el = ev.currentTarget;
        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
          rememberImageMeta(src, el.naturalWidth, el.naturalHeight, !isProtected);
          markPrefetchedImage(src);
        }
      }}
      onClick={onClick}
    />
  );
}

export function renderSafeInlineNodes(
  raw: string,
  nodes: LiveInlineNode[],
  handlers: InlineRenderHandlers,
  keyPrefix = 'n',
  baseOffset = 0,
): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
      case 'unclosed':
        return (
          <span key={key} data-rs={baseOffset + node.start} data-re={baseOffset + node.end}>
            {raw.slice(node.start, node.end)}
          </span>
        );
      case 'escape':
        return (
          <span key={key} data-rs={baseOffset + node.charStart} data-re={baseOffset + node.charEnd}>
            {raw.slice(node.charStart, node.charEnd)}
          </span>
        );
      case 'comment':
        return null;
      case 'hashtag':
        return (
          <span
            key={key}
            className="qe-hashtag"
            data-rs={baseOffset + node.start}
            data-re={baseOffset + node.end}
            role="button"
            tabIndex={0}
            onClick={(ev) => {
              ev.stopPropagation();
              handlers.onTagClick?.(node.path);
            }}
            onKeyDown={(ev) => {
              if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                ev.stopPropagation();
                handlers.onTagClick?.(node.path);
              }
            }}
          >
            {raw.slice(node.start, node.end)}
          </span>
        );
      case 'code':
        return (
          <code key={key} data-rs={baseOffset + node.innerStart} data-re={baseOffset + node.innerEnd}>
            {raw.slice(node.innerStart, node.innerEnd)}
          </code>
        );
      case 'math':
        return (
          <InlineMathNode
            key={key}
            tex={raw.slice(node.innerStart, node.innerEnd)}
            rawStart={baseOffset + node.start}
            rawEnd={baseOffset + node.end}
          />
        );
      case 'strong':
      case 'em':
      case 'u':
      case 'del':
      case 'mark': {
        const Tag = node.type;
        return (
          <Tag
            key={key}
            {...(node.type === 'mark'
              ? {
                  'data-highlight-color': node.color,
                  'data-mark-rs': baseOffset + node.start,
                  'data-mark-re': baseOffset + node.end,
                }
              : {})}
          >
            {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
          </Tag>
        );
      }
      case 'color':
        return (
          <span
            key={key}
            data-text-color={node.color}
            data-color-rs={baseOffset + node.start}
            data-color-re={baseOffset + node.end}
          >
            {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
          </span>
        );
      case 'link': {
        if (node.href.startsWith('#')) {
          return (
            <a
              key={key}
              href={node.href}
              className="qe-anchor-link"
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                scrollToHeadingSlug(ev.currentTarget, node.href);
              }}
            >
              {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
            </a>
          );
        }
        if (node.href.startsWith('/?doc=') && handlers.onWikiLinkClick) {
          const docId = node.href.slice('/?doc='.length).split('&')[0]?.trim();
          if (docId) {
            return (
              <a
                key={key}
                href={node.href}
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  handlers.onWikiLinkClick?.(`id:${decodeURIComponent(docId)}`, {
                    inPopup: ev.metaKey || ev.ctrlKey,
                    anchor: ev.currentTarget,
                  });
                }}
              >
                {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
              </a>
            );
          }
        }
        return (
          <a
            key={key}
            href={node.href}
            rel="noopener noreferrer nofollow"
            target="_blank"
            onClick={(ev) => ev.stopPropagation()}
          >
            {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
          </a>
        );
      }
      case 'wikilink': {
        const resolved = handlers.isWikiLinkResolved ? handlers.isWikiLinkResolved(node.target) : true;
        if (!resolved) {
          return (
            <span
              key={key}
              className="qe-wikilink-unresolved"
              data-rs={baseOffset + node.start}
              data-re={baseOffset + node.end}
            >
              {node.alias}
            </span>
          );
        }
        return (
          <span
            key={key}
            className="qe-wikilink"
            data-rs={baseOffset + node.start}
            data-re={baseOffset + node.end}
            role="link"
            tabIndex={0}
            onClick={(ev) => {
              ev.stopPropagation();
              handlers.onWikiLinkClick?.(node.target, {
                inPopup: ev.metaKey || ev.ctrlKey,
                anchor: ev.currentTarget,
              });
            }}
            onKeyDown={(ev) => {
              if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
              if (ev.key === 'Enter') {
                ev.preventDefault();
                ev.stopPropagation();
                handlers.onWikiLinkClick?.(node.target, {
                  inPopup: ev.metaKey || ev.ctrlKey,
                  anchor: ev.currentTarget,
                });
              }
            }}
          >
            {node.alias}
          </span>
        );
      }
      case 'footnoteRef':
        return (
          <button
            key={key}
            type="button"
            className="qe-footnote-ref"
            data-rs={baseOffset + node.start}
            data-re={baseOffset + node.end}
            onClick={(ev) => {
              ev.stopPropagation();
              handlers.onFootnoteJump?.(node.id);
            }}
          >
            [{node.id}]
          </button>
        );
      case 'imageRef':
        if (isSafeLiveUrl(node.src)) {
          return (
            <InlineSmartImage
              key={key}
              src={node.src}
              alt={node.alt}
              width={node.width}
              imageDims={handlers.imageDims}
              deferOffscreen={Boolean(handlers.deferOffscreen)}
              rs={baseOffset + node.start}
              re={baseOffset + node.end}
              onClick={
                handlers.onInlineImageClick
                  ? (ev) => {
                      ev.stopPropagation();
                      handlers.onInlineImageClick?.(node.src, node.alt);
                    }
                  : undefined
              }
            />
          );
        }
        return (
          <span key={key} data-rs={baseOffset + node.start} data-re={baseOffset + node.end}>
            {node.alt || node.src}
          </span>
        );
    }
  });
}
