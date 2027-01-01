import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { HeadingLevel } from '@qipao/markdown';
import { DEFAULT_EDITOR_LABELS, type EditorLabels } from './types.ts';
import { getOverlayNodeTopStackZ, isSurfaceOverlayOccluded } from './elements/useElementSurfacePortal.ts';

const HEADING_LEVELS: readonly HeadingLevel[] = [1, 2, 3, 4, 5, 6];

/** Bear-inspired stepped lines + numeral glyph (`≡₁`–`≡₆`), optically centered LTR upright even in RTL UI. */
export function HeadingLevelGlyph({ level }: { level: HeadingLevel }) {
  return (
    <svg
      viewBox="0 0 16 14"
      width="16"
      height="14"
      aria-hidden="true"
      style={{ direction: 'ltr', flexShrink: 0, display: 'block' }}
    >
      <line x1="1.5" y1="3.4" x2="10.8" y2="3.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="1.5" y1="7" x2="7.6" y2="7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="1.5" y1="10.6" x2="7.6" y2="10.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <text
        x="12.2"
        y="10.6"
        dominantBaseline="central"
        textAnchor="middle"
        fill="currentColor"
        fontSize="8.8"
        fontWeight="700"
        fontFamily="inherit"
      >
        {level}
      </text>
    </svg>
  );
}

function ParagraphGlyph() {
  return (
    <svg viewBox="0 0 16 14" width="16" height="14" aria-hidden="true" style={{ flexShrink: 0 }}>
      <line x1="2" y1="3.2" x2="14" y2="3.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="2" y1="6.8" x2="14" y2="6.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="2" y1="10.4" x2="10" y2="10.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
      <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface HeadingLevelBadgeProps {
  level: HeadingLevel;
  menuOpen: boolean;
  menuId?: string;
  labels?: EditorLabels;
  onToggleMenu: (anchorEl: HTMLButtonElement) => void;
}

export function HeadingLevelBadge({
  level,
  menuOpen,
  menuId,
  labels = DEFAULT_EDITOR_LABELS,
  onToggleMenu,
}: HeadingLevelBadgeProps) {
  const aria = labels.headingBadgeAria(level);
  return (
    <button
      type="button"
      className="qe-heading-badge"
      data-md-heading-badge={level}
      aria-label={aria}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      aria-controls={menuOpen && menuId ? menuId : undefined}
      title={aria}
      onMouseDown={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      }}
      onClick={(ev) => {
        ev.stopPropagation();
        onToggleMenu(ev.currentTarget);
      }}
      onKeyDown={(ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.stopPropagation();
        } else if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          ev.stopPropagation();
          onToggleMenu(ev.currentTarget);
        }
      }}
    >
      <HeadingLevelGlyph level={level} />
    </button>
  );
}

export interface HeadingLevelMenuProps {
  menuId?: string;
  anchorEl: HTMLButtonElement | null;
  currentLevel: HeadingLevel;
  labels?: EditorLabels;
  onSelect: (level: HeadingLevel | null) => void;
  onDismiss: (restoreFocus: boolean) => void;
}

export function HeadingLevelMenu({
  menuId,
  anchorEl,
  currentLevel,
  labels = DEFAULT_EDITOR_LABELS,
  onSelect,
  onDismiss,
}: HeadingLevelMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const autoId = useId();
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const updatePosition = useCallback(() => {
    if (!anchorEl || typeof window === 'undefined') return;
    const rect = anchorEl.getBoundingClientRect();
    const menuW = menuRef.current?.offsetWidth || 180;
    const menuH = menuRef.current?.offsetHeight || 260;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const rtl = document.documentElement.dir === 'rtl';
    let left = rtl ? rect.right - menuW : rect.left;
    left = Math.max(8, Math.min(left, Math.max(8, vw - menuW - 8)));
    let top = rect.bottom + 6;
    if (top + menuH > vh - 8 && rect.top - menuH - 6 >= 8) {
      top = rect.top - menuH - 6;
    }
    setPos({ top: Math.round(top), left: Math.round(left) });
  }, [anchorEl]);

  useLayoutEffect(() => {
    if (!anchorEl) return;
    updatePosition();
  }, [anchorEl, updatePosition]);

  useEffect(() => {
    if (!anchorEl || typeof window === 'undefined') return;
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target || menuRef.current?.contains(target) || anchorEl.contains(target)) return;
      onDismiss(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229) return;
        if (
          menuRef.current &&
          isSurfaceOverlayOccluded(
            menuRef.current,
            getOverlayNodeTopStackZ(menuRef.current) || 10110,
            { ignoreTransientMenus: true },
          )
        ) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        onDismiss(true);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    const raf = window.requestAnimationFrame(() => {
      const active = menuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"][aria-checked="true"]',
      );
      active?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [anchorEl, updatePosition, onDismiss]);

  if (!anchorEl || typeof document === 'undefined') return null;

  const onMenuKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [],
    );
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const delta = ev.key === 'ArrowDown' ? 1 : -1;
      items[((cur < 0 ? 0 : cur) + delta + items.length) % items.length]?.focus();
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      items[0]?.focus();
    } else if (ev.key === 'End') {
      ev.preventDefault();
      items[items.length - 1]?.focus();
    } else if (ev.key === 'Tab') {
      onDismiss(true);
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      id={menuId || autoId}
      role="menu"
      aria-label={labels.headingMenuAria}
      className="qe-root qe-heading-menu"
      data-md-heading-menu=""
      style={{ top: pos.top, left: pos.left }}
      onMouseDown={(ev) => ev.preventDefault()}
      onKeyDown={onMenuKeyDown}
    >
      {HEADING_LEVELS.map((lv) => {
        const active = lv === currentLevel;
        return (
          <button
            key={lv}
            type="button"
            role="menuitemradio"
            aria-checked={active}
            data-md-heading-opt={String(lv)}
            className="qe-heading-menu-item"
            onClick={() => onSelect(lv)}
          >
            <HeadingLevelGlyph level={lv} />
            <span className="qe-heading-menu-label">{labels.headingLevel(lv)}</span>
            {active && <CheckGlyph />}
          </button>
        );
      })}
      <div className="qe-heading-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitemradio"
        aria-checked={false}
        data-md-heading-opt="paragraph"
        className="qe-heading-menu-item"
        onClick={() => onSelect(null)}
      >
        <ParagraphGlyph />
        <span className="qe-heading-menu-label">{labels.headingParagraph}</span>
      </button>
    </div>,
    document.body,
  );
}
