/**
 * Pure block-level structural & insertion transitions (0 DOM, 0 React):
 * commit, fence InputRule, open line above/below, empty-doc edits, delete, and image insert.
 */

import {
  classifyBlock,
  isOpeningFenceDraftLine,
  parseMarkdownDocument,
  removeBlock,
  replaceBlockRaw,
  serializeMarkdownDocument,
  type FenceInputRuleResult,
  type ParsedDoc,
} from '@qipao/markdown';
import {
  countBlankLinesFor,
  countExtraBlankLines,
  countLeadingBlankLines,
  sealPrecedingFenceInBlocks,
} from './doc-blocks.ts';
import {
  blockCursor,
  gapCursor,
  IDLE_CURSOR,
  type ActiveSelection,
  type EditorTxResult,
  type FenceDraftState,
} from './cursor-types.ts';

export function txCommitBlock(
  doc: ParsedDoc,
  index: number,
  nextRaw: string,
  activeSel: ActiveSelection,
  undoKind: 'typing' | 'boundary' = 'boundary',
  afterSel?: { start: number; end: number },
  beforeSel?: { start: number; end: number },
  coalesceKey?: string,
): EditorTxResult {
  const nextDoc = replaceBlockRaw(doc, index, nextRaw);
  const s = afterSel?.start ?? activeSel.start;
  const e = afterSel?.end ?? activeSel.end;
  return {
    nextValue: serializeMarkdownDocument(nextDoc),
    undoKind,
    ...(coalesceKey ? { coalesceKey } : {}),
    afterCursor: {
      activeIndex: afterSel ? index : null,
      selStart: s,
      selEnd: e,
      virtualEmptyIndex: null,
      ...(coalesceKey ? { coalesceKey } : {}),
    },
    beforeCursor: beforeSel
      ? { activeIndex: index, selStart: beforeSel.start, selEnd: beforeSel.end, virtualEmptyIndex: null }
      : undefined,
  };
}

export function txFenceInputRule(
  fullMarkdown: string,
  activeSel: ActiveSelection,
  blockIndex: number,
  isVirtual: boolean,
  rule: FenceInputRuleResult,
): EditorTxResult {
  const curDoc = parseMarkdownDocument(fullMarkdown);
  const parts: Array<{ raw: string; isFence: boolean }> = [];
  if (rule.beforeRaw.length > 0) parts.push({ raw: rule.beforeRaw, isFence: false });
  parts.push({ raw: rule.fenceRaw, isFence: true });
  if (rule.afterRaw.length > 0) parts.push({ raw: rule.afterRaw, isFence: false });
  const fenceLocalIdx = parts.findIndex((p) => p.isFence);

  if (isVirtual) {
    const clampedAt = Math.max(0, Math.min(blockIndex, curDoc.blocks.length));
    const isTail = clampedAt === curDoc.blocks.length;
    const origBefore =
      clampedAt === 0
        ? ''
        : isTail
          ? curDoc.tail.length >= 2 ? curDoc.tail : '\n\n'
          : curDoc.blocks[clampedAt]!.before.length >= 2 ? curDoc.blocks[clampedAt]!.before : '\n\n';
    const inserted = parts.map((p, i) => ({
      ...classifyBlock(p.raw),
      raw: p.raw,
      before: i === 0 ? origBefore : '\n\n',
    }));
    const nextBlocks = [
      ...sealPrecedingFenceInBlocks(curDoc.blocks.slice(0, clampedAt), clampedAt),
      ...inserted,
      ...curDoc.blocks.slice(clampedAt).map((b, i) =>
        i === 0 ? { ...b, before: b.before.length >= 2 ? b.before : '\n\n' } : b,
      ),
    ];
    const targetIdx = clampedAt + fenceLocalIdx;
    return {
      nextFenceDraft: null,
      nextCursor: blockCursor(targetIdx, rule.fenceRaw),
      nextSel: { start: rule.caretInFence, end: rule.caretInFence },
      bumpSyncRev: true,
      nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: isTail ? '' : curDoc.tail }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: targetIdx, selStart: rule.caretInFence, selEnd: rule.caretInFence, virtualEmptyIndex: null },
      beforeCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: blockIndex },
    };
  }

  const origBefore = curDoc.blocks[blockIndex]?.before ?? '';
  const spliced = parts.map((p, i) => ({
    ...classifyBlock(p.raw),
    raw: p.raw,
    before: i === 0 ? origBefore : '\n\n',
  }));
  const nextBlocks = [
    ...curDoc.blocks.slice(0, blockIndex),
    ...spliced,
    ...curDoc.blocks.slice(blockIndex + 1).map((b, i) =>
      i === 0 ? { ...b, before: b.before.length >= 2 ? b.before : '\n\n' } : b,
    ),
  ];
  const targetIdx = blockIndex + fenceLocalIdx;
  return {
    nextFenceDraft: null,
    nextCursor: blockCursor(targetIdx, rule.fenceRaw),
    nextSel: { start: rule.caretInFence, end: rule.caretInFence },
    bumpSyncRev: true,
    nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: curDoc.tail }),
    undoKind: 'boundary',
    afterCursor: { activeIndex: targetIdx, selStart: rule.caretInFence, selEnd: rule.caretInFence, virtualEmptyIndex: null },
    beforeCursor: { activeIndex: blockIndex, selStart: activeSel.start, selEnd: activeSel.end, virtualEmptyIndex: null },
  };
}

export function txOpenLineAbove(doc: ParsedDoc, activeSel: ActiveSelection, blockIndex: number): EditorTxResult {
  const targetIdx = Math.max(0, Math.min(blockIndex, doc.blocks.length));
  const targetBlock = doc.blocks[targetIdx];
  const sealedBlocks =
    targetBlock && (targetBlock.kind === 'code' || targetBlock.kind === 'math')
      ? sealPrecedingFenceInBlocks(doc.blocks, targetIdx + 1)
      : doc.blocks;
  const didSeal = targetBlock !== undefined && sealedBlocks[targetIdx]?.raw !== targetBlock.raw;
  const baseDoc = didSeal ? { blocks: sealedBlocks, tail: doc.tail } : doc;
  const existingExtras =
    targetIdx < baseDoc.blocks.length
      ? countBlankLinesFor(baseDoc.blocks[targetIdx]!.before, targetIdx)
      : countExtraBlankLines(baseDoc.tail);
  const res: EditorTxResult = {
    nextCursor: gapCursor(targetIdx, existingExtras > 0 ? 0 : null, '\n\n', false),
    nextSel: { start: 0, end: 0 },
    bumpSyncRev: true,
  };
  if (didSeal) {
    res.nextValue = serializeMarkdownDocument(baseDoc);
    res.undoKind = 'boundary';
    res.afterCursor = { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: targetIdx };
    res.beforeCursor = { activeIndex: blockIndex, selStart: activeSel.start, selEnd: activeSel.end, virtualEmptyIndex: null };
  }
  return res;
}

export function txOpenLineBelow(
  doc: ParsedDoc,
  activeSel: ActiveSelection,
  blockIndex: number,
  updatedRaw?: string,
): EditorTxResult {
  const baseDoc = updatedRaw !== undefined ? replaceBlockRaw(doc, blockIndex, updatedRaw) : doc;
  const sealedBlocks = sealPrecedingFenceInBlocks(baseDoc.blocks, blockIndex + 1);
  const didSeal = sealedBlocks[blockIndex]?.raw !== baseDoc.blocks[blockIndex]?.raw;
  const nextDoc = didSeal ? { blocks: sealedBlocks, tail: baseDoc.tail } : baseDoc;
  const nextIdx = blockIndex + 1;
  const isTail = nextIdx === nextDoc.blocks.length;
  const sep = isTail ? nextDoc.tail : nextDoc.blocks[nextIdx]!.before;
  const existingExtras = !isTail || sep.length >= 2 ? countExtraBlankLines(sep) : 0;
  const nextSlot = existingExtras > 0 ? 0 : null;
  const res: EditorTxResult = {
    nextCursor: gapCursor(nextIdx, nextSlot, '\n\n', nextSlot === null && (!isTail || sep.length >= 2)),
    nextSel: { start: 0, end: 0 },
    bumpSyncRev: true,
  };
  if (updatedRaw !== undefined || didSeal) {
    res.nextValue = serializeMarkdownDocument(nextDoc);
    res.undoKind = 'boundary';
    res.afterCursor = { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx };
    res.beforeCursor = { activeIndex: blockIndex, selStart: activeSel.start, selEnd: activeSel.end, virtualEmptyIndex: null };
  }
  return res;
}

export function txEmptyDocChange(
  fenceDraft: FenceDraftState | null,
  nextRaw: string,
  s: number,
  e: number,
  undoKind?: 'typing' | 'boundary',
): EditorTxResult {
  if (!nextRaw.includes('\n') && isOpeningFenceDraftLine(nextRaw)) {
    return { nextFenceDraft: { index: 0, raw: nextRaw, isVirtual: false }, nextSel: { start: s, end: e } };
  }
  return {
    nextFenceDraft: fenceDraft ? null : undefined,
    nextValue: nextRaw,
    undoKind: undoKind ?? 'typing',
    afterCursor: { activeIndex: 0, selStart: s, selEnd: e, virtualEmptyIndex: null },
    beforeCursor: { activeIndex: 0, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
  };
}

export function txDeleteBlock(doc: ParsedDoc, idx: number, resetFocus = false): EditorTxResult {
  const nextDoc = removeBlock(doc, idx);
  return {
    nextCursor: resetFocus ? IDLE_CURSOR : undefined,
    nextValue: serializeMarkdownDocument({
      blocks: nextDoc.blocks,
      tail: nextDoc.blocks.length === 0 ? '' : nextDoc.tail,
    }),
    undoKind: 'boundary',
    afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    beforeCursor: resetFocus ? { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null } : undefined,
  };
}

export function txBuildImageInsert(
  curValue: string,
  mode: 'live' | 'source',
  imageLines: ReadonlyArray<string>,
  sourceSel: { start: number; end: number },
  placement?: { blockIndex?: number; splitStart?: number; splitEnd?: number; insertAtBlockIndex?: number },
): EditorTxResult {
  if (mode === 'source') {
    const snippet = `\n\n${imageLines.join('\n\n')}\n\n`;
    const nextVal = (curValue.slice(0, sourceSel.start) + snippet + curValue.slice(sourceSel.end)).replace(/\n{3,}/g, '\n\n');
    return {
      nextValue: nextVal,
      undoKind: 'boundary',
      afterCursor: { activeIndex: null, selStart: sourceSel.start + snippet.length, selEnd: sourceSel.start + snippet.length, virtualEmptyIndex: null },
    };
  }
  const curDoc = parseMarkdownDocument(curValue);
  const imgBlocks = imageLines.map((line) => ({ kind: 'image' as const, raw: line, before: '\n\n' }));
  if (placement?.insertAtBlockIndex !== undefined && placement.insertAtBlockIndex >= 0 && placement.insertAtBlockIndex <= curDoc.blocks.length) {
    const at = placement.insertAtBlockIndex;
    const beforeBlocks = curDoc.blocks.slice(0, at);
    const afterBlocks = curDoc.blocks.slice(at).map((b, i) => (i === 0 ? { ...b, before: '\n\n' } : b));
    const inserted = imgBlocks.map((b, i) => ({ ...b, before: beforeBlocks.length === 0 && i === 0 ? '' : '\n\n' }));
    return {
      nextCursor: IDLE_CURSOR,
      nextValue: serializeMarkdownDocument({ blocks: [...beforeBlocks, ...inserted, ...afterBlocks], tail: at === curDoc.blocks.length ? '' : curDoc.tail }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    };
  }
  if (placement?.blockIndex !== undefined && placement.blockIndex >= 0 && placement.blockIndex < curDoc.blocks.length) {
    const target = curDoc.blocks[placement.blockIndex]!;
    const s = placement.splitStart ?? target.raw.length;
    const e = placement.splitEnd ?? s;
    const left = target.raw.slice(0, s);
    const right = target.raw.slice(e);
    const beforeBlocks = curDoc.blocks.slice(0, placement.blockIndex);
    const afterBlocks = curDoc.blocks.slice(placement.blockIndex + 1);
    const middle = [
      ...(left.length > 0 ? [{ ...target, raw: left }] : []),
      ...imgBlocks.map((b, i) => ({ ...b, before: beforeBlocks.length === 0 && left.length === 0 && i === 0 ? '' : '\n\n' })),
      ...(right.length > 0 ? [{ kind: 'paragraph' as const, raw: right, before: '\n\n' }] : []),
    ];
    return {
      nextCursor: IDLE_CURSOR,
      nextValue: serializeMarkdownDocument({ blocks: [...beforeBlocks, ...middle, ...afterBlocks], tail: curDoc.tail }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    };
  }
  return {
    nextCursor: IDLE_CURSOR,
    nextValue: serializeMarkdownDocument({
      blocks: [...curDoc.blocks, ...imgBlocks.map((b, i) => ({ ...b, before: curDoc.blocks.length === 0 && i === 0 ? '' : '\n\n' }))],
      tail: '',
    }),
    undoKind: 'boundary',
    afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
  };
}

export function hasLeadingBlankLines(doc: ParsedDoc): boolean {
  return countLeadingBlankLines(doc.blocks[0]?.before ?? '') > 0;
}
