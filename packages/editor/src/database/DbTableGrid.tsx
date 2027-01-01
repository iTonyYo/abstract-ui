/**
 * Zero-jitter GFM pipe table grid preserving every existing capability:
 * - `.qe-table-cell-edit-wrap` + `.qe-table-cell-sizer` + out-of-flow `cols={1}` `<textarea>`
 * - Column resize handles + double-click auto-fit + column/row drag reorder grips
 * - Horizontal scroll edge shadows
 * - Rectangular TSV/CSV paste into any cell with automatic row/column expansion
 * - Large table windowing (`> 150` rows) + optional column summary footer row
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  addTableRow,
  applyRectangularPaste,
  computeSummaryLabel,
  DB_COLUMN_TYPES,
  insertTableColumnAt,
  insertTableRowAt,
  isSafeLiveUrl,
  moveTableColumn,
  moveTableRow,
  parseInlineLiveTokens,
  removeTableColumn,
  removeTableRow,
  resolveColumnTypes,
  serializePipeTable,
  setTableColumnWidths,
  setTableDbMeta,
  updateTableCell,
  type DbColumnMeta,
  type DbColumnType,
  type DbFilterRule,
  type DbSummaryType,
  type DbTableViewConfig,
  type LiveInlineNode,
  type ParsedPipeTable,
} from '@qipao/markdown';
import { getCachedInlineLiveTokens } from '../editor/model/render-meta.ts';
import { SafeMathFormula } from '../elements/tier1-loaders.tsx';
import type { EditorLabels } from '../types.ts';
import { DbCellInput } from './DbCellInput.tsx';
import { IconClose, IconPlus } from './DbIcons.tsx';
import { isSurfaceOverlayOccluded } from '../elements/useElementSurfacePortal.ts';

const COL_TYPE_LABELS: Record<DbColumnType, string> = {
  text: '文本',
  number: '数字',
  date: '日期',
  select: '单选',
  checkbox: '勾选',
  url: '链接',
};

const SUMMARY_LABELS: Record<DbSummaryType, string> = {
  none: '无汇总',
  sum: '求和',
  avg: '均值',
  min: '最小',
  max: '最大',
  count: '计数',
  latest: '最新',
};

const MIN_COL_WIDTH = 52;
const MAX_COL_WIDTH = 1600;
const TABLE_WINDOW_THRESHOLD = 150;

const HIGHLIGHT_DOT_EMOJIS = ['🟢', '🔴', '🔵', '🟡', '🟣'];

function isVisualWsOrVs16(code: number): boolean {
  return (
    code === 0xfe0f ||
    code === 32 ||
    code === 9 ||
    code === 10 ||
    code === 13 ||
    code === 11 ||
    code === 12 ||
    code === 0x00a0 ||
    code === 0x3000
  );
}

function addVisualUnits(str: string, start: number, end: number): number {
  let units = 0;
  for (let idx = start; idx < end; ) {
    const code = str.codePointAt(idx) ?? 0;
    units += code > 0x2e7f ? 1.85 : 1;
    idx += code > 0xffff ? 2 : 1;
  }
  return units;
}

/** Linear O(N) visual width estimator replacing backtracking markdown-stripping regexes. */
export function measureVisualTextUnits(text: string): number {
  const len = text.length;
  let units = 0;
  let i = 0;
  let nextCommentClose = -2;
  let nextWikiClose = -2;
  let nextCloseBracket = -2;
  let nextCloseParen = -2;
  let nextPipe = -2;
  let nextSecondPipe = -2;

  const getNext = (
    needle: string,
    from: number,
    cached: number,
  ): number => {
    if (cached === -1 || cached >= from) return cached;
    return text.indexOf(needle, from);
  };

  const consumePlainSlice = (src: string, start: number, end: number) => {
    let segStart = start;
    for (let k = start; k < end; k += 1) {
      const ch = src.charCodeAt(k);
      if (ch === 42 || ch === 95 || ch === 126 || ch === 61 || ch === 96) {
        if (k > segStart) units += addVisualUnits(src, segStart, k);
        segStart = k + 1;
      }
    }
    if (end > segStart) units += addVisualUnits(src, segStart, end);
  };

  while (i < len) {
    const ch = text.charCodeAt(i);

    // Strip `==[dot emoji?][\uFE0F\s]*` highlight marker prefix
    if (ch === 61 && i + 1 < len && text.charCodeAt(i + 1) === 61) {
      let j = i + 2;
      for (const em of HIGHLIGHT_DOT_EMOJIS) {
        if (text.startsWith(em, j)) {
          j += em.length;
          break;
        }
      }
      while (j < len && isVisualWsOrVs16(text.charCodeAt(j))) j += 1;
      i = j;
      continue;
    }

    // Strip `<!-- ... -->` HTML comment (including CommonMark §4.6 abrupt closes `<!-->` / `<!--->`).
    if (ch === 60 && text.startsWith('<!--', i)) {
      if (text.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (text.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      if (nextCommentClose !== -1) {
        nextCommentClose = getNext('-->', i + 4, nextCommentClose);
        if (nextCommentClose >= 0) {
          i = nextCommentClose + 3;
          continue;
        }
      }
    }

    // Strip `[[(?:id:[^|\]]+\|)?([^|\]]+?)(?:\|([^\]]+))?]]` wikilink keeping alias/target
    if (nextWikiClose !== -1 && ch === 91 && i + 1 < len && text.charCodeAt(i + 1) === 91) {
      nextWikiClose = getNext(']]', i + 2, nextWikiClose);
      if (nextWikiClose >= 0) {
        nextCloseBracket = getNext(']', i + 2, nextCloseBracket);
        // Any lone `]` strictly before `]]` disqualifies the regex match in O(1) without slicing.
        if (nextCloseBracket === nextWikiClose) {
          nextPipe = getNext('|', i + 2, nextPipe);
          const firstPipe = nextPipe >= 0 && nextPipe < nextWikiClose ? nextPipe : -1;
          let valid = false;
          let shownStart = i + 2;
          let shownEnd = nextWikiClose;
          if (firstPipe === -1) {
            valid = nextWikiClose > i + 2;
          } else {
            const hasIdPrefix = firstPipe - (i + 2) > 3 && text.startsWith('id:', i + 2);
            if (hasIdPrefix) {
              nextSecondPipe = getNext('|', firstPipe + 1, nextSecondPipe);
              const secondPipe =
                nextSecondPipe >= 0 && nextSecondPipe < nextWikiClose ? nextSecondPipe : -1;
              if (secondPipe === -1) {
                shownStart = firstPipe + 1;
                shownEnd = nextWikiClose;
                valid = shownEnd > shownStart;
              } else {
                const primaryLen = secondPipe - (firstPipe + 1);
                const aliasStart = secondPipe + 1;
                if (primaryLen > 0 && nextWikiClose > aliasStart) {
                  shownStart = aliasStart;
                  shownEnd = nextWikiClose;
                  valid = true;
                } else {
                  // Match non-greedy regex fallback on `[[id:1|a|]]` (`g1="id:1"`, `g2="a|"`).
                  shownStart = firstPipe + 1;
                  shownEnd = nextWikiClose;
                  valid = shownEnd > shownStart;
                }
              }
            } else {
              const primaryLen = firstPipe - (i + 2);
              shownStart = firstPipe + 1;
              shownEnd = nextWikiClose;
              valid = primaryLen > 0 && shownEnd > shownStart;
            }
          }
          if (valid) {
            consumePlainSlice(text, shownStart, shownEnd);
            i = nextWikiClose + 2;
            continue;
          }
        }
      }
    }

    // Strip `![alt](url)` keeping `alt`
    if (
      nextCloseBracket !== -1 &&
      nextCloseParen !== -1 &&
      ch === 33 &&
      i + 1 < len &&
      text.charCodeAt(i + 1) === 91
    ) {
      nextCloseBracket = getNext(']', i + 2, nextCloseBracket);
      if (
        nextCloseBracket >= 0 &&
        nextCloseBracket + 1 < len &&
        text.charCodeAt(nextCloseBracket + 1) === 40
      ) {
        nextCloseParen = getNext(')', nextCloseBracket + 2, nextCloseParen);
        if (nextCloseParen >= 0) {
          consumePlainSlice(text, i + 2, nextCloseBracket);
          i = nextCloseParen + 1;
          continue;
        }
      }
    }

    // Strip `[label](url)` keeping `label`
    if (nextCloseBracket !== -1 && nextCloseParen !== -1 && ch === 91) {
      nextCloseBracket = getNext(']', i + 1, nextCloseBracket);
      if (
        nextCloseBracket > i + 1 &&
        nextCloseBracket + 1 < len &&
        text.charCodeAt(nextCloseBracket + 1) === 40
      ) {
        nextCloseParen = getNext(')', nextCloseBracket + 2, nextCloseParen);
        if (nextCloseParen >= 0) {
          consumePlainSlice(text, i + 1, nextCloseBracket);
          i = nextCloseParen + 1;
          continue;
        }
      }
    }

    // Skip formatting punctuation chars `*_~=\``
    if (ch === 42 || ch === 95 || ch === 126 || ch === 61 || ch === 96) {
      i += 1;
      continue;
    }

    const code = text.codePointAt(i) ?? 0;
    units += code > 0x2e7f ? 1.85 : 1;
    i += code > 0xffff ? 2 : 1;
  }
  return units;
}

function estimateColumnNaturalMinWidth(
  header: string,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  ci: number,
  sampleIndices?: ReadonlyArray<number>,
): number {
  let maxUnits = measureVisualTextUnits(header) + 1.5;
  if (maxUnits > 34) return 300;
  if (sampleIndices) {
    for (const ri of sampleIndices) {
      const cell = rows[ri]?.[ci] ?? '';
      if (!cell) continue;
      const u = measureVisualTextUnits(cell);
      if (u > maxUnits) {
        maxUnits = u;
        if (maxUnits > 34) return 300;
      }
    }
  } else {
    const limit = Math.min(rows.length, TABLE_WINDOW_THRESHOLD);
    for (let ri = 0; ri < limit; ri += 1) {
      const cell = rows[ri]?.[ci] ?? '';
      if (!cell) continue;
      const u = measureVisualTextUnits(cell);
      if (u > maxUnits) {
        maxUnits = u;
        if (maxUnits > 34) return 300;
      }
    }
  }
  if (maxUnits <= 4.5) return 60;
  if (maxUnits <= 10) return 96;
  if (maxUnits <= 20) return 156;
  if (maxUnits <= 34) return 236;
  return 300;
}

function estimateColumnAutoFitWidth(
  header: string,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  ci: number,
): number {
  let maxUnits = measureVisualTextUnits(header) + 1.5;
  if (maxUnits >= 53) return 460;
  for (let ri = 0; ri < rows.length; ri += 1) {
    const cell = rows[ri]?.[ci] ?? '';
    if (!cell) continue;
    const u = measureVisualTextUnits(cell);
    if (u > maxUnits) {
      maxUnits = u;
      if (maxUnits >= 53) return 460;
    }
  }
  return Math.max(MIN_COL_WIDTH, Math.min(460, Math.round(maxUnits * 8.2 + 28)));
}

function renderTextWithBr(text: string, keyPrefix: string): React.ReactNode {
  if (!/<br\s*\/?>/i.test(text)) return text;
  const parts = text.split(/<br\s*\/?>/gi);
  return parts.flatMap((part, idx) =>
    idx === 0 ? [part] : [<br key={`${keyPrefix}-br-${idx}`} />, part],
  );
}

function renderCellInlineNodes(
  raw: string,
  nodes: ReadonlyArray<LiveInlineNode>,
  opts: {
    onTagClick?: (tagPath: string) => void;
    onWikiLinkClick?: (
      target: string,
      meta?: { inPopup?: boolean; anchor?: Element | null },
    ) => void;
  },
  keyPrefix = 'tc',
): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
      case 'unclosed':
        return <span key={key}>{renderTextWithBr(raw.slice(node.start, node.end), key)}</span>;
      case 'escape':
        return <span key={key}>{raw.slice(node.charStart, node.charEnd)}</span>;
      case 'comment':
        return null;
      case 'code':
        return <code key={key}>{raw.slice(node.innerStart, node.innerEnd)}</code>;
      case 'math':
        return (
          <SafeMathFormula
            key={key}
            tex={raw.slice(node.innerStart, node.innerEnd)}
            displayMode={false}
          />
        );
      case 'strong':
      case 'em':
      case 'u':
      case 'del':
      case 'mark': {
        const Tag = node.type;
        return (
          <Tag
            key={key}
            {...(node.type === 'mark' ? { 'data-highlight-color': node.color } : {})}
          >
            {renderCellInlineNodes(raw, node.children, opts, key)}
          </Tag>
        );
      }
      case 'color':
        return (
          <span key={key} data-text-color={node.color}>
            {renderCellInlineNodes(raw, node.children, opts, key)}
          </span>
        );
      case 'hashtag':
        return (
          <span
            key={key}
            className="qe-hashtag"
            role="button"
            tabIndex={0}
            onClick={(ev) => {
              ev.stopPropagation();
              opts.onTagClick?.(node.path);
            }}
            onKeyDown={(ev) => {
              if (ev.nativeEvent.isComposing || ev.keyCode === 229) return;
              if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                ev.stopPropagation();
                opts.onTagClick?.(node.path);
              }
            }}
          >
            {raw.slice(node.start, node.end)}
          </span>
        );
      case 'wikilink':
        return (
          <span
            key={key}
            className="qe-wikilink"
            role="link"
            tabIndex={0}
            onClick={(ev) => {
              ev.stopPropagation();
              opts.onWikiLinkClick?.(node.target, {
                inPopup: ev.metaKey || ev.ctrlKey,
                anchor: ev.currentTarget,
              });
            }}
            onKeyDown={(ev) => {
              if (ev.nativeEvent.isComposing || ev.keyCode === 229 || ev.altKey) return;
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                ev.stopPropagation();
                opts.onWikiLinkClick?.(node.target, {
                  inPopup: ev.metaKey || ev.ctrlKey,
                  anchor: ev.currentTarget,
                });
              }
            }}
          >
            {node.alias || node.target}
          </span>
        );
      case 'link':
        if (isSafeLiveUrl(node.href)) {
          return (
            <a
              key={key}
              href={node.href}
              className="qe-link"
              target="_blank"
              rel="noopener noreferrer"
              onClick={(ev) => ev.stopPropagation()}
            >
              {renderCellInlineNodes(raw, node.children, opts, key)}
            </a>
          );
        }
        return <span key={key}>{raw.slice(node.labelStart, node.labelEnd)}</span>;
      case 'footnoteRef':
        return (
          <sup key={key} className="qe-footnote-ref">
            [{node.id}]
          </sup>
        );
      case 'imageRef':
        return <span key={key}>{node.alt || '[图片]'}</span>;
      default:
        return null;
    }
  });
}

function startWindowPointerDrag(
  gripEl: HTMLElement,
  pointerId: number,
  onMove: (ev: PointerEvent) => void,
  onEnd: () => void,
  onCancel?: () => void,
): () => void {
  window.getSelection()?.removeAllRanges();
  const prevBodySelect = document.body.style.userSelect;
  document.body.style.userSelect = 'none';
  try {
    gripEl.setPointerCapture(pointerId);
  } catch {
    // ignore synthetic events
  }
  let finished = false;
  const handleMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    onMove(ev);
  };
  const cleanupOnly = () => {
    if (finished) return;
    finished = true;
    document.body.style.userSelect = prevBodySelect;
    window.getSelection()?.removeAllRanges();
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', cancel);
    try {
      if (gripEl.hasPointerCapture?.(pointerId)) {
        gripEl.releasePointerCapture(pointerId);
      }
    } catch {
      // ignore
    }
  };
  const finish = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId || finished) return;
    cleanupOnly();
    onEnd();
  };
  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId || finished) return;
    cleanupOnly();
    onCancel?.();
  };
  window.addEventListener('pointermove', handleMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', cancel);
  return cleanupOnly;
}

function isRtlEl(el: HTMLElement | null): boolean {
  return Boolean(
    el && typeof window !== 'undefined' && window.getComputedStyle(el).direction === 'rtl',
  );
}

function resolveAxisDropSlot(
  spans: ReadonlyArray<{ start: number; size: number }>,
  clientPos: number,
  tableStart: number,
  fromIndex: number,
  reversed = false,
): { targetIndex: number; indicatorPx: number } {
  const count = spans.length;
  let slot = count;
  for (let i = 0; i < count; i += 1) {
    const s = spans[i]!;
    if (reversed ? clientPos > s.start + s.size / 2 : clientPos < s.start + s.size / 2) {
      slot = i;
      break;
    }
  }
  const targetIndex = slot <= fromIndex ? slot : Math.min(count - 1, slot - 1);
  const line = reversed
    ? slot === 0
      ? spans[0]!.start + spans[0]!.size - tableStart - 2
      : slot >= count
        ? spans[count - 1]!.start - tableStart
        : spans[slot]!.start + spans[slot]!.size - tableStart - 1
    : slot === 0
      ? spans[0]!.start - tableStart
      : slot >= count
        ? spans[count - 1]!.start + spans[count - 1]!.size - tableStart - 2
        : spans[slot]!.start - tableStart - 1;
  return { targetIndex, indicatorPx: Math.max(0, Math.round(line)) };
}

export interface DbTableGridProps {
  table: ParsedPipeTable;
  raw: string;
  view?: DbTableViewConfig;
  rowIndices?: ReadonlyArray<number>;
  readOnly: boolean;
  revealHighlightSyntax: boolean;
  labels: EditorLabels;
  blockKeyPrefix: string;
  editingCell?: { row: number; col: number } | null;
  onEditingCellChange?: (cell: { row: number; col: number } | null) => void;
  showFilters?: boolean;
  onShowFiltersChange?: (show: boolean) => void;
  onUpdateView?: (patch: Partial<DbTableViewConfig>) => void;
  onChange: (nextRaw: string, meta?: { undoKind?: 'typing' | 'boundary'; coalesceKey?: string }) => void;
  onExitBelow?: () => void;
  onExitAbove?: () => void;
  onTagClick?: (tagPath: string) => void;
  onWikiLinkClick?: (
    target: string,
    meta?: { inPopup?: boolean; anchor?: Element | null },
  ) => void;
}

export function DbTableGrid({
  table,
  raw,
  view,
  rowIndices,
  readOnly,
  revealHighlightSyntax,
  labels: _labels,
  blockKeyPrefix,
  editingCell: controlledEditingCell,
  onEditingCellChange,
  showFilters: controlledShowFilters,
  onShowFiltersChange,
  onUpdateView,
  onChange,
  onExitBelow,
  onExitAbove,
  onTagClick,
  onWikiLinkClick,
}: DbTableGridProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const latestTableRef = useRef(table);
  useLayoutEffect(() => {
    latestTableRef.current = table;
  }, [table]);
  const [innerEditingCell, setInnerEditingCell] = useState<{ row: number; col: number } | null>(null);
  const editingCell = controlledEditingCell !== undefined ? controlledEditingCell : innerEditingCell;
  const setEditingCell = useCallback(
    (
      next:
        | { row: number; col: number }
        | null
        | ((cur: { row: number; col: number } | null) => { row: number; col: number } | null),
    ) => {
      const resolved = typeof next === 'function' ? next(editingCell) : next;
      if (controlledEditingCell === undefined) setInnerEditingCell(resolved);
      onEditingCellChange?.(resolved);
    },
    [controlledEditingCell, editingCell, onEditingCellChange],
  );
  const [liveWidths, setLiveWidths] = useState<number[] | null>(null);
  const [resizingCol, setResizingCol] = useState<number | null>(null);
  const [colDrag, setColDrag] = useState<{
    fromCol: number;
    targetCol: number;
    indicatorX: number;
  } | null>(null);
  const [rowDrag, setRowDrag] = useState<{
    fromRow: number;
    targetRow: number;
    indicatorY: number;
  } | null>(null);
  const [scrollEdges, setScrollEdges] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const [expandedAll, setExpandedAll] = useState(false);
  const [colMenu, setColMenu] = useState<{
    col: number;
    left: number;
    top: number;
    scheme?: string;
  } | null>(null);
  const [rowMenu, setRowMenu] = useState<{
    row: number;
    left: number;
    top: number;
    scheme?: string;
  } | null>(null);
  const [innerShowFilters, setInnerShowFilters] = useState(false);
  const showFilters = controlledShowFilters !== undefined ? controlledShowFilters : innerShowFilters;
  const setShowFilters = useCallback(
    (next: boolean) => {
      if (controlledShowFilters === undefined) setInnerShowFilters(next);
      onShowFiltersChange?.(next);
    },
    [controlledShowFilters, onShowFiltersChange],
  );
  const colMenuRef = useRef<HTMLDivElement | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);

  const colMenuCol = colMenu?.col ?? null;
  useEffect(() => {
    if (colMenuCol !== null) colMenuRef.current?.focus();
  }, [colMenuCol]);

  const rowMenuRow = rowMenu?.row ?? null;
  useEffect(() => {
    if (rowMenuRow !== null) rowMenuRef.current?.focus();
  }, [rowMenuRow]);

  useEffect(() => {
    if (!colMenu && !rowMenu) return;
    const onDown = (ev: MouseEvent) => {
      if (colMenuRef.current?.contains(ev.target as Node)) return;
      if (rowMenuRef.current?.contains(ev.target as Node)) return;
      if ((ev.target as HTMLElement | null)?.closest?.('[data-table-col-menu-btn]')) return;
      if ((ev.target as HTMLElement | null)?.closest?.('[data-table-row-grip]')) return;
      setColMenu(null);
      setRowMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === 'Escape') {
        const activeMenuEl = colMenu ? colMenuRef.current : rowMenuRef.current;
        if (isSurfaceOverlayOccluded(activeMenuEl, 10120, { ignoreTransientMenus: true })) return;
        ev.preventDefault();
        ev.stopPropagation();
        const prevCol = colMenu?.col ?? null;
        const prevRow = rowMenu?.row ?? null;
        setColMenu(null);
        setRowMenu(null);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            const scopeEl = scrollRef.current;
            if (prevCol !== null) {
              scopeEl
                ?.querySelector<HTMLElement>(`[data-table-col-menu-btn="${prevCol}"]`)
                ?.focus();
            } else if (prevRow !== null) {
              scopeEl?.querySelector<HTMLElement>(`[data-table-row-grip="${prevRow}"]`)?.focus();
            }
          });
        }
      }
    };
    const onScroll = (ev: Event) => {
      const target = ev.target;
      if (target instanceof Node && colMenuRef.current?.contains(target)) return;
      if (
        document.activeElement instanceof HTMLSelectElement &&
        colMenuRef.current?.contains(document.activeElement)
      ) {
        return;
      }
      setColMenu(null);
      setRowMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [colMenu, rowMenu]);

  const openRowMenu = (ri: number, left: number, top: number) => {
    setColMenu(null);
    const menuW = 168;
    const scheme =
      tableRef.current?.closest('.qe-root')?.getAttribute('data-color-scheme') ||
      (typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined) ||
      undefined;
    setRowMenu({
      row: ri,
      left: Math.max(10, Math.min(window.innerWidth - menuW - 10, left)),
      top: Math.max(10, Math.min(window.innerHeight - 150, top)),
      scheme,
    });
  };

  const updateColMeta = (colIdx: number, patch: Partial<DbColumnMeta>) => {
    const prevDb = table.db ?? {};
    const prevCols = prevDb.columns ?? {};
    const existing = prevCols[String(colIdx)] ?? {
      type: resolveColumnTypes(table)[colIdx] ?? 'text',
      header: table.headers[colIdx],
    };
    const nextMeta: DbColumnMeta = { ...existing, ...patch, header: table.headers[colIdx] };
    onChange(
      serializePipeTable(
        setTableDbMeta(table, {
          ...prevDb,
          columns: { ...prevCols, [String(colIdx)]: nextMeta },
        }),
      ),
      { undoKind: 'boundary' },
    );
  };

  const openColMenu = (ci: number, btn: HTMLButtonElement) => {
    if (colMenu?.col === ci) {
      setColMenu(null);
      return;
    }
    const r = btn.getBoundingClientRect();
    const menuW = 204;
    const rawLeft = isRtlEl(btn) ? r.left : r.right - menuW;
    const left = Math.max(10, Math.min(window.innerWidth - menuW - 10, rawLeft));
    const top = Math.min(window.innerHeight - 320, r.bottom + 4);
    const scheme =
      tableRef.current?.closest('.qe-root')?.getAttribute('data-color-scheme') ||
      (typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined) ||
      undefined;
    setColMenu({ col: ci, left, top: Math.max(10, top), scheme });
  };

  const activeFilters = view?.filters ?? [];
  const activeSort = view?.sort ?? null;
  const updateFilter = (idx: number, patch: Partial<DbFilterRule>) => {
    const next = activeFilters.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    onUpdateView?.({ filters: next });
  };

  const updateScrollEdges = useCallback(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const maxLeft = Math.max(0, sc.scrollWidth - sc.clientWidth);
    const rtl = isRtlEl(sc);
    const absScroll = Math.abs(sc.scrollLeft);
    const nextLeft = rtl ? maxLeft - absScroll > 2 : sc.scrollLeft > 2;
    const nextRight = rtl ? absScroll > 2 : maxLeft - sc.scrollLeft > 2;
    setScrollEdges((prev) =>
      prev.left === nextLeft && prev.right === nextRight
        ? prev
        : { left: nextLeft, right: nextRight },
    );
  }, []);

  useLayoutEffect(() => {
    updateScrollEdges();
    const sc = scrollRef.current;
    const tbl = tableRef.current;
    if (!sc || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => updateScrollEdges());
    ro.observe(sc);
    if (tbl) ro.observe(tbl);
    return () => ro.disconnect();
  }, [raw, liveWidths, updateScrollEdges]);

  const colCount = table.headers.length;
  const allRowIndices = useMemo(
    () => rowIndices ?? table.rows.map((_, i) => i),
    [rowIndices, table.rows],
  );
  const isTruncated =
    !expandedAll &&
    allRowIndices.length > TABLE_WINDOW_THRESHOLD &&
    !(editingCell && allRowIndices.indexOf(editingCell.row) >= TABLE_WINDOW_THRESHOLD);
  const visibleRowIndices = useMemo(
    () => (isTruncated ? allRowIndices.slice(0, TABLE_WINDOW_THRESHOLD) : allRowIndices),
    [allRowIndices, isTruncated],
  );
  const rowCount = table.rows.length;
  const colTypes = useMemo(() => resolveColumnTypes(table), [table]);
  const summaryLabels = useMemo(
    () =>
      table.headers.map((_, ci) => {
        const colMeta = table.db?.columns?.[String(ci)];
        const sumType = colMeta?.summary ?? 'none';
        return sumType === 'none'
          ? ''
          : computeSummaryLabel(
              allRowIndices.map((ri) => table.rows[ri]?.[ci] ?? ''),
              colTypes[ci] ?? 'text',
              sumType,
              { unit: colMeta?.unit, decimals: colMeta?.decimals },
            );
      }),
    [allRowIndices, colTypes, table],
  );
  const cellTokensCache = useMemo(() => {
    if (revealHighlightSyntax) return null;
    const map = new Map<string, ReturnType<typeof parseInlineLiveTokens>>();
    for (const ri of visibleRowIndices) {
      const row = table.rows[ri];
      if (!row) continue;
      for (let ci = 0; ci < colCount; ci += 1) {
        const txt = row[ci] ?? '';
        if (txt) map.set(`${ri}:${ci}`, getCachedInlineLiveTokens(txt));
      }
    }
    return map;
  }, [colCount, revealHighlightSyntax, table.rows, visibleRowIndices]);
  const hasSummaryRow = table.headers.some((_, ci) => {
    const s = table.db?.columns?.[String(ci)]?.summary;
    return s && s !== 'none';
  });

  const autoMinWidths = useMemo(() => {
    const sampleIndices =
      table.rows.length > TABLE_WINDOW_THRESHOLD
        ? (() => {
            const set = new Set<number>();
            for (let i = 0; i < TABLE_WINDOW_THRESHOLD; i += 1) set.add(i);
            for (const ri of visibleRowIndices) set.add(ri);
            return Array.from(set);
          })()
        : undefined;
    return table.headers.map((h, ci) =>
      estimateColumnNaturalMinWidth(h, table.rows, ci, sampleIndices),
    );
  }, [table.headers, table.rows, visibleRowIndices]);

  const hasPersistedWidths = Boolean(
    table.colWidths?.some((w) => typeof w === 'number' && Number.isFinite(w) && w >= MIN_COL_WIDTH),
  );
  const effectiveWidths: Array<number | null> | null = liveWidths
    ? liveWidths
    : hasPersistedWidths
      ? Array.from({ length: colCount }, (_, ci) => table.colWidths?.[ci] ?? autoMinWidths[ci]!)
      : null;
  const totalFixedWidth = effectiveWidths
    ? effectiveWidths.reduce<number>((sum, w, ci) => sum + (w ?? autoMinWidths[ci]!), 0)
    : null;

  const snapshotRenderedColWidths = (): number[] => {
    const ths = tableRef.current?.querySelectorAll<HTMLTableCellElement>('thead th');
    if (ths && ths.length === colCount) {
      return Array.from(ths, (th, ci) =>
        Math.max(
          MIN_COL_WIDTH,
          Math.round(th.getBoundingClientRect().width || autoMinWidths[ci]!),
        ),
      );
    }
    return Array.from(
      { length: colCount },
      (_, ci) => effectiveWidths?.[ci] ?? autoMinWidths[ci]!,
    );
  };

  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => activeDragCleanupRef.current?.(), []);

  const handleResizePointerDown = (ci: number, ev: React.PointerEvent<HTMLDivElement>) => {
    if (readOnly || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const startX = ev.clientX;
    const rtl = isRtlEl(tableRef.current);
    const startWidths = snapshotRenderedColWidths();
    let latestWidths = [...startWidths];
    setResizingCol(ci);
    setLiveWidths(latestWidths);

    activeDragCleanupRef.current?.();
    activeDragCleanupRef.current = startWindowPointerDrag(
      ev.currentTarget,
      ev.pointerId,
      (moveEv) => {
        const dx = rtl ? startX - moveEv.clientX : moveEv.clientX - startX;
        const nextW = Math.max(
          MIN_COL_WIDTH,
          Math.min(MAX_COL_WIDTH, Math.round(startWidths[ci]! + dx)),
        );
        if (nextW === latestWidths[ci]) return;
        latestWidths = latestWidths.map((w, idx) => (idx === ci ? nextW : w));
        setLiveWidths(latestWidths);
      },
      () => {
        activeDragCleanupRef.current = null;
        setResizingCol(null);
        setLiveWidths(null);
        const curTable = latestTableRef.current;
        if (latestWidths.length === curTable.headers.length) {
          onChange(serializePipeTable(setTableColumnWidths(curTable, latestWidths)), {
            undoKind: 'boundary',
          });
        }
      },
      () => {
        activeDragCleanupRef.current = null;
        setResizingCol(null);
        setLiveWidths(null);
      },
    );
  };

  const handleResizeDoubleClick = (ci: number, ev: React.MouseEvent<HTMLDivElement>) => {
    if (readOnly) return;
    ev.preventDefault();
    ev.stopPropagation();
    const base = snapshotRenderedColWidths();
    base[ci] = estimateColumnAutoFitWidth(table.headers[ci] ?? '', table.rows, ci);
    onChange(serializePipeTable(setTableColumnWidths(table, base)), { undoKind: 'boundary' });
  };

  const handleColGripPointerDown = (fromCol: number, ev: React.PointerEvent<HTMLButtonElement>) => {
    if (readOnly || colCount <= 1 || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const startX = ev.clientX;
    let started = false;
    let currentTargetCol = fromCol;

    activeDragCleanupRef.current?.();
    activeDragCleanupRef.current = startWindowPointerDrag(
      ev.currentTarget,
      ev.pointerId,
      (moveEv) => {
        if (!started && Math.abs(moveEv.clientX - startX) < 4) return;
        started = true;
        const tbl = tableRef.current;
        const sc = scrollRef.current;
        if (!tbl || !sc) return;
        const scRect = sc.getBoundingClientRect();
        const rtl = isRtlEl(tbl);
        const maxLeft = Math.max(0, sc.scrollWidth - sc.clientWidth);
        if (maxLeft > 0) {
          const minScroll = rtl ? -maxLeft : 0;
          const maxScroll = rtl ? 0 : maxLeft;
          if (moveEv.clientX < scRect.left + 36) {
            sc.scrollLeft = Math.max(minScroll, sc.scrollLeft - 14);
          } else if (moveEv.clientX > scRect.right - 36) {
            sc.scrollLeft = Math.min(maxScroll, sc.scrollLeft + 14);
          }
        }
        const ths = Array.from(tbl.querySelectorAll<HTMLTableCellElement>('thead th'));
        if (ths.length !== colCount) return;
        const { targetIndex, indicatorPx } = resolveAxisDropSlot(
          ths.map((th) => {
            const r = th.getBoundingClientRect();
            return { start: r.left, size: r.width };
          }),
          moveEv.clientX,
          tbl.getBoundingClientRect().left,
          fromCol,
          rtl,
        );
        currentTargetCol = targetIndex;
        setColDrag({ fromCol, targetCol: targetIndex, indicatorX: indicatorPx });
      },
      () => {
        activeDragCleanupRef.current = null;
        setColDrag(null);
        if (started && currentTargetCol !== fromCol) {
          const curTable = latestTableRef.current;
          if (fromCol < curTable.headers.length && currentTargetCol < curTable.headers.length) {
            setEditingCell(null);
            onChange(serializePipeTable(moveTableColumn(curTable, fromCol, currentTargetCol)), {
              undoKind: 'boundary',
            });
          }
        }
      },
      () => {
        activeDragCleanupRef.current = null;
        setColDrag(null);
      },
    );
  };

  const handleRowGripPointerDown = (fromRow: number, ev: React.PointerEvent<HTMLButtonElement>) => {
    if (readOnly || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const gripEl = ev.currentTarget;
    const startY = ev.clientY;
    let started = false;
    let currentTargetRow = fromRow;

    activeDragCleanupRef.current?.();
    activeDragCleanupRef.current = startWindowPointerDrag(
      gripEl,
      ev.pointerId,
      (moveEv) => {
        if (rowCount <= 1) return;
        if (!started && Math.abs(moveEv.clientY - startY) < 4) return;
        started = true;
        setRowMenu(null);
        const tbl = tableRef.current;
        if (!tbl) return;
        const trs = Array.from(tbl.querySelectorAll<HTMLTableRowElement>('tbody tr'));
        if (trs.length !== visibleRowIndices.length) return;
        const { targetIndex, indicatorPx } = resolveAxisDropSlot(
          trs.map((tr) => {
            const r = tr.getBoundingClientRect();
            return { start: r.top, size: r.height };
          }),
          moveEv.clientY,
          tbl.getBoundingClientRect().top,
          visibleRowIndices.indexOf(fromRow),
        );
        currentTargetRow = visibleRowIndices[targetIndex] ?? fromRow;
        setRowDrag({ fromRow, targetRow: currentTargetRow, indicatorY: indicatorPx });
      },
      () => {
        activeDragCleanupRef.current = null;
        setRowDrag(null);
        if (started && currentTargetRow !== fromRow) {
          const curTable = latestTableRef.current;
          if (fromRow < curTable.rows.length && currentTargetRow < curTable.rows.length) {
            setEditingCell(null);
            onChange(serializePipeTable(moveTableRow(curTable, fromRow, currentTargetRow)), {
              undoKind: 'boundary',
            });
          }
        } else if (!started) {
          if (rowMenu?.row === fromRow) setRowMenu(null);
          else {
            const r = gripEl.getBoundingClientRect();
            const isRtl =
              typeof getComputedStyle === 'function' && getComputedStyle(gripEl).direction === 'rtl';
            const x = isRtl ? Math.round(r.left - 172) : Math.round(r.right + 4);
            openRowMenu(fromRow, x, Math.round(r.top));
          }
        }
      },
      () => {
        activeDragCleanupRef.current = null;
        setRowDrag(null);
      },
    );
  };

  const navigateFromCell = (curRow: number, curCol: number, dRow: number, dCol: number) => {
    const posInList = curRow === -1 ? -1 : allRowIndices.indexOf(curRow);
    const totalPositions = allRowIndices.length;
    const toRow = (pos: number): number => (pos === -1 ? -1 : allRowIndices[pos]!);
    if (dCol !== 0) {
      let nextCol = curCol + dCol;
      let nextPos = posInList;
      if (nextCol >= colCount) {
        nextCol = 0;
        nextPos = posInList + 1;
      } else if (nextCol < 0) {
        nextCol = colCount - 1;
        nextPos = posInList - 1;
      }
      if (nextPos >= -1 && nextPos < totalPositions) {
        setEditingCell({ row: toRow(nextPos), col: nextCol });
      } else if (nextPos >= totalPositions && onExitBelow) {
        setEditingCell(null);
        onExitBelow();
      } else if (nextPos < -1 && onExitAbove) {
        setEditingCell(null);
        onExitAbove();
      } else {
        setEditingCell(null);
      }
      return;
    }
    const nextPos = posInList + dRow;
    if (nextPos >= -1 && nextPos < totalPositions) {
      setEditingCell({ row: toRow(nextPos), col: curCol });
    } else if (nextPos >= totalPositions && onExitBelow) {
      setEditingCell(null);
      onExitBelow();
    } else if (nextPos < -1 && onExitAbove) {
      setEditingCell(null);
      onExitAbove();
    } else {
      setEditingCell(null);
    }
  };

  const renderCellBody = (cellText: string, ri: number, ci: number, ariaLabel: string) => {
    const align = table.alignments[ci] ?? 'start';
    const isEditing =
      !readOnly && editingCell !== null && editingCell.row === ri && editingCell.col === ci;

    if (isEditing) {
      return (
        <DbCellInput
          value={cellText}
          ariaLabel={ariaLabel}
          align={align}
          readOnly={readOnly}
          onChangeValue={(nextVal) =>
            onChange(serializePipeTable(updateTableCell(table, ri, ci, nextVal)), {
              undoKind: 'typing',
              coalesceKey: `${blockKeyPrefix}:cell:${ri}:${ci}`,
            })
          }
          onPasteText={(clipText) => {
            const pasted = applyRectangularPaste(table, ri, ci, clipText);
            if (!pasted) return false;
            onChange(serializePipeTable(pasted), { undoKind: 'boundary' });
            return true;
          }}
          onNavigate={(dr, dc) => navigateFromCell(ri, ci, dr, dc)}
          onExit={() =>
            setEditingCell((cur) => (cur && cur.row === ri && cur.col === ci ? null : cur))
          }
          onExitBelow={
            onExitBelow
              ? () => {
                  setEditingCell(null);
                  onExitBelow();
                }
              : undefined
          }
          onExitAbove={
            onExitAbove
              ? () => {
                  setEditingCell(null);
                  onExitAbove();
                }
              : undefined
          }
        />
      );
    }

    const inlineNodes =
      !revealHighlightSyntax && cellText
        ? renderCellInlineNodes(
            cellText,
            cellTokensCache?.get(`${ri}:${ci}`) ?? getCachedInlineLiveTokens(cellText),
            { onTagClick, onWikiLinkClick },
            `c-${ri}-${ci}`,
          )
        : cellText;

    return (
      <div
        className={`qe-table-cell-view${!cellText ? ' is-empty' : ''}`}
        role={readOnly ? undefined : 'textbox'}
        tabIndex={readOnly ? undefined : 0}
        aria-label={ariaLabel}
        style={{ textAlign: align }}
        onClick={() => {
          if (!readOnly && !window.getSelection()?.toString()) {
            setEditingCell({ row: ri, col: ci });
          }
        }}
        onKeyDown={(ev) => {
          if (readOnly) return;
          if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
          if (
            ev.target !== ev.currentTarget &&
            (ev.target as HTMLElement | null)?.closest('a, button, [role="button"], [role="link"]')
          ) {
            return;
          }
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            setEditingCell({ row: ri, col: ci });
          }
        }}
      >
        {cellText ? inlineNodes : '\u00A0'}
      </div>
    );
  };

  return (
    <div
      className={`qe-table-wrap${resizingCol !== null ? ' is-resizing' : ''}${
        colDrag ? ' is-dragging-col' : ''
      }${rowDrag ? ' is-dragging-row' : ''}${scrollEdges.left ? ' has-scroll-left' : ''}${
        scrollEdges.right ? ' has-scroll-right' : ''
      }`}
      data-md-table=""
    >
      {onUpdateView && (showFilters || activeFilters.length > 0 || activeSort) && (
        <div className="qe-db-table-filterbar" data-db-ui="">
          {activeSort && (
            <span className="qe-db-active-chip">
              <span>
                排序：{table.headers[activeSort.col] || `列 ${activeSort.col + 1}`}{' '}
                {activeSort.dir === 'asc' ? '↑' : '↓'}
              </span>
              <button
                type="button"
                className="qe-db-active-chip-x"
                aria-label="清除排序"
                onClick={() => onUpdateView({ sort: null })}
              >
                <IconClose size={10} />
              </button>
            </span>
          )}
          {activeFilters.map((f, idx) => (
            <div key={idx} className="qe-db-inline-filter-row">
              <select
                className="qe-db-mini-type-select"
                aria-label={`筛选列 ${idx + 1}`}
                value={String(f.col)}
                onChange={(ev) => updateFilter(idx, { col: Number(ev.currentTarget.value) })}
              >
                {table.headers.map((h, ci) => (
                  <option key={ci} value={String(ci)}>
                    {h || `列 ${ci + 1}`}
                  </option>
                ))}
              </select>
              <select
                className="qe-db-mini-type-select"
                aria-label={`筛选条件 ${idx + 1}`}
                value={f.op}
                onChange={(ev) =>
                  updateFilter(idx, { op: ev.currentTarget.value as DbFilterRule['op'] })
                }
              >
                <option value="not_empty">非空</option>
                <option value="contains">包含</option>
                <option value="eq">等于</option>
                <option value="neq">不等于</option>
                <option value="gt">大于</option>
                <option value="lt">小于</option>
              </select>
              {f.op !== 'not_empty' && (
                <input
                  type="text"
                  className="qe-db-mini-filter-input"
                  data-db-local-input=""
                  aria-label="筛选值"
                  value={f.value ?? ''}
                  placeholder="值"
                  onChange={(ev) => updateFilter(idx, { value: ev.currentTarget.value })}
                />
              )}
              <button
                type="button"
                className="qe-db-active-chip-x"
                aria-label="删除筛选条件"
                onClick={() => {
                  const next = activeFilters.filter((_, i) => i !== idx);
                  onUpdateView({ filters: next.length > 0 ? next : undefined });
                }}
              >
                <IconClose size={10} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="qe-db-link-btn"
            onClick={() => {
              setShowFilters(true);
              onUpdateView({
                filters: [...activeFilters, { col: 0, op: 'not_empty', value: '' }],
              });
            }}
          >
            <IconPlus size={11} />
            <span>添加筛选</span>
          </button>
        </div>
      )}

      <div ref={scrollRef} className="qe-table-scroll" onScroll={updateScrollEdges}>
        <div className="qe-table-stage">
          <table
            ref={tableRef}
            className={`qe-table${effectiveWidths ? ' is-fixed-cols' : ''}`}
            style={
              totalFixedWidth !== null
                ? { width: `${totalFixedWidth}px`, minWidth: `${totalFixedWidth}px` }
                : undefined
            }
          >
            {effectiveWidths && (
              <colgroup>
                {effectiveWidths.map((w, ci) => (
                  <col key={ci} style={{ width: `${w ?? autoMinWidths[ci]!}px` }} />
                ))}
              </colgroup>
            )}
            <thead>
              <tr>
                {table.headers.map((header, ci) => (
                  <th
                    key={ci}
                    data-col-index={ci}
                    className={colDrag?.fromCol === ci ? 'is-col-dragging' : undefined}
                    style={{
                      textAlign: table.alignments[ci] ?? 'start',
                      ...(!effectiveWidths ? { minWidth: `${autoMinWidths[ci]}px` } : {}),
                    }}
                  >
                    {!readOnly && colCount > 1 && (
                      <button
                        type="button"
                        className="qe-table-col-grip"
                        data-table-col-grip={ci}
                        aria-label={`拖拽移动第 ${ci + 1} 列`}
                        title="拖拽调整列顺序（左右方向键也可移动）"
                        onMouseDown={(ev) => {
                          ev.preventDefault();
                          ev.stopPropagation();
                        }}
                        onClick={(ev) => ev.stopPropagation()}
                        onPointerDown={(ev) => handleColGripPointerDown(ci, ev)}
                        onKeyDown={(ev) => {
                          if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
                          if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
                            const rtl = isRtlEl(ev.currentTarget);
                            const delta = ev.key === 'ArrowLeft' ? (rtl ? 1 : -1) : rtl ? -1 : 1;
                            const targetCi = ci + delta;
                            if (targetCi < 0 || targetCi >= colCount) return;
                            ev.preventDefault();
                            const hostEl = ev.currentTarget.closest('.qe-table-wrap');
                            onChange(serializePipeTable(moveTableColumn(table, ci, targetCi)), {
                              undoKind: 'boundary',
                            });
                            window.requestAnimationFrame(() => {
                              (hostEl?.querySelector(`[data-table-col-grip="${targetCi}"]`) as HTMLElement | null)?.focus({
                                preventScroll: true,
                              });
                            });
                          }
                        }}
                      >
                        <svg width="12" height="6" viewBox="0 0 12 6" fill="currentColor" aria-hidden="true">
                          <circle cx="2.5" cy="1.7" r="0.95" />
                          <circle cx="6" cy="1.7" r="0.95" />
                          <circle cx="9.5" cy="1.7" r="0.95" />
                          <circle cx="2.5" cy="4.3" r="0.95" />
                          <circle cx="6" cy="4.3" r="0.95" />
                          <circle cx="9.5" cy="4.3" r="0.95" />
                        </svg>
                      </button>
                    )}
                    {renderCellBody(header, -1, ci, `表头 ${ci + 1}`)}
                    {!readOnly && (
                      <button
                        type="button"
                        data-table-col-menu-btn={ci}
                        className={`qe-table-col-menu-btn${activeSort?.col === ci || colMenu?.col === ci ? ' is-visible' : ''}`}
                        aria-label={`第 ${ci + 1} 列选项`}
                        title="排序、列类型与汇总"
                        aria-expanded={colMenu?.col === ci}
                        onMouseDown={(ev) => {
                          ev.preventDefault();
                          ev.stopPropagation();
                        }}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          openColMenu(ci, ev.currentTarget);
                        }}
                      >
                        {activeSort?.col === ci ? (activeSort.dir === 'asc' ? '↑' : '↓') : '▾'}
                      </button>
                    )}
                    {!readOnly && (
                      <div
                        className={`qe-table-col-resizer${ci === colCount - 1 ? ' is-last' : ''}${
                          resizingCol === ci ? ' is-active' : ''
                        }`}
                        data-table-col-resizer={ci}
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`调整第 ${ci + 1} 列宽度`}
                        title="拖拽调整列宽（双击自适应）"
                        onMouseDown={(ev) => {
                          ev.preventDefault();
                          ev.stopPropagation();
                        }}
                        onClick={(ev) => ev.stopPropagation()}
                        onPointerDown={(ev) => handleResizePointerDown(ci, ev)}
                        onDoubleClick={(ev) => handleResizeDoubleClick(ci, ev)}
                      />
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRowIndices.map((ri) => {
                const row = table.rows[ri]!;
                return (
                  <tr
                    key={ri}
                    data-row-index={ri}
                    className={rowDrag?.fromRow === ri ? 'is-row-dragging' : undefined}
                    onContextMenu={(ev) => {
                      if (readOnly) return;
                      ev.preventDefault();
                      openRowMenu(ri, ev.clientX, ev.clientY);
                    }}
                  >
                    {row.map((cell, ci) => (
                      <td
                        key={ci}
                        data-col-index={ci}
                        className={colDrag?.fromCol === ci ? 'is-col-dragging' : undefined}
                        style={!effectiveWidths ? { minWidth: `${autoMinWidths[ci]}px` } : undefined}
                      >
                        {!readOnly && ci === 0 && (
                          <button
                            type="button"
                            className={`qe-table-row-grip${rowMenu?.row === ri ? ' is-visible' : ''}`}
                            data-table-row-grip={ri}
                            aria-label={`拖拽移动第 ${ri + 1} 行`}
                            title="点击打开行菜单，拖拽调整行顺序"
                            onMouseDown={(ev) => {
                              ev.preventDefault();
                              ev.stopPropagation();
                            }}
                            onClick={(ev) => ev.stopPropagation()}
                            onPointerDown={(ev) => handleRowGripPointerDown(ri, ev)}
                            onKeyDown={(ev) => {
                              if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229) return;
                              if (ev.key === 'Enter' || ev.key === ' ') {
                                ev.preventDefault();
                                ev.stopPropagation();
                                const rect = ev.currentTarget.getBoundingClientRect();
                                const x = isRtlEl(ev.currentTarget)
                                  ? Math.round(rect.left - 174)
                                  : Math.round(rect.right + 6);
                                openRowMenu(ri, x, Math.round(rect.top));
                              } else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
                                if (activeSort) return;
                                const visPos = allRowIndices.indexOf(ri);
                                if (visPos < 0) return;
                                const delta = ev.key === 'ArrowUp' ? -1 : 1;
                                const targetPos = visPos + delta;
                                if (targetPos < 0 || targetPos >= allRowIndices.length) return;
                                const targetRi = allRowIndices[targetPos]!;
                                ev.preventDefault();
                                const hostEl = ev.currentTarget.closest('.qe-table-wrap');
                                const needsExpand = isTruncated && targetPos >= visibleRowIndices.length;
                                if (needsExpand) setExpandedAll(true);
                                onChange(serializePipeTable(moveTableRow(table, ri, targetRi)), {
                                  undoKind: 'boundary',
                                });
                                const focusTarget = () => {
                                  (hostEl?.querySelector(`[data-table-row-grip="${targetRi}"]`) as HTMLElement | null)?.focus({
                                    preventScroll: true,
                                  });
                                };
                                window.requestAnimationFrame(() => {
                                  if (needsExpand) window.requestAnimationFrame(focusTarget);
                                  else focusTarget();
                                });
                              }
                            }}
                          >
                            <svg width="6" height="12" viewBox="0 0 6 12" fill="currentColor" aria-hidden="true">
                              <circle cx="1.7" cy="2.5" r="0.95" />
                              <circle cx="4.3" cy="2.5" r="0.95" />
                              <circle cx="1.7" cy="6" r="0.95" />
                              <circle cx="4.3" cy="6" r="0.95" />
                              <circle cx="1.7" cy="9.5" r="0.95" />
                              <circle cx="4.3" cy="9.5" r="0.95" />
                            </svg>
                          </button>
                        )}
                        {renderCellBody(cell, ri, ci, `第 ${ri + 1} 行第 ${ci + 1} 列`)}
                        {!readOnly && (
                          <div
                            className={`qe-table-col-resizer${ci === colCount - 1 ? ' is-last' : ''}${
                              resizingCol === ci ? ' is-active' : ''
                            }`}
                            data-table-col-resizer-cell={`${ri}:${ci}`}
                            aria-hidden="true"
                            onMouseDown={(ev) => {
                              ev.preventDefault();
                              ev.stopPropagation();
                            }}
                            onClick={(ev) => ev.stopPropagation()}
                            onPointerDown={(ev) => handleResizePointerDown(ci, ev)}
                            onDoubleClick={(ev) => handleResizeDoubleClick(ci, ev)}
                          />
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
            {hasSummaryRow && (
              <tfoot>
                <tr className="qe-db-summary-row">
                  {table.headers.map((_, ci) => {
                    const text = summaryLabels[ci] ?? '';
                    return (
                      <td
                        key={ci}
                        style={{ textAlign: table.alignments[ci] ?? 'start' }}
                      >
                        <div className="qe-db-summary-cell">{text}</div>
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>

          {colDrag && (
            <div
              className="qe-table-col-drop-line"
              style={{ left: `${colDrag.indicatorX}px` }}
              aria-hidden="true"
            />
          )}
          {rowDrag && (
            <div
              className="qe-table-row-drop-line"
              style={{ top: `${rowDrag.indicatorY}px` }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>

      {isTruncated && (
        <div className="qe-db-expand-bar">
          <button
            type="button"
            className="qe-db-chip-btn"
            onClick={() => setExpandedAll(true)}
          >
            展开全部 {allRowIndices.length} 行（当前显示前 {TABLE_WINDOW_THRESHOLD} 行）
          </button>
        </div>
      )}

      {rowMenu !== null && !readOnly && typeof document !== 'undefined' && createPortal(
        <div
          ref={rowMenuRef}
          className="qe-root qe-db-col-menu qe-db-row-menu"
          data-color-scheme={rowMenu.scheme}
          data-db-ui=""
          tabIndex={-1}
          data-qpw-escape-guard=""
          aria-label={`第 ${rowMenu.row + 1} 行菜单`}
          style={{ left: `${rowMenu.left}px`, top: `${rowMenu.top}px` }}
          onKeyDown={(ev) => {
            if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
            if (ev.key === 'Tab') {
              const prevRow = rowMenu.row;
              setRowMenu(null);
              scrollRef.current?.querySelector<HTMLElement>(`[data-table-row-grip="${prevRow}"]`)?.focus();
              return;
            }
            const items = Array.from(
              ev.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'),
            );
            if (items.length === 0) return;
            const curIdx = items.indexOf(document.activeElement as HTMLElement);
            if (ev.key === 'ArrowDown') {
              ev.preventDefault();
              items[(curIdx + 1 + items.length) % items.length]?.focus();
            } else if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              items[curIdx <= 0 ? items.length - 1 : curIdx - 1]?.focus();
            } else if (ev.key === 'Home') {
              ev.preventDefault();
              items[0]?.focus();
            } else if (ev.key === 'End') {
              ev.preventDefault();
              items[items.length - 1]?.focus();
            }
          }}
        >
          <div id="qe-db-row-menu-title" className="qe-db-col-menu-title">第 {rowMenu.row + 1} 行</div>
          <div role="menu" aria-labelledby="qe-db-row-menu-title">
          <div className="qe-db-col-menu-sec" role="group">
            <button
              type="button"
              role="menuitem"
              className="qe-db-menu-item"
                onClick={() => {
                  const r = rowMenu.row;
                  if (r < 0 || r >= table.rows.length) {
                    setRowMenu(null);
                    return;
                  }
                  onChange(serializePipeTable(insertTableRowAt(table, r)), {
                    undoKind: 'boundary',
                  });
                  setRowMenu(null);
                  requestAnimationFrame(() => {
                    scrollRef.current?.querySelector<HTMLElement>(`[data-table-row-grip="${r}"]`)?.focus();
                  });
                }}
            >
              在上方插入行
            </button>
            <button
              type="button"
              role="menuitem"
              className="qe-db-menu-item"
              onClick={() => {
                const r = rowMenu.row;
                if (r < 0 || r >= table.rows.length) {
                  setRowMenu(null);
                  return;
                }
                onChange(serializePipeTable(insertTableRowAt(table, r + 1)), {
                  undoKind: 'boundary',
                });
                setRowMenu(null);
                requestAnimationFrame(() => {
                  scrollRef.current?.querySelector<HTMLElement>(`[data-table-row-grip="${r}"]`)?.focus();
                });
              }}
            >
              在下方插入行
            </button>
            <button
              type="button"
              role="menuitem"
              className="qe-db-menu-item"
              onClick={() => {
                const r = rowMenu.row;
                if (r < 0 || r >= table.rows.length) {
                  setRowMenu(null);
                  return;
                }
                onChange(serializePipeTable(addTableRow(table)), { undoKind: 'boundary' });
                setRowMenu(null);
                requestAnimationFrame(() => {
                  scrollRef.current?.querySelector<HTMLElement>(`[data-table-row-grip="${r}"]`)?.focus();
                });
              }}
            >
              在末尾追加行
            </button>
          </div>
          <div className="qe-db-col-menu-sec" role="group">
            <button
              type="button"
              role="menuitem"
              className="qe-db-menu-item is-danger"
              onClick={() => {
                if (rowMenu.row < 0 || rowMenu.row >= table.rows.length) {
                  setRowMenu(null);
                  return;
                }
                const nextRow = Math.max(0, Math.min(rowMenu.row, table.rows.length - 2));
                onChange(serializePipeTable(removeTableRow(table, rowMenu.row)), {
                  undoKind: 'boundary',
                });
                setRowMenu(null);
                requestAnimationFrame(() => {
                  const nextGrip = scrollRef.current?.querySelector<HTMLElement>(
                    `[data-table-row-grip="${nextRow}"]`,
                  );
                  if (nextGrip) {
                    nextGrip.focus();
                    return;
                  }
                  scrollRef.current
                    ?.querySelector<HTMLElement>('[data-table-col-menu-btn="0"], [role="textbox"]')
                    ?.focus();
                });
              }}
            >
              删除此行
            </button>
          </div>
          </div>
        </div>,
        document.body,
      )}

      {colMenu !== null && !readOnly && typeof document !== 'undefined' && createPortal(
        <div
          ref={colMenuRef}
          className="qe-root qe-db-col-menu"
          data-color-scheme={colMenu.scheme}
          data-db-ui=""
          role="dialog"
          tabIndex={-1}
          data-qpw-escape-guard=""
          aria-label={`第 ${colMenu.col + 1} 列设置`}
          style={{ left: `${colMenu.left}px`, top: `${colMenu.top}px` }}
          onKeyDown={(ev) => {
            if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
            if (ev.key === 'Tab') {
              const focusables = Array.from(
                ev.currentTarget.querySelectorAll<HTMLElement>(
                  'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
                ),
              );
              if (focusables.length > 0) {
                const first = focusables[0]!;
                const last = focusables[focusables.length - 1]!;
                const active = document.activeElement as HTMLElement | null;
                const outsideOrContainer =
                  !active || active === ev.currentTarget || !ev.currentTarget.contains(active);
                if (ev.shiftKey && (outsideOrContainer || active === first)) {
                  ev.preventDefault();
                  last.focus();
                } else if (!ev.shiftKey && (outsideOrContainer || active === last)) {
                  ev.preventDefault();
                  first.focus();
                }
              }
              return;
            }
            if (ev.target instanceof HTMLSelectElement) return;
            if (
              ev.key !== 'ArrowDown' &&
              ev.key !== 'ArrowUp' &&
              ev.key !== 'Home' &&
              ev.key !== 'End'
            ) {
              return;
            }
            const menuSec = (ev.target as Element | null)?.closest?.('[role="menu"]');
            const scope = menuSec ?? ev.currentTarget;
            const items = Array.from(
              scope.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'),
            );
            if (items.length === 0) return;
            const curIdx = items.indexOf(document.activeElement as HTMLElement);
            if (ev.key === 'ArrowDown') {
              ev.preventDefault();
              items[(curIdx + 1 + items.length) % items.length]?.focus();
            } else if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              items[curIdx <= 0 ? items.length - 1 : curIdx - 1]?.focus();
            } else if (ev.key === 'Home') {
              ev.preventDefault();
              items[0]?.focus();
            } else if (ev.key === 'End') {
              ev.preventDefault();
              items[items.length - 1]?.focus();
            }
          }}
        >
          <div className="qe-db-col-menu-title">
            {table.headers[colMenu.col] || `列 ${colMenu.col + 1}`}
          </div>

          {onUpdateView && (
            <div className="qe-db-col-menu-sec" role="menu" aria-label="排序操作">
              <button
                type="button"
                role="menuitem"
                className={`qe-db-menu-item${activeSort?.col === colMenu.col && activeSort.dir === 'asc' ? ' is-active' : ''}`}
                onClick={() => {
                  const c = colMenu.col;
                  if (c < 0 || c >= table.headers.length) {
                    setColMenu(null);
                    return;
                  }
                  onUpdateView({ sort: { col: c, dir: 'asc' } });
                  setColMenu(null);
                  requestAnimationFrame(() => {
                    scrollRef.current?.querySelector<HTMLElement>(`[data-table-col-menu-btn="${c}"]`)?.focus();
                  });
                }}
              >
                升序排列 ↑
              </button>
              <button
                type="button"
                role="menuitem"
                className={`qe-db-menu-item${activeSort?.col === colMenu.col && activeSort.dir === 'desc' ? ' is-active' : ''}`}
                onClick={() => {
                  const c = colMenu.col;
                  if (c < 0 || c >= table.headers.length) {
                    setColMenu(null);
                    return;
                  }
                  onUpdateView({ sort: { col: c, dir: 'desc' } });
                  setColMenu(null);
                  requestAnimationFrame(() => {
                    scrollRef.current?.querySelector<HTMLElement>(`[data-table-col-menu-btn="${c}"]`)?.focus();
                  });
                }}
              >
                降序排列 ↓
              </button>
              {activeSort?.col === colMenu.col && (
                <button
                  type="button"
                  role="menuitem"
                  className="qe-db-menu-item"
                  onClick={() => {
                    const c = colMenu.col;
                    if (c < 0 || c >= table.headers.length) {
                      setColMenu(null);
                      return;
                    }
                    onUpdateView({ sort: null });
                    setColMenu(null);
                    requestAnimationFrame(() => {
                      scrollRef.current?.querySelector<HTMLElement>(`[data-table-col-menu-btn="${c}"]`)?.focus();
                    });
                  }}
                >
                  清除排序
                </button>
              )}
            </div>
          )}

          <div className="qe-db-col-menu-sec">
            <label className="qe-db-col-menu-field">
              <span>列类型</span>
              <select
                className="qe-db-mini-type-select"
                aria-label={`第 ${colMenu.col + 1} 列类型`}
                value={colTypes[colMenu.col] ?? 'text'}
                onChange={(ev) => {
                  if (colMenu.col < 0 || colMenu.col >= table.headers.length) {
                    setColMenu(null);
                    return;
                  }
                  updateColMeta(colMenu.col, { type: ev.currentTarget.value as DbColumnType });
                }}
              >
                {DB_COLUMN_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {COL_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="qe-db-col-menu-field">
              <span>汇总</span>
              <select
                className="qe-db-mini-type-select"
                aria-label={`第 ${colMenu.col + 1} 列汇总`}
                value={table.db?.columns?.[String(colMenu.col)]?.summary ?? 'none'}
                onChange={(ev) => {
                  if (colMenu.col < 0 || colMenu.col >= table.headers.length) {
                    setColMenu(null);
                    return;
                  }
                  updateColMeta(colMenu.col, { summary: ev.currentTarget.value as DbSummaryType });
                }}
              >
                {(Object.keys(SUMMARY_LABELS) as DbSummaryType[]).map((s) => (
                  <option key={s} value={s}>
                    {SUMMARY_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="qe-db-col-menu-sec" role="menu" aria-label="列操作">
            <button
              type="button"
              role="menuitem"
              className="qe-db-menu-item"
              onClick={() => {
                const c = colMenu.col;
                if (c < 0 || c >= table.headers.length) {
                  setColMenu(null);
                  return;
                }
                onChange(
                  serializePipeTable(
                    insertTableColumnAt(table, c, `列 ${table.headers.length + 1}`),
                  ),
                  { undoKind: 'boundary' },
                );
                setColMenu(null);
                requestAnimationFrame(() => {
                  scrollRef.current?.querySelector<HTMLElement>(`[data-table-col-menu-btn="${c + 1}"]`)?.focus();
                });
              }}
            >
              在左侧插入列
            </button>
            <button
              type="button"
              role="menuitem"
              className="qe-db-menu-item"
              onClick={() => {
                const c = colMenu.col;
                if (c < 0 || c >= table.headers.length) {
                  setColMenu(null);
                  return;
                }
                onChange(
                  serializePipeTable(
                    insertTableColumnAt(table, c + 1, `列 ${table.headers.length + 1}`),
                  ),
                  { undoKind: 'boundary' },
                );
                setColMenu(null);
                requestAnimationFrame(() => {
                  scrollRef.current?.querySelector<HTMLElement>(`[data-table-col-menu-btn="${c}"]`)?.focus();
                });
              }}
            >
              在右侧插入列
            </button>
            {hasPersistedWidths && (
              <button
                type="button"
                role="menuitem"
                className="qe-db-menu-item"
                onClick={() => {
                  const c = colMenu.col;
                  if (c < 0 || c >= table.headers.length) {
                    setColMenu(null);
                    return;
                  }
                  onChange(serializePipeTable(setTableColumnWidths(table, null)), {
                    undoKind: 'boundary',
                  });
                  setColMenu(null);
                  requestAnimationFrame(() => {
                    scrollRef.current?.querySelector<HTMLElement>(`[data-table-col-menu-btn="${c}"]`)?.focus();
                  });
                }}
              >
                恢复自适应列宽
              </button>
            )}
            {table.headers.length > 1 && (
              <button
                type="button"
                role="menuitem"
                className="qe-db-menu-item is-danger"
                onClick={() => {
                  if (colMenu.col < 0 || colMenu.col >= table.headers.length) {
                    setColMenu(null);
                    return;
                  }
                  const nextCol = Math.max(0, Math.min(colMenu.col, table.headers.length - 2));
                  onChange(serializePipeTable(removeTableColumn(table, colMenu.col)), {
                    undoKind: 'boundary',
                  });
                  setColMenu(null);
                  requestAnimationFrame(() => {
                    scrollRef.current?.querySelector<HTMLElement>(`[data-table-col-menu-btn="${nextCol}"]`)?.focus();
                  });
                }}
              >
                删除此列
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
