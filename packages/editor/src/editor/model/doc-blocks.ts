/**
 * Document block utilities, stable block IDs, lossless blank-line helpers,
 * fence sealing, UTF-16 splice delta computation, and undo history types.
 */

import {
  classifyBlock,
  inspectActiveCodeFenceBounds,
  inspectActiveMathFenceBounds,
  sealFenceBlockRaw,
  type DocBlock,
} from '@qipao/markdown';
import type { ShortcutKeyEvent } from './platform.ts';

export interface MarkdownSpliceDelta {
  utf16Index: number;
  utf16DeleteCount: number;
  insertText: string;
}

export interface MarkdownChangeMeta {
  splice?: MarkdownSpliceDelta;
  reason?: 'typing' | 'boundary' | 'undo' | 'redo' | 'paste' | 'format' | 'system';
}

/**
 * Compute minimal UTF-16 splice delta without allocating full-document arrays.
 * Aligns cleanly to Unicode surrogate-pair boundaries so CRDT callers can convert
 * directly to code-point edits.
 */
export function computeUtf16Splice(prev: string, next: string): MarkdownSpliceDelta | undefined {
  if (prev === next) return undefined;
  const prevLen = prev.length;
  const nextLen = next.length;
  const minLen = Math.min(prevLen, nextLen);
  let prefix = 0;
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }
  if (
    prefix > 0 &&
    prev.charCodeAt(prefix - 1) >= 0xd800 &&
    prev.charCodeAt(prefix - 1) <= 0xdbff
  ) {
    const pLow = prefix < prevLen && prev.charCodeAt(prefix) >= 0xdc00 && prev.charCodeAt(prefix) <= 0xdfff;
    const nLow = prefix < nextLen && next.charCodeAt(prefix) >= 0xdc00 && next.charCodeAt(prefix) <= 0xdfff;
    if (pLow || nLow) prefix -= 1;
  }
  let suffix = 0;
  const maxSuffix = minLen - prefix;
  while (
    suffix < maxSuffix &&
    prev.charCodeAt(prevLen - 1 - suffix) === next.charCodeAt(nextLen - 1 - suffix)
  ) {
    suffix += 1;
  }
  if (
    suffix > 0 &&
    prev.charCodeAt(prevLen - suffix) >= 0xdc00 &&
    prev.charCodeAt(prevLen - suffix) <= 0xdfff
  ) {
    const pHigh =
      prevLen - suffix > prefix &&
      prev.charCodeAt(prevLen - suffix - 1) >= 0xd800 &&
      prev.charCodeAt(prevLen - suffix - 1) <= 0xdbff;
    const nHigh =
      nextLen - suffix > prefix &&
      next.charCodeAt(nextLen - suffix - 1) >= 0xd800 &&
      next.charCodeAt(nextLen - suffix - 1) <= 0xdbff;
    if (pHigh || nHigh) suffix -= 1;
  }
  return {
    utf16Index: prefix,
    utf16DeleteCount: prevLen - suffix - prefix,
    insertText: next.slice(prefix, nextLen - suffix),
  };
}

export interface DocUndoCursor {
  activeIndex: number | null;
  selStart: number;
  selEnd: number;
  virtualEmptyIndex: number | null;
  coalesceKey?: string;
}

export interface DocUndoFrame extends DocUndoCursor {
  value: string;
  ts: number;
  kind: 'typing' | 'boundary';
  /** True when this frame was captured from an external/CRDT baseline change before a local edit. */
  remoteAnchor?: boolean;
}

/**
 * Three-way UTF-16 text merge preserving both remote and local non-overlapping edits
 * (and keeping both sides when overlapping edits differ).
 */
export function mergeThreeWayText(base: string, remote: string, local: string): string {
  if (local === base) return remote;
  if (remote === base) return local;
  if (local === remote) return local;
  const l = computeUtf16Splice(base, local);
  const r = computeUtf16Splice(base, remote);
  if (!l) return remote;
  if (!r) return local;
  const lStart = l.utf16Index;
  const lEnd = lStart + l.utf16DeleteCount;
  const rStart = r.utf16Index;
  const rEnd = rStart + r.utf16DeleteCount;
  if (lEnd <= rStart) {
    return remote.slice(0, lStart) + l.insertText + remote.slice(lEnd);
  }
  if (rEnd <= lStart) {
    const delta = r.insertText.length - r.utf16DeleteCount;
    return remote.slice(0, lStart + delta) + l.insertText + remote.slice(lEnd + delta);
  }
  const minS = Math.min(lStart, rStart);
  const maxE = Math.max(lEnd, rEnd);
  const rMid = base.slice(minS, rStart) + r.insertText + base.slice(rEnd, maxE);
  const lMid = base.slice(minS, lStart) + l.insertText + base.slice(lEnd, maxE);
  return base.slice(0, minS) + (rMid === lMid ? rMid : rMid + lMid) + base.slice(maxE);
}

export const DOC_UNDO_MAX = 200;
export const DOC_UNDO_COALESCE_MS = 450;

export function resolveUndoRedoShortcut(ev: ShortcutKeyEvent): 'undo' | 'redo' | null {
  if (ev.altKey) return null;
  const k = ev.key.toLowerCase();
  const code = ev.code;
  if ((ev.metaKey || ev.ctrlKey) && (k === 'z' || code === 'KeyZ')) {
    return ev.shiftKey ? 'redo' : 'undo';
  }
  if (!ev.metaKey && ev.ctrlKey && !ev.shiftKey && (k === 'y' || code === 'KeyY')) {
    return 'redo';
  }
  return null;
}

export function mapGlobalOffsetToBlock(
  blocks: ReadonlyArray<{ before: string; raw: string }>,
  globalOffset: number,
): { index: number; offset: number } {
  let cursor = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i]!;
    const start = cursor + b.before.length;
    const end = start + b.raw.length;
    if (globalOffset <= end || i === blocks.length - 1) {
      return {
        index: i,
        offset: Math.max(0, Math.min(b.raw.length, globalOffset - start)),
      };
    }
    cursor = end;
  }
  return { index: 0, offset: 0 };
}

export function computeBlockOffsets(
  blocks: ReadonlyArray<{ before: string; raw: string }>,
): number[] {
  const offsets: number[] = [];
  let cursor = 0;
  for (const b of blocks) {
    cursor += b.before.length;
    offsets.push(cursor);
    cursor += b.raw.length;
  }
  return offsets;
}

export function countExtraBlankLines(sep: string): number {
  const nlCount = sep.match(/\n/g)?.length ?? 0;
  return Math.max(0, nlCount - 2);
}

export function countLeadingBlankLines(sep: string): number {
  return sep.match(/\n/g)?.length ?? 0;
}

export function countBlankLinesFor(sep: string, insertAt: number): number {
  return insertAt === 0 ? countLeadingBlankLines(sep) : countExtraBlankLines(sep);
}

export function formatBlankLinesFor(count: number, insertAt: number): string {
  const safe = Math.max(0, count);
  return insertAt === 0 ? '\n'.repeat(safe) : `\n\n${'\n'.repeat(safe)}`;
}

/** Seal an unclosed fenced code/math block before inserting content or blank lines below it. */
export function closeUnclosedFenceBlock(block: DocBlock | undefined): DocBlock | null {
  if (!block) return null;
  if (block.kind === 'code') {
    const fence = inspectActiveCodeFenceBounds(block.raw);
    if (fence && !fence.hasClosingFence) {
      const nextRaw = sealFenceBlockRaw(block.raw);
      return { ...classifyBlock(nextRaw), raw: nextRaw, before: block.before };
    }
  }
  if (block.kind === 'math') {
    const mathFence = inspectActiveMathFenceBounds(block.raw);
    if (mathFence && !mathFence.isSingleLine && !mathFence.hasClosingFence) {
      const nextRaw = sealFenceBlockRaw(block.raw);
      return { ...classifyBlock(nextRaw), raw: nextRaw, before: block.before };
    }
  }
  return null;
}

export function sealPrecedingFenceInBlocks(
  blocks: ReadonlyArray<DocBlock>,
  insertAt: number,
): DocBlock[] {
  if (insertAt <= 0 || insertAt > blocks.length) return blocks.slice();
  const sealed = closeUnclosedFenceBlock(blocks[insertAt - 1]);
  if (!sealed) return blocks.slice();
  return blocks.map((b, i) => (i === insertAt - 1 ? sealed : b));
}

/**
 * Reconcile stable React/selection block IDs across edits so DOM identity survives
 * insertions/deletions above a block.
 */
export interface BlockIdTable {
  nextId: number;
  prevBlocks: ReadonlyArray<{ kind: string; raw: string }>;
  prevIds: string[];
}

export function createBlockIdTable(): BlockIdTable {
  return { nextId: 1, prevBlocks: [], prevIds: [] };
}

export function assignStableBlockIds(
  table: BlockIdTable,
  blocks: ReadonlyArray<{ kind: string; raw: string }>,
): string[] {
  const prev = table.prevBlocks;
  const prevIds = table.prevIds;
  const ids = Array.from<string>({ length: blocks.length });
  const usedPrev = new Set<number>();

  // 1. Exact index & content match
  for (let i = 0; i < blocks.length; i += 1) {
    if (i < prev.length && prev[i]!.kind === blocks[i]!.kind && prev[i]!.raw === blocks[i]!.raw) {
      ids[i] = prevIds[i]!;
      usedPrev.add(i);
    }
  }

  // 2. Same kind+raw moved nearby (O(N) via lazily built bucket index)
  let buckets: Map<string, number[]> | null = null;
  for (let i = 0; i < blocks.length; i += 1) {
    if (ids[i]) continue;
    if (!buckets) {
      buckets = new Map<string, number[]>();
      // Iterate in reverse so `pop()` consumes the earliest index in O(1) without O(K^2) `shift()`.
      for (let j = prev.length - 1; j >= 0; j -= 1) {
        if (usedPrev.has(j)) continue;
        const k = `${prev[j]!.kind}\0${prev[j]!.raw}`;
        const list = buckets.get(k);
        if (list) list.push(j);
        else buckets.set(k, [j]);
      }
    }
    const key = `${blocks[i]!.kind}\0${blocks[i]!.raw}`;
    const list = buckets.get(key);
    if (list) {
      while (list.length > 0) {
        const j = list.pop()!;
        if (!usedPrev.has(j)) {
          ids[i] = prevIds[j]!;
          usedPrev.add(j);
          break;
        }
      }
    }
  }

  // 3. Same-index same-kind in-place edit keeps stable ID (zero unmount during typing!)
  for (let i = 0; i < blocks.length; i += 1) {
    if (ids[i]) continue;
    if (i < prev.length && !usedPrev.has(i) && prev[i]!.kind === blocks[i]!.kind) {
      ids[i] = prevIds[i]!;
      usedPrev.add(i);
    }
  }

  // 4. Fresh stable IDs for genuinely new blocks
  for (let i = 0; i < blocks.length; i += 1) {
    if (!ids[i]) {
      ids[i] = `blk-${table.nextId++}`;
    }
  }

  table.prevBlocks = blocks;
  table.prevIds = ids;
  return ids;
}
