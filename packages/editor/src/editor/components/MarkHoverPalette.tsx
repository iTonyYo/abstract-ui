/**
 * Self-contained mark hover color palette portal (high-frequency hover state pushed down).
 * Attaches `mouseover`/`mouseout` directly on `editorRef` so sweeping across highlighted
 * spans NEVER triggers a `MarkdownEditor` re-render.
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { parseMarkdownDocument } from '@qipao/markdown';
import type { EditorSession } from '../model/session-store.ts';
import { txCommitBlock } from '../model/block-transactions.ts';
import {
  BEAR_HIGHLIGHT_SWATCHES,
  rewriteMarkSpanColor,
  type BearHighlightColor,
} from '../model/format-commands.ts';

interface HoveredMarkState {
  blockIndex: number;
  start: number;
  end: number;
  color: BearHighlightColor;
  top: number;
  left: number;
}

export interface MarkHoverPaletteProps {
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  colorScheme?: 'dark' | 'light';
}

export function MarkHoverPalette({ editorRef, session, colorScheme }: MarkHoverPaletteProps) {
  const { mode, readOnly, getLatestValue, getSnapshot, applyTransaction } = session;
  const [hoveredMark, setHoveredMark] = useState<HoveredMarkState | null>(null);
  const timerRef = useRef<number | null>(null);

  const activePalette = !readOnly && mode === 'live';
  const [prevActivePalette, setPrevActivePalette] = useState(activePalette);
  if (prevActivePalette !== activePalette) {
    setPrevActivePalette(activePalette);
    if (!activePalette) setHoveredMark(null);
  }

  useEffect(() => {
    const root = editorRef.current;
    if (!root || !activePalette) return;

    const onMouseOver = (ev: MouseEvent) => {
      const markEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
        'mark[data-mark-rs][data-mark-re]',
      );
      if (!markEl || !root.contains(markEl)) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      const row = markEl.closest<HTMLElement>('[data-block-index]');
      if (!row) return;
      const blockIndex = Number(row.getAttribute('data-block-index'));
      const start = Number(markEl.getAttribute('data-mark-rs'));
      const end = Number(markEl.getAttribute('data-mark-re'));
      if (!Number.isInteger(blockIndex) || !Number.isInteger(start) || !Number.isInteger(end)) return;
      const rawColor = markEl.getAttribute('data-highlight-color') ?? 'yellow';
      const color: BearHighlightColor =
        rawColor === 'green' || rawColor === 'red' || rawColor === 'blue' || rawColor === 'purple'
          ? rawColor
          : 'yellow';
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const rect = markEl.getBoundingClientRect();
      const top = Math.max(40, rect.top - 8);
      const left = Math.max(100, Math.min(window.innerWidth - 100, rect.left + rect.width / 2));
      setHoveredMark((prev) =>
        prev &&
        prev.blockIndex === blockIndex &&
        prev.start === start &&
        prev.end === end &&
        prev.color === color &&
        prev.top === top &&
        prev.left === left
          ? prev
          : { blockIndex, start, end, color, top, left },
      );
    };

    const onMouseOut = (ev: MouseEvent) => {
      const fromMark = (ev.target as HTMLElement | null)?.closest?.('mark[data-mark-rs][data-mark-re]');
      if (!fromMark) return;
      const rel = ev.relatedTarget as HTMLElement | null;
      if (
        rel?.closest?.('[data-md-mark-palette]') ||
        rel?.closest?.('mark[data-mark-rs][data-mark-re]') === fromMark
      ) {
        return;
      }
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setHoveredMark(null);
        timerRef.current = null;
      }, 180);
    };

    root.addEventListener('mouseover', onMouseOver);
    root.addEventListener('mouseout', onMouseOut);
    return () => {
      root.removeEventListener('mouseover', onMouseOver);
      root.removeEventListener('mouseout', onMouseOut);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [activePalette, editorRef]);

  if (readOnly || mode !== 'live' || !hoveredMark || typeof document === 'undefined') {
    return null;
  }

  const applyColor = (nextColor: BearHighlightColor | null) => {
    const curDoc = parseMarkdownDocument(getLatestValue());
    const blk = curDoc.blocks[hoveredMark.blockIndex];
    if (blk) {
      const nextRaw = rewriteMarkSpanColor(blk.raw, hoveredMark.start, hoveredMark.end, nextColor);
      if (nextRaw && nextRaw !== blk.raw) {
        applyTransaction(
          txCommitBlock(curDoc, hoveredMark.blockIndex, nextRaw, getSnapshot().activeSel, 'boundary'),
        );
      }
    }
    setHoveredMark(null);
  };

  return createPortal(
    <div
      className="qe-root qe-mark-hover-palette"
      data-color-scheme={colorScheme}
      data-md-mark-palette=""
      role="menu"
      aria-label="切换马克笔颜色"
      style={{ top: `${hoveredMark.top}px`, left: `${hoveredMark.left}px` }}
      onMouseEnter={() => {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      }}
      onMouseLeave={() => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          setHoveredMark(null);
          timerRef.current = null;
        }, 140);
      }}
      onMouseDown={(ev) => ev.preventDefault()}
    >
      {BEAR_HIGHLIGHT_SWATCHES.map((sw) => {
        const active = hoveredMark.color === sw.color;
        return (
          <button
            key={sw.color}
            type="button"
            role="menuitemradio"
            aria-checked={active}
            aria-label={sw.label}
            title={sw.label}
            data-md-mark-color={sw.color}
            className={`qe-sel-hl-dot${active ? ' is-active' : ''}`}
            style={{ ['--qe-hl-dot' as string]: sw.dot }}
            onClick={(ev) => {
              ev.stopPropagation();
              applyColor(sw.color);
            }}
          />
        );
      })}
      <button
        type="button"
        role="menuitem"
        aria-label="清除马克笔"
        title="清除马克笔"
        data-md-mark-clear=""
        className="qe-sel-hl-clear"
        onClick={(ev) => {
          ev.stopPropagation();
          applyColor(null);
        }}
      >
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>,
    document.body,
  );
}
