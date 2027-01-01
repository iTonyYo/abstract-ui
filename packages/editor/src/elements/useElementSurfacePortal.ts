/**
 * Shared portal geometry + IME-safe Escape hook for three-state elements (`note` / `editor` / `fullscreen`).
 * Measures the nearest editor pane (`.ed-main-pane`, `.ed-portal-main`, or `.ed-doc-popup-body`,
 * falling back to the viewport) synchronously inside `useLayoutEffect` before paint so expanding
 * to `editor` mode never flashes a fullscreen frame or renders invisible inside popups/portals.
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ElementViewMode } from '@qipao/element-sdk';

export interface ElementEditorRect {
  top: number;
  left: number;
  width: number;
  height: number;
  zIndex?: number;
}

export type ElementOverlayScope = 'main' | 'popup' | 'viewport';

const EDITOR_PANE_SELECTOR = '.ed-main-pane, .ed-portal-main, .ed-doc-popup-body';
export const SURFACE_OVERLAY_SELECTOR =
  '[data-el-editor-overlay], [data-el-fullscreen-overlay], [data-wb-editor-overlay], [data-wb-fullscreen-overlay], [data-pdf-editor-overlay], [data-pdf-fullscreen-overlay]';
const emptySubscribe = () => () => {};
const getClientTrue = () => true;
const getServerFalse = () => false;

let nextOverlayToken = 1;
const activeOverlayStack: number[] = [];

function isOverlayNodeVisibleInteractive(el: HTMLElement): boolean {
  if (!el.isConnected || el.getClientRects().length === 0 || el.closest('[inert]')) return false;
  if (window.getComputedStyle(el).pointerEvents === 'none') return false;
  let cur: Element | null = el;
  while (cur && cur !== document.documentElement) {
    const cs = window.getComputedStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
      return false;
    }
    cur = cur.parentElement;
  }
  return true;
}

export function getOverlayNodeTopStackZ(el: HTMLElement): number {
  let cur: HTMLElement | null = el;
  let topZ = 0;
  while (cur && cur !== document.body) {
    const cs = window.getComputedStyle(cur);
    const p = cur.parentElement;
    const pDisplay = p ? window.getComputedStyle(p).display : '';
    const isFlexOrGridChild =
      pDisplay === 'flex' ||
      pDisplay === 'inline-flex' ||
      pDisplay === 'grid' ||
      pDisplay === 'inline-grid';
    const parsed =
      (cs.position !== 'static' || isFlexOrGridChild) && cs.zIndex !== 'auto'
        ? Number.parseInt(cs.zIndex || '', 10)
        : NaN;
    if (Number.isFinite(parsed) && parsed >= 0) {
      topZ = parsed;
    } else if (
      (cs.transform && cs.transform !== 'none') ||
      (cs.filter && cs.filter !== 'none') ||
      (cs.backdropFilter && cs.backdropFilter !== 'none') ||
      ((cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter &&
        (cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter !== 'none') ||
      cs.isolation === 'isolate' ||
      (cs.mixBlendMode && cs.mixBlendMode !== 'normal') ||
      (cs.clipPath && cs.clipPath !== 'none') ||
      (cs.perspective && cs.perspective !== 'none') ||
      (Boolean(cs.opacity) && cs.opacity !== '1' && Number.parseFloat(cs.opacity) < 1) ||
      (Boolean(cs.contain) && /(?:^|\s)(?:layout|paint|strict|content)(?:\s|$)/.test(cs.contain)) ||
      (Boolean(cs.willChange) &&
        /(?:^|,|\s)(?:transform|opacity|filter|backdrop-filter|isolation|mix-blend-mode|clip-path|perspective|contain)(?:,|\s|$)/.test(
          cs.willChange,
        ))
    ) {
      topZ = 0;
    }
    cur = cur.parentElement;
  }
  return topZ;
}

export function isSurfaceOverlayOccluded(
  myRootEl: HTMLElement | null,
  myZ: number,
  options?: { ignoreTransientMenus?: boolean; includeFloatingWindows?: boolean },
): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const blockerSelector = options?.ignoreTransientMenus
    ? '[data-vault-gate="1"], [data-launcher-palette="1"], [data-qpw-modal="true"]'
    : '[data-vault-gate="1"], [data-doc-ctx-submenu="1"], [data-launcher-palette="1"], [data-qpw-modal="true"], .qe-tree-ctx-menu, .qe-pdf-dl-menu, .qe-mermaid-export-menu, .qe-fmt-menu';
  const blockers = document.querySelectorAll<HTMLElement>(blockerSelector);
  for (const b of blockers) {
    if (b === myRootEl || (myRootEl && b.contains(myRootEl))) continue;
    if (isOverlayNodeVisibleInteractive(b)) return true;
  }
  const peerOverlays = document.querySelectorAll<HTMLElement>(SURFACE_OVERLAY_SELECTOR);
  for (const peer of peerOverlays) {
    if (
      peer === myRootEl ||
      (myRootEl && peer.contains(myRootEl)) ||
      !isOverlayNodeVisibleInteractive(peer)
    ) {
      continue;
    }
    const pZ = getOverlayNodeTopStackZ(peer);
    if (
      pZ > myZ ||
      (pZ === myZ &&
        myRootEl &&
        Boolean(myRootEl.compareDocumentPosition(peer) & Node.DOCUMENT_POSITION_FOLLOWING))
    ) {
      return true;
    }
  }
  const guards = document.querySelectorAll<HTMLElement>('[data-qpw-escape-guard]');
  for (const g of guards) {
    if (
      g === myRootEl ||
      (myRootEl && g.contains(myRootEl)) ||
      g.matches(SURFACE_OVERLAY_SELECTOR) ||
      !isOverlayNodeVisibleInteractive(g)
    ) {
      continue;
    }
    if (
      options?.ignoreTransientMenus &&
      g.matches(
        '.qe-pdf-dl-menu, .qe-mermaid-export-menu, .qe-fmt-menu, .qe-tree-ctx-menu, [data-doc-ctx-submenu="1"]',
      )
    ) {
      continue;
    }
    const gZ = getOverlayNodeTopStackZ(g);
    if (
      gZ > myZ ||
      (gZ === myZ &&
        (!myRootEl || Boolean(myRootEl.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING)))
    ) {
      return true;
    }
  }
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]');
  for (const dlg of dialogs) {
    if (
      dlg === myRootEl ||
      (myRootEl && dlg.contains(myRootEl)) ||
      dlg.classList.contains('qe-wb-portal') ||
      dlg.matches(SURFACE_OVERLAY_SELECTOR) ||
      !isOverlayNodeVisibleInteractive(dlg)
    ) {
      continue;
    }
    const dlgZ = getOverlayNodeTopStackZ(dlg);
    if (
      dlgZ > myZ ||
      (dlgZ === myZ &&
        (!myRootEl || Boolean(myRootEl.compareDocumentPosition(dlg) & Node.DOCUMENT_POSITION_FOLLOWING)))
    ) {
      return true;
    }
  }
  if (options?.includeFloatingWindows) {
    const wins = document.querySelectorAll<HTMLElement>('.qpw-window');
    for (const w of wins) {
      if (
        w === myRootEl ||
        (myRootEl && (w.contains(myRootEl) || myRootEl.contains(w))) ||
        !isOverlayNodeVisibleInteractive(w)
      ) {
        continue;
      }
      const wZ = getOverlayNodeTopStackZ(w);
      if (
        wZ > myZ ||
        (wZ === myZ &&
          (!myRootEl || Boolean(myRootEl.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING)))
      ) {
        return true;
      }
    }
  }
  return false;
}

function detectOverlayScope(pane: HTMLElement | null): ElementOverlayScope {
  if (!pane) return 'viewport';
  return pane.matches('.ed-doc-popup-body') ? 'popup' : 'main';
}

function readPopupOverlayZIndex(pane: HTMLElement | null): number | undefined {
  if (!pane || !pane.matches('.ed-doc-popup-body')) return undefined;
  const winEl = pane.closest<HTMLElement>('.qpw-window');
  if (!winEl) return 10040;
  const parsed = Number.parseInt(window.getComputedStyle(winEl).zIndex || '', 10);
  // `.qpw-window` portals earlier into `document.body` than element overlays, so matching `zIndex`
  // stacks cleanly above its own popup while remaining strictly beneath any higher-zIndex popup.
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 10040;
}

export function measureEditorPaneRect(anchorEl: HTMLElement | null): ElementEditorRect | null {
  if (typeof window === 'undefined') return null;
  const pane = anchorEl?.closest<HTMLElement>(EDITOR_PANE_SELECTOR) ?? null;
  if (!pane) {
    return { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };
  }
  const r = pane.getBoundingClientRect();
  const zIndex = readPopupOverlayZIndex(pane);
  return {
    top: r.top,
    left: r.left,
    width: r.width,
    height: r.height,
    ...(zIndex !== undefined ? { zIndex } : {}),
  };
}

export function useElementSurfacePortal(params: {
  anchorRef: React.RefObject<HTMLElement | null>;
  overlayRef?: React.RefObject<HTMLElement | null>;
  viewMode: ElementViewMode;
  onExit: () => void;
  escapeDisabled?: boolean;
}): {
  editorRect: ElementEditorRect | null;
  overlayStyle: React.CSSProperties | undefined;
  overlayScope: ElementOverlayScope;
  portalReady: boolean;
} {
  const { anchorRef, overlayRef, viewMode, onExit, escapeDisabled = false } = params;
  const expanded = viewMode !== 'note';
  const overlayRefLatest = useRef(overlayRef);
  useLayoutEffect(() => {
    overlayRefLatest.current = overlayRef;
  }, [overlayRef]);
  const [editorRect, setEditorRect] = useState<ElementEditorRect | null>(null);
  const [overlayScope, setOverlayScope] = useState<ElementOverlayScope>('main');
  const portalReady = useSyncExternalStore(emptySubscribe, getClientTrue, getServerFalse);
  const onExitRef = useRef(onExit);
  const escapeDisabledRef = useRef(escapeDisabled);
  const overlayZRef = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    onExitRef.current = onExit;
    escapeDisabledRef.current = escapeDisabled;
    overlayZRef.current = viewMode === 'editor' ? editorRect?.zIndex : undefined;
  });

  useLayoutEffect(() => {
    if (!expanded) return;
    const pane = anchorRef.current?.closest<HTMLElement>(EDITOR_PANE_SELECTOR) ?? null;
    const nextScope = detectOverlayScope(pane);
    setOverlayScope((prev) => (prev === nextScope ? prev : nextScope));
  }, [anchorRef, expanded]);

  useLayoutEffect(() => {
    if (viewMode !== 'editor') {
      return;
    }
    const pane = anchorRef.current?.closest<HTMLElement>(EDITOR_PANE_SELECTOR) ?? null;
    const winEl = pane?.matches('.ed-doc-popup-body')
      ? pane.closest<HTMLElement>('.qpw-window')
      : null;
    const sync = () => {
      if (pane && !pane.isConnected) return;
      const zIndex = readPopupOverlayZIndex(pane);
      const next: ElementEditorRect = pane
        ? (() => {
            const r = pane.getBoundingClientRect();
            return {
              top: r.top,
              left: r.left,
              width: r.width,
              height: r.height,
              ...(zIndex !== undefined ? { zIndex } : {}),
            };
          })()
        : { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };
      setEditorRect((prev) =>
        prev &&
        prev.top === next.top &&
        prev.left === next.left &&
        prev.width === next.width &&
        prev.height === next.height &&
        prev.zIndex === next.zIndex
          ? prev
          : next,
      );
    };
    sync();
    window.addEventListener('resize', sync);
    const ro = pane && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (pane) ro?.observe(pane);
    const mo =
      winEl && typeof MutationObserver !== 'undefined' ? new MutationObserver(sync) : null;
    if (winEl) {
      mo?.observe(winEl, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    return () => {
      window.removeEventListener('resize', sync);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [anchorRef, viewMode]);

  useEffect(() => {
    if (!expanded) return;
    const token = nextOverlayToken++;
    activeOverlayStack.push(token);
    const onKey = (ev: KeyboardEvent) => {
      if (
        ev.key !== 'Escape' ||
        ev.defaultPrevented ||
        ev.isComposing ||
        ev.keyCode === 229 ||
        escapeDisabledRef.current
      ) {
        return;
      }
      const myZ =
        typeof overlayZRef.current === 'number' && Number.isFinite(overlayZRef.current)
          ? overlayZRef.current
          : viewMode === 'fullscreen'
            ? 10080
            : 65;
      const myRootEl =
        overlayRefLatest.current?.current ??
        document.querySelector<HTMLElement>(
          viewMode === 'fullscreen'
            ? '[data-el-fullscreen-overlay], [data-wb-fullscreen-overlay], [data-pdf-fullscreen-overlay]'
            : '[data-el-editor-overlay], [data-wb-editor-overlay], [data-pdf-editor-overlay]',
        );
      if (isSurfaceOverlayOccluded(myRootEl, myZ)) return;
      const targetEl = ev.target instanceof Element ? ev.target : null;
      if (
        targetEl &&
        myRootEl?.contains(targetEl) &&
        targetEl.closest('[data-qpw-inline-edit="true"]')
      ) {
        return;
      }
      const peerOverlays = document.querySelectorAll<HTMLElement>(SURFACE_OVERLAY_SELECTOR);
      if (
        peerOverlays.length <= 1 &&
        activeOverlayStack[activeOverlayStack.length - 1] !== token
      ) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      onExitRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      const idx = activeOverlayStack.indexOf(token);
      if (idx >= 0) activeOverlayStack.splice(idx, 1);
    };
  }, [expanded, viewMode]);

  const effectiveRect = viewMode === 'editor' ? editorRect : null;
  const overlayStyle: React.CSSProperties | undefined = effectiveRect
    ? {
        top: `${effectiveRect.top}px`,
        left: `${effectiveRect.left}px`,
        width: `${effectiveRect.width}px`,
        height: `${effectiveRect.height}px`,
        ...(effectiveRect.zIndex !== undefined ? { zIndex: effectiveRect.zIndex } : {}),
      }
    : undefined;

  return { editorRect: effectiveRect, overlayStyle, overlayScope, portalReady };
}
