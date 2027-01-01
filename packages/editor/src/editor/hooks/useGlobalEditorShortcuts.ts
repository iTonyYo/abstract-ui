/**
 * Global editor keyboard & clipboard shortcut coordinator:
 * Undo/Redo, lossless Markdown copy/cut (even in readOnly), rendered cross-block selection
 * Backspace/Delete, inline & block formatting, and `⌘⇧T` annotation tagging shortcut.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import type { AnnotationAnchorRect, AnnotationDraft, EditorAnnotation } from '../../types.ts';
import type { EditorSession } from '../model/session-store.ts';
import { resolveUndoRedoShortcut } from '../model/doc-blocks.ts';
import {
  resolveBlockFormatShortcut,
  resolveInlineShortcut,
  type BearHighlightColor,
  type InlineFormatCommand,
  type MarkdownFormatCommand,
} from '../model/format-commands.ts';
import {
  buildSelectionAnnotationDraft,
  matchExistingAnnotationForDraft,
} from '../dom/annotation-locator.ts';
import {
  getOverlayNodeTopStackZ,
  isSurfaceOverlayOccluded,
} from '../../elements/useElementSurfacePortal.ts';
import {
  extractSelectionMarkdownFromDom,
  isInsideEmbeddedNonMarkdownControl,
  writeMarkdownToClipboardData,
} from '../dom/clipboard-selection.ts';

export interface UseGlobalEditorShortcutsOptions {
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  annotations?: ReadonlyArray<EditorAnnotation>;
  onAnnotationClick?: (annotation: EditorAnnotation, anchorRect: AnnotationAnchorRect) => void;
  onRequestTagSelection?: (draft: AnnotationDraft, anchorRect: AnnotationAnchorRect) => void;
  deleteRenderedSelection: () => boolean;
  applyInlineFormatToSelection: (cmd: InlineFormatCommand, highlightColor?: BearHighlightColor | null) => boolean;
  applyHostFormat: (cmd: MarkdownFormatCommand, highlightColor?: BearHighlightColor | null) => void;
  dismissSelectionToolbarRef: React.RefObject<(() => void) | null>;
}

export function useGlobalEditorShortcuts({
  editorRef,
  session,
  annotations,
  onAnnotationClick,
  onRequestTagSelection,
  deleteRenderedSelection,
  applyInlineFormatToSelection,
  applyHostFormat,
  dismissSelectionToolbarRef,
}: UseGlobalEditorShortcutsOptions): void {
  const { doc, blockOffsets, mode, readOnly, sourceTextareaRef, getLatestValue, undo, redo } = session;

  const latestRef = useRef({
    doc,
    blockOffsets,
    readOnly,
    annotations,
    onAnnotationClick,
    onRequestTagSelection,
    deleteRenderedSelection,
    applyInlineFormatToSelection,
    applyHostFormat,
    getLatestValue,
    undo,
    redo,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      doc,
      blockOffsets,
      readOnly,
      annotations,
      onAnnotationClick,
      onRequestTagSelection,
      deleteRenderedSelection,
      applyInlineFormatToSelection,
      applyHostFormat,
      getLatestValue,
      undo,
      redo,
    };
  });

  useEffect(() => {
    if (mode !== 'live') return;
    const onCopy = (ev: ClipboardEvent) => {
      if (ev.defaultPrevented) return;
      if (isInsideEmbeddedNonMarkdownControl(ev.target)) return;
      const root = editorRef.current;
      if (!root) return;
      const md = extractSelectionMarkdownFromDom(root, latestRef.current.doc);
      if (md === null) return;
      ev.preventDefault();
      writeMarkdownToClipboardData(ev.clipboardData, md);
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, [editorRef, mode]);

  useEffect(() => {
    if (readOnly) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (isInsideEmbeddedNonMarkdownControl(ev.target)) return;
      const edEl = editorRef.current;
      if (
        isSurfaceOverlayOccluded(edEl, edEl ? getOverlayNodeTopStackZ(edEl) : 0, {
          ignoreTransientMenus: true,
        })
      ) {
        return;
      }
      const cur = latestRef.current;
      const target = ev.target as HTMLElement | null;
      const isExternalField =
        Boolean(target) &&
        (target!.tagName === 'INPUT' ||
          target!.tagName === 'TEXTAREA' ||
          target!.tagName === 'SELECT' ||
          target!.isContentEditable) &&
        !editorRef.current?.contains(target);
      if (isExternalField) return;

      const histCmd = resolveUndoRedoShortcut(ev);
      if (histCmd) {
        if (target instanceof Element && target.closest('[data-db-local-input]')) {
          return;
        }
        const isSourceTa = mode === 'source' && target === sourceTextareaRef.current;
        if (mode === 'live' || isSourceTa) {
          ev.preventDefault();
          if (histCmd === 'undo') cur.undo();
          else cur.redo();
        }
        return;
      }

      if (mode !== 'live') return;
      if (
        cur.onRequestTagSelection &&
        (ev.metaKey || ev.ctrlKey) &&
        ev.shiftKey &&
        !ev.altKey &&
        (ev.key.toLowerCase() === 't' || ev.code === 'KeyT')
      ) {
        const built = buildSelectionAnnotationDraft(
          editorRef.current,
          cur.getLatestValue(),
          cur.doc.blocks,
          cur.blockOffsets,
          cur.readOnly,
          mode,
          false,
        );
        if (built) {
          ev.preventDefault();
          dismissSelectionToolbarRef.current?.();
          const existingMatch = cur.onAnnotationClick
            ? matchExistingAnnotationForDraft(cur.annotations, built.draft)
            : undefined;
          if (existingMatch && cur.onAnnotationClick) {
            cur.onAnnotationClick(existingMatch, built.rect);
          } else {
            cur.onRequestTagSelection(built.draft, built.rect);
          }
        }
        return;
      }
      if (ev.key === 'Backspace' || ev.key === 'Delete') {
        if (cur.deleteRenderedSelection()) {
          ev.preventDefault();
        }
        return;
      }
      const cmd = resolveInlineShortcut(ev);
      if (cmd && cur.applyInlineFormatToSelection(cmd)) {
        ev.preventDefault();
        return;
      }
      const blockFmtCmd = resolveBlockFormatShortcut(ev);
      if (blockFmtCmd) {
        ev.preventDefault();
        ev.stopPropagation();
        cur.applyHostFormat(blockFmtCmd);
      }
    };
    const onCut = (ev: ClipboardEvent) => {
      if (ev.defaultPrevented || mode !== 'live') return;
      if (isInsideEmbeddedNonMarkdownControl(ev.target)) return;
      const edEl = editorRef.current;
      if (
        isSurfaceOverlayOccluded(edEl, edEl ? getOverlayNodeTopStackZ(edEl) : 0, {
          ignoreTransientMenus: true,
        })
      ) {
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const cur = latestRef.current;
      const md = extractSelectionMarkdownFromDom(editorRef.current, cur.doc);
      if (md === null && !editorRef.current?.contains(sel.getRangeAt(0).startContainer)) return;
      const fallback = sel.toString();
      if (cur.deleteRenderedSelection()) {
        ev.preventDefault();
        writeMarkdownToClipboardData(ev.clipboardData, md ?? fallback);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('cut', onCut, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('cut', onCut, true);
    };
  }, [dismissSelectionToolbarRef, editorRef, mode, readOnly, sourceTextareaRef]);
}
