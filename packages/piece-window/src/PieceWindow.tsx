import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import type {
  PieceAnchorPlacement,
  PieceAnchorRect,
  PiecePosition,
  PieceSize,
  PieceWindowProps,
} from './types.ts';
import { useOptionalPieceStack } from './usePieceStack.ts';

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const RESIZE_DIRS: ReadonlyArray<ResizeDir> = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
type SidePlacement = Exclude<PieceAnchorPlacement, 'auto'>;

interface StoredWindowGeom {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

const EDGE_MARGIN = 12;
const TITLE_VISIBLE_X = 72;

export function captureAnchorRect(el: Element | null | undefined): PieceAnchorRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    top: r.top,
    left: r.left,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

function readAnchorRect(
  anchor: HTMLElement | PieceAnchorRect | null | undefined,
): PieceAnchorRect | null {
  if (!anchor) return null;
  if ('getBoundingClientRect' in anchor) {
    if (!anchor.isConnected) return null;
    return captureAnchorRect(anchor);
  }
  return anchor;
}

function rectIntersectionArea(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  b: PieceAnchorRect,
): number {
  const overlapW = Math.max(0, Math.min(ax + aw, b.right) - Math.max(ax, b.left));
  const overlapH = Math.max(0, Math.min(ay + ah, b.bottom) - Math.max(ay, b.top));
  return overlapW * overlapH;
}

function clampIntoBounds(
  raw: PiecePosition,
  winW: number,
  winH: number,
  viewportW: number,
  viewportH: number,
): PiecePosition {
  return {
    x: Math.round(Math.max(EDGE_MARGIN, Math.min(viewportW - winW - EDGE_MARGIN, raw.x))),
    y: Math.round(Math.max(EDGE_MARGIN, Math.min(viewportH - winH - EDGE_MARGIN, raw.y))),
  };
}

export function computeAnchoredPiecePosition(
  anchorRect: PieceAnchorRect,
  winW: number,
  winH: number,
  viewportW: number,
  viewportH: number,
  preferred: PieceAnchorPlacement,
  gap: number,
  avoidRects: ReadonlyArray<PieceAnchorRect> = [],
): PiecePosition {
  const sides: readonly SidePlacement[] = ['right', 'left', 'bottom', 'top'];
  const candidates: Record<SidePlacement, PiecePosition> = {
    right: { x: anchorRect.right + gap, y: anchorRect.top - 10 },
    left: { x: anchorRect.left - gap - winW, y: anchorRect.top - 10 },
    bottom: { x: anchorRect.left, y: anchorRect.bottom + gap },
    top: { x: anchorRect.left, y: anchorRect.top - gap - winH },
  };
  const clearances: Record<SidePlacement, number> = {
    right: viewportW - EDGE_MARGIN - (anchorRect.right + gap),
    left: anchorRect.left - gap - EDGE_MARGIN,
    bottom: viewportH - EDGE_MARGIN - (anchorRect.bottom + gap),
    top: anchorRect.top - gap - EDGE_MARGIN,
  };
  const fits = (side: SidePlacement): boolean => {
    const p = candidates[side];
    if (side === 'right') return p.x + winW <= viewportW - EDGE_MARGIN;
    if (side === 'left') return p.x >= EDGE_MARGIN;
    if (side === 'bottom') return p.y + winH <= viewportH - EDGE_MARGIN;
    return p.y >= EDGE_MARGIN;
  };

  if (preferred !== 'auto') {
    const order: SidePlacement[] = [preferred, ...sides.filter((s) => s !== preferred)];
    const chosen = order.find(fits) ?? preferred;
    return clampIntoBounds(candidates[chosen], winW, winH, viewportW, viewportH);
  }

  // Smart decision tree:
  // 1) Fully fits inside viewport with zero overlap over the trigger button
  // 2) Minimum overlap area with protected obstacles (e.g. visible route map)
  // 3) Minimum overlap area with the trigger button
  // 4) Horizontal side-by-side layout preferred over vertical when tied
  // 5) Largest available clearance
  const scored = sides.map((side) => {
    const clamped = clampIntoBounds(candidates[side], winW, winH, viewportW, viewportH);
    const anchorOverlap = rectIntersectionArea(clamped.x, clamped.y, winW, winH, anchorRect);
    let obstacleOverlap = 0;
    for (const rect of avoidRects) {
      obstacleOverlap += rectIntersectionArea(clamped.x, clamped.y, winW, winH, rect);
    }
    const isHorizontal = side === 'right' || side === 'left';
    const tier = fits(side) && anchorOverlap === 0 ? 0 : 1;
    return {
      side,
      clamped,
      tier,
      obstacleOverlap,
      anchorOverlap,
      isHorizontal,
      clearance: clearances[side],
    };
  });

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.obstacleOverlap !== b.obstacleOverlap) return a.obstacleOverlap - b.obstacleOverlap;
    if (a.anchorOverlap !== b.anchorOverlap) return a.anchorOverlap - b.anchorOverlap;
    if (a.isHorizontal !== b.isHorizontal) return a.isHorizontal ? -1 : 1;
    return b.clearance - a.clearance;
  });

  return scored[0]!.clamped;
}

export function applyMagneticAnchorSnap(
  pos: PiecePosition,
  anchorRect: PieceAnchorRect,
  winW: number,
  winH: number,
  gap: number,
  threshold: number,
): { pos: PiecePosition; snapped: boolean } {
  let x = pos.x;
  let y = pos.y;
  let snapped = false;

  const overlapsY = y + winH >= anchorRect.top - threshold && y <= anchorRect.bottom + threshold;
  const overlapsX = x + winW >= anchorRect.left - threshold && x <= anchorRect.right + threshold;

  if (overlapsY) {
    const snapRight = anchorRect.right + gap;
    const snapLeft = anchorRect.left - gap - winW;
    if (Math.abs(x - snapRight) <= threshold) {
      x = snapRight;
      snapped = true;
    } else if (Math.abs(x - snapLeft) <= threshold) {
      x = snapLeft;
      snapped = true;
    }
    const snapTopAlign = anchorRect.top - 10;
    if (snapped && Math.abs(y - snapTopAlign) <= threshold) {
      y = snapTopAlign;
    }
  }

  if (overlapsX && !snapped) {
    const snapBottom = anchorRect.bottom + gap;
    const snapTop = anchorRect.top - gap - winH;
    if (Math.abs(y - snapBottom) <= threshold) {
      y = snapBottom;
      snapped = true;
    } else if (Math.abs(y - snapTop) <= threshold) {
      y = snapTop;
      snapped = true;
    }
    if (snapped && Math.abs(x - anchorRect.left) <= threshold) {
      x = anchorRect.left;
    }
  }

  return { pos: { x: Math.round(x), y: Math.round(y) }, snapped };
}

let cachedSupportsDvh: boolean | null = null;
function supportsDvh(): boolean {
  if (cachedSupportsDvh !== null) return cachedSupportsDvh;
  if (typeof window === 'undefined' || typeof CSS === 'undefined' || typeof CSS.supports !== 'function') {
    return true;
  }
  cachedSupportsDvh = CSS.supports('height', '1dvh');
  return cachedSupportsDvh;
}

function toCssSize(value: number | string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'number') return `${value}px`;
  if (value.includes('dvh') && !supportsDvh()) {
    return value.replace(/(\d)dvh\b/g, '$1vh');
  }
  return value;
}

function clampToViewport(
  pos: PiecePosition,
  winW: number,
  winH: number,
  viewportW: number,
  viewportH: number,
): PiecePosition {
  const isNarrow = viewportW <= 640 && winW <= viewportW - EDGE_MARGIN * 2;
  const minX = isNarrow ? EDGE_MARGIN : -Math.max(0, winW - TITLE_VISIBLE_X);
  const maxX = isNarrow
    ? Math.max(EDGE_MARGIN, viewportW - winW - EDGE_MARGIN)
    : Math.max(EDGE_MARGIN, viewportW - TITLE_VISIBLE_X);
  const minY = EDGE_MARGIN;
  const maxY = Math.max(EDGE_MARGIN, viewportH - Math.min(48, winH || 48) - EDGE_MARGIN);
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, pos.x))),
    y: Math.round(Math.max(minY, Math.min(maxY, pos.y))),
  };
}

function computeCenteredPosition(
  winW: number,
  winH: number,
  viewportW: number,
  viewportH: number,
  offset?: PiecePosition,
): PiecePosition {
  const rawX = (viewportW - winW) / 2 + (offset?.x ?? 0);
  const rawY = Math.max(24, (viewportH - winH) * 0.4) + (offset?.y ?? 0);
  return clampToViewport({ x: rawX, y: rawY }, winW, winH, viewportW, viewportH);
}

function readStoredGeom(storageKey: string | undefined): StoredWindowGeom | null {
  if (!storageKey || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      x?: unknown;
      y?: unknown;
      width?: unknown;
      height?: unknown;
    };
    if (
      typeof parsed.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.y)
    ) {
      return {
        x: parsed.x,
        y: parsed.y,
        width:
          typeof parsed.width === 'number' && Number.isFinite(parsed.width)
            ? parsed.width
            : undefined,
        height:
          typeof parsed.height === 'number' && Number.isFinite(parsed.height)
            ? parsed.height
            : undefined,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeStoredGeom(
  storageKey: string | undefined,
  pos: PiecePosition,
  size?: PieceSize | null,
): void {
  if (!storageKey || typeof window === 'undefined') return;
  try {
    const payload: StoredWindowGeom = {
      x: Math.round(pos.x),
      y: Math.round(pos.y),
    };
    if (size) {
      payload.width = Math.round(size.width);
      payload.height = Math.round(size.height);
    }
    window.localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

function CloseGlyph() {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5" />
    </svg>
  );
}

/**
 * Universal zero-dependency draggable floating piece window base.
 * Inherits the quiet title bar + hover-red close circle lineage of qipao.world PieceWindow,
 * upgraded with GPU pointer-capture dragging, viewport clamping, optional persistence, and stacking.
 */
function createsNonPositionedStackingContext(cs: CSSStyleDeclaration): boolean {
  if (
    (cs.transform && cs.transform !== 'none') ||
    (cs.filter && cs.filter !== 'none') ||
    (cs.backdropFilter && cs.backdropFilter !== 'none') ||
    ((cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter &&
      (cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter !== 'none') ||
    cs.isolation === 'isolate' ||
    (cs.mixBlendMode && cs.mixBlendMode !== 'normal') ||
    (cs.clipPath && cs.clipPath !== 'none') ||
    (cs.perspective && cs.perspective !== 'none')
  ) {
    return true;
  }
  if (cs.opacity && cs.opacity !== '1') {
    const op = Number.parseFloat(cs.opacity);
    if (Number.isFinite(op) && op < 1) return true;
  }
  if (cs.contain && /(?:^|\s)(?:layout|paint|strict|content)(?:\s|$)/.test(cs.contain)) {
    return true;
  }
  if (
    cs.willChange &&
    /(?:^|,|\s)(?:transform|opacity|filter|backdrop-filter|isolation|mix-blend-mode|clip-path|perspective|contain)(?:,|\s|$)/.test(
      cs.willChange,
    )
  ) {
    return true;
  }
  return false;
}

function getOutermostStackingZ(el: Element): number {
  let cur: HTMLElement | null = el instanceof HTMLElement ? el : el.parentElement;
  let topZ = 0;
  while (cur && cur !== document.body) {
    const cs = window.getComputedStyle(cur);
    const parentDisplay = cur.parentElement ? window.getComputedStyle(cur.parentElement).display : '';
    const isFlexOrGridChild =
      parentDisplay === 'flex' ||
      parentDisplay === 'inline-flex' ||
      parentDisplay === 'grid' ||
      parentDisplay === 'inline-grid';
    const parsed =
      cs.position !== 'static' || isFlexOrGridChild ? Number.parseInt(cs.zIndex || '', 10) : NaN;
    if (Number.isFinite(parsed) && parsed >= 0) {
      topZ = parsed;
    } else if (createsNonPositionedStackingContext(cs)) {
      topZ = 0;
    }
    cur = cur.parentElement;
  }
  return topZ;
}

function isVisibleEscapeGuard(g: Element, winEl: HTMLElement | null): boolean {
  if (g === winEl || !g.isConnected || Boolean(g.closest('[inert]'))) return false;
  const rects = g.getClientRects();
  if (rects.length === 0) return false;
  const winRect = winEl?.getBoundingClientRect();
  const hasLayout = Boolean(winRect && (winRect.width > 0 || winRect.height > 0));
  if (hasLayout) {
    let hasArea = false;
    for (let i = 0; i < rects.length; i += 1) {
      if (rects[i]!.width > 0 && rects[i]!.height > 0) {
        hasArea = true;
        break;
      }
    }
    if (!hasArea) return false;
  }
  if (window.getComputedStyle(g).pointerEvents === 'none') return false;
  let cur: Element | null = g;
  while (cur && cur !== document.documentElement) {
    const cs = window.getComputedStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
      return false;
    }
    cur = cur.parentElement;
  }
  return true;
}

export function PieceWindow({
  id,
  title,
  leading,
  titleActions,
  titleAlign = 'center',
  dir,
  titlebarHint,
  width = 420,
  height,
  resizable = true,
  minWidth = 240,
  minHeight = 120,
  maxWidth,
  maxHeight,
  defaultPosition,
  initialGeom,
  preferInitialGeom = false,
  noInitialFade = false,
  anchor,
  getAvoidRects,
  snapToAnchor = false,
  anchorPlacement = 'right',
  anchorGap = 12,
  snapDistance = 18,
  cascadeOffset,
  storageKey,
  zIndex,
  isTopmost,
  modal = false,
  closeOnEscape = true,
  closeOnOutsideClick,
  ignoreOutsideSelector,
  portal = true,
  portalHost,
  footer,
  closeLabel = '关闭',
  resizeLabel: _resizeLabel = '调整窗口尺寸',
  dataAttrs,
  onClose,
  onFocus,
  onPositionChange,
  onSizeChange,
  className,
  bodyClassName,
  style,
  children,
}: PieceWindowProps) {
  const titleId = useId();
  const stack = useOptionalPieceStack();
  const winRef = useRef<HTMLDivElement | null>(null);
  const posRef = useRef<PiecePosition>({
    x: initialGeom?.x ?? defaultPosition?.x ?? 0,
    y: initialGeom?.y ?? defaultPosition?.y ?? 0,
  });
  const sizeRef = useRef<PieceSize | null>(
    initialGeom?.width !== undefined && initialGeom?.height !== undefined
      ? { width: initialGeom.width, height: initialGeom.height }
      : null,
  );
  const positionedRef = useRef(Boolean(initialGeom && !portal));
  const persistedStorageKeyRef = useRef<string | undefined>(undefined);
  const lastStorageKeyRef = useRef<string | undefined>(storageKey);
  const initialMountRef = useRef(true);
  const lastAnchorSigRef = useRef('');
  const getAvoidRectsRef = useRef(getAvoidRects);
  useLayoutEffect(() => {
    getAvoidRectsRef.current = getAvoidRects;
  }, [getAvoidRects]);
  const [dragging, setDragging] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [snapped, setSnapped] = useState(false);
  const [ready, setReady] = useState(Boolean(initialGeom && !portal) || noInitialFade);
  const isClient = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const mounted = !portal || isClient;

  const stackId = id ?? titleId;

  const stackOpen = stack?.openPiece;
  const stackClose = stack?.closePiece;

  // Register in optional PieceStackProvider (depend on stable callbacks, never the stack object).
  useEffect(() => {
    if (!mounted || !stackOpen || !stackClose) return;
    stackOpen(stackId);
    return () => {
      stackClose(stackId);
    };
  }, [mounted, stackClose, stackId, stackOpen]);

  const rawZIndex = zIndex ?? (stack ? stack.zIndexOf(stackId) : 10000);
  const effectiveZIndex = modal ? Math.max(rawZIndex, 10150) : rawZIndex;
  const effectiveIsTopmost = isTopmost ?? (stack ? stack.isTopmost(stackId) : true);
  const effectiveCascade = cascadeOffset ?? (stack ? stack.cascadeOffsetOf(stackId) : undefined);
  const cascadeX = effectiveCascade?.x ?? 0;
  const cascadeY = effectiveCascade?.y ?? 0;
  const defaultPosX = defaultPosition?.x;
  const defaultPosY = defaultPosition?.y;

  const raiseFocus = useCallback(() => {
    stack?.focusPiece(stackId);
    onFocus?.();
  }, [onFocus, stack, stackId]);

  const applyPosition = useCallback((pos: PiecePosition) => {
    const snappedPos = { x: Math.round(pos.x), y: Math.round(pos.y) };
    posRef.current = snappedPos;
    const el = winRef.current;
    if (el) {
      el.style.left = `${snappedPos.x}px`;
      el.style.top = `${snappedPos.y}px`;
      el.style.transform = '';
    }
  }, []);

  const getBoundsContainer = useCallback(() => {
    if (portal || typeof window === 'undefined') {
      return {
        w: typeof window !== 'undefined' ? window.innerWidth : 1280,
        h: typeof window !== 'undefined' ? window.innerHeight : 720,
      };
    }
    const parent = winRef.current?.offsetParent as HTMLElement | null;
    if (parent) {
      return { w: parent.clientWidth, h: parent.clientHeight };
    }
    return { w: window.innerWidth, h: window.innerHeight };
  }, [portal]);

  const anchorSig = (() => {
    const r = readAnchorRect(anchor);
    if (!r) return '';
    return `${Math.round(r.left)}:${Math.round(r.top)}:${Math.round(r.right)}:${Math.round(r.bottom)}`;
  })();

  // Initial placement before paint (snapToAnchor > stored position > explicit defaultPosition > centered + cascadeOffset).
  // Re-snaps whenever `anchor` coordinates change while `snapToAnchor` is enabled.
  useLayoutEffect(() => {
    if (!mounted) return;
    const el = winRef.current;
    if (!el) return;
    if (storageKey !== lastStorageKeyRef.current) {
      lastStorageKeyRef.current = storageKey;
      positionedRef.current = false;
      persistedStorageKeyRef.current = undefined;
    }
    const isInitialSeed = !positionedRef.current || initialMountRef.current;
    if (
      preferInitialGeom &&
      initialGeom &&
      storageKey &&
      isInitialSeed &&
      persistedStorageKeyRef.current !== storageKey
    ) {
      persistedStorageKeyRef.current = storageKey;
      writeStoredGeom(
        storageKey,
        { x: initialGeom.x, y: initialGeom.y },
        initialGeom.width !== undefined && initialGeom.height !== undefined
          ? { width: initialGeom.width, height: initialGeom.height }
          : null,
      );
    }
    initialMountRef.current = false;
    const anchorChanged = snapToAnchor && anchorSig !== lastAnchorSigRef.current;
    if (positionedRef.current && !anchorChanged) return;
    lastAnchorSigRef.current = anchorSig;
    const vp = getBoundsContainer();
    const stored = preferInitialGeom && initialGeom ? initialGeom : (readStoredGeom(storageKey) ?? initialGeom ?? null);
    const effectiveMinW = Math.min(minWidth, Math.max(0, vp.w - EDGE_MARGIN * 2));
    const effectiveMinH = Math.min(minHeight, Math.max(0, vp.h - EDGE_MARGIN * 2));
    const maxW = Math.max(effectiveMinW, Math.min(maxWidth ?? Infinity, vp.w - EDGE_MARGIN * 2));
    const maxH = Math.max(effectiveMinH, Math.min(maxHeight ?? Infinity, vp.h - EDGE_MARGIN * 2));
    if (resizable && stored && (stored.width !== undefined || stored.height !== undefined) && !positionedRef.current) {
      const nextW = stored.width !== undefined ? Math.round(Math.max(effectiveMinW, Math.min(maxW, stored.width))) : undefined;
      const nextH = stored.height !== undefined ? Math.round(Math.max(effectiveMinH, Math.min(maxH, stored.height))) : undefined;
      if (nextW !== undefined) el.style.width = `${nextW}px`;
      if (nextH !== undefined) el.style.height = `${nextH}px`;
      if (nextW !== undefined && nextH !== undefined) {
        sizeRef.current = { width: nextW, height: nextH };
      }
    }
    const rect = el.getBoundingClientRect();
    const anchorRect = snapToAnchor ? readAnchorRect(anchor) : null;
    const initial = anchorRect
      ? computeAnchoredPiecePosition(
          anchorRect,
          rect.width,
          rect.height,
          vp.w,
          vp.h,
          anchorPlacement,
          anchorGap,
          getAvoidRectsRef.current?.() ?? [],
        )
      : stored
        ? clampToViewport(stored, rect.width, rect.height, vp.w, vp.h)
        : defaultPosX !== undefined && defaultPosY !== undefined
          ? clampToViewport({ x: defaultPosX, y: defaultPosY }, rect.width, rect.height, vp.w, vp.h)
          : computeCenteredPosition(rect.width, rect.height, vp.w, vp.h, { x: cascadeX, y: cascadeY });
    applyPosition(initial);
    setSnapped(Boolean(anchorRect));
    positionedRef.current = true;
    setReady(true);
  }, [
    anchor,
    anchorGap,
    anchorPlacement,
    anchorSig,
    applyPosition,
    cascadeX,
    cascadeY,
    defaultPosX,
    defaultPosY,
    getBoundsContainer,
    maxHeight,
    maxWidth,
    minHeight,
    minWidth,
    mounted,
    preferInitialGeom,
    initialGeom,
    resizable,
    snapToAnchor,
    storageKey,
  ]);

  // Keep title bar reachable whenever the browser window resizes.
  useEffect(() => {
    if (!mounted) return;
    const onResize = () => {
      const el = winRef.current;
      if (!el || !positionedRef.current) return;
      const vp = getBoundsContainer();
      if (resizable) {
        const fitW = Math.max(0, vp.w - EDGE_MARGIN * 2);
        const fitH = Math.max(0, vp.h - EDGE_MARGIN * 2);
        const curRect = el.getBoundingClientRect();
        let nextW = curRect.width;
        let nextH = curRect.height;
        let shrunk = false;
        if (curRect.width > fitW && fitW > 0) {
          nextW = Math.round(fitW);
          el.style.width = `${nextW}px`;
          shrunk = true;
        }
        if (curRect.height > fitH && fitH > 0) {
          nextH = Math.round(fitH);
          el.style.height = `${nextH}px`;
          shrunk = true;
        }
        if (shrunk) {
          sizeRef.current = { width: Math.round(nextW), height: Math.round(nextH) };
        }
      }
      const rect = el.getBoundingClientRect();
      const clamped = clampToViewport(posRef.current, rect.width, rect.height, vp.w, vp.h);
      if (clamped.x !== posRef.current.x || clamped.y !== posRef.current.y) {
        applyPosition(clamped);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [applyPosition, getBoundsContainer, mounted, resizable]);

  // Close only the topmost active piece on Escape (IME-safe).
  useEffect(() => {
    if (!closeOnEscape || (!effectiveIsTopmost && !modal) || !onClose || !mounted) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.key !== 'Escape') return;
      const targetEl = ev.target instanceof Element ? ev.target : null;
      if (
        targetEl &&
        winRef.current?.contains(targetEl) &&
        targetEl.closest('[data-qpw-inline-edit="true"]')
      ) {
        return;
      }
      const guards = document.querySelectorAll(
        '[data-qpw-escape-guard], [data-qpw-modal="true"], [role="dialog"][aria-modal="true"]',
      );
      for (const g of guards) {
        if (!isVisibleEscapeGuard(g, winRef.current)) continue;
        if (winRef.current?.contains(g)) return;
        const gz = getOutermostStackingZ(g);
        if (modal) {
          if (
            (g.hasAttribute('data-el-editor-overlay') ||
              g.hasAttribute('data-el-fullscreen-overlay')) &&
            gz < effectiveZIndex
          ) {
            continue;
          }
          if (
            gz > effectiveZIndex ||
            (gz === effectiveZIndex &&
              winRef.current &&
              Boolean(winRef.current.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING))
          ) {
            return;
          }
          continue;
        }
        if (gz >= effectiveZIndex) {
          return;
        }
      }
      const native = ev as KeyboardEvent & { isComposing?: boolean; keyCode?: number };
      if (native.isComposing || native.keyCode === 229) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [closeOnEscape, effectiveIsTopmost, effectiveZIndex, modal, mounted, onClose]);

  // Outside-tap dismissal: always enabled on mobile/touch viewports (unless explicitly false),
  // opt-in on desktop so multi-piece desktop windows stay persistently open beside each other.
  useEffect(() => {
    if (closeOnOutsideClick === false || !onClose || !mounted || modal) return;
    const mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(max-width: 640px), ((hover: none) and (pointer: coarse))')
        : null;
    const isActive = () => closeOnOutsideClick === true || Boolean(mql?.matches);
    const onPointerDown = (ev: PointerEvent) => {
      if (!isActive() || !effectiveIsTopmost) return;
      const target = ev.target as Node | null;
      if (target && winRef.current?.contains(target)) return;
      if (target && anchor instanceof Node && anchor.contains(target)) return;
      if (ignoreOutsideSelector && target instanceof Element && target.closest(ignoreOutsideSelector)) {
        return;
      }
      // Keep the window open when interacting with (or dismissing) a visible portaled popover/modal inside or above it.
      const guardSelector =
        '[data-qpw-escape-guard], [data-qpw-modal="true"], [role="dialog"][aria-modal="true"]';
      if (target instanceof Element) {
        const hit = target.closest(guardSelector);
        if (hit && isVisibleEscapeGuard(hit, winRef.current)) return;
      }
      for (const g of document.querySelectorAll(guardSelector)) {
        if (
          isVisibleEscapeGuard(g, winRef.current) &&
          (winRef.current?.contains(g) || getOutermostStackingZ(g) >= effectiveZIndex)
        ) {
          return;
        }
      }
      onClose();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [anchor, closeOnOutsideClick, effectiveIsTopmost, effectiveZIndex, ignoreOutsideSelector, modal, mounted, onClose]);

  const handleRecenter = useCallback(() => {
    const el = winRef.current;
    if (!el) return;
    const vp = getBoundsContainer();
    const rect = el.getBoundingClientRect();
    const anchorRect = snapToAnchor ? readAnchorRect(anchor) : null;
    const next = anchorRect
      ? computeAnchoredPiecePosition(
          anchorRect,
          rect.width,
          rect.height,
          vp.w,
          vp.h,
          anchorPlacement,
          anchorGap,
          getAvoidRectsRef.current?.() ?? [],
        )
      : computeCenteredPosition(rect.width, rect.height, vp.w, vp.h);
    applyPosition(next);
    setSnapped(Boolean(anchorRect));
    writeStoredGeom(storageKey, next, sizeRef.current);
    onPositionChange?.(next);
  }, [anchor, anchorGap, anchorPlacement, applyPosition, getBoundsContainer, onPositionChange, snapToAnchor, storageKey]);

  const activePointerCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      activePointerCleanupRef.current?.();
      activePointerCleanupRef.current = null;
    };
  }, []);

  const handleResizePointerDown = (dir: ResizeDir, ev: React.PointerEvent<HTMLDivElement>) => {
    if (!resizable || ev.button !== 0) return;
    const el = winRef.current;
    if (!el) return;

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = null;
    raiseFocus();
    ev.preventDefault();
    ev.stopPropagation();
    const pointerId = ev.pointerId;
    const handle = ev.currentTarget;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events lacking active pointer capture
    }

    const startPointerX = ev.clientX;
    const startPointerY = ev.clientY;
    const rect = el.getBoundingClientRect();
    const startX = posRef.current.x;
    const startY = posRef.current.y;
    const startW = sizeRef.current?.width ?? (rect.width || (typeof width === 'number' ? width : 420));
    const startH = sizeRef.current?.height ?? (rect.height || (typeof height === 'number' ? height : 320));
    const startSizeRef = sizeRef.current ? { ...sizeRef.current } : null;
    const startInlineWidth = el.style.width;
    const startInlineHeight = el.style.height;
    const startRight = startX + startW;
    const startBottom = startY + startH;
    const vp = getBoundsContainer();
    const effectiveMinW = Math.min(minWidth, Math.max(0, vp.w - EDGE_MARGIN * 2));
    const effectiveMinH = Math.min(minHeight, Math.max(0, vp.h - EDGE_MARGIN * 2));
    const maxW = Math.max(effectiveMinW, Math.min(maxWidth ?? Infinity, vp.w - EDGE_MARGIN * 2));
    const maxH = Math.max(effectiveMinH, Math.min(maxHeight ?? Infinity, vp.h - EDGE_MARGIN * 2));
    setResizing(true);

    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      const dx = moveEv.clientX - startPointerX;
      const dy = moveEv.clientY - startPointerY;
      let nextX = startX;
      let nextY = startY;
      let nextW = startW;
      let nextH = startH;

      if (dir.includes('e')) {
        nextW = Math.max(effectiveMinW, Math.min(maxW, Math.round(startW + dx)));
      }
      if (dir.includes('w')) {
        const clampedW = Math.max(effectiveMinW, Math.min(maxW, Math.round(startW - dx)));
        const maxWestW = Math.max(0, startRight - EDGE_MARGIN);
        nextW = Math.min(clampedW, maxWestW);
        nextX = startRight - nextW;
      }
      if (dir.includes('s')) {
        nextH = Math.max(effectiveMinH, Math.min(maxH, Math.round(startH + dy)));
      }
      if (dir.includes('n')) {
        const clampedH = Math.max(effectiveMinH, Math.min(maxH, Math.round(startH - dy)));
        const maxNorthH = Math.max(0, startBottom - EDGE_MARGIN);
        nextH = Math.min(clampedH, maxNorthH);
        nextY = startBottom - nextH;
      }

      posRef.current = { x: nextX, y: nextY };
      sizeRef.current = { width: nextW, height: nextH };
      el.style.width = `${nextW}px`;
      el.style.height = `${nextH}px`;
      el.style.left = `${nextX}px`;
      el.style.top = `${nextY}px`;
      el.style.transform = '';
    };

    const detach = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      } catch {
        // ignore synthetic events
      }
      activePointerCleanupRef.current = null;
    };

    const onUp = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      detach();
      setResizing(false);
      writeStoredGeom(storageKey, posRef.current, sizeRef.current);
      if (sizeRef.current) onSizeChange?.({ ...sizeRef.current });
      onPositionChange?.({ ...posRef.current });
    };

    const onCancel = (cancelEv: PointerEvent) => {
      if (cancelEv.pointerId !== pointerId) return;
      detach();
      posRef.current = { x: startX, y: startY };
      sizeRef.current = startSizeRef;
      el.style.width = startInlineWidth;
      el.style.height = startInlineHeight;
      el.style.left = `${startX}px`;
      el.style.top = `${startY}px`;
      el.style.transform = '';
      setResizing(false);
    };

    activePointerCleanupRef.current = detach;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handleTitlePointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [data-qpw-no-drag]')) return;
    const el = winRef.current;
    if (!el) return;

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = null;
    raiseFocus();
    ev.preventDefault();
    const pointerId = ev.pointerId;
    const handle = ev.currentTarget;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // synthetic pointer events in headless test environments may omit active capture state
    }

    const startPointerX = ev.clientX;
    const startPointerY = ev.clientY;
    const startPos = { ...posRef.current };
    const startSnapped = snapped;
    const rect = el.getBoundingClientRect();
    const vp = getBoundsContainer();
    setDragging(true);

    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      let next = clampToViewport(
        {
          x: startPos.x + (moveEv.clientX - startPointerX),
          y: startPos.y + (moveEv.clientY - startPointerY),
        },
        rect.width,
        rect.height,
        vp.w,
        vp.h,
      );
      let isSnapped = false;
      if (snapToAnchor) {
        const anchorRect = readAnchorRect(anchor);
        if (anchorRect) {
          const snappedRes = applyMagneticAnchorSnap(
            next,
            anchorRect,
            rect.width,
            rect.height,
            anchorGap,
            snapDistance,
          );
          next = clampToViewport(snappedRes.pos, rect.width, rect.height, vp.w, vp.h);
          isSnapped = snappedRes.snapped;
        }
      }
      setSnapped(isSnapped);
      posRef.current = next;
      // Use GPU translate3d only during active drag; commit left/top at rest so macOS Chrome
      // never pairs a permanent transformed layer with nested backdrop-filter glass.
      el.style.transform = `translate3d(${next.x - startPos.x}px, ${next.y - startPos.y}px, 0)`;
    };

    const detach = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      } catch {
        // ignore synthetic events
      }
      activePointerCleanupRef.current = null;
    };

    const onUp = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      detach();
      applyPosition(posRef.current);
      setDragging(false);
      writeStoredGeom(storageKey, posRef.current, sizeRef.current);
      onPositionChange?.({ ...posRef.current });
    };

    const onCancel = (cancelEv: PointerEvent) => {
      if (cancelEv.pointerId !== pointerId) return;
      detach();
      posRef.current = { ...startPos };
      applyPosition(startPos);
      setSnapped(startSnapped);
      setDragging(false);
    };

    activePointerCleanupRef.current = detach;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // Modal focus trap + initial/return focus.
  const restoreFocusRafRef = useRef<number | null>(null);
  useEffect(() => {
    if (!modal || !mounted) return;
    if (restoreFocusRafRef.current !== null) {
      window.cancelAnimationFrame(restoreFocusRafRef.current);
      restoreFocusRafRef.current = null;
    }
    const winEl = winRef.current;
    if (!winEl) return;
    const prevFocused =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const getFocusable = () =>
      Array.from(
        winEl.querySelectorAll<HTMLElement>(
          'button:not([disabled]):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (el) => el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== 'hidden',
      );
    const raf = window.requestAnimationFrame(() => {
      if (winEl.isConnected && !winEl.contains(document.activeElement)) {
        (getFocusable()[0] ?? winEl).focus();
      }
    });
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.key !== 'Tab' || ev.isComposing || ev.keyCode === 229) return;
      const myZ = getOutermostStackingZ(winEl);
      const higherModals = document.querySelectorAll(
        '[data-qpw-modal="true"], [data-vault-gate="1"], [role="dialog"][aria-modal="true"]',
      );
      for (const m of higherModals) {
        if (m === winEl || winEl.contains(m) || !isVisibleEscapeGuard(m, winEl)) continue;
        const mz = getOutermostStackingZ(m);
        if (
          mz > myZ ||
          (mz === myZ &&
            Boolean(winEl.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING))
        ) {
          return;
        }
      }
      const focusable = getFocusable();
      if (focusable.length === 0) {
        ev.preventDefault();
        winEl.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (ev.shiftKey) {
        if (!active || !winEl.contains(active) || active === first) {
          ev.preventDefault();
          last.focus();
        }
      } else if (!active || !winEl.contains(active) || active === last) {
        ev.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      if (restoreFocusRafRef.current !== null) {
        window.cancelAnimationFrame(restoreFocusRafRef.current);
        restoreFocusRafRef.current = null;
      }
      if (prevFocused && prevFocused.isConnected && prevFocused.getClientRects().length > 0) {
        restoreFocusRafRef.current = window.requestAnimationFrame(() => {
          restoreFocusRafRef.current = null;
          if (!prevFocused.isConnected || prevFocused.getClientRects().length === 0) return;
          const targetZ = getOutermostStackingZ(prevFocused);
          const blockingModals = document.querySelectorAll(
            '[data-vault-gate="1"], [data-launcher-palette="1"], [data-launcher-panel], [data-qpw-modal="true"], [role="dialog"][aria-modal="true"]',
          );
          for (const m of blockingModals) {
            if (m === prevFocused || m.contains(prevFocused) || !isVisibleEscapeGuard(m, prevFocused)) {
              continue;
            }
            const mz = getOutermostStackingZ(m);
            if (
              mz > targetZ ||
              (mz === targetZ &&
                Boolean(prevFocused.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING))
            ) {
              return;
            }
          }
          prevFocused.focus();
        });
      }
    };
  }, [modal, mounted]);

  if (!mounted) return null;

  const winNode = (
    <div
      ref={winRef}
      role="dialog"
      tabIndex={modal ? -1 : undefined}
      dir={dir}
      aria-labelledby={titleId}
      aria-modal={modal ? 'true' : 'false'}
      data-qpw-modal={modal ? 'true' : undefined}
      data-qpw-id={stackId}
      data-qpw-dragging={dragging ? 'true' : undefined}
      data-qpw-resizing={resizing ? 'true' : undefined}
      data-qpw-snapped={snapped ? 'true' : undefined}
      data-qpw-ready={ready ? 'true' : 'false'}
      data-qpw-no-fade={noInitialFade ? 'true' : undefined}
      data-qpw-top={effectiveIsTopmost ? 'true' : 'false'}
      {...dataAttrs}
      className={['qpw-window', className].filter(Boolean).join(' ')}
      style={{
        width: toCssSize(initialGeom?.width ?? width),
        height: toCssSize(initialGeom?.height ?? height),
        left: initialGeom ? `${initialGeom.x}px` : undefined,
        top: initialGeom ? `${initialGeom.y}px` : undefined,
        zIndex: effectiveZIndex,
        ...style,
      }}
      onPointerDownCapture={raiseFocus}
    >
      <div className="qpw-shell">
        <div
          className="qpw-titlebar"
          data-align={titleAlign}
          title={titlebarHint ?? (snapToAnchor && anchor ? '按住拖动 · 双击磁吸回目标边' : '按住拖动 · 双击居中')}
          onPointerDown={handleTitlePointerDown}
          onDoubleClick={handleRecenter}
        >
          <div className="qpw-title-left">
            {leading && (
              <span className="qpw-leading" data-qpw-no-drag="">
                {leading}
              </span>
            )}
            {titleAlign === 'start' && (
              <h2 id={titleId} className="qpw-title">
                {title}
              </h2>
            )}
          </div>

          {titleAlign === 'center' && (
            <h2 id={titleId} className="qpw-title qpw-title--center">
              {title}
            </h2>
          )}

          <div className="qpw-title-right" data-qpw-no-drag="">
            {titleActions}
            {onClose && (
              <button
                type="button"
                className="qpw-close-btn"
                aria-label={closeLabel}
                title={closeLabel}
                onClick={onClose}
              >
                <span className="qpw-close-dot">
                  <CloseGlyph />
                </span>
              </button>
            )}
          </div>
        </div>

        <div className={['qpw-body', bodyClassName].filter(Boolean).join(' ')}>
          {children}
        </div>

        {footer && <div className="qpw-footer">{footer}</div>}
      </div>

      {resizable &&
        RESIZE_DIRS.map((resizeDir) => (
          <div
            key={resizeDir}
            aria-hidden="true"
            data-qpw-no-drag=""
            data-qpw-resize={resizeDir}
            className={`qpw-resize qpw-resize--${resizeDir}`}
            onPointerDown={(ev) => handleResizePointerDown(resizeDir, ev)}
          />
        ))}
    </div>
  );

  const output = modal ? (
    <>
      <div
        className="qpw-backdrop"
        style={{ zIndex: Math.max(0, effectiveZIndex - 1) }}
        onClick={onClose}
      />
      {winNode}
    </>
  ) : (
    winNode
  );

  if (!portal || typeof document === 'undefined') {
    return output;
  }
  return createPortal(output, portalHost ?? document.body);
}
