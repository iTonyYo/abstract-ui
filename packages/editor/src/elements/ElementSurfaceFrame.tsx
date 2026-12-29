/**
 * Unified three-state surface frame (`note` / `editor` / `fullscreen`) shared by
 * inline elements (`qipao.model3d`, PDF, future plugins). Eliminates duplicated portal,
 * `.ed-main-pane` ResizeObserver, Escape exit, tag badge, and micro-chrome boilerplate.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ElementViewMode } from '@qipao/element-sdk';

export interface ElementSurfaceFrameProps {
  title: string;
  height?: number;
  viewMode: ElementViewMode;
  onChangeViewMode: (next: ElementViewMode) => void;
  readOnly?: boolean;
  tagCount?: number;
  onTag?: (anchorEl: HTMLElement) => void;
  onDownload?: () => void;
  onDelete?: () => void;
  onToggleSource?: () => void;
  extraChrome?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function ElementSurfaceFrame({
  title,
  height = 420,
  viewMode,
  onChangeViewMode,
  readOnly = false,
  tagCount = 0,
  onTag,
  onDownload,
  onDelete,
  onToggleSource,
  extraChrome,
  children,
  className,
}: ElementSurfaceFrameProps) {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const [editorRect, setEditorRect] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const expanded = viewMode !== 'note';

  useLayoutEffect(() => {
    if (viewMode !== 'editor') return;
    const pane = anchorRef.current?.closest<HTMLElement>('.ed-main-pane');
    if (!pane) return;
    const sync = () => {
      const r = pane.getBoundingClientRect();
      setEditorRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    sync();
    window.addEventListener('resize', sync);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(pane);
    return () => {
      window.removeEventListener('resize', sync);
      ro?.disconnect();
    };
  }, [viewMode]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onChangeViewMode('note');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded, onChangeViewMode]);

  const frameContent = (
    <div
      className={`qe-el-frame${expanded ? ' is-expanded' : ''}${className ? ` ${className}` : ''}`}
      style={expanded ? undefined : { height: `${height}px` }}
      data-db-interactive=""
    >
      <div className="qe-el-frame-chrome" data-db-ui="" role="toolbar" aria-label={`${title} 工具条`}>
        {extraChrome}
        {tagCount > 0 || (!readOnly && onTag) ? (
          <button
            type="button"
            className="qe-el-chrome-btn"
            aria-label={tagCount > 0 ? `查看标签 (${tagCount})` : '添加标签'}
            onClick={(ev) => {
              ev.stopPropagation();
              onTag?.(ev.currentTarget);
            }}
          >
            {tagCount > 0 ? `#${tagCount}` : '#'}
          </button>
        ) : null}
        <button
          type="button"
          className={`qe-el-chrome-btn${viewMode === 'editor' ? ' is-active' : ''}`}
          aria-pressed={viewMode === 'editor'}
          onClick={(ev) => {
            ev.stopPropagation();
            onChangeViewMode(viewMode === 'editor' ? 'note' : 'editor');
          }}
        >
          {viewMode === 'editor' ? '正文' : '展开'}
        </button>
        <button
          type="button"
          className={`qe-el-chrome-btn${viewMode === 'fullscreen' ? ' is-active' : ''}`}
          aria-pressed={viewMode === 'fullscreen'}
          onClick={(ev) => {
            ev.stopPropagation();
            onChangeViewMode(viewMode === 'fullscreen' ? 'note' : 'fullscreen');
          }}
        >
          {viewMode === 'fullscreen' ? '还原' : '全屏'}
        </button>
        {onDownload && (
          <button
            type="button"
            className="qe-el-chrome-btn"
            onClick={(ev) => {
              ev.stopPropagation();
              onDownload();
            }}
          >
            下载
          </button>
        )}
        {!readOnly && onToggleSource && (
          <button
            type="button"
            className="qe-el-chrome-btn"
            onClick={(ev) => {
              ev.stopPropagation();
              onToggleSource();
            }}
          >
            源码
          </button>
        )}
        {!readOnly && onDelete && (
          <button
            type="button"
            className="qe-el-chrome-btn is-danger"
            aria-label="删除"
            onClick={(ev) => {
              ev.stopPropagation();
              onDelete();
            }}
          >
            ×
          </button>
        )}
      </div>
      <div className="qe-el-frame-body">{children}</div>
    </div>
  );

  if (!expanded || typeof document === 'undefined') {
    return (
      <div ref={anchorRef} className="qe-el-anchor">
        {frameContent}
      </div>
    );
  }

  const isFull = viewMode === 'fullscreen';
  const overlayStyle =
    !isFull && editorRect
      ? {
          top: `${editorRect.top}px`,
          left: `${editorRect.left}px`,
          width: `${editorRect.width}px`,
          height: `${editorRect.height}px`,
        }
      : undefined;

  return (
    <>
      <div
        ref={anchorRef}
        className="qe-el-slot-skeleton"
        style={{ height: `${height}px` }}
        aria-hidden="true"
      >
        {title}（{isFull ? '全屏查看中' : '展开查看中'}）
      </div>
      {createPortal(
        <div
          className={`${isFull ? 'qe-wb-fullscreen-backdrop' : 'qe-wb-editor-backdrop'} qe-root qe-wb-portal`}
          style={overlayStyle}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <div className="qe-wb-backdrop-glass" aria-hidden="true" />
          {frameContent}
        </div>,
        document.body,
      )}
    </>
  );
}
