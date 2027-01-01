/**
 * Pure active-block editing transitions: change, split, split-with-gap, merge-with-prev,
 * and forward delete-at-end (0 DOM, 0 React).
 */

import {
  classifyBlock,
  inspectActiveCodeFenceBounds,
  inspectActiveMathFenceBounds,
  isOpeningFenceDraftLine,
  parseMarkdownDocument,
  removeBlock,
  replaceBlockRaw,
  serializeMarkdownDocument,
  splitBlock,
  type ParsedDoc,
} from '@qipao/markdown';
import { countBlankLinesFor, countExtraBlankLines, mapGlobalOffsetToBlock } from './doc-blocks.ts';
import {
  blockCursor,
  gapCursor,
  type ActiveSelection,
  type EditorTxResult,
  type FenceDraftState,
} from './cursor-types.ts';
import { txCommitBlock } from './block-transactions.ts';

export function txActiveSplitWithEmptyGap(
  doc: ParsedDoc,
  index: number,
  activeSel: ActiveSelection,
  beforeRaw: string,
  afterRaw: string,
): EditorTxResult {
  const nextDoc = splitBlock(doc, index, beforeRaw, afterRaw);
  return {
    nextPendingSoftNl: null,
    nextCursor: gapCursor(index + 1, null, '\n\n', false),
    nextSel: { start: 0, end: 0 },
    bumpSyncRev: true,
    nextValue: serializeMarkdownDocument(nextDoc),
    undoKind: 'boundary',
    afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: index + 1 },
    beforeCursor: { activeIndex: index, selStart: activeSel.start, selEnd: activeSel.end, virtualEmptyIndex: null },
  };
}

export function txActiveChange(
  doc: ParsedDoc,
  index: number,
  activeSel: ActiveSelection,
  pendingSoftNlIndex: number | null,
  fenceDraft: FenceDraftState | null,
  nextRaw: string,
  s: number,
  e: number,
  undoKind?: 'typing' | 'boundary',
): EditorTxResult {
  const block = doc.blocks[index];
  if (!block) return {};
  const prevSel = { start: activeSel.start, end: activeSel.end };
  if (block.kind === 'paragraph' && !nextRaw.includes('\n') && isOpeningFenceDraftLine(nextRaw)) {
    return {
      nextFenceDraft: { index, raw: nextRaw, baseRaw: block.raw, isVirtual: false },
      nextSel: { start: s, end: e },
    };
  }
  const clearDraft = fenceDraft && !fenceDraft.isVirtual && fenceDraft.index === index ? null : undefined;

  if (pendingSoftNlIndex === index) {
    const stillPendingTrailingNl = nextRaw === `${block.raw}\n`;
    const editedAbovePendingNl =
      nextRaw.length > 1 && nextRaw.endsWith('\n') && !nextRaw.endsWith('\n\n') && e <= nextRaw.length - 1;
    if (editedAbovePendingNl && !stillPendingTrailingNl) {
      const cleanRaw = nextRaw.slice(0, -1);
      const nextDocClean = replaceBlockRaw(
        index === doc.blocks.length - 1 && doc.tail === '\n' ? { blocks: doc.blocks, tail: '\n' } : doc,
        index,
        cleanRaw,
      );
      return {
        nextFenceDraft: clearDraft,
        nextCursor: blockCursor(index, cleanRaw),
        nextSel: { start: s, end: e },
        nextValue: serializeMarkdownDocument(nextDocClean),
        undoKind: undoKind ?? 'typing',
        afterCursor: { activeIndex: index, selStart: s, selEnd: e, virtualEmptyIndex: null },
        beforeCursor: { activeIndex: index, selStart: prevSel.start, selEnd: prevSel.end, virtualEmptyIndex: null },
      };
    }
    if (!stillPendingTrailingNl && index === doc.blocks.length - 1 && doc.tail === '\n' && nextRaw.length > 0) {
      const nextDocClean = replaceBlockRaw({ blocks: doc.blocks, tail: '' }, index, nextRaw);
      return {
        nextFenceDraft: clearDraft,
        nextPendingSoftNl: null,
        nextCursor: blockCursor(index, nextRaw),
        nextSel: { start: s, end: e },
        nextValue: serializeMarkdownDocument(nextDocClean),
        undoKind: undoKind ?? 'typing',
        afterCursor: { activeIndex: index, selStart: s, selEnd: e, virtualEmptyIndex: null },
        beforeCursor: { activeIndex: index, selStart: prevSel.start, selEnd: prevSel.end, virtualEmptyIndex: null },
      };
    }
  }
  const clearSoftNl = pendingSoftNlIndex === index && nextRaw !== `${block.raw}\n` ? null : undefined;

  if (nextRaw.length === 0) {
    const remaining = removeBlock(doc, index).blocks;
    const isEmptyDoc = remaining.length === 0;
    const safeIdx = Math.max(0, Math.min(index, remaining.length));
    return {
      nextFenceDraft: clearDraft,
      nextPendingSoftNl: clearSoftNl,
      nextCursor: isEmptyDoc ? blockCursor(0, '') : gapCursor(safeIdx, null, '\n\n', false),
      nextSel: { start: 0, end: 0 },
      bumpSyncRev: true,
      nextValue: serializeMarkdownDocument({ blocks: remaining, tail: isEmptyDoc ? '' : doc.tail }),
      undoKind: 'boundary',
      afterCursor: isEmptyDoc
        ? { activeIndex: 0, selStart: 0, selEnd: 0, virtualEmptyIndex: null }
        : { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: safeIdx },
      beforeCursor: { activeIndex: index, selStart: prevSel.start, selEnd: prevSel.end, virtualEmptyIndex: null },
    };
  }

  const parsedNext =
    block.kind === 'code' || block.kind === 'math'
      ? { blocks: [block], tail: '' }
      : parseMarkdownDocument(nextRaw);
  if (parsedNext.blocks.length > 1) {
    const spliced = parsedNext.blocks.map((b, i) => (i === 0 ? { ...b, before: block.before ?? '' } : b));
    const beforeBlocks = doc.blocks.slice(0, index);
    const tailExtras = countExtraBlankLines(parsedNext.tail);
    const afterBlocks = doc.blocks.slice(index + 1).map((b, i) => {
      if (i !== 0) return b;
      const baseBefore = b.before && b.before.length >= 2 ? b.before : '\n\n';
      return { ...b, before: tailExtras > 0 ? `\n\n${'\n'.repeat(countExtraBlankLines(baseBefore) + tailExtras)}` : baseBefore };
    });
    const nextTail = afterBlocks.length === 0 && parsedNext.tail.length > doc.tail.length ? parsedNext.tail : doc.tail;
    const mappedStart = mapGlobalOffsetToBlock(parsedNext.blocks, s);
    const mappedEnd = mapGlobalOffsetToBlock(parsedNext.blocks, e);
    const targetIdx = index + mappedStart.index;
    const targetRaw = spliced[mappedStart.index]!.raw;
    const ns = Math.max(0, Math.min(targetRaw.length, mappedStart.offset));
    const ne = mappedEnd.index === mappedStart.index ? Math.max(ns, Math.min(targetRaw.length, mappedEnd.offset)) : ns;
    return {
      nextFenceDraft: clearDraft,
      nextPendingSoftNl: clearSoftNl,
      nextCursor: blockCursor(targetIdx, targetRaw),
      nextSel: { start: ns, end: ne },
      bumpSyncRev: true,
      nextValue: serializeMarkdownDocument({ blocks: [...beforeBlocks, ...spliced, ...afterBlocks], tail: nextTail }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: targetIdx, selStart: ns, selEnd: ne, virtualEmptyIndex: null },
      beforeCursor: { activeIndex: index, selStart: prevSel.start, selEnd: prevSel.end, virtualEmptyIndex: null },
    };
  }

  return {
    nextFenceDraft: clearDraft,
    nextPendingSoftNl: clearSoftNl,
    nextCursor: blockCursor(index, nextRaw),
    nextSel: { start: s, end: e },
    ...txCommitBlock(doc, index, nextRaw, activeSel, undoKind ?? 'typing', { start: s, end: e }, prevSel),
  };
}

export function txActiveSplitBlock(
  doc: ParsedDoc,
  index: number,
  activeSel: ActiveSelection,
  left: string,
  right: string,
  splitKind: 'paragraph' | 'block' = 'block',
): EditorTxResult {
  const block = doc.blocks[index];
  if (!block) return {};
  const beforeCursor = { activeIndex: index, selStart: activeSel.start, selEnd: activeSel.end, virtualEmptyIndex: null };

  if (splitKind === 'paragraph' && block.kind === 'paragraph') {
    if (left.length > 0 && right.length > 0) {
      if (left.endsWith('\n') || right.startsWith('\n')) {
        const cleanLeft = left.replace(/\n$/, '');
        const cleanRight = right.replace(/^\n/, '');
        return {
          nextCursor: blockCursor(index + 1, cleanRight),
          nextSel: { start: 0, end: 0 },
          nextValue: serializeMarkdownDocument(splitBlock(doc, index, cleanLeft, cleanRight)),
          undoKind: 'boundary',
          afterCursor: { activeIndex: index + 1, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
          beforeCursor,
        };
      }
      const merged = `${left}\n${right}`;
      const pos = left.length + 1;
      return {
        nextCursor: blockCursor(index, merged),
        nextSel: { start: pos, end: pos },
        ...txCommitBlock(doc, index, merged, activeSel, 'boundary', { start: pos, end: pos }, { start: activeSel.start, end: activeSel.end }),
      };
    }
    if (left.length > 0 && right.length === 0) {
      const nextIdx = index + 1;
      const isTailBlock = nextIdx === doc.blocks.length;
      const sep = isTailBlock ? doc.tail : doc.blocks[nextIdx]!.before;
      const existingExtras = sep.length >= 2 ? countExtraBlankLines(sep) : 0;
      if (left.endsWith('\n')) {
        const cleanLeft = left.slice(0, -1);
        const updated = cleanLeft !== block.raw ? replaceBlockRaw(doc, index, cleanLeft) : doc;
        if (isTailBlock) {
          return {
            nextPendingSoftNl: null,
            nextCursor: gapCursor(nextIdx, null, '\n\n', false),
            nextSel: { start: 0, end: 0 },
            nextValue: serializeMarkdownDocument({ blocks: updated.blocks, tail: '\n\n' }),
            undoKind: 'boundary',
            afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx },
            beforeCursor,
          };
        }
        return {
          nextPendingSoftNl: null,
          nextCursor: gapCursor(nextIdx, 0, '\n\n', false),
          nextSel: { start: 0, end: 0 },
          bumpSyncRev: true,
          nextValue: serializeMarkdownDocument({
            blocks: updated.blocks.map((b, i) => (i === nextIdx ? { ...b, before: `\n\n${'\n'.repeat(existingExtras + 1)}` } : b)),
            tail: doc.tail,
          }),
          undoKind: 'boundary',
          afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx },
          beforeCursor,
        };
      }
      if (!isTailBlock && existingExtras > 0) {
        const updated = left !== block.raw ? replaceBlockRaw(doc, index, left) : doc;
        return {
          nextCursor: gapCursor(nextIdx, 0, '\n\n', false),
          nextSel: { start: 0, end: 0 },
          bumpSyncRev: true,
          nextValue: serializeMarkdownDocument({
            blocks: updated.blocks.map((b, i) => (i === nextIdx ? { ...b, before: `\n\n${'\n'.repeat(existingExtras + 1)}` } : b)),
            tail: doc.tail,
          }),
          undoKind: 'boundary',
          afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx },
          beforeCursor,
        };
      }
      if (isTailBlock && sep.length >= 2) {
        return { nextCursor: gapCursor(nextIdx, existingExtras > 0 ? 0 : null, '\n\n', false), nextSel: { start: 0, end: 0 } };
      }
      const nextCaret = left.length + 1;
      const res: EditorTxResult = { nextPendingSoftNl: index, nextSel: { start: nextCaret, end: nextCaret }, bumpSyncRev: true };
      if (isTailBlock && sep.length < 2) {
        const updated = left !== block.raw ? replaceBlockRaw(doc, index, left) : doc;
        res.nextValue = serializeMarkdownDocument({ blocks: updated.blocks, tail: '\n' });
        res.undoKind = 'boundary';
        res.afterCursor = { activeIndex: index, selStart: nextCaret, selEnd: nextCaret, virtualEmptyIndex: null };
        res.beforeCursor = beforeCursor;
      }
      return res;
    }
  }

  if (right.length === 0) {
    const nextIdx = index + 1;
    const isTailBlock = nextIdx === doc.blocks.length;
    const sep = isTailBlock ? doc.tail : doc.blocks[nextIdx]!.before;
    if (!isTailBlock || sep.length >= 2) {
      const safeSep = sep.length >= 2 ? sep : '\n\n';
      const existingExtras = countExtraBlankLines(safeSep);
      const res: EditorTxResult = {
        nextCursor: gapCursor(nextIdx, existingExtras > 0 ? 0 : null, '\n\n', existingExtras === 0),
        nextSel: { start: 0, end: 0 },
      };
      if (left !== block.raw || sep.length < 2) {
        const updated = replaceBlockRaw(doc, index, left);
        res.nextValue = serializeMarkdownDocument({
          blocks: isTailBlock ? updated.blocks : updated.blocks.map((b, i) => (i === nextIdx ? { ...b, before: safeSep } : b)),
          tail: isTailBlock ? safeSep : doc.tail,
        });
        res.undoKind = 'boundary';
        res.afterCursor = { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx };
        res.beforeCursor = beforeCursor;
      }
      return res;
    }
  }

  if (left.length === 0 && right.length > 0) {
    const nextBefore = index === 0 ? `${block.before}\n` : block.before.length >= 2 ? `${block.before}\n` : '\n\n\n';
    const updated = replaceBlockRaw(doc, index, right);
    return {
      nextCursor: blockCursor(index, right),
      nextSel: { start: 0, end: 0 },
      nextValue: serializeMarkdownDocument({ blocks: updated.blocks.map((b, i) => (i === index ? { ...b, before: nextBefore } : b)), tail: doc.tail }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: index, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      beforeCursor,
    };
  }

  const nextIsGap = right.length === 0;
  return {
    nextCursor: nextIsGap ? gapCursor(index + 1, null, '\n\n', true) : blockCursor(index + 1, right),
    nextSel: { start: 0, end: 0 },
    nextValue: serializeMarkdownDocument(splitBlock(doc, index, left, right)),
    undoKind: 'boundary',
    afterCursor: { activeIndex: nextIsGap ? null : index + 1, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIsGap ? index + 1 : null },
    beforeCursor,
  };
}

export function txActiveMergeWithPrev(
  doc: ParsedDoc,
  index: number,
  tail: string,
  revealHighlightSyntax: boolean,
  isWidgetAt: (idx: number) => boolean,
): EditorTxResult {
  const curBlock = doc.blocks[index];
  if (!curBlock) return {};
  const curBefore = curBlock.before;
  if (countBlankLinesFor(curBefore, index) > 0) {
    return {
      nextSel: { start: 0, end: 0 },
      bumpSyncRev: true,
      nextValue: serializeMarkdownDocument({ blocks: doc.blocks.map((b, i) => (i === index ? { ...b, before: curBefore.replace(/\r?\n$/, '') } : b)), tail: doc.tail }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: index, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      beforeCursor: { activeIndex: index, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    };
  }
  if (index === 0 || isWidgetAt(index - 1)) return {};
  const prevBlock = doc.blocks[index - 1]!;
  if (prevBlock.kind === 'code' || prevBlock.kind === 'math') {
    const prevFence = !revealHighlightSyntax ? (inspectActiveCodeFenceBounds(prevBlock.raw) ?? inspectActiveMathFenceBounds(prevBlock.raw)) : null;
    const destPos = prevFence ? prevFence.bodyEnd : prevBlock.raw.length;
    return { nextCursor: blockCursor(index - 1, prevBlock.raw), nextSel: { start: destPos, end: destPos } };
  }
  const prevRaw = prevBlock.raw;
  const merged = prevRaw + tail;
  return {
    nextCursor: blockCursor(index - 1, merged),
    nextSel: { start: prevRaw.length, end: prevRaw.length },
    nextValue: serializeMarkdownDocument({
      blocks: doc.blocks.filter((_, i) => i !== index).map((b, i) => (i === index - 1 ? { ...classifyBlock(merged), raw: merged, before: b.before } : b)),
      tail: doc.tail,
    }),
    undoKind: 'boundary',
    afterCursor: { activeIndex: index - 1, selStart: prevRaw.length, selEnd: prevRaw.length, virtualEmptyIndex: null },
    beforeCursor: { activeIndex: index, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
  };
}

export function txActiveDeleteAtEnd(
  doc: ParsedDoc,
  index: number,
  curRaw: string,
  isWidgetAt: (idx: number) => boolean,
): EditorTxResult {
  const block = doc.blocks[index];
  if (!block || block.kind === 'code' || block.kind === 'math') return { handled: false };
  const nextIdx = index + 1;
  const isTailBlock = nextIdx >= doc.blocks.length;
  const sep = isTailBlock ? doc.tail : doc.blocks[nextIdx]!.before;
  if (countExtraBlankLines(sep) > 0) {
    const nextSep = sep.replace(/\r?\n$/, '');
    return {
      handled: true,
      nextSel: { start: curRaw.length, end: curRaw.length },
      bumpSyncRev: true,
      nextValue: serializeMarkdownDocument({
        blocks: isTailBlock ? doc.blocks : doc.blocks.map((b, i) => (i === nextIdx ? { ...b, before: nextSep } : b)),
        tail: isTailBlock ? nextSep : doc.tail,
      }),
      undoKind: 'boundary',
      afterCursor: { activeIndex: index, selStart: curRaw.length, selEnd: curRaw.length, virtualEmptyIndex: null },
      beforeCursor: { activeIndex: index, selStart: curRaw.length, selEnd: curRaw.length, virtualEmptyIndex: null },
    };
  }
  if (isTailBlock) return { handled: false };
  const nextBlock = doc.blocks[nextIdx]!;
  if (nextBlock.kind === 'code' || nextBlock.kind === 'math' || isWidgetAt(nextIdx)) return { handled: false };
  const merged = curRaw + nextBlock.raw;
  return {
    handled: true,
    nextCursor: blockCursor(index, merged),
    nextSel: { start: curRaw.length, end: curRaw.length },
    nextValue: serializeMarkdownDocument({
      blocks: doc.blocks.filter((_, i) => i !== nextIdx).map((b, i) => (i === index ? { ...classifyBlock(merged), raw: merged, before: b.before } : b)),
      tail: doc.tail,
    }),
    undoKind: 'boundary',
    afterCursor: { activeIndex: index, selStart: curRaw.length, selEnd: curRaw.length, virtualEmptyIndex: null },
    beforeCursor: { activeIndex: index, selStart: curRaw.length, selEnd: curRaw.length, virtualEmptyIndex: null },
  };
}
