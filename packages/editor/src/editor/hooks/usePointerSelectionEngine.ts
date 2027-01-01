/**
 * Decoupled live pointer drag-selection engine + post-layout selection restoration.
 * - Supports free drag-selection from outer margins, gutters, blank-line gaps, and bottom canvas.
 * - Seamlessly promotes active-block drags across block boundaries (Bear-style).
 * - Restores DOM selections cleanly after formatting or cross-block handoff.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { isFencedElementCodeBlock } from '../../elements/element-media-utils.ts';
import type { EditorSession } from '../model/session-store.ts';
import { IDLE_CURSOR } from '../model/cursor-types.ts';
import type { SelectionEndpoint } from '../model/inline-ast-commands.ts';
import {
  applyDomEndpoints,
  isPointInsideDomSelection,
  locateDomPointInBlock,
  resolveBlockOffsetAtClientPoint,
} from '../dom/dom-coordinates.ts';

export interface UsePointerSelectionEngineOptions {
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  revealHighlightSyntax: boolean;
}

export function usePointerSelectionEngine({
  editorRef,
  session,
  revealHighlightSyntax,
}: UsePointerSelectionEngineOptions): {
  isPointerDraggingRef: React.RefObject<boolean>;
} {
  const { value, doc, activeIndex, mode, readOnly, focusMode, consumePendingRestore, scheduleRestoreSelection } = session;
  const activeDragRef = useRef<{
    blockIndex: number;
    anchorOffset: number;
    crossed: boolean;
  } | null>(null);
  const marginDragRef = useRef<{
    anchor:
      | { kind: 'block'; blockIndex: number; anchorOffset: number }
      | { kind: 'blank'; insertAt: number; slot: number };
    startX: number;
    startY: number;
    started: boolean;
  } | null>(null);
  const isPointerDraggingRef = useRef(false);
  const latestRef = useRef({ blocks: doc.blocks, readOnly, revealHighlightSyntax, focusMode, scheduleRestoreSelection });
  useLayoutEffect(() => {
    latestRef.current = { blocks: doc.blocks, readOnly, revealHighlightSyntax, focusMode, scheduleRestoreSelection };
  });

  // Restore DOM selection cleanly after toolbar formatting or cross-block drag handoff.
  useLayoutEffect(() => {
    const root = editorRef.current;
    if (!root || typeof window === 'undefined') return;
    const pending = consumePendingRestore(value);
    if (!pending) return;
    const isForward =
      pending.anchorBlock < pending.focusBlock ||
      (pending.anchorBlock === pending.focusBlock && pending.anchorOffset <= pending.focusOffset);
    const ap = locateDomPointInBlock(root, pending.anchorBlock, pending.anchorOffset, isForward);
    const fp = locateDomPointInBlock(root, pending.focusBlock, pending.focusOffset, !isForward);
    if (!ap || !fp) return;
    const sel = window.getSelection();
    if (!sel) return;
    try {
      if (typeof sel.setBaseAndExtent === 'function') {
        sel.setBaseAndExtent(ap.node, ap.offset, fp.node, fp.offset);
      } else {
        const sp = isForward ? ap : fp;
        const ep = isForward ? fp : ap;
        const r = document.createRange();
        r.setStart(sp.node, sp.offset);
        r.setEnd(ep.node, ep.offset);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      document.dispatchEvent(new Event('selectionchange'));
    } catch {
      // ignore invalid range during rapid edits
    }
  }, [value, doc.blocks, activeIndex, consumePendingRestore, editorRef]);

  useEffect(() => {
    if (mode !== 'live') return;
    const isSelectableTextBlock = (block: (typeof latestRef.current.blocks)[number] | undefined): boolean => {
      if (!block) return false;
      if (block.kind === 'table' || block.kind === 'image' || block.kind === 'hr' || block.kind === 'comment') {
        return false;
      }
      if (block.kind === 'code' && isFencedElementCodeBlock(block.raw)) return false;
      return true;
    };
    const isBlankMarginTarget = (
      root: HTMLElement,
      target: HTMLElement | null,
      clientX: number,
    ): boolean => {
      if (!target) return false;
      if (target.closest('[data-md-selection-toolbar], [data-qe-format-bar], [data-md-mark-palette], [data-md-code-lang-menu], [data-scroll-rail], [data-db-interactive], [data-db-ui], [data-db-inspector]')) {
        return false;
      }
      const scrollHost =
        root.parentElement && root.parentElement.classList.contains('ed-editor-scroll')
          ? root.parentElement
          : null;
      if (scrollHost && target === scrollHost) {
        const sr = scrollHost.getBoundingClientRect();
        if (scrollHost.clientWidth > 0 && clientX >= sr.left + scrollHost.clientWidth) return false;
        return true;
      }
      if (target === root) return true;
      if (target.hasAttribute('data-md-blank-line') || target.hasAttribute('data-md-bottom-hit-zone')) {
        return true;
      }
      if (target.matches('.qe-block-row[data-block-index], .qe-heading-wrap, ul.qe-list, ol.qe-list, li.qe-todo-item')) {
        const row = target.closest<HTMLElement>('[data-block-index]');
        const idx = row ? Number(row.getAttribute('data-block-index')) : -1;
        return Number.isInteger(idx) && isSelectableTextBlock(latestRef.current.blocks[idx]);
      }
      return false;
    };
    type DragHit =
      | { kind: 'block'; index: number; row: HTMLElement }
      | { kind: 'blank'; insertAt: number; slot: number; row: HTMLElement };
    const findDragHitAtY = (
      root: HTMLElement,
      clientY: number,
      textOnly = false,
      includeBlankLines = false,
    ): DragHit | null => {
      const blocks = latestRef.current.blocks;
      const selector = includeBlankLines
        ? '[data-block-index], [data-active-block-index], [data-md-blank-line]'
        : '[data-block-index], [data-active-block-index]';
      const rows = Array.from(root.querySelectorAll<HTMLElement>(selector));
      let best: { ep: DragHit; dist: number } | null = null;
      for (const row of rows) {
        const rr = row.getBoundingClientRect();
        if (rr.width === 0 && rr.height === 0) continue;
        const dist =
          clientY >= rr.top && clientY <= rr.bottom
            ? 0
            : Math.min(Math.abs(clientY - rr.top), Math.abs(clientY - rr.bottom));
        if (row.hasAttribute('data-md-blank-line')) {
          const insertAt = Number(row.getAttribute('data-blank-insert-at'));
          const slot = Number(row.getAttribute('data-blank-slot'));
          if (Number.isInteger(insertAt) && Number.isInteger(slot) && (!best || dist < best.dist)) {
            best = { ep: { kind: 'blank', insertAt, slot, row }, dist };
          }
          continue;
        }
        const idxAttr =
          row.getAttribute('data-block-index') ?? row.getAttribute('data-active-block-index');
        const idx = idxAttr !== null ? Number(idxAttr) : -1;
        const block = Number.isInteger(idx) ? blocks[idx] : undefined;
        if (!block) continue;
        if (textOnly && !isSelectableTextBlock(block)) continue;
        if (!best || dist < best.dist) {
          best = { ep: { kind: 'block', index: idx, row }, dist };
        }
      }
      return best ? best.ep : null;
    };

    const onMouseDown = (ev: MouseEvent) => {
      if (ev.button !== 0 || ev.shiftKey) return;
      const root = editorRef.current;
      const target = ev.target as HTMLElement | null;
      if (!root || !isBlankMarginTarget(root, target, ev.clientX)) return;
      if (isPointInsideDomSelection(ev.clientX, ev.clientY)) return;
      const sel = window.getSelection();
      if (ev.detail === 1 && sel && !sel.isCollapsed) {
        sel.removeAllRanges();
      }
      ev.preventDefault();
    };
    let activePointerId: number | null = null;
    let pendingRafId: number | null = null;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-md-selection-toolbar], [data-qe-format-bar], [data-md-mark-palette]')) return;
      if (
        target?.closest(
          '[data-table-col-resizer], [data-table-col-resizer-cell], [data-table-col-grip], [data-table-row-grip], [data-db-interactive], [data-db-ui], [data-db-inspector]',
        )
      ) {
        activeDragRef.current = null;
        marginDragRef.current = null;
        activePointerId = null;
        return;
      }
      if (ev.button !== 0 || ev.shiftKey) return;
      if (activePointerId !== null) return;
      activePointerId = ev.pointerId;
      isPointerDraggingRef.current = true;
      activeDragRef.current = null;
      marginDragRef.current = null;
      if (isPointInsideDomSelection(ev.clientX, ev.clientY)) {
        isPointerDraggingRef.current = false;
        activePointerId = null;
        return;
      }
      const root = editorRef.current;
      if (!root) {
        isPointerDraggingRef.current = false;
        activePointerId = null;
        return;
      }
      if (isBlankMarginTarget(root, target, ev.clientX)) {
        const blankRow = target?.closest<HTMLElement>('[data-md-blank-line]');
        if (blankRow && root.contains(blankRow)) {
          const insertAt = Number(blankRow.getAttribute('data-blank-insert-at'));
          const slot = Number(blankRow.getAttribute('data-blank-slot'));
          if (Number.isInteger(insertAt) && Number.isInteger(slot)) {
            marginDragRef.current = {
              anchor: { kind: 'blank', insertAt, slot },
              startX: ev.clientX,
              startY: ev.clientY,
              started: false,
            };
            return;
          }
        }
        const hit = findDragHitAtY(root, ev.clientY, true, true);
        if (hit?.kind === 'blank') {
          marginDragRef.current = {
            anchor: { kind: 'blank', insertAt: hit.insertAt, slot: hit.slot },
            startX: ev.clientX,
            startY: ev.clientY,
            started: false,
          };
          return;
        }
        if (hit?.kind === 'block') {
          const cur = latestRef.current;
          const block = cur.blocks[hit.index];
          if (!block) {
            isPointerDraggingRef.current = false;
            activePointerId = null;
            return;
          }
          const rr = hit.row.getBoundingClientRect();
          const isOutsideCanvas =
            target === root ||
            Boolean(target?.hasAttribute('data-md-bottom-hit-zone')) ||
            Boolean(target?.classList.contains('ed-editor-scroll'));
          if (
            isOutsideCanvas &&
            (ev.clientY > rr.bottom + 2 ||
              ((block.kind === 'code' || block.kind === 'math') && ev.clientX > rr.right + 4))
          ) {
            isPointerDraggingRef.current = false;
            activePointerId = null;
            return;
          }
          const { offset } = resolveBlockOffsetAtClientPoint(
            root,
            cur.blocks,
            cur.revealHighlightSyntax,
            hit.row,
            block,
            hit.index,
            ev.clientX,
            ev.clientY,
          );
          marginDragRef.current = {
            anchor: { kind: 'block', blockIndex: hit.index, anchorOffset: offset },
            startX: ev.clientX,
            startY: ev.clientY,
            started: false,
          };
          return;
        }
        isPointerDraggingRef.current = false;
        activePointerId = null;
        return;
      }
      if (!latestRef.current.readOnly) {
        const cur = latestRef.current;
        const activeRow = target?.closest<HTMLElement>('[data-active-block-index]');
        if (activeRow && root.contains(activeRow)) {
          const idx = Number(activeRow.getAttribute('data-active-block-index'));
          const block = cur.blocks[idx];
          if (Number.isInteger(idx) && isSelectableTextBlock(block)) {
            const { offset } = resolveBlockOffsetAtClientPoint(
              root,
              cur.blocks,
              cur.revealHighlightSyntax,
              activeRow,
              block!,
              idx,
              ev.clientX,
              ev.clientY,
            );
            activeDragRef.current = { blockIndex: idx, anchorOffset: offset, crossed: false };
          }
        }
      }
    };
    const onPointerMove = (ev: PointerEvent) => {
      if (activePointerId !== null && ev.pointerId !== activePointerId) return;
      if (activePointerId !== null && (ev.buttons & 1) === 0) {
        if (pendingRafId !== null) {
          cancelAnimationFrame(pendingRafId);
          pendingRafId = null;
        }
        marginDragRef.current = null;
        activeDragRef.current = null;
        isPointerDraggingRef.current = false;
        activePointerId = null;
        return;
      }
      const root = editorRef.current;
      if (!root) return;
      const cur = latestRef.current;
      const mDrag = marginDragRef.current;
      if (mDrag) {
        if (!mDrag.started && Math.hypot(ev.clientX - mDrag.startX, ev.clientY - mDrag.startY) < 4) {
          return;
        }
        const hit = findDragHitAtY(root, ev.clientY, true, true);
        if (!hit) return;
        const focusEp: SelectionEndpoint =
          hit.kind === 'blank'
            ? { kind: 'blank', insertAt: hit.insertAt, slot: hit.slot }
            : {
                kind: 'block',
                index: hit.index,
                offset: resolveBlockOffsetAtClientPoint(
                  root,
                  cur.blocks,
                  cur.revealHighlightSyntax,
                  hit.row,
                  cur.blocks[hit.index]!,
                  hit.index,
                  ev.clientX,
                  ev.clientY,
                ).offset,
              };
        const anchorEp: SelectionEndpoint =
          mDrag.anchor.kind === 'blank'
            ? mDrag.anchor
            : { kind: 'block', index: mDrag.anchor.blockIndex, offset: mDrag.anchor.anchorOffset };
        mDrag.started = true;
        if (!cur.readOnly) {
          const activeEl = root.querySelector<HTMLElement>('[data-active-block-index], [data-md-virtual-empty]');
          if (activeEl) {
            const activeAttr = activeEl.getAttribute('data-active-block-index');
            const activeIdx = activeAttr !== null ? Number(activeAttr) : -1;
            const spansActive =
              anchorEp.kind === 'blank' ||
              focusEp.kind === 'blank' ||
              anchorEp.index !== activeIdx ||
              focusEp.index !== activeIdx;
            if (spansActive) {
              if (anchorEp.kind === 'block' && focusEp.kind === 'block') {
                cur.scheduleRestoreSelection({
                  anchorBlock: anchorEp.index,
                  anchorOffset: anchorEp.offset,
                  focusBlock: focusEp.index,
                  focusOffset: focusEp.offset,
                });
                cur.focusMode(IDLE_CURSOR);
              } else {
                cur.focusMode(IDLE_CURSOR);
                if (pendingRafId !== null) window.cancelAnimationFrame(pendingRafId);
                pendingRafId = window.requestAnimationFrame(() => {
                  pendingRafId = null;
                  const curRoot = editorRef.current;
                  if (curRoot) applyDomEndpoints(curRoot, anchorEp, focusEp);
                });
              }
              return;
            }
          }
        }
        applyDomEndpoints(root, anchorEp, focusEp);
        return;
      }
      const drag = activeDragRef.current;
      if (!drag) return;
      const hit = findDragHitAtY(root, ev.clientY, false, false);
      if (!hit || hit.kind !== 'block') return;
      const hitBlock = cur.blocks[hit.index];
      if (!hitBlock) return;
      if (!drag.crossed) {
        if (hit.index === drag.blockIndex) return;
        const activeRow = root.querySelector<HTMLElement>(`[data-active-block-index="${drag.blockIndex}"]`);
        if (activeRow) {
          const ar = activeRow.getBoundingClientRect();
          if (ev.clientY >= ar.top - 2 && ev.clientY <= ar.bottom + 2) return;
        }
        const focusOff = resolveBlockOffsetAtClientPoint(
          root,
          cur.blocks,
          cur.revealHighlightSyntax,
          hit.row,
          hitBlock,
          hit.index,
          ev.clientX,
          ev.clientY,
        ).offset;
        drag.crossed = true;
        cur.scheduleRestoreSelection({
          anchorBlock: drag.blockIndex,
          anchorOffset: drag.anchorOffset,
          focusBlock: hit.index,
          focusOffset: focusOff,
        });
        cur.focusMode(IDLE_CURSOR);
        return;
      }
      const focusOff = resolveBlockOffsetAtClientPoint(
        root,
        cur.blocks,
        cur.revealHighlightSyntax,
        hit.row,
        hitBlock,
        hit.index,
        ev.clientX,
        ev.clientY,
      ).offset;
      applyDomEndpoints(
        root,
        { kind: 'block', index: drag.blockIndex, offset: drag.anchorOffset },
        { kind: 'block', index: hit.index, offset: focusOff },
      );
    };
    const onPointerUp = (ev: PointerEvent) => {
      if (activePointerId !== null && ev.pointerId !== activePointerId) return;
      activePointerId = null;
      activeDragRef.current = null;
      marginDragRef.current = null;
      isPointerDraggingRef.current = false;
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
      }
    };
    const onWindowBlur = () => {
      activePointerId = null;
      activeDragRef.current = null;
      marginDragRef.current = null;
      isPointerDraggingRef.current = false;
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
      }
    };
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
        pendingRafId = null;
      }
      activePointerId = null;
      isPointerDraggingRef.current = false;
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [editorRef, mode]);

  return { isPointerDraggingRef };
}
