/**
 * Pure per-block render metadata precomputation (stable keys, image occurrence indices,
 * whiteboard keys, mediaMeta signatures, and annotation signatures) with bounded parsing
 * caches and zero mutation during render.
 */

import { parseElementBlock } from '@qipao/element-sdk';
import {
  parseBearAttachmentLine,
  parseBearImageLine,
  parseInlineLiveTokens,
  type DocBlock,
  type LiveInlineNode,
  type ParsedAttachmentLine,
  type ParsedImageLine,
} from '@qipao/markdown';
import type { ImageMediaMeta, ImageMediaMetaMap } from '../../image-prefetch.ts';
import { isMermaidCodeBlock } from '../../elements/element-media-utils.ts';
import { registerElementSessionCacheClearer } from '../../elements/mermaid-cache.ts';
import type { EditorAnnotation } from '../../types.ts';

const PARSE_CACHE_MAX = 2000;
const inlineTokensCache = new Map<string, LiveInlineNode[]>();
const bearImageCache = new Map<string, ParsedImageLine | null>();
const bearAttachmentCache = new Map<string, ParsedAttachmentLine | null>();
registerElementSessionCacheClearer(() => {
  inlineTokensCache.clear();
  bearImageCache.clear();
  bearAttachmentCache.clear();
});

function setBoundedCache<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= PARSE_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
  return value;
}

/** Bounded FIFO cache for `parseInlineLiveTokens`; callers MUST treat returned nodes as read-only. */
export function getCachedInlineLiveTokens(raw: string): LiveInlineNode[] {
  const hit = inlineTokensCache.get(raw);
  if (hit !== undefined) return hit;
  return setBoundedCache(inlineTokensCache, raw, parseInlineLiveTokens(raw));
}

/** Bounded FIFO cache for `parseBearImageLine` with a fast `![` pre-check. */
export function getCachedBearImageLine(raw: string): ParsedImageLine | null {
  if (!raw || !raw.includes('![')) return null;
  const hit = bearImageCache.get(raw);
  if (hit !== undefined) return hit;
  return setBoundedCache(bearImageCache, raw, parseBearImageLine(raw));
}

/** Bounded FIFO cache for `parseBearAttachmentLine` with fast `](` + `<!--` pre-checks. */
export function getCachedBearAttachmentLine(raw: string): ParsedAttachmentLine | null {
  if (!raw || !raw.includes('](') || !raw.includes('<!--')) return null;
  const hit = bearAttachmentCache.get(raw);
  if (hit !== undefined) return hit;
  return setBoundedCache(bearAttachmentCache, raw, parseBearAttachmentLine(raw));
}

/** Deterministic field signature for `ImageMediaMeta` so `React.memo` catches in-place mutations and ignores equal new refs. */
export function computeImageMediaMetaSig(meta: ImageMediaMeta | undefined): string {
  if (!meta) return '';
  const widths = meta.widths ? meta.widths.join(',') : '';
  const formatsByTier = meta.formatsByTier ?? {};
  const tiers = Object.keys(formatsByTier)
    .sort()
    .map((tier) => `${tier}:${(formatsByTier[tier] ?? []).join('/')}`)
    .join('|');
  return `${meta.status}|${meta.hasAlpha ? 1 : 0}|${meta.isAnimated ? 1 : 0}|${meta.originalBytes}|${meta.losslessBytes}|${widths}|${tiers}`;
}

export interface BlockImageMeta {
  tagCount: number;
  mediaMeta?: ImageMediaMeta;
  mediaMetaSig: string;
  galleryIndex: number;
  occ: number;
}

export interface BlockRenderMetaEntry {
  renderKey: string;
  wbKey: string;
  standaloneImageMeta?: BlockImageMeta;
  imageRowMetas?: BlockImageMeta[];
  annotationSig: string;
}

interface AnnotationIndex {
  byResourceRef: Map<string, EditorAnnotation[]>;
  byExact: Map<string, EditorAnnotation[]>;
}

function buildAnnotationIndex(annotations: ReadonlyArray<EditorAnnotation> | undefined): AnnotationIndex | null {
  if (!annotations || annotations.length === 0) return null;
  const byResourceRef = new Map<string, EditorAnnotation[]>();
  const byExact = new Map<string, EditorAnnotation[]>();
  for (const a of annotations) {
    for (const sel of a.selectors) {
      if (sel.resourceRef) {
        let bucket = byResourceRef.get(sel.resourceRef);
        if (!bucket) {
          bucket = [];
          byResourceRef.set(sel.resourceRef, bucket);
        }
        if (bucket[bucket.length - 1] !== a) bucket.push(a);
      }
      if (sel.exact) {
        let bucket = byExact.get(sel.exact);
        if (!bucket) {
          bucket = [];
          byExact.set(sel.exact, bucket);
        }
        if (bucket[bucket.length - 1] !== a) bucket.push(a);
      }
    }
  }
  return { byResourceRef, byExact };
}

function lookupAnnotationsForImage(
  index: AnnotationIndex | null,
  src: string | undefined,
  rawSlice: string,
): EditorAnnotation[] {
  if (!index) return [];
  const bySrc = src ? index.byResourceRef.get(src) : undefined;
  const byExact = index.byExact.get(rawSlice);
  if (!bySrc && !byExact) return [];
  if (bySrc && !byExact) return bySrc;
  if (!bySrc && byExact) return byExact;
  const seen = new Set<EditorAnnotation>(bySrc);
  const out = [...bySrc!];
  for (const a of byExact!) {
    if (!seen.has(a)) {
      seen.add(a);
      out.push(a);
    }
  }
  return out;
}

export function matchAnnotationsForImage(
  annotations: ReadonlyArray<EditorAnnotation> | undefined,
  src: string | undefined,
  rawSlice: string,
): EditorAnnotation[] {
  if (!annotations) return [];
  return annotations.filter((a) =>
    a.selectors.some((sel) => (Boolean(src) && sel.resourceRef === src) || sel.exact === rawSlice),
  );
}

function summarizeMatchedAnnotations(matched: ReadonlyArray<EditorAnnotation>): { tagCount: number; sig: string } {
  if (matched.length === 0) return { tagCount: 0, sig: '' };
  const tags = new Set<string>();
  const parts: string[] = [];
  for (const a of matched) {
    for (const t of a.tags) tags.add(t);
    parts.push(`${a.id}:${a.tags.join(',')}`);
  }
  return { tagCount: tags.size, sig: parts.join('|') };
}

export function buildBlockRenderMeta(
  blocks: ReadonlyArray<DocBlock>,
  stableBlockIds: ReadonlyArray<string>,
  annotations: ReadonlyArray<EditorAnnotation> | undefined,
  imageMediaMeta: ImageMediaMetaMap | undefined,
  galleryIndexByKey: ReadonlyMap<string, number>,
  whiteboardDocId: string | undefined,
  isWhiteboard: (raw: string) => boolean,
): BlockRenderMetaEntry[] {
  const annIndex = buildAnnotationIndex(annotations);
  const imgOccs = new Map<string, number>();
  let wbOrdinal = 0;
  let mermaidOrdinal = 0;
  let attElCount = 0;
  const elOrdinals = new Map<string, number>();
  const docPrefix = whiteboardDocId ?? 'local';
  return blocks.map((block, index) => {
    let wbKey = '';
    let elementAnnSig = '';
    let elementTagMeta: BlockImageMeta | undefined;
    if (block.kind === 'code') {
      if (isWhiteboard(block.raw)) {
        wbKey = `${docPrefix}:wb:${wbOrdinal++}`;
      } else if (isMermaidCodeBlock(block.raw)) {
        wbKey = `${docPrefix}:mermaid:${mermaidOrdinal++}`;
        const matched = annIndex
          ? annIndex.byExact.get(block.raw) ?? []
          : [];
        if (matched.length > 0) {
          const { tagCount, sig } = summarizeMatchedAnnotations(matched);
          elementTagMeta = { occ: 0, tagCount, mediaMeta: undefined, mediaMetaSig: '', galleryIndex: 0 };
          elementAnnSig = sig;
        }
      } else if (block.raw.includes('qipao:')) {
        const slugMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*qipao:([a-z0-9][a-z0-9_.-]{0,47})([ \t]+[^\r\n]*)?(?:\r?\n|$)/.exec(block.raw);
        if (slugMatch?.[2] && (slugMatch[1]![0] !== '`' || !(slugMatch[3] ?? '').includes('`'))) {
          const slug = slugMatch[2];
          const ord = elOrdinals.get(slug) ?? 0;
          elOrdinals.set(slug, ord + 1);
          wbKey = `${docPrefix}:el:${slug}:${ord}`;
          if (annIndex) {
            const parsedEl = parseElementBlock(block.raw);
            const mainAssetRef = parsedEl?.payload.assets?.main;
            const matched = lookupAnnotationsForImage(annIndex, mainAssetRef, block.raw);
            if (matched.length > 0) {
              const { tagCount, sig } = summarizeMatchedAnnotations(matched);
              elementTagMeta = { occ: 0, tagCount, mediaMeta: undefined, mediaMetaSig: '', galleryIndex: 0 };
              elementAnnSig = sig;
            }
          }
        }
      }
    }
    if (block.kind === 'code' && elementTagMeta) {
      return {
        renderKey: stableBlockIds[index] ?? `b-${index}`,
        wbKey,
        standaloneImageMeta: elementTagMeta,
        annotationSig: elementAnnSig,
      };
    }
    if (block.kind === 'image') {
      const src = getCachedBearImageLine(block.raw)?.src;
      const key = src ?? block.raw;
      const occ = imgOccs.get(key) ?? 0;
      imgOccs.set(key, occ + 1);
      const matched = lookupAnnotationsForImage(annIndex, src, block.raw);
      const { tagCount, sig } = summarizeMatchedAnnotations(matched);
      const mediaMeta = src ? imageMediaMeta?.[src] : undefined;
      return {
        renderKey: `img-${key}-${occ}`,
        wbKey,
        standaloneImageMeta: {
          occ,
          tagCount,
          mediaMeta,
          mediaMetaSig: computeImageMediaMetaSig(mediaMeta),
          galleryIndex: src ? (galleryIndexByKey.get(`${src}#${occ}`) ?? 0) : 0,
        },
        annotationSig: sig,
      };
    }
    if (block.kind === 'paragraph') {
      const att = getCachedBearAttachmentLine(block.raw);
      if (att?.href) {
        const isAttEl = block.raw.includes('"element"');
        const attOrd = isAttEl ? (attElCount += 1) : -1;
        const attWbKey = isAttEl
          ? `${docPrefix}:att-el:${attOrd}`
          : wbKey;
        const matched = lookupAnnotationsForImage(annIndex, att.href, block.raw);
        const { tagCount, sig } = summarizeMatchedAnnotations(matched);
        return {
          renderKey: stableBlockIds[index] ?? `b-${index}`,
          wbKey: attWbKey,
          standaloneImageMeta: {
            occ: 0,
            tagCount,
            mediaMeta: undefined,
            mediaMetaSig: '',
            galleryIndex: 0,
          },
          annotationSig: sig,
        };
      }
    }
    if (block.kind === 'paragraph' && block.raw.includes('![')) {
      const toks = getCachedInlineLiveTokens(block.raw);
      let imgRefCount = 0;
      let pureRow = true;
      for (const n of toks) {
        if (n.type === 'imageRef') {
          imgRefCount += 1;
        } else if (n.type !== 'text' || block.raw.slice(n.start, n.end).trim().length > 0) {
          pureRow = false;
          break;
        }
      }
      if (pureRow && imgRefCount > 0) {
        const imageRowMetas: BlockImageMeta[] = [];
        const sigs: string[] = [];
        for (const imgNode of toks) {
          if (imgNode.type !== 'imageRef') continue;
          const occ = imgOccs.get(imgNode.src) ?? 0;
          imgOccs.set(imgNode.src, occ + 1);
          const matched = lookupAnnotationsForImage(
            annIndex,
            imgNode.src,
            block.raw.slice(imgNode.start, imgNode.end),
          );
          const { tagCount, sig } = summarizeMatchedAnnotations(matched);
          const mediaMeta = imageMediaMeta?.[imgNode.src];
          imageRowMetas.push({
            occ,
            tagCount,
            mediaMeta,
            mediaMetaSig: computeImageMediaMetaSig(mediaMeta),
            galleryIndex: galleryIndexByKey.get(`${imgNode.src}#${occ}`) ?? 0,
          });
          sigs.push(`${tagCount}:${sig}`);
        }
        return {
          renderKey: stableBlockIds[index] ?? `b-${index}`,
          wbKey,
          imageRowMetas,
          annotationSig: sigs.join(';'),
        };
      }
    }
    return {
      renderKey: stableBlockIds[index] ?? `b-${index}`,
      wbKey,
      annotationSig: '',
    };
  });
}
