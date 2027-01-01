/**
 * Unified command controller hook binding pure `model/` transactions and `dom/` coordinate
 * resolution onto `EditorSession`, plus the `MarkdownEditorHandle` imperative bridge.
 */

import { useCallback, useEffect } from 'react';
import {
  classifyBlock,
  isSafeLiveUrl,
  parseBearAttachmentLine,
  parseMarkdownDocument,
  serializeMarkdownDocument,
} from '@qipao/markdown';
import { isFencedElementCodeBlock } from '../../elements/element-media-utils.ts';
import type { EditorSession } from '../model/session-store.ts';
import { blockCursor, IDLE_CURSOR } from '../model/cursor-types.ts';
import { txCommitVirtualBlock } from '../model/gap-transactions.ts';
import {
  applyFormatCommandToState,
  type BearHighlightColor,
  type InlineFormatCommand,
  type MarkdownFormatCommand,
} from '../model/format-commands.ts';
import { computeInlineFormatTransaction, isWidgetBlock } from '../model/inline-ast-commands.ts';
import {
  applyColorCommandToSourceState,
  computeDeleteSelectionTransaction,
  computeInsertSnippetTransaction,
} from '../model/selection-transactions.ts';
import { computeHostFormatTransaction } from '../model/host-format-transaction.ts';
import { resolveBlockSelectionPoint, resolveSelectionEndpoint } from '../dom/dom-coordinates.ts';
import { isInsideEmbeddedNonMarkdownControl } from '../dom/clipboard-selection.ts';

export interface EditorHandleBridge {
  insertSnippet: (snippet: string, kind?: 'block' | 'inline', atBlockIndex?: number | null) => void;
  replaceValue: (nextValue: string) => void;
  insertImageFiles: (files: File[]) => Promise<void>;
  applyFormat: (cmd: MarkdownFormatCommand, highlightColor?: BearHighlightColor | null) => void;
  focusBlock: (target: 'start' | 'title' | 'end') => void;
  focusAtPoint?: (clientX: number, clientY: number) => void;
  commitActive: () => void;
  undo: () => boolean;
  redo: () => boolean;
  getTextarea: () => HTMLTextAreaElement | null;
}

export interface UseEditorCommandsOptions {
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  revealHighlightSyntax: boolean;
  onFlush?: () => void;
  handleInsertImageFiles: (files: File[]) => Promise<void>;
  focusHostBlock: (target: 'start' | 'title' | 'end') => void;
  focusAtClientPoint: (clientX: number, clientY: number) => void;
  hostEditorRef?: React.RefObject<EditorHandleBridge | null>;
}

export function useEditorCommands({
  editorRef,
  session,
  revealHighlightSyntax,
  onFlush,
  handleInsertImageFiles,
  focusHostBlock,
  focusAtClientPoint,
  hostEditorRef,
}: UseEditorCommandsOptions) {
  const {
    doc,
    activeIndex,
    mode,
    readOnly,
    sourceTextareaRef,
    getLatestValue,
    getSnapshot,
    emitLocalChange,
    applyTransaction,
    focusMode,
    undo,
    redo,
  } = session;

  const isWidgetAt = useCallback(
    (bi: number): boolean =>
      isWidgetBlock(doc.blocks[bi], revealHighlightSyntax, isFencedElementCodeBlock, isSafeLiveUrl, parseBearAttachmentLine),
    [doc.blocks, revealHighlightSyntax],
  );

  const deleteRenderedSelection = useCallback((): boolean => {
    if (readOnly || mode !== 'live') return false;
    const root = editorRef.current;
    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;
    if (isInsideEmbeddedNonMarkdownControl(null, range)) return false;

    const startEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const endEl =
      range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as HTMLElement)
        : range.endContainer.parentElement;
    const startActive = startEl?.closest('[data-md-block-active-input]');
    if (startActive && startActive === endEl?.closest('[data-md-block-active-input]')) return false;

    const ep1 = resolveSelectionEndpoint(root, doc.blocks, range.startContainer, range.startOffset);
    const ep2 = resolveSelectionEndpoint(root, doc.blocks, range.endContainer, range.endOffset);
    if (!ep1 || !ep2) return false;

    const res = computeDeleteSelectionTransaction(doc, ep1, ep2);
    sel.removeAllRanges();
    applyTransaction({
      nextValue: res.nextValue,
      undoKind: 'boundary',
      nextCursor: res.activeBlock ? blockCursor(res.activeBlock.index, res.activeBlock.raw) : IDLE_CURSOR,
      nextSel: res.activeSel,
      afterCursor: res.afterCursor,
    });
    return true;
  }, [applyTransaction, doc, editorRef, mode, readOnly]);

  const applyInlineFormatToSelection = useCallback(
    (cmd: InlineFormatCommand, highlightColor?: BearHighlightColor | null): boolean => {
      if (readOnly || mode !== 'live') return false;
      const root = editorRef.current;
      const sel = typeof window !== 'undefined' ? window.getSelection() : null;
      if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return false;
      const range = sel.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;
      const p1 = resolveBlockSelectionPoint(root, doc.blocks, range.startContainer, range.startOffset);
      const p2 = resolveBlockSelectionPoint(root, doc.blocks, range.endContainer, range.endOffset);
      if (!p1 || !p2) return false;
      const [start, end] =
        p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset) ? [p1, p2] : [p2, p1];
      const startEl =
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement)
          : range.startContainer.parentElement;
      const isSingleActive =
        start.index === end.index &&
        activeIndex === start.index &&
        Boolean(startEl?.closest('[data-md-block-active-input]'));
      const res = computeInlineFormatTransaction(doc, start, end, isSingleActive, cmd, highlightColor);
      if (!res) return false;
      applyTransaction({
        nextValue: res.nextValue,
        undoKind: 'boundary',
        nextCursor: res.activeBlock ? blockCursor(res.activeBlock.index, res.activeBlock.raw) : IDLE_CURSOR,
        nextSel: res.activeSel,
        nextFenceDraft: null,
        nextPendingSoftNl: null,
        pendingRestoreSel: res.pendingRestoreSel,
        bumpSyncRev: res.bumpSyncRev,
        afterCursor: res.afterCursor,
      });
      return true;
    },
    [activeIndex, applyTransaction, doc, editorRef, mode, readOnly],
  );

  const insertSnippet = useCallback(
    (snippet: string, kind: 'block' | 'inline' = 'block', atBlockIndex?: number | null) => {
      if (readOnly || !snippet) return;
      const curValue = getLatestValue();
      const rt = getSnapshot();
      const ta = sourceTextareaRef.current;
      const sourceSel = { start: ta?.selectionStart ?? curValue.length, end: ta?.selectionEnd ?? curValue.length };
      const res = computeInsertSnippetTransaction(
        curValue, mode, snippet, kind, sourceSel, activeIndex, rt.activeSel, atBlockIndex,
      );
      if (mode === 'source') {
        emitLocalChange(res.nextValue, 'boundary', res.afterCursor);
        if (res.activeSel) {
          const caret = res.activeSel.start;
          window.requestAnimationFrame(() => ta?.setSelectionRange(caret, caret));
        }
        return;
      }
      applyTransaction({
        nextValue: res.nextValue,
        undoKind: 'boundary',
        nextCursor: res.activeBlock ? blockCursor(res.activeBlock.index, res.activeBlock.raw) : IDLE_CURSOR,
        nextSel: res.activeSel,
        nextFenceDraft: null,
        nextPendingSoftNl: null,
        afterCursor: res.afterCursor,
      });
    },
    [activeIndex, applyTransaction, emitLocalChange, getLatestValue, getSnapshot, mode, readOnly, sourceTextareaRef],
  );

  const applyHostFormat = useCallback(
    (cmd: MarkdownFormatCommand, highlightColor?: BearHighlightColor | null) => {
      if (readOnly) return;
      if (mode === 'source') {
        const ta = sourceTextareaRef.current;
        if (!ta) return;
        const next =
          cmd === 'textColor' || (cmd === 'highlight' && highlightColor !== undefined)
            ? applyColorCommandToSourceState(
                { value: ta.value, selectionStart: ta.selectionStart, selectionEnd: ta.selectionEnd },
                cmd,
                highlightColor ?? null,
              )
            : applyFormatCommandToState({ value: ta.value, selectionStart: ta.selectionStart, selectionEnd: ta.selectionEnd }, cmd, ta.value);
        emitLocalChange(next.value, 'boundary', { activeIndex: null, selStart: next.selectionStart, selEnd: next.selectionEnd, virtualEmptyIndex: null });
        window.requestAnimationFrame(() => {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(next.selectionStart, next.selectionEnd);
        });
        return;
      }

      const root = editorRef.current;
      const domSel = typeof window !== 'undefined' ? window.getSelection() : null;
      const domRange =
        root && domSel && domSel.rangeCount > 0
          ? (() => {
              const r = domSel.getRangeAt(0);
              return root.contains(r.startContainer) && root.contains(r.endContainer) ? r : null;
            })()
          : null;
      const p1 = domRange ? resolveBlockSelectionPoint(root, doc.blocks, domRange.startContainer, domRange.startOffset) : null;
      const p2 = domRange ? resolveBlockSelectionPoint(root, doc.blocks, domRange.endContainer, domRange.endOffset) : null;
      const orderedSel =
        p1 && p2
          ? p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset)
            ? { start: p1, end: p2 }
            : { start: p2, end: p1 }
          : null;
      const isInlineCmd =
        cmd === 'bold' || cmd === 'italic' || cmd === 'underline' || cmd === 'strike' || cmd === 'highlight' || cmd === 'textColor';
      if (isInlineCmd && domSel && !domSel.isCollapsed && orderedSel) {
        applyInlineFormatToSelection(cmd, highlightColor);
        return;
      }

      const rt = getSnapshot();
      const res = computeHostFormatTransaction(rt.value, orderedSel, activeIndex, rt.activeSel, cmd, highlightColor);
      if (!res) return;
      if (res.kind === 'seed') {
        const seed = res.state;
        if (rt.cursor.kind === 'gap') {
          applyTransaction(
            txCommitVirtualBlock(doc, rt.cursor, rt.fenceDraft, rt.cursor.insertAt, seed.value, seed.selectionStart, seed.selectionEnd, 'boundary'),
          );
          return;
        }
        const curDoc = parseMarkdownDocument(rt.value);
        const nextIdx = curDoc.blocks.length;
        const nextVal = serializeMarkdownDocument({
          blocks: [...curDoc.blocks, { ...classifyBlock(seed.value), raw: seed.value, before: nextIdx === 0 ? '' : '\n\n' }],
          tail: '',
        });
        const reparsed = parseMarkdownDocument(nextVal);
        applyTransaction({
          nextCursor: blockCursor(nextIdx, reparsed.blocks[nextIdx]?.raw ?? seed.value),
          nextSel: { start: seed.selectionStart, end: seed.selectionEnd },
          bumpSyncRev: true,
          nextValue: nextVal,
          undoKind: 'boundary',
          afterCursor: { activeIndex: nextIdx, selStart: seed.selectionStart, selEnd: seed.selectionEnd, virtualEmptyIndex: null },
        });
        return;
      }
      applyTransaction({
        nextValue: res.nextValue,
        undoKind: 'boundary',
        nextCursor: res.activeBlock ? blockCursor(res.activeBlock.index, res.activeBlock.raw) : IDLE_CURSOR,
        nextSel: res.activeSel,
        nextFenceDraft: null,
        nextPendingSoftNl: null,
        pendingRestoreSel: res.pendingRestoreSel,
        bumpSyncRev: res.bumpSyncRev,
        afterCursor: res.afterCursor,
      });
    },
    [activeIndex, applyInlineFormatToSelection, applyTransaction, doc, editorRef, emitLocalChange, getSnapshot, mode, readOnly, sourceTextareaRef],
  );

  const replaceValue = useCallback(
    (nextValue: string) => {
      if (readOnly) return;
      const curValue = getLatestValue();
      if (curValue === nextValue) return;
      if (mode === 'source') {
        emitLocalChange(nextValue, 'boundary', {
          activeIndex: null,
          selStart: nextValue.length,
          selEnd: nextValue.length,
          virtualEmptyIndex: null,
        });
        return;
      }
      applyTransaction({
        nextValue,
        undoKind: 'boundary',
        nextCursor: IDLE_CURSOR,
        nextSel: { start: 0, end: 0 },
        nextFenceDraft: null,
        nextPendingSoftNl: null,
        bumpSyncRev: true,
        afterCursor: {
          activeIndex: null,
          selStart: 0,
          selEnd: 0,
          virtualEmptyIndex: null,
        },
      });
    },
    [applyTransaction, emitLocalChange, getLatestValue, mode, readOnly],
  );

  useEffect(() => {
    if (!hostEditorRef) return;
    hostEditorRef.current = {
      insertSnippet,
      replaceValue,
      insertImageFiles: (files) => handleInsertImageFiles(files),
      applyFormat: applyHostFormat,
      focusBlock: focusHostBlock,
      focusAtPoint: focusAtClientPoint,
      commitActive: () => {
        focusMode(IDLE_CURSOR);
        onFlush?.();
      },
      undo,
      redo,
      getTextarea: () => sourceTextareaRef.current,
    };
    return () => {
      hostEditorRef.current = null;
    };
  }, [applyHostFormat, focusAtClientPoint, focusHostBlock, focusMode, handleInsertImageFiles, hostEditorRef, insertSnippet, onFlush, redo, replaceValue, sourceTextareaRef, undo]);

  return { isWidgetAt, deleteRenderedSelection, applyInlineFormatToSelection, applyHostFormat };
}
