/**
 * Global editor keyboard & clipboard shortcut coordinator:
 * Undo/Redo, rendered cross-block selection Backspace/Delete & cut, inline & block formatting,
 * and `⌘⇧T` annotation tagging shortcut.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import type { AnnotationAnchorRect, AnnotationDraft } from '../../types.ts';
import type { EditorSession } from '../model/session-store.ts';
import { resolveUndoRedoShortcut } from '../model/doc-blocks.ts';
import {
  resolveBlockFormatShortcut,
  resolveInlineShortcut,
  type BearHighlightColor,
  type InlineFormatCommand,
  type MarkdownFormatCommand,
} from '../model/format-commands.ts';
import { buildSelectionAnnotationDraft } from '../dom/annotation-locator.ts';

export interface UseGlobalEditorShortcutsOptions {
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  onRequestTagSelection?: (draft: AnnotationDraft, anchorRect: AnnotationAnchorRect) => void;
  deleteRenderedSelection: () => boolean;
  applyInlineFormatToSelection: (cmd: InlineFormatCommand, highlightColor?: BearHighlightColor | null) => boolean;
  applyHostFormat: (cmd: MarkdownFormatCommand, highlightColor?: BearHighlightColor | null) => void;
  dismissSelectionToolbarRef: React.RefObject<(() => void) | null>;
}

export function useGlobalEditorShortcuts({
  editorRef,
  session,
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
    if (readOnly) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing) return;
      const cur = latestRef.current;
      const target = ev.target as HTMLElement | null;
      const isExternalField =
        Boolean(target) &&
        (target!.tagName === 'INPUT' || target!.tagName === 'TEXTAREA' || target!.tagName === 'SELECT') &&
        !editorRef.current?.contains(target);
      if (isExternalField) return;

      const histCmd = resolveUndoRedoShortcut(ev);
      if (histCmd) {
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
          cur.onRequestTagSelection(built.draft, built.rect);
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
      if (mode !== 'live') return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString();
      if (latestRef.current.deleteRenderedSelection()) {
        ev.preventDefault();
        ev.clipboardData?.setData('text/plain', text);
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
