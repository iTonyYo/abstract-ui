import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

export interface SlidingDrawerPaneProps {
  /** Whether the pane is expanded (`true`) or smoothly slid shut (`false`). */
  open: boolean;
  /** Expanded pane width (CSS length or pixel number). Uses CSS var fallback when omitted. */
  width?: number | string;
  /** CSS custom property name for expanded width (e.g. `--ed-list-w`). */
  widthVar?: string;
  /** Slide direction edge (`left` slides left on close; `right` slides right). */
  side?: 'left' | 'right';
  /** Disable width transition while the user actively drags a resize handle. */
  resizing?: boolean;
  /** Accessible landmark label when rendered as a region. */
  label?: string;
  className?: string;
  innerClassName?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/**
 * Shared zero-dependency sliding drawer pane primitive mirroring guide.qipao.world's
 * 3-tier `data-drawer-mode` animation: outer slot animates width to 0 while inner content
 * holds its full width and glides smoothly via `translateX` + `opacity` (zero text reflow).
 */
export function SlidingDrawerPane({
  open,
  width,
  widthVar,
  side = 'left',
  resizing = false,
  label,
  className,
  innerClassName,
  style,
  children,
}: SlidingDrawerPaneProps) {
  const asideRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    if (!open) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }, [open]);

  const resolvedWidth =
    width !== undefined
      ? typeof width === 'number'
        ? `${width}px`
        : width
      : widthVar
        ? `var(${widthVar})`
        : undefined;

  return (
    <section
      ref={asideRef}
      aria-label={label}
      aria-hidden={!open ? true : undefined}
      data-open={open ? 'true' : 'false'}
      data-side={side}
      data-resizing={resizing ? 'true' : undefined}
      className={['qe-drawer-pane', className].filter(Boolean).join(' ')}
      style={
        {
          ...(resolvedWidth ? { '--qe-pane-w': resolvedWidth } : {}),
          ...style,
        } as CSSProperties
      }
    >
      <div className={['qe-drawer-pane-inner', innerClassName].filter(Boolean).join(' ')}>
        {children}
      </div>
    </section>
  );
}
