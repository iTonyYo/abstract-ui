/**
 * Pure cursor-mode discriminated union (`idle | block | gap`), transaction result protocol,
 * and exit-flush state transitions (0 DOM, 0 React).
 */

import {
  classifyBlock,
  parseMarkdownDocument,
  replaceBlockRaw,
  sealFenceBlockRaw,
  serializeMarkdownDocument,
  type DocBlock,
  type ParsedDoc,
} from '@qipao/markdown';
import {
  countExtraBlankLines,
  countLeadingBlankLines,
  formatBlankLinesFor,
  sealPrecedingFenceInBlocks,
  type DocUndoCursor,
} from './doc-blocks.ts';
import type { RestoreSelSpec } from './inline-ast-commands.ts';

export type EditorCursorMode =
  | { kind: 'idle' }
  | { kind: 'block'; index: number; raw: string }
  | {
      kind: 'gap';
      insertAt: number;
      slot: number | null;
      join: '\n' | '\n\n';
      persistOnExit: boolean;
    };

export interface ActiveSelection {
  start: number;
  end: number;
  affinity?: 'upstream' | 'downstream';
}

export interface FenceDraftState {
  index: number;
  raw: string;
  /** Original underlying block raw text when drafting started, used to align across CRDT shifts. */
  baseRaw?: string;
  isVirtual: boolean;
}

export interface EditorTxResult {
  handled?: boolean;
  nextValue?: string;
  undoKind?: 'typing' | 'boundary';
  coalesceKey?: string;
  beforeCursor?: Partial<DocUndoCursor>;
  afterCursor?: DocUndoCursor;
  nextCursor?: EditorCursorMode;
  nextSel?: ActiveSelection;
  nextPendingSoftNl?: number | null;
  nextFenceDraft?: FenceDraftState | null;
  bumpSyncRev?: boolean;
  pendingRestoreSel?: RestoreSelSpec | null;
}

export const IDLE_CURSOR: EditorCursorMode = { kind: 'idle' };

export function gapCursor(
  insertAt: number,
  slot: number | null = null,
  join: '\n' | '\n\n' = '\n\n',
  persistOnExit = false,
): EditorCursorMode {
  return { kind: 'gap', insertAt, slot, join, persistOnExit };
}

export function blockCursor(index: number, raw: string): EditorCursorMode {
  return { kind: 'block', index, raw };
}

export function toUndoCursor(mode: EditorCursorMode, sel: ActiveSelection): DocUndoCursor {
  if (mode.kind === 'gap') {
    return { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: mode.insertAt };
  }
  if (mode.kind === 'block') {
    return {
      activeIndex: mode.index,
      selStart: sel.start,
      selEnd: sel.end,
      virtualEmptyIndex: null,
    };
  }
  return { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null };
}

/**
 * Align the active block index across remote CRDT insertions/deletions above it.
 * Returns `null` when idle or in `gap` mode.
 */
export function alignActiveBlockIndex(
  blocks: ReadonlyArray<DocBlock>,
  cursor: EditorCursorMode,
): number | null {
  if (cursor.kind !== 'block') return null;
  if (blocks.length === 0) return cursor.index === 0 ? 0 : null;
  if (blocks[cursor.index]?.raw === cursor.raw) return cursor.index;
  for (let delta = 1; delta < blocks.length; delta += 1) {
    const back = cursor.index - delta;
    if (back >= 0 && blocks[back]?.raw === cursor.raw) return back;
    const fwd = cursor.index + delta;
    if (fwd < blocks.length && blocks[fwd]?.raw === cursor.raw) return fwd;
  }
  return Math.min(cursor.index, blocks.length - 1);
}

export function alignFenceDraft(
  blocks: ReadonlyArray<DocBlock>,
  draft: FenceDraftState | null,
): FenceDraftState | null {
  if (!draft || draft.isVirtual) return draft;
  const key = draft.baseRaw ?? draft.raw;
  if (blocks[draft.index]?.raw === key) return draft;
  for (let delta = 1; delta < blocks.length; delta += 1) {
    const back = draft.index - delta;
    if (back >= 0 && blocks[back]?.raw === key) return { ...draft, index: back };
    const fwd = draft.index + delta;
    if (fwd < blocks.length && blocks[fwd]?.raw === key) return { ...draft, index: fwd };
  }
  return null;
}

/** Pure transition to seal an unclosed single-line fence opener draft on exit/blur. */
export function txSealFenceDraft(
  fullMarkdown: string,
  draft: FenceDraftState | null,
  skipSeal = false,
): EditorTxResult | null {
  if (!draft) return null;
  if (skipSeal || !draft.raw) return { nextFenceDraft: null };
  const sealed = sealFenceBlockRaw(draft.raw);
  const curDoc: ParsedDoc = parseMarkdownDocument(fullMarkdown);
  if (draft.isVirtual) {
    const at = Math.max(0, Math.min(draft.index, curDoc.blocks.length));
    const newBlock = { ...classifyBlock(sealed), raw: sealed, before: at === 0 ? '' : '\n\n' };
    const nextBlocks = [
      ...sealPrecedingFenceInBlocks(curDoc.blocks.slice(0, at), at),
      newBlock,
      ...curDoc.blocks.slice(at).map((b, i) =>
        i === 0 ? { ...b, before: b.before.length >= 2 ? b.before : '\n\n' } : b,
      ),
    ];
    return {
      nextFenceDraft: null,
      nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: curDoc.tail }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    };
  }
  const aligned = alignFenceDraft(curDoc.blocks, draft);
  if (aligned && curDoc.blocks[aligned.index]) {
    const nextDoc = replaceBlockRaw(curDoc, aligned.index, sealed);
    return {
      nextFenceDraft: null,
      nextValue: serializeMarkdownDocument(nextDoc),
      undoKind: 'boundary',
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    };
  }
  return { nextFenceDraft: null };
}

/** Pure transition to strip an unused trailing paragraph soft-break (`\n`) on exit/blur. */
export function txClearPendingSoftNl(
  fullMarkdown: string,
  pendingSoftNlIndex: number | null,
  pendingSoftNlRaw?: string | null,
): EditorTxResult | null {
  if (pendingSoftNlIndex === null) return null;
  const curDoc = parseMarkdownDocument(fullMarkdown);
  if (
    curDoc.blocks.length > 0 &&
    pendingSoftNlIndex === curDoc.blocks.length - 1 &&
    curDoc.tail === '\n' &&
    (pendingSoftNlRaw === undefined ||
      pendingSoftNlRaw === null ||
      curDoc.blocks[pendingSoftNlIndex]!.raw === pendingSoftNlRaw)
  ) {
    const end = curDoc.blocks[pendingSoftNlIndex]!.raw.length;
    return {
      nextPendingSoftNl: null,
      nextValue: serializeMarkdownDocument({ blocks: curDoc.blocks, tail: '' }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      beforeCursor: {
        activeIndex: pendingSoftNlIndex,
        selStart: end,
        selEnd: end,
        virtualEmptyIndex: null,
      },
    };
  }
  return { nextPendingSoftNl: null };
}

/** Pure transition to persist a pending unpersisted virtual blank line on exit. */
export function txPersistPendingVirtualBlank(
  fullMarkdown: string,
  cursor: EditorCursorMode,
  afterCursor?: DocUndoCursor,
): EditorTxResult | null {
  if (cursor.kind !== 'gap' || !cursor.persistOnExit || cursor.slot !== null || cursor.insertAt < 0) {
    return null;
  }
  const curDoc = parseMarkdownDocument(fullMarkdown);
  const vIdx = cursor.insertAt;
  if (vIdx === 0 && curDoc.blocks.length === 0) return null;
  const isTail = vIdx >= curDoc.blocks.length;
  const sep = isTail ? curDoc.tail : curDoc.blocks[vIdx]!.before;
  const nextExtra =
    (vIdx === 0 ? countLeadingBlankLines(sep) : sep.length >= 2 ? countExtraBlankLines(sep) : 0) + 1;
  const nextSep =
    isTail && cursor.join === '\n' && sep === '\n' ? '\n\n\n' : formatBlankLinesFor(nextExtra, vIdx);
  const sealedBlocks = sealPrecedingFenceInBlocks(curDoc.blocks, vIdx);
  const nextValue = isTail
    ? serializeMarkdownDocument({ blocks: sealedBlocks, tail: nextSep })
    : serializeMarkdownDocument({
        blocks: sealedBlocks.map((b, i) => (i === vIdx ? { ...b, before: nextSep } : b)),
        tail: curDoc.tail,
      });
  return {
    nextValue,
    undoKind: 'boundary',
    afterCursor: afterCursor ?? { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    beforeCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: vIdx },
    nextCursor: gapCursor(vIdx, null, cursor.join, false),
  };
}
