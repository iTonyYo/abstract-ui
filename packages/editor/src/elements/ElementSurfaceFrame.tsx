/**
 * Unified three-state surface frame (`note` / `editor` / `fullscreen`) shared by
 * inline elements (`qipao.model3d`, `qipao.mermaid`, PDF, future plugins).
 * Eliminates duplicated portal, editor-pane ResizeObserver, IME-safe Escape exit,
 * bottom vertical resize handle, tag badge, and frosted micro-chrome boilerplate.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ElementViewMode } from '@qipao/element-sdk';
import {
  getOverlayNodeTopStackZ,
  isSurfaceOverlayOccluded,
  useElementSurfacePortal,
} from './useElementSurfacePortal.ts';

export interface ElementSurfaceFrameProps {
  title: string;
  height?: number;
  minHeight?: number;
  maxHeight?: number;
  onHeightChange?: (nextHeight: number) => void;
  viewMode: ElementViewMode;
  onChangeViewMode: (next: ElementViewMode) => void;
  colorScheme?: 'dark' | 'light';
  isProtected?: boolean;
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

function focusAnchorChromeButton(ref: React.RefObject<HTMLDivElement | null>): void {
  ref.current?.querySelector<HTMLElement>('.qe-el-chrome-btn')?.focus();
}

export function ElementSurfaceFrame({
  title,
  height = 420,
  minHeight = 260,
  maxHeight = 960,
  onHeightChange,
  viewMode,
  onChangeViewMode,
  colorScheme,
  isProtected = false,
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
  const portalDialogRef = useRef<HTMLDivElement | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const focusRestoreRafRef = useRef<number | null>(null);
  const expanded = viewMode !== 'note';
  useEffect(() => {
    if (expanded && focusRestoreRafRef.current !== null) {
      window.cancelAnimationFrame(focusRestoreRafRef.current);
      focusRestoreRafRef.current = null;
    }
  }, [expanded]);
  const { overlayStyle, overlayScope, portalReady } = useElementSurfacePortal({
    anchorRef,
    overlayRef: portalDialogRef,
    viewMode,
    onExit: () => onChangeViewMode('note'),
  });

  const myOverlayZ =
    viewMode === 'fullscreen'
      ? 10080
      : typeof overlayStyle?.zIndex === 'number' && Number.isFinite(overlayStyle.zIndex)
        ? overlayStyle.zIndex
        : typeof overlayStyle?.zIndex === 'string'
          ? Number.parseInt(overlayStyle.zIndex, 10) || 65
          : 65;
  const myOverlayZRef = useRef(myOverlayZ);
  useLayoutEffect(() => {
    myOverlayZRef.current = myOverlayZ;
  }, [myOverlayZ]);

  useEffect(() => {
    if (!expanded || !portalReady) return;
    if (focusRestoreRafRef.current !== null) {
      window.cancelAnimationFrame(focusRestoreRafRef.current);
      focusRestoreRafRef.current = null;
    }
    const dialogEl = portalDialogRef.current;
    if (!dialogEl) return;
    const anchorEl = anchorRef.current;
    const prevFocused =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const getFocusable = () =>
      Array.from(
        dialogEl.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (el) => el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== 'hidden',
      );
    let openFocusRaf: number | null = null;
    if (
      !dialogEl.contains(document.activeElement) &&
      !isSurfaceOverlayOccluded(dialogEl, myOverlayZRef.current, { ignoreTransientMenus: true })
    ) {
      const first = getFocusable()[0] ?? dialogEl;
      openFocusRaf = window.requestAnimationFrame(() => {
        openFocusRaf = null;
        if (
          dialogEl.isConnected &&
          !dialogEl.contains(document.activeElement) &&
          !isSurfaceOverlayOccluded(dialogEl, myOverlayZRef.current, { ignoreTransientMenus: true })
        ) {
          first.focus();
        }
      });
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Tab' || ev.isComposing || ev.keyCode === 229) return;
      if (document.activeElement?.closest?.('.qe-mermaid-export-menu')) return;
      if (isSurfaceOverlayOccluded(dialogEl, myOverlayZRef.current, { ignoreTransientMenus: true })) {
        return;
      }
      const focusable = getFocusable();
      if (focusable.length === 0) {
        ev.preventDefault();
        dialogEl.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (ev.shiftKey) {
        if (!active || !dialogEl.contains(active) || active === first) {
          ev.preventDefault();
          last.focus();
        }
      } else if (!active || !dialogEl.contains(active) || active === last) {
        ev.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      if (openFocusRaf !== null) {
        window.cancelAnimationFrame(openFocusRaf);
        openFocusRaf = null;
      }
      window.removeEventListener('keydown', onKey);
      if (focusRestoreRafRef.current !== null) {
        window.cancelAnimationFrame(focusRestoreRafRef.current);
        focusRestoreRafRef.current = null;
      }
      const rafId = window.requestAnimationFrame(() => {
        if (focusRestoreRafRef.current !== rafId) return;
        focusRestoreRafRef.current = null;
        if (
          prevFocused &&
          prevFocused !== document.body &&
          prevFocused.isConnected &&
          prevFocused.getClientRects().length > 0
        ) {
          if (
            !isSurfaceOverlayOccluded(prevFocused, getOverlayNodeTopStackZ(prevFocused), {
              ignoreTransientMenus: true,
              includeFloatingWindows: true,
            })
          ) {
            prevFocused.focus();
          }
        } else if (
          anchorEl &&
          anchorEl.isConnected &&
          anchorEl.getClientRects().length > 0 &&
          !isSurfaceOverlayOccluded(anchorEl, getOverlayNodeTopStackZ(anchorEl), {
            ignoreTransientMenus: true,
            includeFloatingWindows: true,
          })
        ) {
          focusAnchorChromeButton(anchorRef);
        }
      });
      focusRestoreRafRef.current = rafId;
    };
  }, [expanded, portalReady]);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const startHeightResize = (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (!onHeightChange || readOnly || expanded || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    cleanupDragRef.current?.();
    const pointerId = ev.pointerId;
    const handle = ev.currentTarget;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events
    }
    const startY = ev.clientY;
    const startH = height;
    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      const next = Math.max(minHeight, Math.min(maxHeight, Math.round(startH + (moveEv.clientY - startY))));
      onHeightChange(next);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      } catch {
        // ignore synthetic events
      }
      if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
    };
    const onUp = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      cleanup();
    };
    const onCancel = (cancelEv: PointerEvent) => {
      if (cancelEv.pointerId !== pointerId) return;
      cleanup();
      onHeightChange(startH);
    };
    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const frameContent = (
    <div
      className={`qe-el-frame${expanded ? ' is-expanded' : ''}${className ? ` ${className}` : ''}`}
      style={expanded ? undefined : { height: `${height}px` }}
      data-color-scheme={colorScheme}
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
          aria-label={viewMode === 'editor' ? '还原至正文' : '编辑区展开'}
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
          aria-label={viewMode === 'fullscreen' ? '还原退出全屏' : '全屏显示'}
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
      {!readOnly && !expanded && onHeightChange && (
        <button
          type="button"
          className="qe-el-resize-handle"
          aria-label={`拖动调整${title}高度`}
          title={`拖动调整${title}高度`}
          onPointerDown={startHeightResize}
        />
      )}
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

  return (
    <>
      <div
        ref={anchorRef}
        className="qe-el-expanded-placeholder"
        style={{ height: `${height}px` }}
        aria-hidden="true"
      >
        {title}（{isFull ? '全屏查看中' : '展开查看中'}）
      </div>
      {portalReady &&
        createPortal(
          <div
            ref={portalDialogRef}
            tabIndex={-1}
            className={`${isFull ? 'qe-wb-fullscreen-backdrop' : 'qe-wb-editor-backdrop'} qe-root qe-wb-portal`}
            data-color-scheme={colorScheme}
            data-overlay-scope={overlayScope}
            data-protected={isProtected ? '1' : undefined}
            data-boot-safe-overlay={isProtected ? undefined : '1'}
            data-qpw-escape-guard=""
            {...(isFull ? { 'data-el-fullscreen-overlay': '' } : { 'data-el-editor-overlay': '' })}
            style={
              isFull
                ? undefined
                : (overlayStyle ?? { top: 0, left: 0, width: '100vw', height: '100vh' })
            }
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
