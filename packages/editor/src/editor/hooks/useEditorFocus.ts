/**
 * Focus, GapCursor hit-testing, open-line above/below, and cross-block caret navigation hook.
 */

import { useCallback } from 'react';
import {
  inspectActiveCodeFenceBounds,
  inspectActiveMathFenceBounds,
  parseMarkdownDocument,
} from '@qipao/markdown';
import { isFencedElementCodeBlock } from '../../elements/element-media-utils.ts';
import type { EditorSession } from '../model/session-store.ts';
import { blockCursor, gapCursor } from '../model/cursor-types.ts';
import { txOpenLineAbove, txOpenLineBelow } from '../model/block-transactions.ts';
import { countExtraBlankLines } from '../model/doc-blocks.ts';
import {
  hasActiveTextSelection,
  resolveBlockOffsetAtClientPoint,
} from '../dom/dom-coordinates.ts';
import { resolveGapOrBlockAtClientPoint } from '../dom/gap-cursor.ts';
import { restoreDomSelectionInElement } from '../dom/selection-controller.ts';
import { ensureCaretVisibleInViewport } from '../dom/caret-viewport.ts';

export interface UseEditorFocusOptions {
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  revealHighlightSyntax: boolean;
}

export function useEditorFocus({
  editorRef,
  session,
  revealHighlightSyntax,
}: UseEditorFocusOptions) {
  const {
    doc,
    activeIndex,
    mode,
    readOnly,
    sourceTextareaRef,
    getLatestValue,
    getSnapshot,
    applyTransaction,
    focusMode,
  } = session;

  const openLineAboveBlock = useCallback(
    (blockIndex: number) => {
      if (readOnly) return;
      const rt = getSnapshot();
      if (rt.pendingSoftNlIndex !== null) session.flush({ fence: false, virtualBlank: false });
      applyTransaction(txOpenLineAbove(doc, rt.activeSel, blockIndex));
    },
    [applyTransaction, doc, getSnapshot, readOnly, session],
  );

  const openLineBelowBlock = useCallback(
    (blockIndex: number, updatedRaw?: string) => {
      const rt = getSnapshot();
      if (rt.pendingSoftNlIndex !== null) session.flush({ fence: false, virtualBlank: false });
      applyTransaction(txOpenLineBelow(doc, rt.activeSel, blockIndex, updatedRaw));
    },
    [applyTransaction, doc, getSnapshot, session],
  );

  const focusHostBlock = useCallback(
    (target: 'start' | 'title' | 'end') => {
      if (readOnly) return;
      if (mode === 'source') {
        const ta = sourceTextareaRef.current;
        if (!ta) return;
        ta.focus({ preventScroll: true });
        if (target === 'title') {
          const nl = ta.value.indexOf('\n');
          const firstEnd = nl < 0 ? ta.value.length : nl;
          const prefixLen = /^\s{0,3}#{1,6}[ \t]+/.exec(ta.value)?.[0].length ?? 0;
          ta.setSelectionRange(prefixLen, firstEnd);
        } else if (target === 'end') {
          ta.setSelectionRange(ta.value.length, ta.value.length);
        } else {
          ta.setSelectionRange(0, 0);
        }
        return;
      }
      const curDoc = parseMarkdownDocument(getLatestValue());
      if (curDoc.blocks.length === 0) {
        focusMode(blockCursor(0, ''), { start: 0, end: 0 });
        return;
      }
      if (target === 'title') {
        const first = curDoc.blocks[0]!;
        const prefixLen = /^\s{0,3}#{1,6}[ \t]+/.exec(first.raw)?.[0].length ?? 0;
        focusMode(blockCursor(0, first.raw), { start: prefixLen, end: first.raw.length });
        return;
      }
      if (target === 'end') {
        const lastIdx = curDoc.blocks.length - 1;
        const last = curDoc.blocks[lastIdx]!;
        focusMode(blockCursor(lastIdx, last.raw), { start: last.raw.length, end: last.raw.length });
        return;
      }
      focusMode(blockCursor(0, curDoc.blocks[0]!.raw), { start: 0, end: 0 });
    },
    [focusMode, getLatestValue, mode, readOnly, sourceTextareaRef],
  );

  const focusBottomCanvas = useCallback(() => {
    if (readOnly || hasActiveTextSelection()) return;
    const rt = getSnapshot();
    if (doc.blocks.length === 0) {
      focusMode(blockCursor(0, ''), { start: 0, end: 0 });
      return;
    }
    const tailExtras = countExtraBlankLines(doc.tail);
    const openTrailingGap = rt.cursor.kind === 'gap' && rt.cursor.insertAt === doc.blocks.length ? rt.cursor : null;
    if (tailExtras > 0 || openTrailingGap) {
      if (rt.pendingSoftNlIndex !== null) session.flush({ fence: false, virtualBlank: false });
      const targetSlot = tailExtras > 0 ? tailExtras - 1 : null;
      if (openTrailingGap) {
        if (targetSlot !== null && openTrailingGap.slot !== targetSlot) {
          focusMode(gapCursor(doc.blocks.length, targetSlot, '\n\n', false), { start: 0, end: 0 }, { bumpSyncRev: true });
          return;
        }
        const el = editorRef.current?.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]');
        if (el) {
          const restorePos =
            rt.fenceDraft?.isVirtual && rt.fenceDraft.index === doc.blocks.length ? rt.fenceDraft.raw.length : 0;
          restoreDomSelectionInElement(el, restorePos, restorePos);
          ensureCaretVisibleInViewport(el);
        }
        return;
      }
      focusMode(gapCursor(doc.blocks.length, targetSlot, '\n\n', false), { start: 0, end: 0 }, { bumpSyncRev: true });
      return;
    }
    // No trailing blank line exists: NEVER invent a new row on click; focus the end of the last existing text block.
    const lastIdx = doc.blocks.length - 1;
    const last = doc.blocks[lastIdx]!;
    if (
      last.kind === 'table' ||
      last.kind === 'image' ||
      (!revealHighlightSyntax && (last.kind === 'hr' || last.kind === 'comment')) ||
      (last.kind === 'code' && isFencedElementCodeBlock(last.raw))
    ) {
      return;
    }
    const lastRow = editorRef.current?.querySelector<HTMLElement>(
      `[data-block-index="${lastIdx}"], [data-active-block-index="${lastIdx}"]`,
    );
    const kindAttr = lastRow?.getAttribute('data-kind');
    if (kindAttr === 'image-row' || kindAttr === 'attachment') return;
    if (rt.pendingSoftNlIndex !== null && rt.pendingSoftNlIndex !== lastIdx) {
      session.flush({ fence: false, virtualBlank: false });
    }
    const lastFence =
      !revealHighlightSyntax && (last.kind === 'code' || last.kind === 'math')
        ? (inspectActiveCodeFenceBounds(last.raw) ?? inspectActiveMathFenceBounds(last.raw))
        : null;
    const hasPendingTrailingSoftNl = rt.pendingSoftNlIndex === lastIdx && last.kind === 'paragraph';
    const endPos = lastFence ? lastFence.bodyEnd : hasPendingTrailingSoftNl ? last.raw.length + 1 : last.raw.length;
    if (activeIndex === lastIdx) {
      session.setSelection({ start: endPos, end: endPos });
      session.bumpSyncRev();
    } else {
      focusMode(blockCursor(lastIdx, last.raw), { start: endPos, end: endPos });
    }
  }, [activeIndex, doc.blocks, doc.tail, editorRef, focusMode, getSnapshot, readOnly, revealHighlightSyntax, session]);

  const focusAtClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      if (readOnly || mode !== 'live' || hasActiveTextSelection()) return;
      const root = editorRef.current;
      if (!root || doc.blocks.length === 0) {
        focusBottomCanvas();
        return;
      }
      const rt = getSnapshot();
      const hit = resolveGapOrBlockAtClientPoint(root, doc.blocks, clientX, clientY);
      if (!hit || hit.kind === 'bottom') {
        focusBottomCanvas();
        return;
      }
      if (hit.kind === 'gap') {
        if (rt.pendingSoftNlIndex !== null) session.flush({ fence: false, virtualBlank: false });
        if (rt.cursor.kind === 'gap' && rt.cursor.insertAt === hit.insertAt && rt.cursor.slot === hit.slot) {
          const inp = root.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]');
          if (inp) {
            const restorePos =
              rt.fenceDraft?.isVirtual && rt.fenceDraft.index === hit.insertAt ? rt.fenceDraft.raw.length : 0;
            restoreDomSelectionInElement(inp, restorePos, restorePos);
            ensureCaretVisibleInViewport(inp);
          }
          return;
        }
        focusMode(gapCursor(hit.insertAt, hit.slot, '\n\n', false), { start: 0, end: 0 }, { bumpSyncRev: true });
        return;
      }
      if (hit.row.hasAttribute('data-md-virtual-empty')) {
        const inp = hit.row.querySelector<HTMLElement>('[data-md-block-active-input]');
        if (inp) {
          const vIdx = rt.cursor.kind === 'gap' ? rt.cursor.insertAt : -1;
          const restorePos = rt.fenceDraft?.isVirtual && rt.fenceDraft.index === vIdx ? rt.fenceDraft.raw.length : 0;
          restoreDomSelectionInElement(inp, restorePos, restorePos);
          ensureCaretVisibleInViewport(inp);
        }
        return;
      }
      const idx = hit.index;
      const targetBlock = doc.blocks[idx];
      if (!targetBlock) {
        focusBottomCanvas();
        return;
      }
      if (targetBlock.kind === 'table' || (targetBlock.kind === 'code' && isFencedElementCodeBlock(targetBlock.raw))) return;
      if (
        targetBlock.kind === 'image' ||
        hit.row.getAttribute('data-kind') === 'image-row' ||
        hit.row.getAttribute('data-kind') === 'attachment'
      ) {
        return;
      }
      if (!revealHighlightSyntax && (targetBlock.kind === 'hr' || targetBlock.kind === 'comment')) return;
      if (targetBlock.kind === 'hr' || targetBlock.kind === 'comment') {
        const rr = hit.row.getBoundingClientRect();
        const off = clientX <= rr.left ? 0 : targetBlock.raw.length;
        focusMode(blockCursor(idx, targetBlock.raw), { start: off, end: off });
        return;
      }
      const { offset, affinity } = resolveBlockOffsetAtClientPoint(
        root,
        doc.blocks,
        revealHighlightSyntax,
        hit.row,
        targetBlock,
        idx,
        clientX,
        clientY,
      );
      if (idx === activeIndex) {
        session.setSelection({ start: offset, end: offset, affinity });
        session.bumpSyncRev();
      } else {
        focusMode(blockCursor(idx, targetBlock.raw), { start: offset, end: offset, affinity });
      }
    },
    [activeIndex, doc.blocks, editorRef, focusBottomCanvas, focusMode, getSnapshot, mode, readOnly, revealHighlightSyntax, session],
  );

  const navigateCrossBlock = useCallback(
    (target: number, dir: -1 | 1, caretX?: number) => {
      const destBlock = doc.blocks[target]!;
      const destRaw = destBlock.raw;
      const destFence = !revealHighlightSyntax
        ? (inspectActiveCodeFenceBounds(destRaw) ?? inspectActiveMathFenceBounds(destRaw))
        : null;
      let destPos = dir < 0 ? (destFence ? destFence.bodyEnd : destRaw.length) : destFence ? destFence.bodyStart : 0;
      let destAffinity: 'upstream' | 'downstream' | undefined;
      if (caretX !== undefined && !destFence && editorRef.current) {
        const destRow = editorRef.current.querySelector<HTMLElement>(
          `[data-block-index="${target}"], [data-active-block-index="${target}"]`,
        );
        const rr = destRow?.getBoundingClientRect();
        if (destRow && rr && (rr.width > 0 || rr.height > 0)) {
          const resolved = resolveBlockOffsetAtClientPoint(
            editorRef.current,
            doc.blocks,
            revealHighlightSyntax,
            destRow,
            destBlock,
            target,
            caretX,
            dir < 0 ? rr.bottom - 4 : rr.top + 4,
          );
          destPos = resolved.offset;
          destAffinity = resolved.affinity;
        }
      }
      focusMode(blockCursor(target, destRaw), { start: destPos, end: destPos, affinity: destAffinity });
    },
    [doc.blocks, editorRef, focusMode, revealHighlightSyntax],
  );

  return {
    openLineAboveBlock,
    openLineBelowBlock,
    focusHostBlock,
    focusBottomCanvas,
    focusAtClientPoint,
    navigateCrossBlock,
  };
}
