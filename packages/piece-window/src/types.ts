import type { CSSProperties, ReactNode } from 'react';

export interface PiecePosition {
  x: number;
  y: number;
}

export interface PieceSize {
  width: number;
  height: number;
}

export type PieceAnchorPlacement = 'right' | 'left' | 'bottom' | 'top' | 'auto';

export interface PieceAnchorRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface PieceWindowProps {
  /** Logical identifier for multi-piece stacking & persistence. */
  id?: string;
  /** Title displayed in the draggable top bar. */
  title: string;
  /** Optional leading icon rendered beside the title. */
  leading?: ReactNode;
  /** Optional extra controls rendered on the trailing side of the title bar (before close). */
  titleActions?: ReactNode;
  /** Title alignment (`center` echoes classic qipao.world PieceWindow). */
  titleAlign?: 'center' | 'start';
  /** Text direction (`ltr` / `rtl`). */
  dir?: 'ltr' | 'rtl';
  /** Optional tooltip hint on the title bar. */
  titlebarHint?: string;
  /** Window width (CSS length or pixel number). Default: `420px`. */
  width?: number | string;
  /** Optional fixed/max window height. */
  height?: number | string;
  /** Enable 8-direction edge/corner resizing. Default: `true`. */
  resizable?: boolean;
  /** Minimum width in px when resizing. Default: `240`. */
  minWidth?: number;
  /** Minimum height in px when resizing. Default: `120`. */
  minHeight?: number;
  /** Maximum width in px when resizing (also clamped to viewport). */
  maxWidth?: number;
  /** Maximum height in px when resizing (also clamped to viewport). */
  maxHeight?: number;
  /** Initial explicit viewport coordinate (`{ x, y }`). If omitted, opens centered. */
  defaultPosition?: PiecePosition;
  /** Optional SSR-safe initial geometry (`{ x, y, width?, height? }`) applied on first render with zero mount flash. */
  initialGeom?: { x: number; y: number; width?: number; height?: number };
  /** Prefer `initialGeom` over `localStorage` on initial mount and sync it back to `localStorage`. */
  preferInitialGeom?: boolean;
  /** Skip the initial opacity fade-in (ideal for persistent desktop windows such as a floating library rail). */
  noInitialFade?: boolean;
  /** Optional trigger element or viewport rect for contextual placement and magnetic snapping. */
  anchor?: HTMLElement | PieceAnchorRect | null;
  /** Optional obstacle rects (e.g. visible map route area) that smart `'auto'` placement tries not to cover. */
  getAvoidRects?: () => ReadonlyArray<PieceAnchorRect>;
  /** Open beside `anchor` and magnetically snap to its edges while dragging. Default: `false`. */
  snapToAnchor?: boolean;
  /** Preferred side when anchored to `anchor` (`'auto'` runs viewport + obstacle decision tree). Default: `'right'`. */
  anchorPlacement?: PieceAnchorPlacement;
  /** Pixel gap between the anchor edge and the snapped piece window. Default: `12`. */
  anchorGap?: number;
  /** Drag proximity threshold in px for magnetic snapping back to `anchor`. Default: `18`. */
  snapDistance?: number;
  /** Optional offset applied when auto-centering multiple pieces simultaneously. */
  cascadeOffset?: PiecePosition;
  /** Persist last dragged viewport coordinate in `localStorage` under this key. */
  storageKey?: string;
  /** Explicit z-index (defaults to `usePieceStack` when inside `PieceStackProvider`, else `10000`). */
  zIndex?: number;
  /** Whether this piece is currently the topmost active piece (defaults to `PieceStackProvider` when present). */
  isTopmost?: boolean;
  /** Show dimming backdrop & block background interaction. Default: `false` (free-floating). */
  modal?: boolean;
  /** Close when pressing Escape while topmost. Default: `true`. */
  closeOnEscape?: boolean;
  /** Close when clicking outside the window (non-modal contextual pieces). Default: `false`. */
  closeOnOutsideClick?: boolean;
  /** Selector ignored by `closeOnOutsideClick` (e.g. trigger button or child portal menu). */
  ignoreOutsideSelector?: string;
  /** Render into `portalHost` or `document.body` via portal. Default: `true`. */
  portal?: boolean;
  /** Explicit portal host element (inherits scoped CSS theme variables cleanly). */
  portalHost?: HTMLElement | null;
  /** Optional footer slot rendered beneath body with subtle divider. */
  footer?: ReactNode;
  /** Accessible close button label. Default: `'关闭'`. */
  closeLabel?: string;
  /** Accessible resize handle label. */
  resizeLabel?: string;
  /** Optional extra data attributes passed to the window root element. */
  dataAttrs?: Record<string, string | undefined>;
  /** Called when user clicks close or presses Escape (when topmost). */
  onClose?: () => void;
  /** Called on pointer down / focus to raise this piece to front of stack. */
  onFocus?: () => void;
  /** Called when a drag completes or position resets. */
  onPositionChange?: (pos: PiecePosition) => void;
  /** Called when a resize drag completes. */
  onSizeChange?: (size: PieceSize) => void;
  className?: string;
  bodyClassName?: string;
  style?: CSSProperties;
  children?: ReactNode;
}
