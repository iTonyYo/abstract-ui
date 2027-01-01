import { describe, expect, test } from 'bun:test';
import { StrictMode, createElement } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { parseMarkdownDocument } from '@qipao/markdown';
import {
  alignActiveBlockIndex,
  alignFenceDraft,
  blockCursor,
  gapCursor,
  IDLE_CURSOR,
  toUndoCursor,
  txClearPendingSoftNl,
  txPersistPendingVirtualBlank,
  txSealFenceDraft,
} from '../src/editor/model/cursor-types.ts';
import {
  txBuildImageInsert,
  txCommitBlock,
  txDeleteBlock,
  txEmptyDocChange,
  txFenceInputRule,
  txOpenLineAbove,
  txOpenLineBelow,
} from '../src/editor/model/block-transactions.ts';
import { useEditorSession } from '../src/editor/model/session-store.ts';
import { txCommitVirtualBlock, txGapDeleteAtEnd, txGapMergeWithPrev, txGapSplitBlock } from '../src/editor/model/gap-transactions.ts';
import { txActiveChange, txActiveDeleteAtEnd, txActiveMergeWithPrev, txActiveSplitBlock } from '../src/editor/model/active-edit-transactions.ts';
import {
  applyAstInlineFormatToBlock,
  computeInlineFormatTransaction,
  inspectBlockSliceFormats,
  inspectSelectionFormats,
} from '../src/editor/model/inline-ast-commands.ts';
import {
  applyColorCommandToSourceState,
  applyHighlightColorWrap,
  applyTextColorWrap,
  computeDeleteSelectionTransaction,
  computeInsertSnippetTransaction,
  computeTextDragTransaction,
} from '../src/editor/model/selection-transactions.ts';
import {
  BEAR_HIGHLIGHT_SWATCHES,
  BEAR_TEXT_COLOR_SWATCHES,
  rewriteMarkSpanColor,
} from '../src/editor/model/format-commands.ts';
import { balanceInlineMarkdownSlice, extractBlockCutSlice } from '../src/editor/model/clipboard-markdown.ts';
import { computeHostFormatTransaction } from '../src/editor/model/host-format-transaction.ts';
import { computeBlockOffsets, computeUtf16Splice, mergeThreeWayText } from '../src/editor/model/doc-blocks.ts';

describe('@qipao/editor pure model layer unit tests', () => {
  test('EditorCursorMode discriminated union aligns across remote insertions and maps undo cursors cleanly', () => {
    const blocks = parseMarkdownDocument('顶部远端插入\n\n目标段落\n\n尾部').blocks;
    expect(alignActiveBlockIndex(blocks, IDLE_CURSOR)).toBeNull();
    expect(alignActiveBlockIndex(blocks, gapCursor(1, 0))).toBeNull();
    expect(alignActiveBlockIndex(blocks, blockCursor(0, '目标段落'))).toBe(1);
    expect(alignActiveBlockIndex(blocks, blockCursor(99, '不存在'))).toBe(2);

    expect(toUndoCursor(IDLE_CURSOR, { start: 3, end: 5 })).toEqual({
      activeIndex: null,
      selStart: 0,
      selEnd: 0,
      virtualEmptyIndex: null,
    });
    expect(toUndoCursor(gapCursor(2, 1), { start: 3, end: 5 })).toEqual({
      activeIndex: null,
      selStart: 0,
      selEnd: 0,
      virtualEmptyIndex: 2,
    });
    expect(toUndoCursor(blockCursor(1, 'abc'), { start: 1, end: 3 })).toEqual({
      activeIndex: 1,
      selStart: 1,
      selEnd: 3,
      virtualEmptyIndex: null,
    });
  });

  test('UTF-16 splice delta respects surrogate pair boundaries (emoji safe)', () => {
    expect(computeUtf16Splice('hello', 'hello')).toBeUndefined();
    const s = computeUtf16Splice('a😀b', 'a🎉b');
    expect(s).toEqual({ utf16Index: 1, utf16DeleteCount: 2, insertText: '🎉' });
  });

  test('flush transitions seal unclosed fence drafts, strip trailing soft newlines, and persist pending blanks', () => {
    const sealed = txSealFenceDraft('正文\n\n下段', { index: 1, raw: '```ts', isVirtual: true });
    expect(sealed?.nextFenceDraft).toBeNull();
    expect(sealed?.nextValue).toBe('正文\n\n```ts\n\n```\n\n下段');

    const cleared = txClearPendingSoftNl('首段\n', 0);
    expect(cleared?.nextPendingSoftNl).toBeNull();
    expect(cleared?.nextValue).toBe('首段');

    const persisted = txPersistPendingVirtualBlank('上段\n\n下段', gapCursor(1, null, '\n\n', true));
    expect(persisted?.nextValue).toBe('上段\n\n\n下段');
    expect(persisted?.nextCursor).toEqual(gapCursor(1, null, '\n\n', false));
  });

  test('gap transactions handle fence draft hold, soft join, monotonic Enter, Backspace, and Delete', () => {
    const doc = parseMarkdownDocument('上段\n\n下段');
    const draftRes = txCommitVirtualBlock(doc, gapCursor(1, null), null, 1, '```py', 5, 5, 'typing');
    expect(draftRes.nextFenceDraft).toEqual({ index: 1, raw: '```py', isVirtual: true });
    expect(draftRes.nextValue).toBeUndefined();

    const softDoc = parseMarkdownDocument('第一行\n');
    const joined = txCommitVirtualBlock(softDoc, gapCursor(1, null, '\n', false), null, 1, '第二行', 3, 3, 'typing');
    expect(joined.nextValue).toBe('第一行\n第二行');
    expect(joined.nextCursor).toEqual(blockCursor(0, '第一行\n第二行'));

    const splitMonotonic = txGapSplitBlock(doc, gapCursor(1, null, '\n', false), null, 1, '', '');
    expect(splitMonotonic.nextValue).toBe('上段\n\n\n\n下段');
    expect(splitMonotonic.nextCursor).toEqual(gapCursor(1, 1, '\n\n', false));

    const multiBlank = parseMarkdownDocument('上段\n\n\n\n下段');
    const merged = txGapMergeWithPrev(multiBlank, gapCursor(1, 0), 1);
    expect(merged.nextValue).toBe('上段\n\n\n下段');
    expect(merged.nextCursor).toEqual(blockCursor(0, '上段'));

    const deleted = txGapDeleteAtEnd(doc, gapCursor(1, null), 1, false, () => false);
    expect(deleted.handled).toBe(false);

    const delBlank = txGapDeleteAtEnd(parseMarkdownDocument('上段\n\n\n下段'), gapCursor(1, 0), 1, false, () => false);
    expect(delBlank.handled).toBe(true);
    expect(delBlank.nextValue).toBe('上段\n\n下段');
    expect(delBlank.nextCursor).toEqual(blockCursor(1, '下段'));

    // Splitting inside a gap with text on both sides preserves `right` as the next block
    const splitBoth = txGapSplitBlock(doc, gapCursor(1, null), null, 1, '左边', '右边');
    expect(splitBoth.nextValue).toBe('上段\n\n左边\n\n右边\n\n下段');
    expect(splitBoth.nextCursor).toEqual(blockCursor(2, '右边'));
    expect(splitBoth.afterCursor).toEqual({
      activeIndex: 2,
      selStart: 0,
      selEnd: 0,
      virtualEmptyIndex: null,
    });

    // Soft-joining into previous paragraph keeps next gap within EOF bounds
    const softSplit = txGapSplitBlock(softDoc, gapCursor(1, null, '\n', false), null, 1, '第二行', '');
    expect(softSplit.nextValue).toBe('第一行\n第二行');
    expect(softSplit.nextCursor).toEqual(gapCursor(1, null, '\n\n', true));
    expect(softSplit.afterCursor).toEqual({
      activeIndex: null,
      selStart: 0,
      selEnd: 0,
      virtualEmptyIndex: 1,
    });

    // Multi-block left commit advances next gap past all inserted blocks
    const multiLeft = txGapSplitBlock(doc, gapCursor(1, null), null, 1, '甲\n\n乙', '');
    expect(multiLeft.nextValue).toBe('上段\n\n甲\n\n乙\n\n下段');
    expect(multiLeft.nextCursor).toEqual(gapCursor(3, null, '\n\n', true));
    expect(multiLeft.afterCursor).toEqual({
      activeIndex: null,
      selStart: 0,
      selEnd: 0,
      virtualEmptyIndex: 3,
    });
  });

  test('block-transactions covers commit, fence rule, open line above/below, empty doc, delete, and image insert', () => {
    const doc = parseMarkdownDocument('第一段\n\n第二段');
    const committed = txCommitBlock(doc, 0, '改写', { start: 0, end: 2 }, 'boundary', { start: 2, end: 2 }, { start: 0, end: 2 });
    expect(committed.nextValue).toBe('改写\n\n第二段');
    expect(committed.afterCursor).toEqual({ activeIndex: 0, selStart: 2, selEnd: 2, virtualEmptyIndex: null });
    expect(committed.beforeCursor).toEqual({ activeIndex: 0, selStart: 0, selEnd: 2, virtualEmptyIndex: null });

    const fence = txFenceInputRule('上\n\n下', { start: 0, end: 0 }, 1, true, {
      handled: true,
      beforeRaw: '',
      fenceRaw: '```ts\n\n```',
      afterRaw: '',
      caretInFence: 6,
    });
    expect(fence.nextValue).toBe('上\n\n```ts\n\n```\n\n下');
    expect(fence.nextCursor).toEqual(blockCursor(1, '```ts\n\n```'));

    const above = txOpenLineAbove(parseMarkdownDocument('```ts\nconst x = 1'), { start: 5, end: 5 }, 0);
    expect(above.nextValue).toBe('```ts\nconst x = 1\n```');
    expect(above.nextCursor).toEqual(gapCursor(0, null, '\n\n', false));

    const below = txOpenLineBelow(doc, { start: 3, end: 3 }, 0);
    expect(below.nextCursor).toEqual(gapCursor(1, null, '\n\n', true));

    const draft = txEmptyDocChange(null, '```py', 5, 5);
    expect(draft.nextFenceDraft).toEqual({ index: 0, raw: '```py', isVirtual: false });

    const deleted = txDeleteBlock(doc, 0, true);
    expect(deleted.nextValue).toBe('第二段');
    expect(deleted.nextCursor).toEqual(IDLE_CURSOR);

    const img = txBuildImageInsert('甲\n\n乙', 'live', ['![图](/a.png)'], { start: 0, end: 0 }, { insertAtBlockIndex: 1 });
    expect(img.nextValue).toBe('甲\n\n![图](/a.png)\n\n乙');
  });

  test('useEditorSession anchors undo across CRDT edits, flushes in order, clears drafts on readOnly, and survives deferred value props under StrictMode', () => {
    try {
      const emitted: string[] = [];
      const wrapper = ({ children }: { children: React.ReactNode }) => createElement(StrictMode, null, children);
      const { result, rerender } = renderHook(
        (p: { value: string; readOnly: boolean }) =>
          useEditorSession({
            value: p.value,
            mode: 'live',
            readOnly: p.readOnly,
            onChange: (next) => {
              emitted.push(next);
            },
          }),
        { initialProps: { value: '首段\n\n尾段', readOnly: false }, wrapper },
      );

      // Remote CRDT insertion above active block aligns cursor and preserves stable IDs
      act(() => {
        result.current.focusMode(blockCursor(0, '首段'), { start: 2, end: 2 });
      });
      const idFirst = result.current.stableBlockIds[0];
      rerender({ value: '远端新段\n\n首段\n\n尾段', readOnly: false });
      expect(result.current.activeIndex).toBe(1);
      expect(result.current.stableBlockIds[1]).toBe(idFirst);

      // Deferred host value prop: cursor update must not clobber synchronously emitted runtimeRef.value
      act(() => {
        result.current.emitLocalChange('远端新段\n\n首段A\n\n尾段', 'typing', {
          activeIndex: 1,
          selStart: 3,
          selEnd: 3,
          virtualEmptyIndex: null,
        });
      });
      act(() => {
        result.current.focusMode(gapCursor(2, null, '\n\n', false));
      });
      expect(result.current.getLatestValue()).toBe('远端新段\n\n首段A\n\n尾段');

      // Undo restores CRDT-anchored baseline instead of stale initial value
      act(() => {
        expect(result.current.undo()).toBe(true);
      });
      expect(emitted[emitted.length - 1]).toBe('远端新段\n\n首段\n\n尾段');

      // Flush ordering: seals fenceDraft, strips trailing softNl, persists virtual blank
      rerender({ value: '首段\n', readOnly: false });
      act(() => {
        result.current.applyTransaction({
          nextPendingSoftNl: 0,
          nextFenceDraft: { index: 1, raw: '```ts', isVirtual: true },
          nextCursor: gapCursor(1, null, '\n\n', true),
        });
      });
      act(() => {
        result.current.flush();
      });
      expect(result.current.getLatestValue()).toBe('首段\n\n```ts\n\n```');
      expect(result.current.fenceDraft).toBeNull();
      expect(result.current.pendingSoftNlIndex).toBeNull();

      // Toggling readOnly clears fenceDraft and pendingSoftNl so stale drafts never resurrect
      act(() => {
        result.current.applyTransaction({
          nextFenceDraft: { index: 0, raw: '```py', isVirtual: false },
          nextPendingSoftNl: 0,
        });
      });
      rerender({ value: '首段\n\n```ts\n\n```', readOnly: true });
      expect(result.current.fenceDraft).toBeNull();
      expect(result.current.pendingSoftNlIndex).toBeNull();
      rerender({ value: '首段\n\n```ts\n\n```', readOnly: false });
      expect(result.current.fenceDraft).toBeNull();
      expect(result.current.pendingSoftNlIndex).toBeNull();
    } finally {
      cleanup();
    }
  });

  test('active block transactions handle soft-break, empty delete, split, merge, and forward delete', () => {
    const doc = parseMarkdownDocument('段落一\n\n段落二');
    const toEmpty = txActiveChange(doc, 0, { start: 3, end: 3 }, null, null, '', 0, 0, 'boundary');
    expect(toEmpty.nextValue).toBe('段落二');
    expect(toEmpty.nextCursor).toEqual(gapCursor(0, null, '\n\n', false));

    const soft = txActiveSplitBlock(doc, 0, { start: 3, end: 3 }, '段落一', '', 'paragraph');
    expect(soft.nextPendingSoftNl).toBe(0);

    const merge = txActiveMergeWithPrev(doc, 1, '段落二', false, () => false);
    expect(merge.nextValue).toBe('段落一段落二');
    expect(merge.nextSel).toEqual({ start: 3, end: 3 });

    const fwd = txActiveDeleteAtEnd(doc, 0, '段落一', () => false);
    expect(fwd.handled).toBe(true);
    expect(fwd.nextValue).toBe('段落一段落二');

    const guarded = txActiveMergeWithPrev(parseMarkdownDocument('![a](/a.png)\n\n正文'), 1, '正文', false, (i) => i === 0);
    expect(guarded.nextValue).toBeUndefined();
  });

  test('inline AST format commands avoid double markers, toggle highlight colors, and handle multi-block selections', () => {
    const blk = { kind: 'paragraph', raw: '**气泡**文床测试' };
    const wrapped = applyAstInlineFormatToBlock(blk, 0, blk.raw.length, 'bold', 'wrap');
    expect(wrapped.value).toBe('**气泡文床测试**');

    const green = applyAstInlineFormatToBlock(
      { kind: 'paragraph', raw: '==黄字==' },
      0,
      8,
      'highlight',
      'wrap',
      'green',
    );
    expect(green.value).toBe('==🟢黄字==');

    const slice = inspectBlockSliceFormats({ kind: 'paragraph', raw: '==🟢重点==' }, 0, 9);
    expect(slice.formats.highlight).toBe(true);
    expect(slice.highlightColor).toBe('green');

    const multiDoc = parseMarkdownDocument('第一段\n\n第二段');
    const selFmt = inspectSelectionFormats(multiDoc.blocks, { index: 0, offset: 0 }, { index: 1, offset: 3 });
    expect(selFmt.formats.bold).toBe(false);
    const applied = computeInlineFormatTransaction(
      multiDoc,
      { index: 0, offset: 0 },
      { index: 1, offset: 3 },
      false,
      'bold',
    );
    expect(applied?.nextValue).toBe('**第一段**\n\n**第二段**');
  });

  test('selection deletion, host format toggles, snippet insert, and text drag move/copy work purely', () => {
    const doc = parseMarkdownDocument('甲乙丙\n\n丁戊己');
    const del = computeDeleteSelectionTransaction(
      doc,
      { kind: 'block', index: 0, offset: 1 },
      { kind: 'block', index: 1, offset: 2 },
    );
    expect(del.nextValue).toBe('甲己');

    const host = computeHostFormatTransaction(
      '第一项\n\n第二项',
      { start: { index: 0, offset: 0 }, end: { index: 1, offset: 3 } },
      null,
      { start: 0, end: 0 },
      'todo',
    );
    expect(host?.kind).toBe('apply');
    if (host?.kind === 'apply') {
      expect(host.nextValue).toBe('- [ ] 第一项\n\n- [ ] 第二项');
    }

    const snippet = computeInsertSnippetTransaction('上\n\n下', 'live', '中', 'block', { start: 0, end: 0 }, 0, { start: 1, end: 1 });
    expect(snippet.nextValue).toBe('上\n\n中\n\n下');

    const md = '甲乙丙\n\n丁戊己';
    const offsets = computeBlockOffsets(parseMarkdownDocument(md).blocks);
    const moved = computeTextDragTransaction(
      md,
      { startBlock: 0, startOffset: 0, endBlock: 0, endOffset: 3, globalStart: 0, globalEnd: 3, rawMarkdown: '甲乙丙', plainText: '甲乙丙', isFullBlocks: true },
      { kind: 'block', insertAt: 2 },
      offsets,
      false,
    );
    expect(moved?.nextValue).toBe('丁戊己\n\n甲乙丙');

    const copied = computeTextDragTransaction(
      md,
      { startBlock: 0, startOffset: 1, endBlock: 0, endOffset: 2, globalStart: 1, globalEnd: 2, rawMarkdown: '乙', plainText: '乙', isFullBlocks: false },
      { kind: 'inline', blockIndex: 1, offset: 1 },
      offsets,
      true,
    );
    expect(copied?.nextValue).toBe('甲乙丙\n\n丁乙戊己');
  });

  test('10-item text color and highlight background palettes handle AST wrap, switch, clear, nesting, multi-block, rewrite, and clipboard slice/cut', () => {
    expect(BEAR_TEXT_COLOR_SWATCHES.map((s) => s.color)).toEqual([
      'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red',
    ]);
    expect(BEAR_HIGHLIGHT_SWATCHES.map((s) => s.color)).toEqual([
      'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red',
    ]);

    for (const sw of BEAR_TEXT_COLOR_SWATCHES) {
      const wrapped = applyTextColorWrap({ value: '重点', selectionStart: 0, selectionEnd: 2 }, sw.color);
      expect(wrapped.value).toBe(`[重点]{color=${sw.color}}`);
      const info = inspectBlockSliceFormats({ kind: 'paragraph', raw: wrapped.value }, 1, 3);
      expect(info.formats.textColor).toBe(true);
      expect(info.textColor).toBe(sw.color);
    }

    for (const sw of BEAR_HIGHLIGHT_SWATCHES) {
      const wrapped = applyHighlightColorWrap({ value: '重点', selectionStart: 0, selectionEnd: 2 }, sw.color);
      const info = inspectBlockSliceFormats({ kind: 'paragraph', raw: wrapped.value }, wrapped.selectionStart, wrapped.selectionEnd);
      expect(info.formats.highlight).toBe(true);
      expect(info.highlightColor).toBe(sw.color);
    }

    // Compose highlight + text color on same span, then switch & clear independently
    const fgOnBg = applyAstInlineFormatToBlock({ kind: 'paragraph', raw: '=={orange}重点==' }, 10, 12, 'textColor', 'wrap', 'blue');
    expect(fgOnBg.value).toBe('=={orange}[重点]{color=blue}==');
    const bgOnFg = applyAstInlineFormatToBlock({ kind: 'paragraph', raw: fgOnBg.value }, 11, 13, 'highlight', 'wrap', 'pink');
    expect(bgOnFg.value).toBe('[=={pink}重点==]{color=blue}');
    const fgCleared = applyAstInlineFormatToBlock({ kind: 'paragraph', raw: bgOnFg.value }, 9, 11, 'textColor', 'unwrap');
    expect(fgCleared.value).toBe('=={pink}重点==');

    // Multi-block text color apply / toggle-off
    const doc = parseMarkdownDocument('甲段\n\n乙段');
    const multiApplied = computeInlineFormatTransaction(doc, { index: 0, offset: 0 }, { index: 1, offset: 2 }, false, 'textColor', 'brown');
    expect(multiApplied?.nextValue).toBe('[甲段]{color=brown}\n\n[乙段]{color=brown}');
    const docColored = parseMarkdownDocument(multiApplied!.nextValue);
    expect(inspectSelectionFormats(docColored.blocks, { index: 0, offset: 1 }, { index: 1, offset: 3 }).textColor).toBe('brown');
    const multiCleared = computeInlineFormatTransaction(docColored, { index: 0, offset: 1 }, { index: 1, offset: 3 }, false, 'textColor', null);
    expect(multiCleared?.nextValue).toBe('甲段\n\n乙段');

    // Rewrite mark span color across emoji, {color}, yellow, and clear
    expect(rewriteMarkSpanColor('=={orange}重点==', 0, 14, 'pink')).toBe('=={pink}重点==');
    expect(rewriteMarkSpanColor('=={pink}重点==', 0, 12, 'green')).toBe('==🟢重点==');
    expect(rewriteMarkSpanColor('==🟢重点==', 0, 8, 'yellow')).toBe('==重点==');
    expect(rewriteMarkSpanColor('=={gray}重点==', 0, 12, null)).toBe('重点');

    // Lossless partial copy and zombie-free cut for text color and new highlights
    expect(balanceInlineMarkdownSlice('[hello world]{color=orange}', 1, 6)).toBe('[hello]{color=orange}');
    expect(balanceInlineMarkdownSlice('=={pink}hello world==', 8, 13)).toBe('=={pink}hello==');
    expect(extractBlockCutSlice({ kind: 'paragraph', raw: '前[目标]{color=red}后' }, 2, 4)).toEqual({
      markdown: '[目标]{color=red}',
      deleteStart: 1,
      deleteEnd: 16,
    });
    expect(extractBlockCutSlice({ kind: 'paragraph', raw: '前=={gray}目标==后' }, 9, 11)).toEqual({
      markdown: '=={gray}目标==',
      deleteStart: 1,
      deleteEnd: 13,
    });
  });

  test('color edit regressions: sub-slice preservation, soft-breaks, bracket escaping, mixed flags, source mode, and collapsed host commands', () => {
    const blk = (raw: string) => ({ kind: 'paragraph', raw });
    // Sub-slice textColor split preserves unselected prefix/suffix & handles nested spans
    expect(applyAstInlineFormatToBlock(blk('[hello world]{color=red}'), 7, 12, 'textColor', 'wrap', 'blue').value)
      .toBe('[hello ]{color=red}[world]{color=blue}');
    expect(applyAstInlineFormatToBlock(blk('[hello world]{color=red}'), 3, 5, 'textColor', 'wrap', 'blue').value)
      .toBe('[he]{color=red}[ll]{color=blue}[o world]{color=red}');
    expect(computeInlineFormatTransaction(parseMarkdownDocument('[hello world]{color=red}'), { index: 0, offset: 7 }, { index: 0, offset: 12 }, true, 'textColor', 'red')?.nextValue)
      .toBe('[hello ]{color=red}world');
    expect(computeInlineFormatTransaction(parseMarkdownDocument('[hello world]{color=red}'), { index: 0, offset: 3 }, { index: 0, offset: 5 }, true, 'textColor', null)?.nextValue)
      .toBe('[he]{color=red}ll[o world]{color=red}');
    expect(applyAstInlineFormatToBlock(blk('[a [b]{color=blue} c]{color=red}'), 4, 5, 'textColor', 'wrap', 'green').value)
      .toBe('[a ]{color=red}[b]{color=green}[ c]{color=red}');
    expect(applyAstInlineFormatToBlock(blk('[a [bb]{color=blue} c]{color=red}'), 5, 6, 'textColor', 'wrap', 'green').value)
      .toBe('[a [b]{color=blue}[b]{color=green} c]{color=red}');
    expect(applyAstInlineFormatToBlock(blk('[**hello world**]{color=red}'), 9, 14, 'textColor', 'wrap', 'blue').value)
      .toBe('**hello [world]{color=blue}**');

    // Sub-slice highlight split moves spaces outside marks & avoids unparseable `====`
    expect(applyAstInlineFormatToBlock(blk('=={orange}hello world=='), 16, 21, 'highlight', 'wrap', 'pink').value)
      .toBe('=={orange}hello== =={pink}world==');
    expect(applyAstInlineFormatToBlock(blk('=={orange}hello world=='), 10, 15, 'highlight', 'wrap', 'pink').value)
      .toBe('=={pink}hello== =={orange}world==');
    expect(computeInlineFormatTransaction(parseMarkdownDocument('=={orange}hello world=='), { index: 0, offset: 16 }, { index: 0, offset: 21 }, true, 'highlight', null)?.nextValue)
      .toBe('=={orange}hello== world');
    expect(computeInlineFormatTransaction(parseMarkdownDocument('=={orange}前中后=='), { index: 0, offset: 11 }, { index: 0, offset: 12 }, true, 'highlight', null)?.nextValue)
      .toBe('=={orange}前==中=={orange}后==');
    expect(applyAstInlineFormatToBlock(blk('=={orange}前[重点]{color=blue}后=='), 12, 14, 'highlight', 'wrap', 'pink').value)
      .toBe('=={orange}前==[=={pink}重点==]{color=blue}=={orange}后==');
    expect(applyAstInlineFormatToBlock(blk('=={orange}前[重点]{color=blue}后=='), 12, 14, 'highlight', 'unwrap').value)
      .toBe('=={orange}前==[重点]{color=blue}=={orange}后==');
    expect(applyAstInlineFormatToBlock(blk('=={orange}前中后=='), 11, 12, 'highlight', 'wrap', 'pink').value)
      .toBe('前=={pink}中==后');

    // Soft-break line-by-line wrapping & unbalanced `]` escaping (balanced links/wikilinks untouched)
    expect(applyAstInlineFormatToBlock(blk('a\nb'), 0, 3, 'textColor', 'wrap', 'red').value)
      .toBe('[a]{color=red}\n[b]{color=red}');
    expect(applyAstInlineFormatToBlock(blk('a\nb'), 0, 3, 'highlight', 'wrap', 'orange').value)
      .toBe('=={orange}a==\n=={orange}b==');
    expect(applyAstInlineFormatToBlock(blk('a]b'), 0, 3, 'textColor', 'wrap', 'red').value)
      .toBe('[a\\]b]{color=red}');
    expect(applyAstInlineFormatToBlock(blk('[link](https://a.com)'), 0, 21, 'textColor', 'wrap', 'red').value)
      .toBe('[[link](https://a.com)]{color=red}');
    expect(applyAstInlineFormatToBlock(blk('[[wiki]]'), 0, 8, 'textColor', 'wrap', 'red').value)
      .toBe('[[[wiki]]]{color=red}');

    // Mixed/partial selection detection flags
    const mixedFg = inspectSelectionFormats(parseMarkdownDocument('[a]{color=red}[b]{color=blue}').blocks, { index: 0, offset: 0 }, { index: 0, offset: 29 });
    expect(mixedFg.formats.textColor).toBe(true);
    expect(mixedFg.textColor).toBeNull();
    expect(mixedFg.hasAnyTextColor).toBe(true);
    const partialBg = inspectSelectionFormats(parseMarkdownDocument('=={orange}a== b').blocks, { index: 0, offset: 0 }, { index: 0, offset: 15 });
    expect(partialBg.formats.highlight).toBe(false);
    expect(partialBg.highlightColor).toBeNull();
    expect(partialBg.hasAnyHighlight).toBe(true);

    // Source mode explicit color/clear never double-wraps or leaves orphan `{color}`
    expect(applyColorCommandToSourceState({ value: '=={orange}hi==', selectionStart: 0, selectionEnd: 14 }, 'highlight', null).value).toBe('hi');
    expect(applyColorCommandToSourceState({ value: '[hi]{color=red}', selectionStart: 0, selectionEnd: 15 }, 'textColor', null).value).toBe('hi');
    expect(applyColorCommandToSourceState({ value: '[hi]{color=red}', selectionStart: 0, selectionEnd: 15 }, 'textColor', 'blue').value).toBe('[hi]{color=blue}');
    expect(applyColorCommandToSourceState({ value: '=={orange}hi==', selectionStart: 0, selectionEnd: 14 }, 'highlight', 'pink').value).toBe('=={pink}hi==');
    expect(applyColorCommandToSourceState({ value: '[hi]{color=red}', selectionStart: 2, selectionEnd: 2 }, 'textColor', 'orange')).toEqual({
      value: '[hi]{color=orange}', selectionStart: 2, selectionEnd: 2,
    });
    expect(applyColorCommandToSourceState({ value: '=={orange}hi==', selectionStart: 11, selectionEnd: 11 }, 'highlight', null)).toEqual({
      value: 'hi', selectionStart: 1, selectionEnd: 1,
    });
    expect(applyColorCommandToSourceState({ value: '上\n\n\n[hi]{color=red}', selectionStart: 2, selectionEnd: 2 }, 'textColor', null).value)
      .toBe('上\n\n\n[hi]{color=red}');

    // Live-mode collapsed host format commands rewrite/clear covering spans cleanly
    const clearFg = computeHostFormatTransaction('[hello]{color=red}', { start: { index: 0, offset: 2 }, end: { index: 0, offset: 2 } }, 0, { start: 2, end: 2 }, 'textColor', null);
    expect(clearFg?.kind === 'apply' && clearFg.nextValue).toBe('hello');
    const switchFg = computeHostFormatTransaction('[hello]{color=red}', { start: { index: 0, offset: 2 }, end: { index: 0, offset: 2 } }, 0, { start: 2, end: 2 }, 'textColor', 'orange');
    expect(switchFg?.kind === 'apply' && switchFg.nextValue).toBe('[hello]{color=orange}');
    const clearBg = computeHostFormatTransaction('=={orange}hello==', { start: { index: 0, offset: 12 }, end: { index: 0, offset: 12 } }, 0, { start: 12, end: 12 }, 'highlight', null);
    expect(clearBg?.kind === 'apply' && clearBg.nextValue).toBe('hello');
    const toggleBg = computeHostFormatTransaction('=={orange}hello==', { start: { index: 0, offset: 12 }, end: { index: 0, offset: 12 } }, 0, { start: 12, end: 12 }, 'highlight');
    expect(toggleBg?.kind === 'apply' && toggleBg.nextValue).toBe('hello');
    expect(computeHostFormatTransaction('hello', { start: { index: 0, offset: 2 }, end: { index: 0, offset: 2 } }, 0, { start: 2, end: 2 }, 'highlight', null)).toBeNull();
  });

  test('Round 15: deleting block-to-blank preserves trailing extra blanks and CRLF blank trim leaves no stray CR', () => {
    const d1 = parseMarkdownDocument('Hello\n\n\n\nWorld');
    const del1 = computeDeleteSelectionTransaction(
      d1,
      { kind: 'block', index: 0, offset: 2 },
      { kind: 'blank', insertAt: 1, slot: 0 },
    );
    expect(del1?.nextValue).toBe('He\n\n\nWorld');

    const d2 = parseMarkdownDocument('Hello\n\n\n\n');
    const del2 = computeDeleteSelectionTransaction(
      d2,
      { kind: 'block', index: 0, offset: 2 },
      { kind: 'blank', insertAt: 1, slot: 0 },
    );
    expect(del2?.nextValue).toBe('He\n\n\n');
  });

  test('R27: mergeThreeWayText, alignFenceDraft across remote insert, self-drop no-op, and undo/redo preserving remote CRDT edits', () => {
    expect(mergeThreeWayText('a b c', 'X a b c', 'a b c Y')).toBe('X a b c Y');

    const docWithInsert = parseMarkdownDocument('远程前置段落\n\n```mermaid\nA-->B');
    const aligned = alignFenceDraft(docWithInsert.blocks, {
      index: 0,
      raw: '```mermaid\nA-->B',
      baseRaw: '```mermaid\nA-->B',
      isVirtual: false,
    });
    expect(aligned?.index).toBe(1);

    const selfDrop = computeTextDragTransaction(
      '第一段\n\n第二段',
      {
        startBlock: 0,
        endBlock: 0,
        startOffset: 0,
        endOffset: 3,
        globalStart: 0,
        globalEnd: 3,
        rawMarkdown: '第一段',
        plainText: '第一段',
        isFullBlocks: true,
      },
      { kind: 'block', insertAt: 0 },
      [0, 5],
      false,
    );
    expect(selfDrop).toBeNull();

    // Undo/redo skips/rebases over remote CRDT edits (remoteAnchor)
    try {
      const emitted: string[] = [];
      const { result, rerender } = renderHook(
        (p: { value: string }) =>
          useEditorSession({
            value: p.value,
            mode: 'live',
            readOnly: false,
            onChange: (next) => {
              emitted.push(next);
            },
          }),
        { initialProps: { value: 'Alpha\n\nBeta' } },
      );

      act(() => {
        result.current.emitLocalChange('Alpha local\n\nBeta', 'typing', {
          activeIndex: 0,
          selStart: 11,
          selEnd: 11,
          virtualEmptyIndex: null,
        });
      });
      // Remote peer inserts a prefix block
      rerender({ value: 'RemoteTop\n\nAlpha local\n\nBeta' });
      act(() => {
        expect(result.current.undo()).toBe(true);
      });
      // Undoing local edit must preserve the remote prefix block
      expect(emitted.at(-1) ?? '').toContain('RemoteTop');
      expect(emitted.at(-1) ?? '').toContain('Alpha');
      expect(emitted.at(-1) ?? '').not.toContain('Alpha local');
    } finally {
      cleanup();
    }
  });

  test('R28: undo at remoteAnchor index 1 returns false without reverting remote edit, and redo skips remoteAnchor', () => {
    try {
      const emitted: string[] = [];
      const { result, rerender } = renderHook(
        (p: { value: string }) =>
          useEditorSession({
            value: p.value,
            mode: 'live',
            readOnly: false,
            onChange: (next) => {
              emitted.push(next);
            },
          }),
        { initialProps: { value: 'Base' } },
      );

      // Remote update before local edit inserts remoteAnchor at stack index 1
      rerender({ value: 'Base Remote' });
      act(() => {
        result.current.emitLocalChange('Base Remote Local', 'typing', {
          activeIndex: 0,
          selStart: 17,
          selEnd: 17,
          virtualEmptyIndex: null,
        });
      });

      // First undo returns to Base Remote (index 1)
      act(() => {
        expect(result.current.undo()).toBe(true);
      });
      expect(emitted.at(-1)).toBe('Base Remote');

      // Second undo at stack index 1 (remoteAnchor) MUST return false and NOT revert to Base
      const lenBefore = emitted.length;
      act(() => {
        expect(result.current.undo()).toBe(false);
      });
      expect(emitted.length).toBe(lenBefore);

      // Redo returns to Base Remote Local
      act(() => {
        expect(result.current.redo()).toBe(true);
      });
      expect(emitted.at(-1)).toBe('Base Remote Local');
    } finally {
      cleanup();
    }
  });
});
