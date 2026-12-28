/**
 * Pure rendered-selection deletion, snippet insertion, highlight wrapping,
 * and text drag-and-drop markdown transactions (0 DOM, 0 React).
 */

import {
  classifyBlock,
  parseMarkdownDocument,
  replaceBlockRaw,
  serializeMarkdownDocument,
  type MarkdownEditState,
  type ParsedDoc,
} from '@qipao/markdown';
import { countExtraBlankLines, mapGlobalOffsetToBlock } from './doc-blocks.ts';
import { BEAR_HIGHLIGHT_SWATCHES, type BearHighlightColor } from './format-commands.ts';
import type {
  PureCommandResult,
  SelectionEndpoint,
  TextDragPayload,
  TextDropTarget,
} from './inline-ast-commands.ts';

export function applyHighlightColorWrap(
  state: MarkdownEditState,
  highlightColor: BearHighlightColor,
): MarkdownEditState {
  const emoji = BEAR_HIGHLIGHT_SWATCHES.find((sw) => sw.color === highlightColor)?.emoji ?? '';
  const inner = state.value.slice(state.selectionStart, state.selectionEnd);
  const open = `==${emoji}`;
  return {
    value: state.value.slice(0, state.selectionStart) + open + inner + '==' + state.value.slice(state.selectionEnd),
    selectionStart: state.selectionStart + open.length,
    selectionEnd: state.selectionStart + open.length + inner.length,
  };
}

export function computeDeleteSelectionTransaction(
  doc: ParsedDoc,
  ep1: SelectionEndpoint,
  ep2: SelectionEndpoint,
): PureCommandResult {
  const epPos = (ep: SelectionEndpoint): [number, number, number] =>
    ep.kind === 'blank' ? [ep.insertAt, -1, ep.slot] : [ep.index, 0, ep.offset];
  const cmpEp = (a: SelectionEndpoint, b: SelectionEndpoint): number => {
    const pa = epPos(a);
    const pb = epPos(b);
    return pa[0]! - pb[0]! || pa[1]! - pb[1]! || pa[2]! - pb[2]!;
  };
  const [startEp, endEp] = cmpEp(ep1, ep2) <= 0 ? [ep1, ep2] : [ep2, ep1];

  if (startEp.kind === 'blank' || endEp.kind === 'blank') {
    const nextBlocks = doc.blocks.map((b) => ({ ...b }));
    let nextTail = doc.tail;
    const trimLeading = (insertAt: number, count: number) => {
      if (count <= 0) return;
      if (insertAt === nextBlocks.length) nextTail = `\n\n${'\n'.repeat(Math.max(0, countExtraBlankLines(nextTail) - count))}`;
      else if (nextBlocks[insertAt]) {
        nextBlocks[insertAt]!.before = `\n\n${'\n'.repeat(Math.max(0, countExtraBlankLines(nextBlocks[insertAt]!.before) - count))}`;
      }
    };
    const trimTrailing = (insertAt: number, fromSlot: number) => {
      if (insertAt === nextBlocks.length) nextTail = `\n\n${'\n'.repeat(Math.max(0, Math.min(countExtraBlankLines(nextTail), fromSlot)))}`;
      else if (nextBlocks[insertAt]) {
        nextBlocks[insertAt]!.before = `\n\n${'\n'.repeat(Math.max(0, Math.min(countExtraBlankLines(nextBlocks[insertAt]!.before), fromSlot)))}`;
      }
    };
    let finalBlocks = nextBlocks;
    let cursorIdx = 0;
    let cursorOff = 0;
    if (startEp.kind === 'blank' && endEp.kind === 'blank') {
      if (startEp.insertAt === endEp.insertAt) {
        trimLeading(startEp.insertAt, endEp.slot - startEp.slot + 1);
        cursorIdx = Math.max(0, Math.min(startEp.insertAt, nextBlocks.length - 1));
      } else {
        const keepBefore = startEp.insertAt === nextBlocks.length ? nextTail : nextBlocks[startEp.insertAt]!.before;
        const keepExtras = Math.min(countExtraBlankLines(keepBefore), startEp.slot);
        const before = nextBlocks.slice(0, startEp.insertAt);
        const after = nextBlocks.slice(endEp.insertAt).map((b, i) => {
          if (i !== 0) return b;
          const afterExtras = Math.max(0, countExtraBlankLines(b.before) - (endEp.slot + 1));
          return { ...b, before: before.length === 0 ? '' : `\n\n${'\n'.repeat(keepExtras + afterExtras)}` };
        });
        finalBlocks = [...before, ...after];
        cursorIdx = Math.max(0, Math.min(startEp.insertAt, finalBlocks.length - 1));
      }
    } else if (startEp.kind === 'blank' && endEp.kind === 'block') {
      const right = nextBlocks[endEp.index]!.raw.slice(endEp.offset);
      const before = nextBlocks.slice(0, startEp.insertAt);
      const keepExtras = startEp.insertAt < nextBlocks.length ? Math.min(countExtraBlankLines(nextBlocks[startEp.insertAt]!.before), startEp.slot) : 0;
      const after = nextBlocks.slice(endEp.index + 1);
      finalBlocks =
        right.length > 0
          ? [...before, { ...classifyBlock(right), raw: right, before: before.length === 0 ? '' : `\n\n${'\n'.repeat(keepExtras)}` }, ...after]
          : [...before, ...after.map((b, i) => (i === 0 && before.length === 0 ? { ...b, before: '' } : b))];
      cursorIdx = Math.max(0, Math.min(before.length, finalBlocks.length - 1));
    } else if (startEp.kind === 'block' && endEp.kind === 'blank') {
      const left = nextBlocks[startEp.index]!.raw.slice(0, startEp.offset);
      const before = nextBlocks.slice(0, startEp.index);
      trimLeading(endEp.insertAt, endEp.slot + 1);
      trimTrailing(startEp.index + 1, 0);
      const after = nextBlocks.slice(endEp.insertAt);
      finalBlocks =
        left.length > 0
          ? [...before, { ...classifyBlock(left), raw: left, before: nextBlocks[startEp.index]!.before }, ...after.map((b, i) => (i === 0 ? { ...b, before: '\n\n' } : b))]
          : [...before, ...after.map((b, i) => (i === 0 && before.length === 0 ? { ...b, before: '' } : b))];
      cursorIdx = Math.max(0, Math.min(startEp.index, finalBlocks.length - 1));
      cursorOff = left.length;
    }
    const nextValue = serializeMarkdownDocument({ blocks: finalBlocks, tail: finalBlocks.length === 0 ? '' : nextTail });
    const hasBlock = finalBlocks.length > 0 && Boolean(finalBlocks[cursorIdx]);
    const idx = hasBlock ? cursorIdx : 0;
    const off = hasBlock ? cursorOff : 0;
    return {
      nextValue,
      activeBlock: { index: idx, raw: hasBlock ? finalBlocks[cursorIdx]!.raw : '' },
      activeSel: { start: off, end: off },
      afterCursor: { activeIndex: idx, selStart: off, selEnd: off, virtualEmptyIndex: null },
    };
  }

  const left = doc.blocks[startEp.index]!.raw.slice(0, startEp.offset);
  const right = doc.blocks[endEp.index]!.raw.slice(endEp.offset);
  const merged = left + right;
  const beforeBlocks = doc.blocks.slice(0, startEp.index);
  const afterBlocks = doc.blocks.slice(endEp.index + 1);
  const nextBlocks =
    merged.length > 0
      ? [...beforeBlocks, { ...doc.blocks[startEp.index]!, raw: merged }, ...afterBlocks]
      : [...beforeBlocks, ...afterBlocks.map((b, i) => (i === 0 && beforeBlocks.length === 0 ? { ...b, before: '' } : b))];
  const nextValue = serializeMarkdownDocument({ blocks: nextBlocks, tail: nextBlocks.length === 0 ? '' : doc.tail });
  if (merged.length > 0) {
    return {
      nextValue,
      activeBlock: { index: startEp.index, raw: merged },
      activeSel: { start: left.length, end: left.length },
      afterCursor: { activeIndex: startEp.index, selStart: left.length, selEnd: left.length, virtualEmptyIndex: null },
    };
  }
  if (nextBlocks.length > 0) {
    const targetIdx = Math.max(0, Math.min(startEp.index - 1, nextBlocks.length - 1));
    const targetRaw = nextBlocks[targetIdx]!.raw;
    return {
      nextValue,
      activeBlock: { index: targetIdx, raw: targetRaw },
      activeSel: { start: targetRaw.length, end: targetRaw.length },
      afterCursor: { activeIndex: targetIdx, selStart: targetRaw.length, selEnd: targetRaw.length, virtualEmptyIndex: null },
    };
  }
  return {
    nextValue,
    activeBlock: { index: 0, raw: '' },
    activeSel: { start: 0, end: 0 },
    afterCursor: { activeIndex: 0, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
  };
}

export function computeInsertSnippetTransaction(
  curValue: string,
  mode: 'live' | 'source',
  snippet: string,
  kind: 'block' | 'inline',
  sourceSel: { start: number; end: number },
  activeIndex: number | null,
  activeSel: { start: number; end: number },
  atBlockIndex?: number | null,
): PureCommandResult {
  if (mode === 'source') {
    const prefix = kind === 'block' && sourceSel.start > 0 && !curValue.slice(0, sourceSel.start).endsWith('\n') ? '\n\n' : '';
    const suffix = kind === 'block' && sourceSel.end < curValue.length && !curValue.slice(sourceSel.end).startsWith('\n') ? '\n\n' : '';
    const insertion = `${prefix}${snippet}${suffix}`;
    const caret = sourceSel.start + insertion.length;
    return {
      nextValue: curValue.slice(0, sourceSel.start) + insertion + curValue.slice(sourceSel.end),
      activeBlock: null,
      activeSel: { start: caret, end: caret },
      afterCursor: { activeIndex: null, selStart: caret, selEnd: caret, virtualEmptyIndex: null },
    };
  }
  const curDoc = parseMarkdownDocument(curValue);
  if (kind === 'inline' && activeIndex !== null && curDoc.blocks[activeIndex]) {
    const target = curDoc.blocks[activeIndex]!;
    const s = Math.max(0, Math.min(activeSel.start, target.raw.length));
    const e = Math.max(s, Math.min(activeSel.end, target.raw.length));
    const nextRaw = target.raw.slice(0, s) + snippet + target.raw.slice(e);
    const caret = s + snippet.length;
    return {
      nextValue: serializeMarkdownDocument(replaceBlockRaw(curDoc, activeIndex, nextRaw)),
      activeBlock: { index: activeIndex, raw: nextRaw },
      activeSel: { start: caret, end: caret },
      afterCursor: { activeIndex, selStart: caret, selEnd: caret, virtualEmptyIndex: null },
    };
  }
  const targetIdx =
    atBlockIndex !== undefined && atBlockIndex !== null
      ? Math.max(0, Math.min(atBlockIndex, curDoc.blocks.length))
      : activeIndex !== null ? Math.min(activeIndex + 1, curDoc.blocks.length) : curDoc.blocks.length;
  const newBlock = { kind: 'paragraph' as const, raw: snippet, before: targetIdx === 0 ? '' : '\n\n' };
  const beforeBlocks = curDoc.blocks.slice(0, targetIdx);
  const afterBlocks = curDoc.blocks.slice(targetIdx).map((b, i) => (i === 0 ? { ...b, before: '\n\n' } : b));
  return {
    nextValue: serializeMarkdownDocument({ blocks: [...beforeBlocks, newBlock, ...afterBlocks], tail: curDoc.tail }),
    activeBlock: null,
    afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
  };
}

export function computeTextDragTransaction(
  fullMd: string,
  payload: TextDragPayload,
  hint: TextDropTarget,
  blockOffsets: ReadonlyArray<number>,
  isCopy: boolean,
): PureCommandResult | null {
  const curDoc = parseMarkdownDocument(fullMd);
  if (hint.kind === 'block') {
    if (payload.isFullBlocks) {
      const movingBlocks = curDoc.blocks.slice(payload.startBlock, payload.endBlock + 1);
      if (movingBlocks.length === 0) return null;
      const kept = isCopy
        ? curDoc.blocks
        : [...curDoc.blocks.slice(0, payload.startBlock), ...curDoc.blocks.slice(payload.endBlock + 1)];
      const adjInsert =
        !isCopy && hint.insertAt > payload.endBlock ? hint.insertAt - movingBlocks.length : Math.min(hint.insertAt, kept.length);
      const destStart = Math.max(0, Math.min(adjInsert, kept.length));
      const nextBlocks = [...kept.slice(0, destStart), ...movingBlocks, ...kept.slice(destStart)].map((b, i) => ({
        ...b,
        before: i === 0 ? '' : '\n\n',
      }));
      const destEnd = destStart + movingBlocks.length - 1;
      return {
        nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: curDoc.tail }),
        activeBlock: null,
        afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
        pendingRestoreSel: { anchorBlock: destStart, anchorOffset: 0, focusBlock: destEnd, focusOffset: nextBlocks[destEnd]!.raw.length },
        bumpSyncRev: true,
      };
    }
    const baseMd = isCopy ? fullMd : fullMd.slice(0, payload.globalStart) + fullMd.slice(payload.globalEnd);
    const baseDoc = parseMarkdownDocument(baseMd);
    const at = Math.max(0, Math.min(hint.insertAt, baseDoc.blocks.length));
    const newBlock = { ...classifyBlock(payload.rawMarkdown), raw: payload.rawMarkdown, before: at === 0 ? '' : '\n\n' };
    const nextBlocks = [...baseDoc.blocks.slice(0, at), newBlock, ...baseDoc.blocks.slice(at).map((b, i) => (i === 0 ? { ...b, before: '\n\n' } : b))];
    return {
      nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: baseDoc.tail }),
      activeBlock: null,
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      pendingRestoreSel: { anchorBlock: at, anchorOffset: 0, focusBlock: at, focusOffset: newBlock.raw.length },
      bumpSyncRev: true,
    };
  }

  const globalDest = (blockOffsets[hint.blockIndex] ?? 0) + hint.offset;
  if (!isCopy && globalDest >= payload.globalStart && globalDest <= payload.globalEnd) return null;
  const slice = fullMd.slice(payload.globalStart, payload.globalEnd);
  let nextValue: string;
  let caretStart: number;
  if (isCopy) {
    nextValue = fullMd.slice(0, globalDest) + slice + fullMd.slice(globalDest);
    caretStart = globalDest;
  } else if (globalDest < payload.globalStart) {
    nextValue = fullMd.slice(0, globalDest) + slice + fullMd.slice(globalDest, payload.globalStart) + fullMd.slice(payload.globalEnd);
    caretStart = globalDest;
  } else {
    nextValue = fullMd.slice(0, payload.globalStart) + fullMd.slice(payload.globalEnd, globalDest) + slice + fullMd.slice(globalDest);
    caretStart = globalDest - (payload.globalEnd - payload.globalStart);
  }
  const nextDoc = parseMarkdownDocument(nextValue);
  const sp = mapGlobalOffsetToBlock(nextDoc.blocks, caretStart);
  const ep = mapGlobalOffsetToBlock(nextDoc.blocks, caretStart + slice.length);
  return {
    nextValue,
    activeBlock: null,
    afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    pendingRestoreSel: { anchorBlock: sp.index, anchorOffset: sp.offset, focusBlock: ep.index, focusOffset: ep.offset },
    bumpSyncRev: true,
  };
}
