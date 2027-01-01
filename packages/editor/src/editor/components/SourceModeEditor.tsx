/**
 * Independent `mode === 'source'` editor surface with auto-growing textarea height,
 * image paste/drop upload, and Markdown source shortcuts.
 */

import { useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { extractClipboardImageFiles } from '../../ActiveLiveBlock.tsx';
import type { EditorLabels } from '../../types.ts';
import type { EditorSession } from '../model/session-store.ts';
import {
  applyFormatCommandToState,
  resolveBlockFormatShortcut,
  resolveInlineShortcut,
} from '../model/format-commands.ts';

export interface SourceModeEditorProps {
  session: EditorSession;
  colorScheme?: 'dark' | 'light';
  className?: string;
  measureStyle?: React.CSSProperties;
  measureWidth?: number | 'full' | null;
  labels: EditorLabels;
  dragOverImage: boolean;
  uploadingCount: number;
  fileDragHandlers: {
    onDragEnter: (ev: React.DragEvent<HTMLDivElement>) => void;
    onDragOver: (ev: React.DragEvent<HTMLDivElement>) => void;
    onDragLeave: (ev: React.DragEvent<HTMLDivElement>) => void;
  };
  clearDragImage: () => void;
  onDropExternal?: (ev: React.DragEvent<HTMLDivElement>, insertAtBlockIndex: number | null) => boolean;
  onUploadImage?: (
    file: File,
  ) => Promise<{ url: string; alt?: string; fileName?: string; mimeType?: string } | null>;
  onInsertImageFiles: (files: File[]) => Promise<void>;
  onFlush?: () => void;
}

export function SourceModeEditor({
  session,
  colorScheme,
  className,
  measureStyle,
  measureWidth,
  labels,
  dragOverImage,
  uploadingCount,
  fileDragHandlers,
  clearDragImage,
  onDropExternal,
  onUploadImage,
  onInsertImageFiles,
  onFlush,
}: SourceModeEditorProps) {
  const { value, readOnly, sourceTextareaRef, emitLocalChange } = session;

  // Auto-grow source textarea to fit the entire document without clipping lines.
  useLayoutEffect(() => {
    const el = sourceTextareaRef.current;
    if (!el) return;
    if (
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('field-sizing', 'content')
    ) {
      el.style.height = '';
      return;
    }
    const findScrollAncestors = (node: HTMLElement | null): HTMLElement[] => {
      const out: HTMLElement[] = [];
      let cur = node?.parentElement ?? null;
      while (cur) {
        const oy = window.getComputedStyle(cur).overflowY;
        if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') out.push(cur);
        cur = cur.parentElement;
      }
      return out;
    };
    const syncHeight = () => {
      const scrollers = findScrollAncestors(el);
      const prevTops = scrollers.map((s) => s.scrollTop);
      const prevWinX = window.scrollX;
      const prevWinY = window.scrollY;
      el.style.height = 'auto';
      el.style.height = `${Math.max(420, el.scrollHeight)}px`;
      for (let i = 0; i < scrollers.length; i += 1) {
        scrollers[i]!.scrollTop = prevTops[i]!;
      }
      if (window.scrollX !== prevWinX || window.scrollY !== prevWinY) {
        window.scrollTo(prevWinX, prevWinY);
      }
    };
    syncHeight();
    window.addEventListener('resize', syncHeight);
    const parentEl = el.parentElement;
    const ro =
      parentEl && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => syncHeight())
        : null;
    if (ro && parentEl) ro.observe(parentEl);
    return () => {
      window.removeEventListener('resize', syncHeight);
      ro?.disconnect();
    };
  }, [value, measureWidth, sourceTextareaRef]);

  return (
    <div
      className={`qe-root qe-editor${dragOverImage ? ' is-drag-image' : ''}${className ? ` ${className}` : ''}`}
      data-color-scheme={colorScheme}
      data-editor-mode="source"
      style={measureStyle}
      {...fileDragHandlers}
      onDrop={(ev) => {
        clearDragImage();
        if (onDropExternal?.(ev, null)) return;
        const imgs = extractClipboardImageFiles(ev.dataTransfer);
        if (imgs.length > 0 && onUploadImage && !readOnly) {
          ev.preventDefault();
          void onInsertImageFiles(imgs);
        }
      }}
    >
      {uploadingCount > 0 &&
        (() => {
          const banner = (
            <div className="qe-root qe-upload-banner" data-color-scheme={colorScheme} role="status">
              <span className="qe-upload-banner-text">正在上传媒体…</span>
            </div>
          );
          return typeof document !== 'undefined' ? createPortal(banner, document.body) : banner;
        })()}
      <textarea
        ref={sourceTextareaRef}
        className="qe-source-textarea"
        value={value}
        readOnly={readOnly}
        placeholder={labels.sourcePlaceholder}
        aria-label="Markdown 源码编辑区"
        onChange={(ev) =>
          emitLocalChange(ev.target.value, 'typing', {
            activeIndex: null,
            selStart: ev.target.selectionStart,
            selEnd: ev.target.selectionEnd,
            virtualEmptyIndex: null,
          })
        }
        onBlur={() => onFlush?.()}
        onPaste={(ev) => {
          if (readOnly || !onUploadImage) return;
          const imgs = extractClipboardImageFiles(ev.clipboardData);
          if (imgs.length > 0) {
            ev.preventDefault();
            void onInsertImageFiles(imgs);
          }
        }}
        onKeyDown={(ev) => {
          if (readOnly || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
          const cmd = resolveInlineShortcut(ev) ?? resolveBlockFormatShortcut(ev);
          if (!cmd) return;
          ev.preventDefault();
          const ta = ev.currentTarget;
          const next = applyFormatCommandToState(
            {
              value: ta.value,
              selectionStart: ta.selectionStart,
              selectionEnd: ta.selectionEnd,
            },
            cmd,
            ta.value,
          );
          emitLocalChange(next.value, 'boundary', {
            activeIndex: null,
            selStart: next.selectionStart,
            selEnd: next.selectionEnd,
            virtualEmptyIndex: null,
          });
          window.requestAnimationFrame(() => {
            ta.setSelectionRange(next.selectionStart, next.selectionEnd);
          });
        }}
      />
    </div>
  );
}
