/**
 * Pure virtual-empty gap-row state transitions (0 DOM, 0 React).
 */

import {
  classifyBlock,
  inspectActiveCodeFenceBounds,
  inspectActiveMathFenceBounds,
  isOpeningFenceDraftLine,
  parseMarkdownDocument,
  serializeMarkdownDocument,
  type ParsedDoc,
} from '@qipao/markdown';
import {
  countBlankLinesFor,
  countExtraBlankLines,
  countLeadingBlankLines,
  formatBlankLinesFor,
  mapGlobalOffsetToBlock,
  sealPrecedingFenceInBlocks,
} from './doc-blocks.ts';
import {
  blockCursor,
  gapCursor,
  IDLE_CURSOR,
  type EditorCursorMode,
  type EditorTxResult,
  type FenceDraftState,
} from './cursor-types.ts';

export function txCommitVirtualBlock(
  doc: ParsedDoc,
  cursor: EditorCursorMode,
  fenceDraft: FenceDraftState | null,
  insertAt: number,
  nextRaw: string,
  selStart: number,
  selEnd: number,
  undoKind: 'typing' | 'boundary' = 'boundary',
): EditorTxResult {
  const virtualSlot = cursor.kind === 'gap' ? cursor.slot : null;
  const virtualJoin = cursor.kind === 'gap' ? cursor.join : '\n\n';
  if (nextRaw.length === 0) {
    return fenceDraft?.isVirtual && fenceDraft.index === insertAt ? { nextFenceDraft: null } : {};
  }
  if (!nextRaw.includes('\n') && isOpeningFenceDraftLine(nextRaw)) {
    return { nextFenceDraft: { index: insertAt, raw: nextRaw, isVirtual: true }, nextSel: { start: selStart, end: selEnd } };
  }
  const clearDraft = fenceDraft?.isVirtual && fenceDraft.index === insertAt ? null : undefined;
  const clampedAt = Math.max(0, Math.min(insertAt, doc.blocks.length));
  const isTail = clampedAt === doc.blocks.length;
  const canSoftJoinPrev =
    virtualJoin === '\n' &&
    clampedAt > 0 &&
    doc.blocks[clampedAt - 1]?.kind === 'paragraph' &&
    classifyBlock(nextRaw).kind === 'paragraph' &&
    !nextRaw.trimStart().startsWith('#');
  if (canSoftJoinPrev) {
    const prevIdx = clampedAt - 1;
    const prevRaw = doc.blocks[prevIdx]!.raw;
    const mergedRaw = `${prevRaw}\n${nextRaw}`;
    const ns = prevRaw.length + 1 + selStart;
    const ne = prevRaw.length + 1 + selEnd;
    const nextBlocks = doc.blocks.map((b, i) =>
      i === prevIdx ? { ...classifyBlock(mergedRaw), raw: mergedRaw, before: b.before } : b,
    );
    return {
      nextFenceDraft: clearDraft,
      nextCursor: blockCursor(prevIdx, mergedRaw),
      nextSel: { start: ns, end: ne },
      nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: isTail && doc.tail === '\n' ? '' : doc.tail }),
      undoKind,
      afterCursor: { activeIndex: prevIdx, selStart: ns, selEnd: ne, virtualEmptyIndex: null },
      beforeCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
    };
  }

  const extraCount =
    clampedAt === 0
      ? doc.blocks.length > 0 ? countLeadingBlankLines(doc.blocks[0]!.before) : 0
      : isTail ? countExtraBlankLines(doc.tail) : countExtraBlankLines(doc.blocks[clampedAt]!.before);
  const replacingSlot =
    extraCount > 0 && virtualSlot !== null ? Math.max(0, Math.min(virtualSlot, extraCount - 1)) : null;
  const afterExtras = replacingSlot === null ? 0 : extraCount - 1 - replacingSlot;
  const newBefore =
    clampedAt === 0
      ? formatBlankLinesFor(replacingSlot ?? 0, 0)
      : replacingSlot !== null
        ? `\n\n${'\n'.repeat(replacingSlot)}`
        : isTail
          ? doc.tail.length >= 2 ? doc.tail : '\n\n'
          : doc.blocks[clampedAt]!.before.length >= 2 ? doc.blocks[clampedAt]!.before : '\n\n';
  const parsedNext = parseMarkdownDocument(nextRaw);
  const insertedBlocks =
    parsedNext.blocks.length > 1
      ? parsedNext.blocks.map((b, i) => (i === 0 ? { ...b, before: newBefore } : b))
      : [{ ...classifyBlock(nextRaw), raw: nextRaw, before: newBefore }];
  const combinedAfterExtras = afterExtras + (parsedNext.blocks.length > 1 ? countExtraBlankLines(parsedNext.tail) : 0);
  const nextBlocks = [
    ...sealPrecedingFenceInBlocks(doc.blocks.slice(0, clampedAt), clampedAt),
    ...insertedBlocks,
    ...doc.blocks.slice(clampedAt).map((b, i) =>
      i === 0 ? { ...b, before: `\n\n${'\n'.repeat(combinedAfterExtras)}` } : b,
    ),
  ];
  const nextTail = isTail
    ? combinedAfterExtras > 0
      ? `\n\n${'\n'.repeat(combinedAfterExtras)}`
      : parsedNext.blocks.length > 1 && parsedNext.tail.length > 0 ? parsedNext.tail : ''
    : doc.tail;
  const mappedStart = parsedNext.blocks.length > 1 ? mapGlobalOffsetToBlock(parsedNext.blocks, selStart) : { index: 0, offset: selStart };
  const mappedEnd = parsedNext.blocks.length > 1 ? mapGlobalOffsetToBlock(parsedNext.blocks, selEnd) : { index: 0, offset: selEnd };
  const targetIdx = clampedAt + mappedStart.index;
  const targetRaw = insertedBlocks[mappedStart.index]!.raw;
  const ns = Math.max(0, Math.min(targetRaw.length, mappedStart.offset));
  const ne = mappedEnd.index === mappedStart.index ? Math.max(ns, Math.min(targetRaw.length, mappedEnd.offset)) : ns;
  return {
    nextFenceDraft: clearDraft,
    nextCursor: blockCursor(targetIdx, targetRaw),
    nextSel: { start: ns, end: ne },
    bumpSyncRev: parsedNext.blocks.length > 1,
    nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: nextTail }),
    undoKind,
    afterCursor: { activeIndex: targetIdx, selStart: ns, selEnd: ne, virtualEmptyIndex: null },
    beforeCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
  };
}

export function txGapSplitBlock(
  doc: ParsedDoc,
  cursor: EditorCursorMode,
  fenceDraft: FenceDraftState | null,
  insertAt: number,
  left: string,
  right: string,
): EditorTxResult {
  const virtualSlot = cursor.kind === 'gap' ? cursor.slot : null;
  const virtualJoin = cursor.kind === 'gap' ? cursor.join : '\n\n';
  const virtualPersist = cursor.kind === 'gap' && cursor.persistOnExit;
  if (left.length > 0) {
    const isTail = insertAt === doc.blocks.length;
    const extraCount =
      insertAt === 0 && doc.blocks.length === 0
        ? 0
        : isTail ? countExtraBlankLines(doc.tail) : countBlankLinesFor(doc.blocks[insertAt]!.before, insertAt);
    const replacingSlot = extraCount > 0 && virtualSlot !== null ? Math.max(0, Math.min(virtualSlot, extraCount - 1)) : null;
    const remainingAfter = replacingSlot === null ? 0 : extraCount - 1 - replacingSlot;
    const committed = txCommitVirtualBlock(doc, cursor, fenceDraft, insertAt, left, left.length, left.length, 'boundary');
    if (committed.nextValue === undefined) {
      return committed;
    }
    if (right.length > 0) {
      const midDoc = parseMarkdownDocument(committed.nextValue);
      const leftTargetIdx = committed.afterCursor?.activeIndex ?? insertAt;
      const rightInsertAt = Math.max(0, Math.min(leftTargetIdx + 1, midDoc.blocks.length));
      const nextBlocks = [
        ...midDoc.blocks.slice(0, rightInsertAt),
        { ...classifyBlock(right), raw: right, before: '\n\n' },
        ...midDoc.blocks.slice(rightInsertAt).map((b, i) =>
          i === 0 ? { ...b, before: b.before.length >= 2 ? b.before : '\n\n' } : b,
        ),
      ];
      return {
        ...committed,
        nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: midDoc.tail }),
        nextCursor: blockCursor(rightInsertAt, right),
        nextSel: { start: 0, end: 0 },
        bumpSyncRev: true,
        afterCursor: { activeIndex: rightInsertAt, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      };
    }
    const nextDocBlocks = parseMarkdownDocument(committed.nextValue).blocks;
    const deltaBlocks = nextDocBlocks.length - doc.blocks.length;
    const nextGapAt = Math.max(0, Math.min(insertAt + deltaBlocks, nextDocBlocks.length));
    const nextSlot = remainingAfter > 0 ? 0 : null;
    return {
      ...committed,
      nextCursor: gapCursor(nextGapAt, nextSlot, '\n\n', nextSlot === null),
      nextSel: { start: 0, end: 0 },
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextGapAt },
    };
  }

  if (virtualJoin === '\n') {
    if (insertAt < doc.blocks.length) {
      const targetBlock = doc.blocks[insertAt];
      if (!targetBlock) return { handled: false };
      const curBefore = targetBlock.before;
      const curExtras = curBefore.length >= 2 ? countExtraBlankLines(curBefore) : 0;
      const nextBlocks = doc.blocks.map((b, i) => (i === insertAt ? { ...b, before: `\n\n${'\n'.repeat(curExtras + 2)}` } : b));
      return {
        nextCursor: gapCursor(insertAt, curExtras + 1, '\n\n', false),
        nextSel: { start: 0, end: 0 },
        bumpSyncRev: true,
        nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
        undoKind: 'boundary',
        afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
        beforeCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
      };
    }
    const base: EditorTxResult = { nextCursor: gapCursor(insertAt, null, '\n\n', true), bumpSyncRev: true };
    if (insertAt === doc.blocks.length && doc.tail === '\n') {
      base.nextValue = serializeMarkdownDocument({ blocks: doc.blocks, tail: '\n\n' });
      base.undoKind = 'boundary';
      base.afterCursor = { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt };
      base.beforeCursor = { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt };
    }
    return base;
  }

  const curSep = insertAt === doc.blocks.length ? doc.tail : (doc.blocks[insertAt]?.before ?? '');
  const curExtras = insertAt === 0 ? countLeadingBlankLines(curSep) : curSep.length >= 2 ? countExtraBlankLines(curSep) : 0;
  const shouldPromote = virtualSlot === null && virtualPersist;
  const nextSep = formatBlankLinesFor(shouldPromote ? curExtras + 2 : curExtras + 1, insertAt);
  const nextSlot = shouldPromote ? curExtras + 1 : virtualSlot === null ? null : virtualSlot + 1;
  const sealed = sealPrecedingFenceInBlocks(doc.blocks, insertAt);
  const nextValue =
    insertAt === doc.blocks.length
      ? serializeMarkdownDocument({ blocks: sealed, tail: nextSep })
      : serializeMarkdownDocument({ blocks: sealed.map((b, i) => (i === insertAt ? { ...b, before: nextSep } : b)), tail: doc.tail });
  return {
    nextCursor: gapCursor(insertAt, nextSlot, '\n\n', false),
    nextSel: { start: 0, end: 0 },
    bumpSyncRev: true,
    nextValue,
    undoKind: 'boundary',
    afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
    beforeCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
  };
}

export function txGapMergeWithPrev(doc: ParsedDoc, cursor: EditorCursorMode, insertAt: number): EditorTxResult {
  const virtualSlot = cursor.kind === 'gap' ? cursor.slot : null;
  const beforeCursor = { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt };
  const focusPrev = (nextValue: string): EditorTxResult => {
    const prevIdx = Math.min(insertAt - 1, doc.blocks.length - 1);
    const prevRaw = doc.blocks[prevIdx]?.raw ?? '';
    return {
      nextCursor: blockCursor(prevIdx, prevRaw),
      nextSel: { start: prevRaw.length, end: prevRaw.length },
      nextValue,
      undoKind: 'boundary',
      afterCursor: { activeIndex: prevIdx, selStart: prevRaw.length, selEnd: prevRaw.length, virtualEmptyIndex: null },
      beforeCursor,
    };
  };

  if (insertAt === 0 && doc.blocks.length > 0) {
    const nextBefore = doc.blocks[0]!.before.replace(/\r?\n$/, '');
    const nextBlocks = doc.blocks.map((b, i) => (i === 0 ? { ...b, before: nextBefore } : b));
    const nextValue = serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail });
    if (virtualSlot === 0 || countLeadingBlankLines(nextBefore) === 0) {
      return {
        nextCursor: blockCursor(0, doc.blocks[0]!.raw),
        nextSel: { start: 0, end: 0 },
        nextValue,
        undoKind: 'boundary',
        afterCursor: { activeIndex: 0, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
        beforeCursor,
      };
    }
    return {
      nextCursor: gapCursor(0, virtualSlot === null ? null : Math.max(0, virtualSlot - 1), '\n\n', false),
      bumpSyncRev: true,
      nextValue,
      undoKind: 'boundary',
      afterCursor: beforeCursor,
      beforeCursor,
    };
  }
  if (insertAt === doc.blocks.length && countExtraBlankLines(doc.tail) > 0) {
    const nextTail = doc.tail.replace(/\r?\n$/, '');
    const nextValue = serializeMarkdownDocument({ blocks: doc.blocks, tail: nextTail });
    if (virtualSlot === 0) return focusPrev(nextValue);
    const extraAfter = countExtraBlankLines(nextTail);
    return {
      nextCursor: gapCursor(insertAt, virtualSlot === null ? null : extraAfter > 0 ? Math.max(0, virtualSlot - 1) : null, '\n\n', false),
      bumpSyncRev: true,
      nextValue,
      undoKind: 'boundary',
      afterCursor: beforeCursor,
      beforeCursor,
    };
  }
  if (insertAt < doc.blocks.length && countExtraBlankLines(doc.blocks[insertAt]!.before) > 0) {
    const nextBefore = doc.blocks[insertAt]!.before.replace(/\r?\n$/, '');
    const nextBlocks = doc.blocks.map((b, i) => (i === insertAt ? { ...b, before: nextBefore } : b));
    const nextValue = serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail });
    if (virtualSlot === 0) return focusPrev(nextValue);
    const extraAfter = countExtraBlankLines(nextBefore);
    return {
      nextCursor: gapCursor(insertAt, virtualSlot === null ? null : extraAfter > 0 ? Math.max(0, virtualSlot - 1) : null, '\n\n', false),
      bumpSyncRev: true,
      nextValue,
      undoKind: 'boundary',
      afterCursor: beforeCursor,
      beforeCursor,
    };
  }
  const prevIdx = Math.min(insertAt - 1, doc.blocks.length - 1);
  const prevRaw = doc.blocks[prevIdx]?.raw ?? '';
  const res: EditorTxResult = { nextCursor: blockCursor(prevIdx, prevRaw), nextSel: { start: prevRaw.length, end: prevRaw.length } };
  if (insertAt === doc.blocks.length && doc.tail.length > 0) {
    res.nextValue = serializeMarkdownDocument({ blocks: doc.blocks, tail: '' });
    res.undoKind = 'boundary';
    res.afterCursor = { activeIndex: prevIdx, selStart: prevRaw.length, selEnd: prevRaw.length, virtualEmptyIndex: null };
    res.beforeCursor = beforeCursor;
  }
  return res;
}

export function txGapDeleteAtEnd(
  doc: ParsedDoc,
  cursor: EditorCursorMode,
  insertAt: number,
  revealHighlightSyntax: boolean,
  isWidgetAt: (idx: number) => boolean,
): EditorTxResult {
  const virtualSlot = cursor.kind === 'gap' ? cursor.slot : null;
  const beforeCursor = { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt };
  const isTail = insertAt >= doc.blocks.length;
  if (isTail) {
    if (countExtraBlankLines(doc.tail) <= 0) return { handled: false };
    const nextTail = doc.tail.replace(/\r?\n$/, '');
    const extraAfter = countExtraBlankLines(nextTail);
    return {
      handled: true,
      nextCursor: gapCursor(insertAt, extraAfter === 0 || virtualSlot === null ? null : Math.min(virtualSlot, extraAfter - 1), '\n\n', false),
      bumpSyncRev: true,
      nextValue: serializeMarkdownDocument({ blocks: doc.blocks, tail: nextTail }),
      undoKind: 'boundary',
      afterCursor: beforeCursor,
      beforeCursor,
    };
  }
  const targetBlock = doc.blocks[insertAt];
  if (!targetBlock) return { handled: false };
  const curBefore = targetBlock.before;
  if (countBlankLinesFor(curBefore, insertAt) <= 0) return { handled: false };
  const nextBefore = curBefore.replace(/\r?\n$/, '');
  const extraAfter = countBlankLinesFor(nextBefore, insertAt);
  const nextBlocks = doc.blocks.map((b, i) => (i === insertAt ? { ...b, before: nextBefore } : b));
  const nextValue = serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail });
  if (extraAfter === 0) {
    if (isWidgetAt(insertAt)) {
      return {
        handled: true,
        nextCursor: IDLE_CURSOR,
        nextValue,
        undoKind: 'boundary',
        afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
        beforeCursor,
      };
    }
    const nextRaw = doc.blocks[insertAt]!.raw;
    const nextFence = !revealHighlightSyntax ? (inspectActiveCodeFenceBounds(nextRaw) ?? inspectActiveMathFenceBounds(nextRaw)) : null;
    const pos = nextFence ? nextFence.bodyStart : 0;
    return {
      handled: true,
      nextCursor: blockCursor(insertAt, nextRaw),
      nextSel: { start: pos, end: pos },
      nextValue,
      undoKind: 'boundary',
      afterCursor: { activeIndex: insertAt, selStart: pos, selEnd: pos, virtualEmptyIndex: null },
      beforeCursor,
    };
  }
  return {
    handled: true,
    nextCursor: gapCursor(insertAt, virtualSlot === null ? null : Math.min(virtualSlot, extraAfter - 1), '\n\n', false),
    bumpSyncRev: true,
    nextValue,
    undoKind: 'boundary',
    afterCursor: beforeCursor,
    beforeCursor,
  };
}
