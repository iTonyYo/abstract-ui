/**
 * Self-contained floating selection toolbar (high-frequency UI state pushed down).
 * Measures `selectionchange` / `pointerup` / `scroll` / `resize` and manages `selectionFab`,
 * `highlightPaletteOpen`, and `selectionCopied` locally so selecting or scrolling NEVER
 * re-renders the main `MarkdownEditor` tree.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AnnotationAnchorRect, AnnotationDraft, EditorAnnotation } from '../../types.ts';
import type { EditorSession } from '../model/session-store.ts';
import {
  BEAR_HIGHLIGHT_SWATCHES,
  BEAR_TEXT_COLOR_SWATCHES,
  type BearHighlightColor,
  type BearTextColor,
  type InlineFormatCommand,
} from '../model/format-commands.ts';
import { inspectSelectionFormats } from '../model/inline-ast-commands.ts';
import { ColorMenuPalette } from './ColorMenuPalette.tsx';
import { isPointInsideDomSelection, resolveBlockSelectionPoint } from '../dom/dom-coordinates.ts';
import {
  buildSelectionAnnotationDraft,
  matchExistingAnnotationForDraft,
} from '../dom/annotation-locator.ts';
import {
  extractSelectionMarkdownFromDom,
  isInsideEmbeddedNonMarkdownControl,
} from '../dom/clipboard-selection.ts';
import {
  getOverlayNodeTopStackZ,
  isSurfaceOverlayOccluded,
} from '../../elements/useElementSurfacePortal.ts';

interface SelectionFabState {
  top: number;
  left: number;
  below: boolean;
  rect: AnnotationAnchorRect;
  text: string;
  draft: AnnotationDraft | null;
  activeFormats: Record<InlineFormatCommand, boolean>;
  activeHighlightColor: BearHighlightColor | null;
  activeTextColor: BearTextColor | null;
  hasAnyHighlight: boolean;
  hasAnyTextColor: boolean;
}

export interface SelectionFloatingToolbarProps {
  enabled: boolean;
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  isPointerDraggingRef: React.RefObject<boolean>;
  dismissRef: React.RefObject<(() => void) | null>;
  onApplyInlineFormat: (cmd: InlineFormatCommand, highlightColor?: BearHighlightColor | null) => boolean;
  onRequestTagSelection?: (draft: AnnotationDraft, anchorRect: AnnotationAnchorRect) => void;
  annotations?: ReadonlyArray<EditorAnnotation>;
  onAnnotationClick?: (annotation: EditorAnnotation, anchorRect: AnnotationAnchorRect) => void;
  colorScheme?: 'dark' | 'light';
}

const FORMAT_BUTTONS = [
  {
    cmd: 'bold' as const,
    label: '加粗',
    title: '加粗 (⌘B)',
    sw: 2.1,
    icon: (
      <>
        <path d="M4.5 2.5h4.2a2.6 2.6 0 0 1 0 5.2H4.5z" />
        <path d="M4.5 7.7h4.9a2.9 2.9 0 0 1 0 5.8H4.5z" />
      </>
    ),
  },
  {
    cmd: 'italic' as const,
    label: '斜体',
    title: '斜体 (⌘I)',
    sw: 1.75,
    icon: <path d="M10.5 2.5h-3M8.5 13.5h-3M9.5 2.5l-3 11" />,
  },
  {
    cmd: 'underline' as const,
    label: '下划线',
    title: '下划线 (⌘U)',
    sw: 1.75,
    icon: <path d="M4.5 2.5v4.6a3.5 3.5 0 0 0 7 0V2.5M3.5 13.5h9" />,
  },
  {
    cmd: 'strike' as const,
    label: '删除线',
    title: '删除线 (⇧⌘U)',
    sw: 1.65,
    icon: (
      <>
        <path d="M2.5 8h11" />
        <path d="M10.8 5c-.3-1.2-1.4-2-2.9-2-1.7 0-2.9.9-2.9 2.2 0 1.4 1.1 2 2.9 2.5" />
        <path d="M5.1 11.1c.4 1.2 1.5 1.9 3 1.9 1.7 0 2.9-.9 2.9-2.2 0-.6-.2-1.1-.6-1.5" />
      </>
    ),
  },
] as const;

export function SelectionFloatingToolbar({
  enabled,
  editorRef,
  session,
  isPointerDraggingRef,
  dismissRef,
  onApplyInlineFormat,
  onRequestTagSelection,
  annotations,
  onAnnotationClick,
  colorScheme,
}: SelectionFloatingToolbarProps) {
  const { doc, blockOffsets, mode, readOnly, getLatestValue } = session;
  const [selectionFab, setSelectionFab] = useState<SelectionFabState | null>(null);
  const [openColorMenu, setOpenColorMenu] = useState<'text' | 'highlight' | null>(null);
  const [selectionCopied, setSelectionCopied] = useState(false);
  const prevTextRef = useRef<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const hasFabRef = useRef(false);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const rangeMetaCacheRef = useRef<{
    blocks: typeof doc.blocks;
    sc: Node;
    so: number;
    ec: Node;
    eo: number;
    text: string;
    draft: AnnotationDraft | null;
    activeFormats: Record<InlineFormatCommand, boolean>;
    activeHighlightColor: BearHighlightColor | null;
    activeTextColor: BearTextColor | null;
    hasAnyHighlight: boolean;
    hasAnyTextColor: boolean;
  } | null>(null);
  const latestRef = useRef({ doc, blockOffsets, readOnly, mode, getLatestValue, onRequestTagSelection });
  useLayoutEffect(() => {
    latestRef.current = { doc, blockOffsets, readOnly, mode, getLatestValue, onRequestTagSelection };
  });

  const toolbarActive = enabled && mode === 'live';
  const [prevToolbarActive, setPrevToolbarActive] = useState(toolbarActive);
  if (prevToolbarActive !== toolbarActive) {
    setPrevToolbarActive(toolbarActive);
    if (!toolbarActive) {
      setSelectionFab(null);
      setOpenColorMenu(null);
      setSelectionCopied(false);
    }
  }

  useEffect(() => {
    if (!openColorMenu) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape') {
        const el = toolbarRef.current;
        const myZ = el ? getOverlayNodeTopStackZ(el) : 10115;
        if (isSurfaceOverlayOccluded(el, myZ, { ignoreTransientMenus: true })) return;
        ev.preventDefault();
        ev.stopPropagation();
        setOpenColorMenu(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [openColorMenu]);

  useEffect(() => {
    dismissRef.current = () => {
      prevTextRef.current = null;
      hasFabRef.current = false;
      rangeMetaCacheRef.current = null;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setSelectionFab(null);
      setOpenColorMenu(null);
      setSelectionCopied(false);
    };
    return () => {
      dismissRef.current = null;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [dismissRef]);

  useEffect(() => {
    if (!toolbarActive) {
      prevTextRef.current = null;
      hasFabRef.current = false;
      rangeMetaCacheRef.current = null;
      return;
    }
    let raf = 0;
    const hideFab = () => {
      prevTextRef.current = null;
      rangeMetaCacheRef.current = null;
      if (!hasFabRef.current) return;
      hasFabRef.current = false;
      setSelectionFab(null);
    };
    const computeFab = () => {
      window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(() => {
        if (isPointerDraggingRef.current) return;
        const root = editorRef.current;
        const sel = window.getSelection();
        if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return hideFab();
        const range = sel.getRangeAt(0);
        if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return hideFab();
        if (isInsideEmbeddedNonMarkdownControl(null, range)) return hideFab();
        const rawRects =
          typeof range.getClientRects === 'function'
            ? Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 0)
            : [];
        const lineRects = rawRects.filter((r) => r.height <= 64);
        const rects = lineRects.length > 0 ? lineRects : rawRects;
        const fallbackRect = range.getBoundingClientRect();
        let anchorRect = rects[0] ?? fallbackRect;
        let lastRect = rects[rects.length - 1] ?? fallbackRect;
        if (rects.length > 1) {
          for (const r of rects) {
            if (r.top < anchorRect.top - 2) anchorRect = r;
            if (r.bottom > lastRect.bottom + 2) lastRect = r;
          }
        }
        if (anchorRect.width === 0 && anchorRect.height === 0) return hideFab();
        const cur = latestRef.current;
        const below = anchorRect.top < 64;
        const top = below ? lastRect.bottom + 10 : anchorRect.top - 10;
        const halfW = cur.readOnly ? 24 : 152;
        const left = Math.max(halfW, Math.min(window.innerWidth - halfW, anchorRect.left + anchorRect.width / 2));
        const cached = rangeMetaCacheRef.current;
        const sameRange =
          cached &&
          cached.blocks === cur.doc.blocks &&
          cached.sc === range.startContainer &&
          cached.so === range.startOffset &&
          cached.ec === range.endContainer &&
          cached.eo === range.endOffset;
        let meta = cached;
        if (!sameRange) {
          const p1 = resolveBlockSelectionPoint(root, cur.doc.blocks, range.startContainer, range.startOffset);
          const p2 = resolveBlockSelectionPoint(root, cur.doc.blocks, range.endContainer, range.endOffset);
          const orderedPts =
            p1 && p2
              ? p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset)
                ? ([p1, p2] as const)
                : ([p2, p1] as const)
              : null;
          const selInfo = orderedPts
            ? inspectSelectionFormats(cur.doc.blocks, orderedPts[0], orderedPts[1])
            : {
                formats: { bold: false, italic: false, underline: false, strike: false, highlight: false, textColor: false },
                highlightColor: null, textColor: null, hasAnyHighlight: false, hasAnyTextColor: false,
              };
          const built =
            !cur.readOnly && cur.onRequestTagSelection
              ? buildSelectionAnnotationDraft(root, cur.getLatestValue(), cur.doc.blocks, cur.blockOffsets, cur.readOnly, cur.mode, true)
              : null;
          const selectedText = sel.toString();
          meta = {
            blocks: cur.doc.blocks,
            sc: range.startContainer,
            so: range.startOffset,
            ec: range.endContainer,
            eo: range.endOffset,
            text: selectedText,
            draft: built?.draft ?? null,
            activeFormats: selInfo.formats,
            activeHighlightColor: selInfo.highlightColor,
            activeTextColor: selInfo.textColor,
            hasAnyHighlight: selInfo.hasAnyHighlight,
            hasAnyTextColor: selInfo.hasAnyTextColor,
          };
          rangeMetaCacheRef.current = meta;
          if (prevTextRef.current !== selectedText) {
            prevTextRef.current = selectedText;
            setSelectionCopied(false);
            setOpenColorMenu(null);
          }
        }
        hasFabRef.current = true;
        const nextRect = { top: anchorRect.top, left: anchorRect.left, width: anchorRect.width, height: anchorRect.height };
        setSelectionFab((prev) =>
          sameRange && prev && prev.top === top && prev.left === left && prev.below === below && prev.text === meta!.text
            ? prev
            : {
                top,
                left,
                below,
                rect: nextRect,
                text: meta!.text,
                draft: meta!.draft,
                activeFormats: meta!.activeFormats,
                activeHighlightColor: meta!.activeHighlightColor,
                activeTextColor: meta!.activeTextColor,
                hasAnyHighlight: meta!.hasAnyHighlight,
                hasAnyTextColor: meta!.hasAnyTextColor,
              },
        );
      });
    };
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-md-selection-toolbar], [data-qe-format-bar], [data-md-mark-palette]')) return;
      if (isPointInsideDomSelection(ev.clientX, ev.clientY)) return;
      hideFab();
    };
    const onPointerUp = () => computeFab();
    const onScroll = () => {
      const sel = window.getSelection();
      if (!hasFabRef.current && (!sel || sel.isCollapsed)) return;
      computeFab();
    };
    document.addEventListener('selectionchange', computeFab);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    const curSel = window.getSelection();
    if (!isPointerDraggingRef.current && curSel && !curSel.isCollapsed) {
      computeFab();
    }
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('selectionchange', computeFab);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [editorRef, isPointerDraggingRef, toolbarActive]);

  if (!enabled || mode !== 'live' || !selectionFab) return null;

  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const spaceAbove = selectionFab.below ? selectionFab.top - 24 : selectionFab.top - 60;
  const spaceBelow = selectionFab.below ? vh - selectionFab.top - 60 : vh - selectionFab.top - 24;
  const colorMenuBelow = selectionFab.below || (spaceAbove < 350 && spaceBelow > spaceAbove);
  const colorMenuStyle = { maxHeight: `${Math.max(120, Math.min(360, Math.floor((colorMenuBelow ? spaceBelow : spaceAbove) - 8)))}px` };
  const toolbarNode = (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="选区操作工具栏"
      className={`qe-root qe-selection-toolbar${selectionFab.below ? ' is-below' : ''}`}
      data-color-scheme={colorScheme}
      data-md-selection-toolbar=""
      style={{ top: `${selectionFab.top}px`, left: `${selectionFab.left}px` }}
      onMouseDown={(ev) => ev.preventDefault()}
    >
      {!readOnly && (
        <>
          {FORMAT_BUTTONS.map((item) => {
            const active = selectionFab.activeFormats[item.cmd];
            return (
              <button
                key={item.cmd}
                type="button"
                className={`qe-sel-btn${active ? ' is-active' : ''}`}
                data-md-sel-action={item.cmd}
                aria-label={item.label}
                aria-pressed={active}
                title={item.title}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setOpenColorMenu(null);
                  onApplyInlineFormat(item.cmd);
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={item.sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {item.icon}
                </svg>
              </button>
            );
          })}
          {(() => {
            const activeFg = selectionFab.activeTextColor
              ? BEAR_TEXT_COLOR_SWATCHES.find((s) => s.color === selectionFab.activeTextColor)
              : undefined;
            const activeBg = selectionFab.activeHighlightColor
              ? BEAR_HIGHLIGHT_SWATCHES.find((s) => s.color === selectionFab.activeHighlightColor)
              : undefined;
            return (
              <>
                <div className="qe-sel-hl-wrap">
                  <button
                    type="button"
                    className={`qe-sel-btn${selectionFab.activeFormats.textColor ? ' is-active' : ''}`}
                    data-md-sel-action="textColor"
                    aria-label="文字颜色（选择颜色）"
                    aria-haspopup="menu"
                    aria-expanded={openColorMenu === 'text'}
                    aria-pressed={selectionFab.activeFormats.textColor}
                    title="文字颜色"
                    onClick={(ev) => { ev.stopPropagation(); setOpenColorMenu((c) => (c === 'text' ? null : 'text')); }}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="qe-sel-color-icon" style={activeFg ? ({ '--qe-btn-accent-dark': activeFg.swatchBg, '--qe-btn-accent-light': activeFg.swatchBgLight } as React.CSSProperties) : undefined}>
                      <path d="M4.2 10.8 8 2.4l3.8 8.4M5.6 8.1h4.8" />
                      <path d="M2.8 13.5h10.4" className="qe-sel-color-bar" strokeWidth="2.1" />
                    </svg>
                  </button>
                  {openColorMenu === 'text' && (
                    <ColorMenuPalette kind="text" activeColor={selectionFab.activeTextColor} isMixed={selectionFab.hasAnyTextColor && selectionFab.activeTextColor === null} below={colorMenuBelow} style={colorMenuStyle} onSelect={(c) => { setOpenColorMenu(null); onApplyInlineFormat('textColor', c); }} />
                  )}
                </div>
                <div className="qe-sel-hl-wrap">
                  <button
                    type="button"
                    className={`qe-sel-btn${selectionFab.activeFormats.highlight ? ' is-active' : ''}`}
                    data-md-sel-action="highlight"
                    aria-label="马克笔高亮（选择颜色）"
                    aria-haspopup="menu"
                    aria-expanded={openColorMenu === 'highlight'}
                    aria-pressed={selectionFab.activeFormats.highlight}
                    title="马克笔高亮 (⇧⌘M，点击选择颜色)"
                    onClick={(ev) => { ev.stopPropagation(); setOpenColorMenu((c) => (c === 'highlight' ? null : 'highlight')); }}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m9.5 2.5 4 4-6.5 6.5-3 .5.5-3L9.5 2.5Z" />
                      <path d="M3 13.5h10" stroke={activeBg?.dot ?? 'currentColor'} strokeWidth={activeBg ? 2.2 : 1.6} />
                    </svg>
                  </button>
                  {openColorMenu === 'highlight' && (
                    <ColorMenuPalette kind="highlight" activeColor={selectionFab.activeHighlightColor} isMixed={selectionFab.hasAnyHighlight && selectionFab.activeHighlightColor === null} below={colorMenuBelow} style={colorMenuStyle} onSelect={(c) => { setOpenColorMenu(null); onApplyInlineFormat('highlight', c); }} />
                  )}
                </div>
              </>
            );
          })()}
          <span className="qe-sel-divider" aria-hidden="true" />
        </>
      )}
      <button
        type="button"
        className={`qe-sel-btn${selectionCopied ? ' is-copied' : ''}`}
        data-md-sel-action="copy"
        aria-label={selectionCopied ? '已复制' : '复制'}
        title={selectionCopied ? '已复制' : '复制 (⌘C)'}
        onClick={(ev) => {
          ev.stopPropagation();
          setOpenColorMenu(null);
          const text = extractSelectionMarkdownFromDom(editorRef.current, latestRef.current.doc) ?? selectionFab.text;
          if (!text) return;
          const markCopied = () => {
            if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
            setSelectionCopied(true);
            copyTimerRef.current = window.setTimeout(() => { copyTimerRef.current = null; setSelectionCopied(false); }, 1200);
          };
          const fallbackCopy = () => {
            try { if (document.execCommand('copy')) markCopied(); } catch { /* ignore */ }
          };
          if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).then(markCopied, fallbackCopy);
          else fallbackCopy();
        }}
      >
        {selectionCopied ? (
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m3 8.5 3.2 3.2L13 4.8" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.6" />
            <path d="M10.5 5.5V4.2A1.2 1.2 0 0 0 9.3 3H4.2A1.2 1.2 0 0 0 3 4.2v5.1a1.2 1.2 0 0 0 1.2 1.2h1.3" />
          </svg>
        )}
      </button>
      {!readOnly && onRequestTagSelection && selectionFab.draft && (() => {
        const existingMatch = onAnnotationClick
          ? matchExistingAnnotationForDraft(annotations, selectionFab.draft)
          : undefined;
        return (
          <button
            type="button"
            className="qe-sel-btn is-accent"
            data-md-selection-tag-fab=""
            data-md-sel-action="tag"
            aria-label={existingMatch ? '编辑所选内容的标注标签' : '给所选内容贴标签'}
            title={existingMatch ? '编辑标签 (⌘⇧T)' : '贴标签 (⌘⇧T)'}
            onClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              const current = selectionFab;
              if (!current.draft) return;
              prevTextRef.current = null;
              setOpenColorMenu(null);
              setSelectionFab(null);
              if (existingMatch && onAnnotationClick) {
                onAnnotationClick(existingMatch, current.rect);
              } else {
                onRequestTagSelection(current.draft, current.rect);
              }
            }}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 8.5V3a.5.5 0 0 1 .5-.5h5.5L13.5 7.5a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 0 1-1.4 0L2.5 8.5Z" />
              <circle cx="5.75" cy="5.75" r="0.9" fill="currentColor" stroke="none" />
            </svg>
          </button>
        );
      })()}
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(toolbarNode, document.body) : toolbarNode;
}
