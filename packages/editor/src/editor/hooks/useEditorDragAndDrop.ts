/**
 * Drag-and-drop & media upload orchestration hook:
 * - Internal text-selection drag move / `Alt` copy with ghost preview & live drop indicators
 * - External drag-over / drop / drag-leave hooks and file upload drop line
 * - Image/video/PDF/attachment upload & lossless markdown insertion
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildBearAttachmentLine,
  isRawPhotoUrl,
  isSafeLiveUrl,
  parseBearAttachmentLine,
} from '@qipao/markdown';
import {
  ElementRegistry,
  OFFICIAL_ELEMENT_MANIFESTS,
  serializeElementAttachmentLine,
} from '@qipao/element-sdk';
import { isFencedElementCodeBlock, isVideoMediaUrl } from '../../elements/element-media-utils.ts';
import type { EditorSession } from '../model/session-store.ts';
import { txBuildImageInsert } from '../model/block-transactions.ts';
import { getBlockContentStart } from '../model/format-commands.ts';
import { computeTextDragTransaction } from '../model/selection-transactions.ts';
import { isWidgetBlock, type TextDragPayload } from '../model/inline-ast-commands.ts';
import {
  computeDropInsertTarget,
  measureInlineDropCaret,
  resolveBlockOffsetAtClientPoint,
  resolveBlockSelectionPoint,
  setCustomHighlightRanges,
} from '../dom/dom-coordinates.ts';

const TEXT_DRAG_MIME = 'application/x-qipao-md-range';

export type TextDropHint =
  | { kind: 'block'; insertAt: number; top: number; isCopy: boolean }
  | {
      kind: 'inline';
      blockIndex: number;
      offset: number;
      left: number;
      top: number;
      height: number;
      isCopy: boolean;
    };

export interface UseEditorDragAndDropOptions {
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  colorScheme?: 'dark' | 'light';
  revealHighlightSyntax: boolean;
  enabledElements?: ReadonlySet<string>;
  onUploadImage?: (
    file: File,
  ) => Promise<{ url: string; alt?: string; fileName?: string; mimeType?: string } | null>;
  onDragOverExternal?: (ev: React.DragEvent<HTMLDivElement>) => boolean;
  onDragLeaveExternal?: () => void;
  dismissSelectionToolbarRef: React.RefObject<(() => void) | null>;
}

export function useEditorDragAndDrop({
  editorRef,
  session,
  colorScheme,
  revealHighlightSyntax,
  enabledElements,
  onUploadImage,
  onDragOverExternal,
  onDragLeaveExternal,
  dismissSelectionToolbarRef,
}: UseEditorDragAndDropOptions) {
  const { doc, blockOffsets, mode, readOnly, sourceTextareaRef, getLatestValue, applyTransaction } = session;
  const [uploadingCount, setUploadingCount] = useState(0);
  const [dragOverImage, setDragOverImage] = useState(false);
  const [dropTarget, setDropTarget] = useState<{ insertAt: number; top: number } | null>(null);
  const dropTargetRef = useRef<{ insertAt: number; top: number } | null>(null);
  const dragDepthRef = useRef(0);
  const [isTextDragging, setIsTextDragging] = useState(false);
  const [textDropHint, setTextDropHint] = useState<TextDropHint | null>(null);
  const textDragRef = useRef<TextDragPayload | null>(null);
  const textDropHintRef = useRef<TextDropHint | null>(null);
  const dragSourceHighlightCleanupRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      dragSourceHighlightCleanupRef.current?.();
      dragSourceHighlightCleanupRef.current = null;
    },
    [],
  );

  const clearTextDrag = useCallback(() => {
    textDragRef.current = null;
    textDropHintRef.current = null;
    setTextDropHint(null);
    setIsTextDragging(false);
    dragSourceHighlightCleanupRef.current?.();
    dragSourceHighlightCleanupRef.current = null;
  }, []);

  const clearDragImage = useCallback(() => {
    dragDepthRef.current = 0;
    dropTargetRef.current = null;
    setDropTarget(null);
    setDragOverImage(false);
    onDragLeaveExternal?.();
  }, [onDragLeaveExternal]);

  const isTextDragEvent = (ev: React.DragEvent<HTMLDivElement>) =>
    textDragRef.current !== null || Array.from(ev.dataTransfer?.types ?? []).includes(TEXT_DRAG_MIME);
  const isFileDragEvent = (ev: React.DragEvent<HTMLDivElement>) =>
    Array.from(ev.dataTransfer?.types ?? []).includes('Files');

  useEffect(() => {
    if (!dragOverImage) return;
    const reset = () => clearDragImage();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape') reset();
    };
    const onVis = () => {
      if (document.visibilityState !== 'visible') reset();
    };
    const onDropOutside = (ev: DragEvent) => {
      if (editorRef.current?.contains(ev.target as Node | null)) return;
      reset();
    };
    window.addEventListener('dragend', reset, true);
    window.addEventListener('drop', onDropOutside, true);
    window.addEventListener('drop', reset, false);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('dragend', reset, true);
      window.removeEventListener('drop', onDropOutside, true);
      window.removeEventListener('drop', reset, false);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [clearDragImage, dragOverImage, editorRef]);

  useEffect(() => {
    if (!isTextDragging) return;
    const reset = () => clearTextDrag();
    const onDropOutside = (ev: DragEvent) => {
      if (editorRef.current?.contains(ev.target as Node | null)) return;
      reset();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape') reset();
    };
    const onVis = () => {
      if (document.visibilityState !== 'visible') reset();
    };
    window.addEventListener('dragend', reset, true);
    window.addEventListener('drop', onDropOutside, true);
    window.addEventListener('drop', reset, false);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('dragend', reset, true);
      window.removeEventListener('drop', onDropOutside, true);
      window.removeEventListener('drop', reset, false);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [clearTextDrag, editorRef, isTextDragging]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleInsertImageFiles = useCallback(
    async (
      files: File[],
      placement?: { blockIndex?: number; splitStart?: number; splitEnd?: number; insertAtBlockIndex?: number },
    ) => {
      if (readOnly || !onUploadImage || files.length === 0) return;
      setUploadingCount((c) => c + files.length);
      const imageLines: string[] = [];
      try {
        for (const file of files) {
          if (!mountedRef.current) break;
          try {
            const uploaded = await onUploadImage(file);
            if (!mountedRef.current) break;
            if (uploaded?.url) {
              const displayFileName = uploaded.fileName || file.name || '附件';
              const mime = (uploaded.mimeType || file.type || '').toLowerCase();
              const isInlineVisual =
                (mime === 'image/png' ||
                  mime === 'image/jpeg' ||
                  mime === 'image/gif' ||
                  mime === 'image/webp' ||
                  /\.(?:png|jpe?g|gif|webp)$/i.test(uploaded.url)) &&
                !isRawPhotoUrl(uploaded.url);
              const isVideo = mime.startsWith('video/') || isVideoMediaUrl(uploaded.url);
              if (isInlineVisual || isVideo) {
                const safeAlt = (uploaded.alt ?? displayFileName.replace(/\.[^.]+$/, '') ?? '')
                  .replace(/[[\]\r\n]/g, '')
                  .slice(0, 80);
                imageLines.push(`![${safeAlt}](${uploaded.url})`);
              } else {
                const registry = new ElementRegistry({
                  manifests: OFFICIAL_ELEMENT_MANIFESTS,
                  enabledIds: enabledElements,
                });
                const matchedEl = registry.matchFile(displayFileName, mime);
                if (matchedEl?.runtimeTier === 'sandbox') {
                  const ext = (displayFileName.split('.').pop() ?? '').toLowerCase();
                  const defaultUp = ext === 'glb' || ext === 'gltf' ? 'y' : 'z';
                  imageLines.push(
                    serializeElementAttachmentLine({
                      name: displayFileName,
                      href: uploaded.url,
                      elementId: matchedEl.id,
                      payload: {
                        v: 1,
                        h: 460,
                        state: { up: defaultUp, mode: 'shaded' },
                      },
                    }),
                  );
                } else {
                  const isPdf = mime === 'application/pdf' || /\.pdf(?:[?#]|$)/i.test(uploaded.url);
                  imageLines.push(buildBearAttachmentLine(displayFileName, uploaded.url, isPdf ? { preview: true } : undefined));
                }
              }
            }
          } catch {
            // Host handler surfaces error feedback
          } finally {
            if (mountedRef.current) {
              setUploadingCount((c) => Math.max(0, c - 1));
            }
          }
        }
      } catch {
        if (mountedRef.current) {
          setUploadingCount(0);
        }
      }
      if (!mountedRef.current || imageLines.length === 0) return;
      const curValue = getLatestValue();
      const ta = sourceTextareaRef.current;
      const sourceSel = { start: ta?.selectionStart ?? curValue.length, end: ta?.selectionEnd ?? curValue.length };
      applyTransaction(txBuildImageInsert(curValue, mode, imageLines, sourceSel, placement));
    },
    [applyTransaction, enabledElements, getLatestValue, mode, onUploadImage, readOnly, sourceTextareaRef],
  );

  const computeTextDropHint = useCallback(
    (clientX: number, clientY: number, isCopy: boolean): TextDropHint | null => {
      const payload = textDragRef.current;
      const root = editorRef.current;
      if (!payload || !root) return null;
      if (payload.isFullBlocks) {
        const bt = computeDropInsertTarget(root, clientY);
        if (!bt) return null;
        if (!isCopy && bt.insertAt >= payload.startBlock && bt.insertAt <= payload.endBlock + 1) return null;
        return { kind: 'block', insertAt: bt.insertAt, top: bt.top, isCopy };
      }

      const rows = Array.from(
        root.querySelectorAll<HTMLElement>('.qe-block-row[data-block-index], .qe-block-row[data-active-block-index]'),
      )
        .map((el) => {
          const attr = el.getAttribute('data-block-index') ?? el.getAttribute('data-active-block-index');
          const idx = attr !== null ? Number(attr) : -1;
          return { el, idx, rect: el.getBoundingClientRect() };
        })
        .filter((item) => Number.isInteger(item.idx) && item.idx >= 0 && (item.rect.width > 0 || item.rect.height > 0))
        .sort((a, b) => a.idx - b.idx);
      const hit = rows.find((item) => clientY >= item.rect.top && clientY <= item.rect.bottom);
      const hitBlock = hit ? doc.blocks[hit.idx] : undefined;
      const canInlineDrop =
        hit &&
        hitBlock &&
        !isWidgetBlock(hitBlock, revealHighlightSyntax, isFencedElementCodeBlock, isSafeLiveUrl, parseBearAttachmentLine) &&
        (hitBlock.kind === 'paragraph' ||
          hitBlock.kind === 'heading' ||
          hitBlock.kind === 'quote' ||
          hitBlock.kind === 'list');
      if (!canInlineDrop || !hit || !hitBlock) {
        const bt = computeDropInsertTarget(root, clientY);
        return bt ? { kind: 'block', insertAt: bt.insertAt, top: bt.top, isCopy } : null;
      }
      const resolved = resolveBlockOffsetAtClientPoint(
        root,
        doc.blocks,
        revealHighlightSyntax,
        hit.el,
        hitBlock,
        hit.idx,
        clientX,
        clientY,
      );
      const globalDest = (blockOffsets[hit.idx] ?? 0) + resolved.offset;
      if (!isCopy && globalDest >= payload.globalStart && globalDest <= payload.globalEnd) return null;
      const caret = measureInlineDropCaret(root, hit.idx, resolved.offset, hit.rect, clientX);
      return { kind: 'inline', blockIndex: hit.idx, offset: resolved.offset, ...caret, isCopy };
    },
    [blockOffsets, doc.blocks, editorRef, revealHighlightSyntax],
  );

  const handleTextDragStart = useCallback(
    (ev: React.DragEvent<HTMLDivElement>) => {
      if (readOnly || mode !== 'live') return;
      const target = ev.target as HTMLElement | null;
      if (
        target?.closest(
          '[data-md-image], [data-kind="whiteboard"], [data-kind="mermaid"], [data-kind="element"], [data-table-col-grip], [data-table-row-grip], [data-table-col-resizer], [data-table-col-resizer-cell], [data-db-interactive], [data-db-ui], [data-db-inspector], [data-md-selection-toolbar], [data-qe-format-bar]',
        )
      ) {
        return;
      }
      const root = editorRef.current;
      const sel = typeof window !== 'undefined' ? window.getSelection() : null;
      if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
      const p1 = resolveBlockSelectionPoint(root, doc.blocks, range.startContainer, range.startOffset);
      const p2 = resolveBlockSelectionPoint(root, doc.blocks, range.endContainer, range.endOffset);
      if (!p1 || !p2) return;
      const [start, end] =
        p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset) ? [p1, p2] : [p2, p1];
      const startBlock = doc.blocks[start.index];
      const endBlock = doc.blocks[end.index];
      if (!startBlock || !endBlock) return;
      const fullMd = getLatestValue();
      const isFullBlocks =
        start.offset <= getBlockContentStart(startBlock) &&
        end.offset >= endBlock.raw.length &&
        (start.index !== end.index ||
          startBlock.kind === 'paragraph' ||
          startBlock.kind === 'heading' ||
          startBlock.kind === 'quote' ||
          startBlock.kind === 'list');
      const adjStartOffset = isFullBlocks ? 0 : start.offset;
      const adjEndOffset = isFullBlocks ? endBlock.raw.length : end.offset;
      const globalStart = (blockOffsets[start.index] ?? 0) + adjStartOffset;
      const globalEnd = (blockOffsets[end.index] ?? 0) + adjEndOffset;
      if (globalEnd <= globalStart) return;
      const rawMarkdown = fullMd.slice(globalStart, globalEnd);
      const plainText = (sel.toString().trim() || rawMarkdown.trim()).replace(/\s+/g, ' ');
      textDragRef.current = {
        startBlock: start.index,
        startOffset: adjStartOffset,
        endBlock: end.index,
        endOffset: adjEndOffset,
        globalStart,
        globalEnd,
        rawMarkdown,
        plainText,
        isFullBlocks,
      };
      dismissSelectionToolbarRef.current?.();
      setIsTextDragging(true);
      dragSourceHighlightCleanupRef.current?.();
      dragSourceHighlightCleanupRef.current = setCustomHighlightRanges('qe-drag-source', [range.cloneRange()]);
      try {
        ev.dataTransfer.setData(TEXT_DRAG_MIME, '1');
        ev.dataTransfer.setData('text/plain', rawMarkdown);
        ev.dataTransfer.effectAllowed = 'copyMove';
      } catch {
        // ignore synthetic test events
      }
      if (typeof ev.dataTransfer?.setDragImage === 'function') {
        try {
          const ghost = document.createElement('div');
          ghost.className = 'qe-drag-ghost qe-root';
          ghost.setAttribute('data-color-scheme', colorScheme ?? 'dark');
          const chars = Array.from(plainText);
          const snippet = chars.slice(0, 26).join('') + (chars.length > 26 ? '…' : '');
          ghost.textContent =
            isFullBlocks && end.index > start.index
              ? `⋮⋮ ${end.index - start.index + 1} 段 · ${snippet}`
              : `⋮⋮ ${snippet}`;
          ghost.style.position = 'fixed';
          ghost.style.top = '-999px';
          ghost.style.left = '-999px';
          document.body.appendChild(ghost);
          ev.dataTransfer.setDragImage(ghost, 14, 14);
          window.requestAnimationFrame(() => ghost.remove());
        } catch {
          // ignore unsupported browsers
        }
      }
    },
    [blockOffsets, colorScheme, dismissSelectionToolbarRef, doc.blocks, editorRef, getLatestValue, mode, readOnly],
  );

  const handleTextDrop = useCallback(
    (ev: React.DragEvent<HTMLDivElement>): boolean => {
      const payload = textDragRef.current;
      if (!payload || readOnly || mode !== 'live') return false;
      ev.preventDefault();
      ev.stopPropagation();
      const isCopy = ev.altKey;
      const hint = textDropHintRef.current ?? computeTextDropHint(ev.clientX, ev.clientY, isCopy);
      clearTextDrag();
      if (!hint) return true;
      const target =
        hint.kind === 'block'
          ? { kind: 'block' as const, insertAt: hint.insertAt }
          : { kind: 'inline' as const, blockIndex: hint.blockIndex, offset: hint.offset };
      const res = computeTextDragTransaction(getLatestValue(), payload, target, blockOffsets, isCopy);
      if (res) {
        applyTransaction({
          nextValue: res.nextValue,
          undoKind: 'boundary',
          nextCursor: { kind: 'idle' },
          afterCursor: res.afterCursor,
          pendingRestoreSel: res.pendingRestoreSel,
          bumpSyncRev: res.bumpSyncRev,
        });
      }
      return true;
    },
    [applyTransaction, blockOffsets, clearTextDrag, computeTextDropHint, getLatestValue, mode, readOnly],
  );

  const fileDragHandlers = {
    onDragEnter: (ev: React.DragEvent<HTMLDivElement>) => {
      if (isTextDragEvent(ev) && !readOnly && mode === 'live') {
        ev.preventDefault();
        const hint = computeTextDropHint(ev.clientX, ev.clientY, ev.altKey);
        textDropHintRef.current = hint;
        setTextDropHint(hint);
        try {
          ev.dataTransfer.dropEffect = hint ? (ev.altKey ? 'copy' : 'move') : 'none';
        } catch {
          // ignore
        }
        return;
      }
      if (onDragOverExternal?.(ev)) return;
      if (!readOnly && onUploadImage && isFileDragEvent(ev)) {
        ev.preventDefault();
        dragDepthRef.current += 1;
        setDragOverImage(true);
        if (mode === 'live') {
          const next = computeDropInsertTarget(editorRef.current, ev.clientY);
          dropTargetRef.current = next;
          setDropTarget((prev) =>
            prev && next && prev.insertAt === next.insertAt && prev.top === next.top ? prev : next,
          );
        }
      }
    },
    onDragOver: (ev: React.DragEvent<HTMLDivElement>) => {
      if (isTextDragEvent(ev) && !readOnly && mode === 'live') {
        ev.preventDefault();
        const hint = computeTextDropHint(ev.clientX, ev.clientY, ev.altKey);
        textDropHintRef.current = hint;
        setTextDropHint((prev) => {
          if (!prev && !hint) return prev;
          if (
            prev &&
            hint &&
            prev.kind === hint.kind &&
            prev.isCopy === hint.isCopy &&
            (prev.kind === 'block' && hint.kind === 'block'
              ? prev.insertAt === hint.insertAt && prev.top === hint.top
              : prev.kind === 'inline' &&
                hint.kind === 'inline' &&
                prev.blockIndex === hint.blockIndex &&
                prev.offset === hint.offset &&
                prev.left === hint.left &&
                prev.top === hint.top)
          ) {
            return prev;
          }
          return hint;
        });
        try {
          ev.dataTransfer.dropEffect = hint ? (ev.altKey ? 'copy' : 'move') : 'none';
        } catch {
          // ignore
        }
        return;
      }
      if (onDragOverExternal?.(ev)) return;
      if (!readOnly && onUploadImage && isFileDragEvent(ev)) {
        ev.preventDefault();
        setDragOverImage(true);
        if (mode === 'live') {
          const next = computeDropInsertTarget(editorRef.current, ev.clientY);
          dropTargetRef.current = next;
          setDropTarget((prev) =>
            prev && next && prev.insertAt === next.insertAt && prev.top === next.top ? prev : next,
          );
        }
      }
    },
    onDragLeave: (ev: React.DragEvent<HTMLDivElement>) => {
      if (!isFileDragEvent(ev) && dragDepthRef.current === 0) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      const rel = ev.relatedTarget as Node | null;
      if (dragDepthRef.current === 0 || !rel || !ev.currentTarget.contains(rel)) {
        clearDragImage();
      }
    },
  };

  return {
    uploadingCount,
    dragOverImage,
    dropTarget,
    dropTargetRef,
    isTextDragging,
    textDropHint,
    handleInsertImageFiles,
    handleTextDragStart,
    handleTextDrop,
    fileDragHandlers,
    clearDragImage,
  };
}
