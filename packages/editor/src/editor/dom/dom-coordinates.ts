/**
 * Pure DOM coordinate projection & CSS Custom Highlight bridge (0 React):
 * - `resolveBlockSelectionPoint`, `resolveBlockOffsetAtClientPoint`, `locateDomPointInBlock`
 * - `hasActiveTextSelection`, `isPointInsideDomSelection`, `setCustomHighlightRanges`
 * - `resolveSelectionEndpoint`, `applyDomEndpoints`, `computeDropInsertTarget`, `measureInlineDropCaret`
 */

import {
  inspectActiveCodeFenceBounds,
  inspectActiveMathFenceBounds,
  type DocBlock,
} from '@qipao/markdown';
import type { BlockSelectionPoint, SelectionEndpoint } from '../model/inline-ast-commands.ts';

export function setCustomHighlightRanges(name: string, ranges: Range[]): () => void {
  const g =
    typeof globalThis !== 'undefined'
      ? (globalThis as {
          CSS?: { highlights?: { set: (k: string, h: unknown) => void; delete: (k: string) => void } };
          Highlight?: new (...r: Range[]) => unknown;
        })
      : undefined;
  const highlights = g?.CSS?.highlights;
  const Ctor = g?.Highlight;
  if (!highlights || !Ctor) return () => {};
  if (ranges.length > 0) highlights.set(name, new Ctor(...ranges));
  else highlights.delete(name);
  return () => {
    highlights.delete(name);
  };
}

export function isPointInsideDomSelection(clientX: number, clientY: number): boolean {
  if (typeof window === 'undefined') return false;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  const rects = range.getClientRects();
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i]!;
    if (r.width <= 0 && r.height <= 0) continue;
    if (
      clientX >= r.left - 2 &&
      clientX <= r.right + 2 &&
      clientY >= r.top - 2 &&
      clientY <= r.bottom + 2
    ) {
      return true;
    }
  }
  return false;
}

export function hasActiveTextSelection(): boolean {
  if (typeof window === 'undefined') return false;
  const sel = window.getSelection();
  return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
}

/** Resolve a DOM selection endpoint inside ANY rendered or active block back to `(blockIndex, rawOffset)`. */
export function resolveBlockSelectionPoint(
  root: HTMLElement | null,
  blocks: ReadonlyArray<DocBlock>,
  node: Node,
  offset: number,
): BlockSelectionPoint | null {
  if (!root) return null;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  const row = el?.closest<HTMLElement>('[data-block-index], [data-active-block-index]');
  if (!row || !root.contains(row)) return null;
  const idxAttr =
    row.getAttribute('data-block-index') ?? row.getAttribute('data-active-block-index');
  if (idxAttr === null) return null;
  const index = Number(idxAttr);
  const block = blocks[index];
  if (!Number.isInteger(index) || !block) return null;

  const resolveLeafSpan = (leafEl: HTMLElement | null): { start: number; end: number } | null => {
    const rs = leafEl?.getAttribute('data-rs');
    const re = leafEl?.getAttribute('data-re');
    if (rs !== null && rs !== undefined && re !== null && re !== undefined) {
      return { start: Number(rs), end: Number(re) };
    }
    return null;
  };
  const parentEl = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  const directSpan = resolveLeafSpan(parentEl?.closest<HTMLElement>('[data-rs][data-re]') ?? null);
  if (node.nodeType === Node.TEXT_NODE && directSpan) {
    const textLen = node.textContent?.length ?? 0;
    const clamped = Math.max(0, Math.min(offset, textLen));
    return {
      index,
      offset: Math.max(0, Math.min(block.raw.length, directSpan.start + clamped)),
    };
  }

  const contentEl =
    row.querySelector<HTMLElement>('.qe-block-rendered') ??
    row.querySelector<HTMLElement>('.qe-code-pre code') ??
    row;
  const leaves = contentEl.querySelectorAll<HTMLElement>('[data-rs][data-re]');
  if (leaves.length > 0) {
    const pt = document.createRange();
    try {
      pt.setStart(node, offset);
      pt.collapse(true);
      let lastRaw = 0;
      for (const leaf of leaves) {
        const textNode = leaf.firstChild;
        if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
        const span = resolveLeafSpan(leaf);
        if (!span) continue;
        const cmpStart = pt.comparePoint(textNode, 0);
        if (cmpStart === 1) {
          return { index, offset: Math.min(block.raw.length, lastRaw) };
        }
        const len = textNode.textContent?.length ?? 0;
        const cmpEnd = pt.comparePoint(textNode, len);
        if (cmpEnd === -1) {
          lastRaw = Math.max(lastRaw, span.end);
          continue;
        }
        return {
          index,
          offset: Math.min(block.raw.length, cmpStart === 0 ? span.start : span.end),
        };
      }
      return { index, offset: Math.min(block.raw.length, lastRaw) };
    } catch {
      // Fall through to plain offset measurement
    }
  }

  let visOffset = 0;
  try {
    const range = document.createRange();
    range.selectNodeContents(contentEl);
    range.setEnd(node, offset);
    visOffset = range.toString().length;
  } catch {
    visOffset = 0;
  }

  if (block.kind === 'heading') {
    const prefixLen = /^\s{0,3}#{1,6}[ \t]+/.exec(block.raw)?.[0].length ?? 0;
    return { index, offset: Math.min(block.raw.length, prefixLen + visOffset) };
  }
  if (block.kind === 'quote') {
    const prefixLen = /^\s{0,3}>\s?/.exec(block.raw)?.[0].length ?? 0;
    return { index, offset: Math.min(block.raw.length, prefixLen + visOffset) };
  }
  return { index, offset: Math.max(0, Math.min(block.raw.length, visOffset)) };
}

export function resolveSelectionEndpoint(
  root: HTMLElement,
  blocks: ReadonlyArray<DocBlock>,
  node: Node,
  offset: number,
): SelectionEndpoint | null {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  const blankEl = el?.closest<HTMLElement>('[data-md-blank-line]');
  if (blankEl && root.contains(blankEl)) {
    const insertAt = Number(blankEl.getAttribute('data-blank-insert-at'));
    const slot = Number(blankEl.getAttribute('data-blank-slot'));
    if (Number.isInteger(insertAt) && Number.isInteger(slot)) {
      return { kind: 'blank', insertAt, slot };
    }
  }
  const pt = resolveBlockSelectionPoint(root, blocks, node, offset);
  return pt ? { kind: 'block', index: pt.index, offset: pt.offset } : null;
}

/** Resolve exact visual-line caret offset inside a block (left/right margin snaps, soft-wrap affinity). */
export function resolveBlockOffsetAtClientPoint(
  root: HTMLElement | null,
  blocks: ReadonlyArray<DocBlock>,
  revealHighlightSyntax: boolean,
  row: HTMLElement,
  block: { kind: string; raw: string },
  index: number,
  clientX: number,
  clientY: number,
): { offset: number; affinity?: 'upstream' | 'downstream' } {
  const codeFence =
    !revealHighlightSyntax && (block.kind === 'code' || block.kind === 'math')
      ? (inspectActiveCodeFenceBounds(block.raw) ?? inspectActiveMathFenceBounds(block.raw))
      : null;
  const minVisibleOffset = codeFence
    ? codeFence.bodyStart
    : block.kind === 'heading'
      ? (/^\s{0,3}#{1,6}[ \t]+/.exec(block.raw)?.[0].length ?? 0)
      : block.kind === 'quote'
        ? (/^\s{0,3}>\s?/.exec(block.raw)?.[0].length ?? 0)
        : 0;
  const maxVisibleOffset = codeFence ? codeFence.bodyEnd : block.raw.length;
  if (typeof document === 'undefined' || (clientX === 0 && clientY === 0)) {
    return { offset: maxVisibleOffset };
  }
  const contentEl = row.matches('.qe-block-rendered')
    ? row
    : (row.querySelector<HTMLElement>('.qe-block-rendered') ?? row);
  const clampRaw = (v: number) => Math.max(minVisibleOffset, Math.min(maxVisibleOffset, v));

  const probeCaret = (x: number, y: number): { node: Node; offset: number } | null => {
    const docAny = document as Document & {
      caretPositionFromPoint?: (px: number, py: number) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (px: number, py: number) => Range | null;
    };
    if (typeof docAny.caretPositionFromPoint === 'function') {
      const pos = docAny.caretPositionFromPoint(x, y);
      if (pos?.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
    }
    if (typeof docAny.caretRangeFromPoint === 'function') {
      const r = docAny.caretRangeFromPoint(x, y);
      if (r?.startContainer) return { node: r.startContainer, offset: r.startOffset };
    }
    return null;
  };

  interface VisualSeg {
    rs: number;
    re: number;
    left: number;
    right: number;
    top: number;
    bottom: number;
    dist: number;
    textNode: Node | null;
    wrapped: boolean;
  }
  const leaves = Array.from(contentEl.querySelectorAll<HTMLElement>('[data-rs][data-re]'));
  const segs: VisualSeg[] = [];
  for (const leaf of leaves) {
    if (leaf.getAttribute('contenteditable') === 'false') continue;
    const rsAttr = leaf.getAttribute('data-rs');
    const reAttr = leaf.getAttribute('data-re');
    if (rsAttr === null || reAttr === null) continue;
    const rs = Number(rsAttr);
    const re = Number(reAttr);
    const textNode = leaf.firstChild;
    let lineRects: DOMRect[] = [];
    if (textNode && textNode.nodeType === Node.TEXT_NODE && (textNode.textContent?.length ?? 0) > 0) {
      try {
        const tr = document.createRange();
        tr.selectNodeContents(textNode);
        lineRects = Array.from(tr.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
      } catch {
        lineRects = [];
      }
    }
    if (lineRects.length === 0) {
      const lr = leaf.getBoundingClientRect();
      if (lr.width > 0 || lr.height > 0) lineRects = [lr];
    }
    const isWrapped = lineRects.length > 1;
    for (const lr of lineRects) {
      const inBand = clientY >= lr.top - 3 && clientY <= lr.bottom + 3;
      const dist = inBand ? 0 : Math.min(Math.abs(clientY - lr.top), Math.abs(clientY - lr.bottom));
      segs.push({ rs, re, left: lr.left, right: lr.right, top: lr.top, bottom: lr.bottom, dist, textNode, wrapped: isWrapped });
    }
  }

  if (segs.length > 0) {
    let minDist = Infinity;
    for (const s of segs) if (s.dist < minDist) minDist = s.dist;
    const band = segs.filter((s) => Math.abs(s.dist - minDist) <= 2);
    let leftmost = band[0]!;
    let rightmost = band[0]!;
    for (const s of band) {
      if (s.left < leftmost.left) leftmost = s;
      if (s.right > rightmost.right) rightmost = s;
    }

    const resolveWrappedEdge = (seg: VisualSeg, edge: 'start' | 'end'): number => {
      const tn = seg.textNode;
      if (!seg.wrapped || !tn || tn.nodeType !== Node.TEXT_NODE) {
        return edge === 'start' ? seg.rs : seg.re;
      }
      const len = tn.textContent?.length ?? 0;
      if (len === 0) return edge === 'start' ? seg.rs : seg.re;
      const charOnBand = (ci: number): boolean => {
        try {
          const cr = document.createRange();
          cr.setStart(tn, ci);
          cr.setEnd(tn, ci + 1);
          const r = cr.getBoundingClientRect();
          return r.bottom >= seg.top - 2 && r.top <= seg.bottom + 2 && (r.width > 0 || r.height > 0);
        } catch {
          return false;
        }
      };
      if (edge === 'start') {
        for (let i = 0; i < len; i += 1) if (charOnBand(i)) return seg.rs + i;
        return seg.rs;
      }
      for (let i = len - 1; i >= 0; i -= 1) if (charOnBand(i)) return seg.rs + i + 1;
      return seg.re;
    };

    if (clientX <= leftmost.left + 1) {
      return { offset: clampRaw(resolveWrappedEdge(leftmost, 'start')) };
    }
    if (clientX >= rightmost.right - 1) {
      const endOffset = clampRaw(resolveWrappedEdge(rightmost, 'end'));
      const hasLineBelow = segs.some((s) => s.top >= rightmost.bottom - 2);
      const isSoftWrapLineEnd =
        (rightmost.wrapped || hasLineBelow) &&
        endOffset > 0 &&
        endOffset < block.raw.length &&
        block.raw[endOffset] !== '\n';
      return { offset: endOffset, affinity: isSoftWrapLineEnd ? 'upstream' : undefined };
    }
  }

  const rect = contentEl.getBoundingClientRect();
  const probeY = rect.height > 0 ? Math.max(rect.top + 1, Math.min(clientY, rect.bottom - 1)) : clientY;
  let caret = probeCaret(clientX, clientY);
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE) {
    if (rect.width > 0) {
      const clampedX = Math.max(rect.left + 1, Math.min(clientX, rect.right - 1));
      caret = probeCaret(clampedX, probeY) ?? caret;
    }
  }
  if (caret) {
    const resolved = resolveBlockSelectionPoint(root, blocks, caret.node, caret.offset);
    if (resolved && resolved.index === index) return { offset: clampRaw(resolved.offset) };
  }
  if (rect.width > 0 && clientX <= rect.left + 4) return { offset: minVisibleOffset };
  return { offset: maxVisibleOffset };
}

/** Locate a raw `(blockIndex, localRawOffset)` point in the live DOM (rendered or active block). */
export function locateDomPointInBlock(
  root: HTMLElement,
  blockIndex: number,
  localOffset: number,
  preferStart = false,
): { node: Node; offset: number } | null {
  const row = root.querySelector<HTMLElement>(
    `[data-block-index="${blockIndex}"], [data-active-block-index="${blockIndex}"]`,
  );
  if (!row) return null;
  const leaves = Array.from(row.querySelectorAll<HTMLElement>('[data-rs][data-re]'));
  let best: { node: Node; offset: number; dist: number } | null = null;
  let boundaryHit: { node: Node; offset: number } | null = null;
  for (const leaf of leaves) {
    if (leaf.getAttribute('contenteditable') === 'false') continue;
    const rsAttr = leaf.getAttribute('data-rs');
    const reAttr = leaf.getAttribute('data-re');
    if (rsAttr === null || reAttr === null) continue;
    const rs = Number(rsAttr);
    const re = Number(reAttr);
    const textNode = leaf.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
    const len = textNode.textContent?.length ?? 0;
    if (localOffset >= rs && localOffset <= re) {
      const hit = {
        node: textNode,
        offset: rs === re ? 0 : Math.max(0, Math.min(len, localOffset - rs)),
      };
      if (preferStart && localOffset === re && rs < re) {
        boundaryHit = hit;
        continue;
      }
      return hit;
    }
    const dist = Math.min(Math.abs(localOffset - rs), Math.abs(localOffset - re));
    if (!best || dist < best.dist) {
      best = { node: textNode, offset: localOffset < rs ? 0 : len, dist };
    }
  }
  return boundaryHit ?? (best ? { node: best.node, offset: best.offset } : null);
}

export function locateEndpointNode(
  root: HTMLElement,
  ep: SelectionEndpoint,
  preferStart: boolean,
): { node: Node; offset: number } | null {
  if (ep.kind === 'blank') {
    const marker = root.querySelector<HTMLElement>(
      `[data-md-blank-line][data-blank-insert-at="${ep.insertAt}"][data-blank-slot="${ep.slot}"] [data-md-blank-marker]`,
    );
    const txt = marker?.firstChild;
    if (txt && txt.nodeType === Node.TEXT_NODE) {
      return { node: txt, offset: preferStart ? 0 : (txt.textContent?.length ?? 0) };
    }
    return null;
  }
  return locateDomPointInBlock(root, ep.index, ep.offset, preferStart);
}

export function applyDomEndpoints(
  root: HTMLElement,
  anchor: SelectionEndpoint,
  focus: SelectionEndpoint,
): boolean {
  const cmpEp = (a: SelectionEndpoint, b: SelectionEndpoint): number => {
    const pa = a.kind === 'blank' ? [a.insertAt, -1, a.slot] : [a.index, 0, a.offset];
    const pb = b.kind === 'blank' ? [b.insertAt, -1, b.slot] : [b.index, 0, b.offset];
    return pa[0]! - pb[0]! || pa[1]! - pb[1]! || pa[2]! - pb[2]!;
  };
  const isForward = cmpEp(anchor, focus) <= 0;
  const ap = locateEndpointNode(root, anchor, isForward);
  const fp = locateEndpointNode(root, focus, !isForward);
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (!ap || !fp || !sel) return false;
  try {
    if (typeof sel.setBaseAndExtent === 'function') {
      sel.setBaseAndExtent(ap.node, ap.offset, fp.node, fp.offset);
    } else {
      const sp = isForward ? ap : fp;
      const ep = isForward ? fp : ap;
      const r = document.createRange();
      r.setStart(sp.node, sp.offset);
      r.setEnd(ep.node, ep.offset);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    return true;
  } catch {
    return false;
  }
}

export function computeDropInsertTarget(
  root: HTMLElement | null,
  clientY: number,
): { insertAt: number; top: number } | null {
  if (!root) return null;
  const edRect = root.getBoundingClientRect();
  const rows = Array.from(
    root.querySelectorAll<HTMLElement>('.qe-block-row[data-block-index], .qe-block-row[data-active-block-index]'),
  )
    .map((el) => {
      const attr = el.getAttribute('data-block-index') ?? el.getAttribute('data-active-block-index');
      const idx = attr !== null ? Number(attr) : -1;
      return { idx, rect: el.getBoundingClientRect() };
    })
    .filter((item) => Number.isInteger(item.idx) && item.idx >= 0 && (item.rect.width > 0 || item.rect.height > 0))
    .sort((a, b) => a.idx - b.idx);
  if (rows.length === 0) return { insertAt: 0, top: 12 };
  for (let i = 0; i < rows.length; i += 1) {
    const cur = rows[i]!;
    if (clientY < cur.rect.top + cur.rect.height * 0.5) {
      const prev = i > 0 ? rows[i - 1]! : null;
      const y = prev ? (prev.rect.bottom + cur.rect.top) * 0.5 : Math.max(cur.rect.top - 6, edRect.top + 4);
      return { insertAt: cur.idx, top: Math.round(y - edRect.top) };
    }
  }
  const last = rows[rows.length - 1]!;
  return { insertAt: last.idx + 1, top: Math.round(last.rect.bottom - edRect.top + 6) };
}

export function measureInlineDropCaret(
  root: HTMLElement,
  blockIndex: number,
  offset: number,
  rowRect: DOMRect,
  clientX: number,
): { left: number; top: number; height: number } {
  const edRect = root.getBoundingClientRect();
  let left = Math.max(8, Math.round(clientX - edRect.left));
  let top = Math.round(rowRect.top - edRect.top);
  let height = Math.max(18, Math.min(30, Math.round(rowRect.height)));
  const pt = locateDomPointInBlock(root, blockIndex, offset, true);
  if (pt) {
    try {
      const cr = document.createRange();
      cr.setStart(pt.node, pt.offset);
      cr.collapse(true);
      const rects = Array.from(cr.getClientRects()).filter((r) => r.height > 0);
      const rect = rects[0] ?? cr.getBoundingClientRect();
      if (rect && rect.height > 0) {
        left = Math.round(rect.left - edRect.left);
        top = Math.round(rect.top - edRect.top);
        height = Math.max(16, Math.round(rect.height));
      }
    } catch {
      // keep fallback coordinates
    }
  }
  return { left, top, height };
}
