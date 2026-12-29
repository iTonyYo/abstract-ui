/**
 * Zero-jitter GFM pipe table grid preserving every existing capability:
 * - `.qe-table-cell-edit-wrap` + `.qe-table-cell-sizer` + out-of-flow `cols={1}` `<textarea>`
 * - Column resize handles + double-click auto-fit + column/row drag reorder grips
 * - Horizontal scroll edge shadows
 * - Rectangular TSV/CSV paste into any cell with automatic row/column expansion
 * - Large table windowing (`> 150` rows) + optional column summary footer row
 */

import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  addTableColumn,
  addTableRow,
  applyRectangularPaste,
  computeSummaryLabel,
  isSafeLiveUrl,
  moveTableColumn,
  moveTableRow,
  parseInlineLiveTokens,
  removeTableColumn,
  removeTableRow,
  resolveColumnTypes,
  serializePipeTable,
  setTableColumnWidths,
  updateTableCell,
  type LiveInlineNode,
  type ParsedPipeTable,
} from '@qipao/markdown';
import { MathFormula } from '../MathFormula.tsx';
import type { EditorLabels } from '../types.ts';
import { DbCellInput } from './DbCellInput.tsx';

const MIN_COL_WIDTH = 52;
const MAX_COL_WIDTH = 1600;
const TABLE_WINDOW_THRESHOLD = 150;

function measureVisualTextUnits(text: string): number {
  const stripped = text
    .replace(/==(?:🟢|🔴|🔵|🟡|🟣)?[\uFE0F\s]*/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[(?:id:[^|\]]+\|)?([^|\]]+?)(?:\|([^\]]+))?\]\]/g, (_, a: string, b?: string) => b || a)
    .replace(/[*_~=`]/g, '');
  let units = 0;
  for (const ch of stripped) {
    const code = ch.codePointAt(0) ?? 0;
    units += code > 0x2e7f ? 1.85 : 1;
  }
  return units;
}

function estimateColumnNaturalMinWidth(header: string, cells: ReadonlyArray<string>): number {
  let maxUnits = measureVisualTextUnits(header) + 1.5;
  for (const c of cells) {
    const u = measureVisualTextUnits(c);
    if (u > maxUnits) maxUnits = u;
  }
  if (maxUnits <= 4.5) return 60;
  if (maxUnits <= 10) return 96;
  if (maxUnits <= 20) return 156;
  if (maxUnits <= 34) return 236;
  return 300;
}

function estimateColumnAutoFitWidth(header: string, cells: ReadonlyArray<string>): number {
  let maxUnits = measureVisualTextUnits(header) + 1.5;
  for (const c of cells) {
    const u = measureVisualTextUnits(c);
    if (u > maxUnits) maxUnits = u;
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
        return <MathFormula key={key} tex={raw.slice(node.innerStart, node.innerEnd)} displayMode={false} />;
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
): void {
  window.getSelection()?.removeAllRanges();
  const prevBodySelect = document.body.style.userSelect;
  document.body.style.userSelect = 'none';
  try {
    gripEl.setPointerCapture(pointerId);
  } catch {
    // ignore synthetic events
  }
  const finish = () => {
    document.body.style.userSelect = prevBodySelect;
    window.getSelection()?.removeAllRanges();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    try {
      if (gripEl.hasPointerCapture?.(pointerId)) {
        gripEl.releasePointerCapture(pointerId);
      }
    } catch {
      // ignore
    }
    onEnd();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}

function resolveAxisDropSlot(
  spans: ReadonlyArray<{ start: number; size: number }>,
  clientPos: number,
  tableStart: number,
  fromIndex: number,
): { targetIndex: number; indicatorPx: number } {
  const count = spans.length;
  let slot = count;
  for (let i = 0; i < count; i += 1) {
    const s = spans[i]!;
    if (clientPos < s.start + s.size / 2) {
      slot = i;
      break;
    }
  }
  const targetIndex = slot <= fromIndex ? slot : Math.min(count - 1, slot - 1);
  const line =
    slot === 0
      ? spans[0]!.start - tableStart
      : slot >= count
        ? spans[count - 1]!.start + spans[count - 1]!.size - tableStart - 2
        : spans[slot]!.start - tableStart - 1;
  return { targetIndex, indicatorPx: Math.max(0, Math.round(line)) };
}

export interface DbTableGridProps {
  table: ParsedPipeTable;
  raw: string;
  rowIndices?: ReadonlyArray<number>;
  readOnly: boolean;
  revealHighlightSyntax: boolean;
  labels: EditorLabels;
  blockKeyPrefix: string;
  editingCell?: { row: number; col: number } | null;
  onEditingCellChange?: (cell: { row: number; col: number } | null) => void;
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
  rowIndices,
  readOnly,
  revealHighlightSyntax,
  labels,
  blockKeyPrefix,
  editingCell: controlledEditingCell,
  onEditingCellChange,
  onChange,
  onExitBelow,
  onExitAbove,
  onTagClick,
  onWikiLinkClick,
}: DbTableGridProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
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

  const updateScrollEdges = useCallback(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const maxLeft = Math.max(0, sc.scrollWidth - sc.clientWidth);
    const nextLeft = sc.scrollLeft > 2;
    const nextRight = maxLeft - sc.scrollLeft > 2;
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
  const allRowIndices = rowIndices ?? table.rows.map((_, i) => i);
  const isTruncated =
    !expandedAll &&
    allRowIndices.length > TABLE_WINDOW_THRESHOLD &&
    !(editingCell && editingCell.row >= TABLE_WINDOW_THRESHOLD);
  const visibleRowIndices = isTruncated
    ? allRowIndices.slice(0, TABLE_WINDOW_THRESHOLD)
    : allRowIndices;
  const rowCount = table.rows.length;
  const colTypes = resolveColumnTypes(table);
  const hasSummaryRow = table.headers.some((_, ci) => {
    const s = table.db?.columns?.[String(ci)]?.summary;
    return s && s !== 'none';
  });

  const autoMinWidths = table.headers.map((h, ci) =>
    estimateColumnNaturalMinWidth(
      h,
      table.rows.map((r) => r[ci] ?? ''),
    ),
  );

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

  const handleResizePointerDown = (ci: number, ev: React.PointerEvent<HTMLDivElement>) => {
    if (readOnly || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const startX = ev.clientX;
    const startWidths = snapshotRenderedColWidths();
    let latestWidths = [...startWidths];
    setResizingCol(ci);
    setLiveWidths(latestWidths);

    startWindowPointerDrag(
      ev.currentTarget,
      ev.pointerId,
      (moveEv) => {
        const nextW = Math.max(
          MIN_COL_WIDTH,
          Math.min(MAX_COL_WIDTH, Math.round(startWidths[ci]! + (moveEv.clientX - startX))),
        );
        if (nextW === latestWidths[ci]) return;
        latestWidths = latestWidths.map((w, idx) => (idx === ci ? nextW : w));
        setLiveWidths(latestWidths);
      },
      () => {
        setResizingCol(null);
        setLiveWidths(null);
        onChange(serializePipeTable(setTableColumnWidths(table, latestWidths)), {
          undoKind: 'boundary',
        });
      },
    );
  };

  const handleResizeDoubleClick = (ci: number, ev: React.MouseEvent<HTMLDivElement>) => {
    if (readOnly) return;
    ev.preventDefault();
    ev.stopPropagation();
    const base = snapshotRenderedColWidths();
    base[ci] = estimateColumnAutoFitWidth(
      table.headers[ci] ?? '',
      table.rows.map((r) => r[ci] ?? ''),
    );
    onChange(serializePipeTable(setTableColumnWidths(table, base)), { undoKind: 'boundary' });
  };

  const handleColGripPointerDown = (fromCol: number, ev: React.PointerEvent<HTMLButtonElement>) => {
    if (readOnly || colCount <= 1 || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const startX = ev.clientX;
    let started = false;
    let currentTargetCol = fromCol;

    startWindowPointerDrag(
      ev.currentTarget,
      ev.pointerId,
      (moveEv) => {
        if (!started && Math.abs(moveEv.clientX - startX) < 4) return;
        started = true;
        const tbl = tableRef.current;
        const sc = scrollRef.current;
        if (!tbl || !sc) return;
        const scRect = sc.getBoundingClientRect();
        if (sc.scrollWidth > sc.clientWidth) {
          if (moveEv.clientX < scRect.left + 36) sc.scrollLeft = Math.max(0, sc.scrollLeft - 14);
          else if (moveEv.clientX > scRect.right - 36) {
            sc.scrollLeft = Math.min(sc.scrollWidth - sc.clientWidth, sc.scrollLeft + 14);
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
        );
        currentTargetCol = targetIndex;
        setColDrag({ fromCol, targetCol: targetIndex, indicatorX: indicatorPx });
      },
      () => {
        setColDrag(null);
        if (started && currentTargetCol !== fromCol) {
          setEditingCell(null);
          onChange(serializePipeTable(moveTableColumn(table, fromCol, currentTargetCol)), {
            undoKind: 'boundary',
          });
        }
      },
    );
  };

  const handleRowGripPointerDown = (fromRow: number, ev: React.PointerEvent<HTMLButtonElement>) => {
    if (readOnly || rowCount <= 1 || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const startY = ev.clientY;
    let started = false;
    let currentTargetRow = fromRow;

    startWindowPointerDrag(
      ev.currentTarget,
      ev.pointerId,
      (moveEv) => {
        if (!started && Math.abs(moveEv.clientY - startY) < 4) return;
        started = true;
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
        setRowDrag(null);
        if (started && currentTargetRow !== fromRow) {
          setEditingCell(null);
          onChange(serializePipeTable(moveTableRow(table, fromRow, currentTargetRow)), {
            undoKind: 'boundary',
          });
        }
      },
    );
  };

  const navigateFromCell = (curRow: number, curCol: number, dRow: number, dCol: number) => {
    if (dCol !== 0) {
      let nextCol = curCol + dCol;
      let nextRow = curRow;
      if (nextCol >= colCount) {
        nextCol = 0;
        nextRow = curRow + 1;
      } else if (nextCol < 0) {
        nextCol = colCount - 1;
        nextRow = curRow - 1;
      }
      if (nextRow >= -1 && nextRow < rowCount) {
        setEditingCell({ row: nextRow, col: nextCol });
      } else if (nextRow >= rowCount && onExitBelow) {
        setEditingCell(null);
        onExitBelow();
      } else if (nextRow < -1 && onExitAbove) {
        setEditingCell(null);
        onExitAbove();
      } else {
        setEditingCell(null);
      }
      return;
    }
    const nextRow = curRow + dRow;
    if (nextRow >= -1 && nextRow < rowCount) {
      setEditingCell({ row: nextRow, col: curCol });
    } else if (nextRow >= rowCount && onExitBelow) {
      setEditingCell(null);
      onExitBelow();
    } else if (nextRow < -1 && onExitAbove) {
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
            parseInlineLiveTokens(cellText),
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
                          if (ev.key === 'ArrowLeft' && ci > 0) {
                            ev.preventDefault();
                            onChange(serializePipeTable(moveTableColumn(table, ci, ci - 1)), {
                              undoKind: 'boundary',
                            });
                          } else if (ev.key === 'ArrowRight' && ci < colCount - 1) {
                            ev.preventDefault();
                            onChange(serializePipeTable(moveTableColumn(table, ci, ci + 1)), {
                              undoKind: 'boundary',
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
                  >
                    {row.map((cell, ci) => (
                      <td
                        key={ci}
                        data-col-index={ci}
                        className={colDrag?.fromCol === ci ? 'is-col-dragging' : undefined}
                        style={!effectiveWidths ? { minWidth: `${autoMinWidths[ci]}px` } : undefined}
                      >
                        {!readOnly && ci === 0 && rowCount > 1 && (
                          <button
                            type="button"
                            className="qe-table-row-grip"
                            data-table-row-grip={ri}
                            aria-label={`拖拽移动第 ${ri + 1} 行`}
                            title="拖拽调整行顺序（上下方向键也可移动）"
                            onMouseDown={(ev) => {
                              ev.preventDefault();
                              ev.stopPropagation();
                            }}
                            onClick={(ev) => ev.stopPropagation()}
                            onPointerDown={(ev) => handleRowGripPointerDown(ri, ev)}
                            onKeyDown={(ev) => {
                              if (ev.key === 'ArrowUp' && ri > 0) {
                                ev.preventDefault();
                                onChange(serializePipeTable(moveTableRow(table, ri, ri - 1)), {
                                  undoKind: 'boundary',
                                });
                              } else if (ev.key === 'ArrowDown' && ri < rowCount - 1) {
                                ev.preventDefault();
                                onChange(serializePipeTable(moveTableRow(table, ri, ri + 1)), {
                                  undoKind: 'boundary',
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
                    const colMeta = table.db?.columns?.[String(ci)];
                    const sumType = colMeta?.summary ?? 'none';
                    const text =
                      sumType === 'none'
                        ? ''
                        : computeSummaryLabel(
                            allRowIndices.map((ri) => table.rows[ri]?.[ci] ?? ''),
                            colTypes[ci] ?? 'text',
                            sumType,
                            { unit: colMeta?.unit, decimals: colMeta?.decimals },
                          );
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

      {!readOnly && (
        <div className="qe-table-controls" role="toolbar" aria-label="表格操作">
          <button
            type="button"
            className="qe-table-icon-btn"
            aria-label={labels.addRow}
            title={labels.addRow}
            onClick={() =>
              onChange(serializePipeTable(addTableRow(table)), { undoKind: 'boundary' })
            }
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2" y="2.5" width="12" height="4.2" rx="1.1" fill="currentColor" fillOpacity="0.18" />
              <path d="M8 9.2v4.3M5.85 11.35h4.3" strokeWidth="1.6" />
            </svg>
          </button>
          <button
            type="button"
            className="qe-table-icon-btn"
            aria-label={labels.addColumn}
            title={labels.addColumn}
            onClick={() =>
              onChange(serializePipeTable(addTableColumn(table, `列 ${table.headers.length + 1}`)), {
                undoKind: 'boundary',
              })
            }
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2.5" y="2" width="4.2" height="12" rx="1.1" fill="currentColor" fillOpacity="0.18" />
              <path d="M11.35 5.85v4.3M9.2 8h4.3" strokeWidth="1.6" />
            </svg>
          </button>
          {(table.rows.length > 0 || table.headers.length > 1) && (
            <span className="qe-table-sep" aria-hidden="true" />
          )}
          {table.rows.length > 0 && (
            <button
              type="button"
              className="qe-table-icon-btn is-danger"
              aria-label={labels.removeRow}
              title={labels.removeRow}
              onClick={() =>
                onChange(serializePipeTable(removeTableRow(table, table.rows.length - 1)), {
                  undoKind: 'boundary',
                })
              }
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="2.5" width="12" height="4.2" rx="1.1" fill="currentColor" fillOpacity="0.18" />
                <path d="M5.6 11.35h4.8" strokeWidth="1.7" />
              </svg>
            </button>
          )}
          {table.headers.length > 1 && (
            <button
              type="button"
              className="qe-table-icon-btn is-danger"
              aria-label={labels.removeColumn}
              title={labels.removeColumn}
              onClick={() =>
                onChange(serializePipeTable(removeTableColumn(table, table.headers.length - 1)), {
                  undoKind: 'boundary',
                })
              }
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2.5" y="2" width="4.2" height="12" rx="1.1" fill="currentColor" fillOpacity="0.18" />
                <path d="M9.1 8h4.8" strokeWidth="1.7" />
              </svg>
            </button>
          )}
          {hasPersistedWidths && (
            <>
              <span className="qe-table-sep" aria-hidden="true" />
              <button
                type="button"
                className="qe-table-reset-btn"
                aria-label="重置列宽"
                title="恢复自动列宽"
                onClick={() =>
                  onChange(serializePipeTable(setTableColumnWidths(table, null)), {
                    undoKind: 'boundary',
                  })
                }
              >
                自适应列宽
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
