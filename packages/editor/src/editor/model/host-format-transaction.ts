/**
 * Pure single-block and multi-block structural host formatting transaction math (0 DOM, 0 React).
 */

import {
  classifyBlock,
  parseMarkdownDocument,
  replaceBlockRaw,
  serializeMarkdownDocument,
  type MarkdownEditState,
} from '@qipao/markdown';
import { mapGlobalOffsetToBlock } from './doc-blocks.ts';
import {
  applyFormatCommandToState,
  findCoveringInlineColorSpan,
  getBlockContentStart,
  rewriteColorSpanOrClear,
  type BearHighlightColor,
  type MarkdownFormatCommand,
} from './format-commands.ts';
import {
  NON_PROSE_KINDS,
  type BlockSelectionPoint,
  type PureCommandResult,
  type RestoreSelSpec,
} from './inline-ast-commands.ts';
import { applyHighlightColorWrap, applyTextColorWrap } from './selection-transactions.ts';

export type HostFormatTxResult =
  | { kind: 'seed'; state: MarkdownEditState }
  | ({ kind: 'apply' } & PureCommandResult);

export function computeHostFormatTransaction(
  fullMarkdown: string,
  orderedSel: { start: BlockSelectionPoint; end: BlockSelectionPoint } | null,
  activeIndex: number | null,
  activeSel: { start: number; end: number },
  cmd: MarkdownFormatCommand,
  highlightColor?: BearHighlightColor | null,
): HostFormatTxResult | null {
  const curDoc = parseMarkdownDocument(fullMarkdown);
  const isBlockToggleCmd =
    cmd === 'h1' || cmd === 'h2' || cmd === 'h3' || cmd === 'quote' || cmd === 'list' || cmd === 'ol' || cmd === 'todo';

  if (orderedSel && orderedSel.start.index !== orderedSel.end.index && isBlockToggleCmd) {
    const listPrefixRe = /^(\s*)([-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s+/;
    const selectedLines = curDoc.blocks
      .slice(orderedSel.start.index, orderedSel.end.index + 1)
      .filter((b) => !NON_PROSE_KINDS.has(b.kind))
      .flatMap((b) => b.raw.split('\n'))
      .filter((l) => l.trim().length > 0);
    const allTodo = selectedLines.length > 0 && selectedLines.every((l) => /^\s*[-*+]\s+\[[ xX]\]\s+/.test(l));
    const allBullet =
      selectedLines.length > 0 &&
      selectedLines.every((l) => /^\s*[-*+]\s+/.test(l) && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(l));
    const allOrdered = selectedLines.length > 0 && selectedLines.every((l) => /^\s*\d+[.)]\s+/.test(l));
    const allQuote = selectedLines.length > 0 && selectedLines.every((l) => /^\s*>\s?/.test(l));
    let olCounter = 1;

    const transformGroupBlock = (raw: string, s: number, e: number): MarkdownEditState => {
      if (cmd !== 'todo' && cmd !== 'list' && cmd !== 'ol' && cmd !== 'quote') {
        return applyFormatCommandToState({ value: raw, selectionStart: s, selectionEnd: e }, cmd, fullMarkdown);
      }
      const nextLines = raw.split('\n').map((line) => {
        if (line.trim().length === 0) return line;
        if (cmd === 'quote') {
          return allQuote
            ? line.replace(/^(\s*)>\s?/, '$1')
            : line.replace(/^(\s*)>\s?/, '$1').replace(/^(\s*)/, '$1> ');
        }
        const stripped = line.replace(listPrefixRe, '$1');
        const indent = stripped.match(/^\s*/)?.[0] ?? '';
        const body = stripped.trimStart();
        if (cmd === 'todo') return allTodo ? stripped : `${indent}- [ ] ${body}`;
        if (cmd === 'list') return allBullet ? stripped : `${indent}- ${body}`;
        return allOrdered ? stripped : `${indent}${olCounter++}. ${body}`;
      });
      const value = nextLines.join('\n');
      const delta = value.length - raw.length;
      return {
        value,
        selectionStart: Math.max(0, Math.min(value.length, s === 0 ? 0 : s + delta)),
        selectionEnd: Math.max(0, Math.min(value.length, e + delta)),
      };
    };

    let changedAny = false;
    let absCursor = 0;
    let absStart = 0;
    let absEnd = 0;
    const nextBlocks = curDoc.blocks.map((block, idx) => {
      absCursor += block.before.length;
      const blockStart = absCursor;
      if (idx < orderedSel.start.index || idx > orderedSel.end.index) {
        absCursor += block.raw.length;
        return block;
      }
      if (NON_PROSE_KINDS.has(block.kind)) {
        if (idx === orderedSel.start.index) absStart = blockStart + orderedSel.start.offset;
        if (idx === orderedSel.end.index) absEnd = blockStart + orderedSel.end.offset;
        absCursor += block.raw.length;
        return block;
      }
      const s = idx === orderedSel.start.index ? orderedSel.start.offset : 0;
      const e = idx === orderedSel.end.index ? orderedSel.end.offset : block.raw.length;
      const next = transformGroupBlock(block.raw, s, e);
      if (next.value !== block.raw) changedAny = true;
      if (idx === orderedSel.start.index) absStart = blockStart + Math.min(next.selectionStart, next.value.length);
      if (idx === orderedSel.end.index) absEnd = blockStart + Math.min(next.selectionEnd, next.value.length);
      absCursor += next.value.length;
      return { ...classifyBlock(next.value), raw: next.value, before: block.before };
    });
    if (!changedAny) return null;
    const nextValue = serializeMarkdownDocument({ blocks: nextBlocks, tail: curDoc.tail });
    const reparsed = parseMarkdownDocument(nextValue);
    const mappedStart = mapGlobalOffsetToBlock(reparsed.blocks, absStart);
    const mappedEnd = mapGlobalOffsetToBlock(reparsed.blocks, absEnd);
    return {
      kind: 'apply',
      nextValue,
      activeBlock: null,
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      pendingRestoreSel: {
        anchorBlock: mappedStart.index,
        anchorOffset: mappedStart.offset,
        focusBlock: mappedEnd.index,
        focusOffset: mappedEnd.offset,
        expectedValue: nextValue,
      },
    };
  }

  const targetIdx =
    orderedSel && curDoc.blocks[orderedSel.start.index]
      ? orderedSel.start.index
      : activeIndex !== null && curDoc.blocks[activeIndex]
        ? activeIndex
        : null;

  if (targetIdx !== null && curDoc.blocks[targetIdx]) {
    const target = curDoc.blocks[targetIdx]!;
    let curTargetStart = 0;
    for (let i = 0; i < targetIdx; i += 1) {
      curTargetStart += curDoc.blocks[i]!.before.length + curDoc.blocks[i]!.raw.length;
    }
    curTargetStart += target.before.length;
    const liveMatchesTarget =
      orderedSel && orderedSel.start.index === targetIdx && orderedSel.end.index === targetIdx;
    const s = liveMatchesTarget
      ? Math.max(0, Math.min(orderedSel.start.offset, target.raw.length))
      : Math.max(0, Math.min(activeSel.start, target.raw.length));
    const e = liveMatchesTarget
      ? Math.max(s, Math.min(orderedSel.end.offset, target.raw.length))
      : Math.max(s, Math.min(activeSel.end, target.raw.length));
    let next: MarkdownEditState;
    if (cmd === 'textColor' || cmd === 'highlight') {
      const span =
        s === e
          ? findCoveringInlineColorSpan(target.raw, getBlockContentStart(target), s, cmd)
          : null;
      if (span) {
        next = rewriteColorSpanOrClear(target.raw, span, cmd, highlightColor ?? null, s);
      } else if (highlightColor === null || (cmd === 'textColor' && highlightColor === undefined)) {
        return null;
      } else if (cmd === 'highlight' && highlightColor) {
        next = applyHighlightColorWrap({ value: target.raw, selectionStart: s, selectionEnd: e }, highlightColor);
      } else if (cmd === 'textColor' && highlightColor) {
        next = applyTextColorWrap({ value: target.raw, selectionStart: s, selectionEnd: e }, highlightColor);
      } else {
        next = applyFormatCommandToState({ value: target.raw, selectionStart: s, selectionEnd: e }, cmd, fullMarkdown);
      }
    } else {
      next = applyFormatCommandToState({ value: target.raw, selectionStart: s, selectionEnd: e }, cmd, fullMarkdown);
    }

    const parsedNext = parseMarkdownDocument(next.value);
    let nextValue: string;
    let absStart = curTargetStart + next.selectionStart;
    let absEnd = curTargetStart + next.selectionEnd;
    if (parsedNext.blocks.length > 1) {
      const leadTrim = parsedNext.blocks[0]!.before.length;
      absStart = curTargetStart + Math.max(0, next.selectionStart - leadTrim);
      absEnd = curTargetStart + Math.max(0, next.selectionEnd - leadTrim);
      const spliced = parsedNext.blocks.map((b, i) => (i === 0 ? { ...b, before: target.before } : b));
      const beforeBlocks = curDoc.blocks.slice(0, targetIdx);
      const afterBlocks = curDoc.blocks.slice(targetIdx + 1).map((b, i) =>
        i === 0 && !b.before ? { ...b, before: '\n\n' } : b,
      );
      nextValue = serializeMarkdownDocument({
        blocks: [...beforeBlocks, ...spliced, ...afterBlocks],
        tail: curDoc.tail,
      });
    } else {
      nextValue = serializeMarkdownDocument(replaceBlockRaw(curDoc, targetIdx, next.value));
    }
    const reparsed = parseMarkdownDocument(nextValue);
    const mappedStart = mapGlobalOffsetToBlock(reparsed.blocks, absStart);
    const mappedEnd = mapGlobalOffsetToBlock(reparsed.blocks, absEnd);
    const restore: RestoreSelSpec = {
      anchorBlock: mappedStart.index,
      anchorOffset: mappedStart.offset,
      focusBlock: mappedEnd.index,
      focusOffset: mappedEnd.offset,
      expectedValue: nextValue,
    };
    if (mappedStart.index === mappedEnd.index) {
      const destRaw = reparsed.blocks[mappedStart.index]?.raw ?? '';
      return {
        kind: 'apply',
        nextValue,
        activeBlock: { index: mappedStart.index, raw: destRaw },
        activeSel: { start: mappedStart.offset, end: mappedEnd.offset },
        afterCursor: {
          activeIndex: mappedStart.index,
          selStart: mappedStart.offset,
          selEnd: mappedEnd.offset,
          virtualEmptyIndex: null,
        },
        pendingRestoreSel: restore,
        bumpSyncRev: true,
      };
    }
    return {
      kind: 'apply',
      nextValue,
      activeBlock: null,
      afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      pendingRestoreSel: restore,
    };
  }

  const seed =
    cmd === 'highlight' && highlightColor
      ? applyHighlightColorWrap({ value: '', selectionStart: 0, selectionEnd: 0 }, highlightColor)
      : cmd === 'textColor' && highlightColor
        ? applyTextColorWrap({ value: '', selectionStart: 0, selectionEnd: 0 }, highlightColor)
        : applyFormatCommandToState({ value: '', selectionStart: 0, selectionEnd: 0 }, cmd, fullMarkdown);
  if (!seed.value) return null;
  return { kind: 'seed', state: seed };
}
