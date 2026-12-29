/**
 * Pure DOM annotation draft builder & range locator bridge (0 React).
 */

import { parseBearImageLine, parseInlineLiveTokens, type DocBlock } from '@qipao/markdown';
import type {
  AnnotationAnchorRect,
  AnnotationDraft,
  AnnotationSelector,
  EditorAnnotation,
} from '../../types.ts';
import { resolveBlockSelectionPoint } from './dom-coordinates.ts';

export function buildSelectionAnnotationDraft(
  root: HTMLElement | null,
  fullMd: string,
  blocks: ReadonlyArray<DocBlock>,
  blockOffsets: ReadonlyArray<number>,
  readOnly: boolean,
  mode: 'live' | 'source',
  requireNonZeroRect = true,
): { draft: AnnotationDraft; rect: AnnotationAnchorRect } | null {
  if (typeof window === 'undefined' || readOnly || mode !== 'live') return null;
  const sel = window.getSelection();
  if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;

  const rawRect = range.getBoundingClientRect();
  const isZeroRect = rawRect.width === 0 && rawRect.height === 0;
  if (requireNonZeroRect && isZeroRect) return null;
  const fallbackEl =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;
  const effRect = isZeroRect && fallbackEl ? fallbackEl.getBoundingClientRect() : rawRect;
  const rect: AnnotationAnchorRect = {
    top: effRect.top,
    left: effRect.left,
    width: effRect.width,
    height: effRect.height,
  };

  const p1 = resolveBlockSelectionPoint(root, blocks, range.startContainer, range.startOffset);
  const p2 = resolveBlockSelectionPoint(root, blocks, range.endContainer, range.endOffset);
  if (!p1 || !p2) return null;
  const [start, end] =
    p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset) ? [p1, p2] : [p2, p1];

  const startOffset = (blockOffsets[start.index] ?? 0) + start.offset;
  const endOffset = (blockOffsets[end.index] ?? 0) + end.offset;
  const isMultiBlock = start.index !== end.index;

  const selectors: AnnotationSelector[] = [];
  if (endOffset > startOffset) {
    const exact = fullMd.slice(startOffset, endOffset);
    const prefix = fullMd.slice(Math.max(0, startOffset - 32), startOffset);
    const suffix = fullMd.slice(endOffset, Math.min(fullMd.length, endOffset + 32));
    selectors.push({
      kind: isMultiBlock ? 'composite' : 'text',
      startOffset,
      endOffset,
      exact,
      prefix,
      suffix,
      blockKind: blocks[start.index]?.kind,
    });
  }

  let hasImage = false;
  for (let idx = start.index; idx <= end.index; idx += 1) {
    const b = blocks[idx];
    if (b?.kind === 'image') {
      const img = parseBearImageLine(b.raw);
      if (img) {
        hasImage = true;
        selectors.push({
          kind: 'image',
          startOffset: blockOffsets[idx] ?? 0,
          endOffset: (blockOffsets[idx] ?? 0) + b.raw.length,
          resourceRef: img.src,
          exact: b.raw,
          blockKind: 'image',
        });
      }
    }
  }

  const excerpt = (sel.toString().trim() || fullMd.slice(startOffset, endOffset).trim()).slice(0, 240);
  if (!excerpt && !hasImage) return null;
  const kind =
    isMultiBlock || hasImage ? (hasImage && start.index === end.index ? 'image' : 'composite') : 'text';
  return {
    draft: { kind, excerpt: excerpt || '图片', selectors },
    rect,
  };
}

export function matchExistingAnnotationForDraft(
  annotations: ReadonlyArray<EditorAnnotation> | undefined,
  draft: AnnotationDraft | null | undefined,
): EditorAnnotation | undefined {
  if (!annotations || annotations.length === 0 || !draft) return undefined;
  const draftExcerpt = (draft.excerpt || '').trim().toLowerCase();
  const primarySel = draft.selectors?.[0];
  const hasOffsets =
    typeof primarySel?.startOffset === 'number' && typeof primarySel?.endOffset === 'number';
  const draftStart = hasOffsets ? primarySel!.startOffset! : -1;
  const draftEnd = hasOffsets ? primarySel!.endOffset! : -1;
  const draftExact = typeof primarySel?.exact === 'string' ? primarySel.exact : '';

  let best: EditorAnnotation | undefined;
  let bestScore = 0;

  for (const ann of annotations) {
    if (draft.kind === 'image' && ann.kind !== 'image') continue;
    if (draft.kind !== 'image' && ann.kind === 'image') continue;

    let score = 0;
    for (const sel of ann.selectors ?? []) {
      if (
        hasOffsets &&
        typeof sel.startOffset === 'number' &&
        typeof sel.endOffset === 'number' &&
        sel.startOffset === draftStart &&
        sel.endOffset === draftEnd
      ) {
        score = Math.max(score, 100);
        if (primarySel?.blockKind && sel.blockKind === primarySel.blockKind) score = Math.max(score, 110);
      } else if (
        draftExact &&
        sel.exact === draftExact &&
        primarySel?.blockKind &&
        sel.blockKind === primarySel.blockKind
      ) {
        score = Math.max(score, 85);
      } else if (
        draft.kind === 'composite' &&
        ann.kind === 'composite' &&
        hasOffsets &&
        typeof sel.startOffset === 'number' &&
        typeof sel.endOffset === 'number'
      ) {
        const overlap = Math.min(draftEnd, sel.endOffset) - Math.max(draftStart, sel.startOffset);
        const span = Math.max(draftEnd - draftStart, sel.endOffset - sel.startOffset, 1);
        if (overlap > 0 && overlap / span >= 0.85) {
          score = Math.max(score, 75);
        }
      }
      if (
        primarySel?.resourceRef &&
        sel.resourceRef &&
        sel.resourceRef === primarySel.resourceRef
      ) {
        score = Math.max(score, 95);
      }
    }

    if (score === 0 && draftExcerpt) {
      const annExcerpt = (ann.excerpt || '').trim().toLowerCase();
      if (annExcerpt && annExcerpt === draftExcerpt) {
        score = 50;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = ann;
    }
  }

  return best;
}

export function locateAnnotationTargets(
  root: HTMLElement,
  fullMd: string,
  blocks: ReadonlyArray<DocBlock>,
  blockOffsets: ReadonlyArray<number>,
  list: ReadonlyArray<EditorAnnotation>,
): { ranges: Range[]; blockIndices: number[] } {
  const ranges: Range[] = [];
  const blockIndexSet = new Set<number>();

  const locatePoint = (absOffset: number): { node: Node; offset: number; blockIndex: number } | null => {
    const rows = root.querySelectorAll<HTMLElement>('[data-block-index], [data-active-block-index]');
    for (const row of rows) {
      const idxAttr =
        row.getAttribute('data-block-index') ?? row.getAttribute('data-active-block-index');
      if (idxAttr === null) continue;
      const idx = Number(idxAttr);
      const blockStart = blockOffsets[idx];
      const block = blocks[idx];
      if (blockStart === undefined || !block) continue;
      const blockEnd = blockStart + block.raw.length;
      if (absOffset < blockStart || absOffset > blockEnd) continue;
      const local = absOffset - blockStart;
      const leaves = row.querySelectorAll<HTMLElement>('[data-rs][data-re]');
      if (leaves.length === 0 && block.kind === 'table') {
        blockIndexSet.add(idx);
        return null;
      }
      for (const leaf of leaves) {
        const rs = Number(leaf.getAttribute('data-rs'));
        const re = Number(leaf.getAttribute('data-re'));
        const textNode = leaf.firstChild;
        if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
        if (local >= rs && local <= re) {
          return {
            node: textNode,
            offset: Math.max(0, Math.min(textNode.textContent?.length ?? 0, local - rs)),
            blockIndex: idx,
          };
        }
      }
    }
    return null;
  };

  for (const ann of list) {
    for (const sel of ann.selectors) {
      if (sel.kind === 'image') {
        for (let i = 0; i < blocks.length; i += 1) {
          const b = blocks[i]!;
          if (b.kind === 'image') {
            const img = parseBearImageLine(b.raw);
            if ((sel.resourceRef && img?.src === sel.resourceRef) || (sel.exact && b.raw === sel.exact)) {
              blockIndexSet.add(i);
            }
          } else if (sel.resourceRef && b.raw.includes(sel.resourceRef)) {
            const hasRef = parseInlineLiveTokens(b.raw).some(
              (n) => n.type === 'imageRef' && n.src === sel.resourceRef,
            );
            if (hasRef) blockIndexSet.add(i);
          }
        }
        continue;
      }
      let s = sel.startOffset;
      let e = sel.endOffset;
      if (typeof sel.exact === 'string' && sel.exact.length > 0) {
        if (typeof s !== 'number' || typeof e !== 'number' || fullMd.slice(s, e) !== sel.exact) {
          let bestIdx = -1;
          let bestScore = -1;
          let searchFrom = 0;
          const pfx = typeof sel.prefix === 'string' ? sel.prefix : '';
          const sfx = typeof sel.suffix === 'string' ? sel.suffix : '';
          while (searchFrom <= fullMd.length - sel.exact.length) {
            const idx = fullMd.indexOf(sel.exact, searchFrom);
            if (idx < 0) break;
            let score = 0;
            if (pfx) {
              const tail = fullMd.slice(Math.max(0, idx - pfx.length), idx);
              for (let k = 1; k <= Math.min(tail.length, pfx.length); k += 1) {
                if (tail[tail.length - k] === pfx[pfx.length - k]) score += 2;
                else break;
              }
            }
            if (sfx) {
              const head = fullMd.slice(idx + sel.exact.length, idx + sel.exact.length + sfx.length);
              for (let k = 0; k < Math.min(head.length, sfx.length); k += 1) {
                if (head[k] === sfx[k]) score += 2;
                else break;
              }
            }
            if (typeof sel.startOffset === 'number') {
              score -= Math.min(1, Math.abs(idx - sel.startOffset) / Math.max(1, fullMd.length));
            }
            if (score > bestScore) {
              bestScore = score;
              bestIdx = idx;
            }
            searchFrom = idx + Math.max(1, sel.exact.length);
          }
          if (bestIdx >= 0) {
            s = bestIdx;
            e = bestIdx + sel.exact.length;
          }
        }
      }
      if (typeof s !== 'number' || typeof e !== 'number' || e <= s) continue;
      const sp = locatePoint(s);
      const ep = locatePoint(e);
      if (sp) blockIndexSet.add(sp.blockIndex);
      if (ep) blockIndexSet.add(ep.blockIndex);
      if (!sp && !ep) {
        for (let i = 0; i < blocks.length; i += 1) {
          const b = blocks[i]!;
          if (b.kind !== 'table') continue;
          const bs = blockOffsets[i] ?? 0;
          const be = bs + b.raw.length;
          if (s <= be && e >= bs) blockIndexSet.add(i);
        }
      }
      if (!sp || !ep) continue;
      try {
        const r = document.createRange();
        r.setStart(sp.node, sp.offset);
        r.setEnd(ep.node, ep.offset);
        if (!r.collapsed) ranges.push(r);
      } catch {
        // skip invalid range
      }
    }
  }
  return { ranges, blockIndices: Array.from(blockIndexSet).sort((a, b) => a - b) };
}
