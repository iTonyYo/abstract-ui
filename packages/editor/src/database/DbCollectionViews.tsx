/**
 * Database collection views: `cards`, `kanban` (100% Pointer Capture cross-column & intra-column
 * drag-and-drop, zero HTML5 `draggable`), and Bear-style compact `list`.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  insertTableRowAt,
  moveTableRow,
  normalizeCheckboxCell,
  resolveColumnTypes,
  serializePipeTable,
  updateTableCell,
  type DbTableViewConfig,
  type ParsedPipeTable,
} from '@qipao/markdown';
import { colorWithAlpha, type DbResolvedPalette } from './db-palettes.ts';

export interface DbCollectionViewProps {
  table: ParsedPipeTable;
  view: DbTableViewConfig;
  rowIndices: ReadonlyArray<number>;
  palette: DbResolvedPalette;
  readOnly: boolean;
  onCommitTable: (nextRaw: string, meta?: { undoKind?: 'typing' | 'boundary'; coalesceKey?: string }) => void;
  blockKeyPrefix: string;
}

const UNGROUPED_LABEL = '未分组';

function resolveVisibleFields(table: ParsedPipeTable, view: DbTableViewConfig): number[] {
  if (view.cardFields && view.cardFields.length > 0) {
    const valid = view.cardFields.filter((ci) => ci >= 0 && ci < table.headers.length);
    if (valid.length > 0) return valid;
  }
  return table.headers.map((_, i) => i);
}

function InlineFieldValue({
  value,
  colType,
  readOnly,
  ariaLabel,
  onSave,
}: {
  value: string;
  colType: string;
  readOnly: boolean;
  ariaLabel: string;
  onSave: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const startValueRef = useRef(value);
  const cancelledRef = useRef(false);

  if (colType === 'checkbox') {
    const checked = normalizeCheckboxCell(value) === true;
    return (
      <input
        type="checkbox"
        className="qe-db-inline-check"
        checked={checked}
        disabled={readOnly}
        aria-label={ariaLabel}
        onClick={(ev) => ev.stopPropagation()}
        onChange={(ev) => {
          if (readOnly) return;
          onSave(ev.currentTarget.checked ? '[x]' : '[ ]');
        }}
      />
    );
  }

  if (editing && !readOnly) {
    return (
      <input
        type="text"
        className="qe-db-inline-input"
        data-db-local-input=""
        data-qpw-inline-edit="true"
        aria-label={ariaLabel}
        value={draft}
        autoFocus
        onClick={(ev) => ev.stopPropagation()}
        onChange={(ev) => setDraft(ev.currentTarget.value)}
        onBlur={() => {
          const cancelled = cancelledRef.current;
          cancelledRef.current = false;
          setEditing(false);
          if (!cancelled && draft !== startValueRef.current) onSave(draft);
        }}
        onKeyDown={(ev) => {
          if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229) return;
          if (ev.key === 'Enter') {
            ev.preventDefault();
            cancelledRef.current = false;
            setEditing(false);
            if (draft !== startValueRef.current) onSave(draft);
            requestAnimationFrame(() => triggerRef.current?.focus());
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            cancelledRef.current = true;
            setDraft(startValueRef.current);
            setEditing(false);
            requestAnimationFrame(() => triggerRef.current?.focus());
          }
        }}
      />
    );
  }

  return (
    <span
      ref={triggerRef}
      className={`qe-db-inline-val${!value.trim() ? ' is-empty' : ''}`}
      role={readOnly ? undefined : 'button'}
      tabIndex={readOnly ? undefined : 0}
      aria-label={readOnly ? undefined : ariaLabel}
      onClick={(ev) => {
        if (readOnly) return;
        ev.stopPropagation();
        startValueRef.current = value;
        setDraft(value);
        setEditing(true);
      }}
      onKeyDown={(ev) => {
        if (readOnly) return;
        if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          startValueRef.current = value;
          setDraft(value);
          setEditing(true);
        }
      }}
    >
      {value.trim() || '—'}
    </span>
  );
}

export function DbCardsView({
  table,
  view,
  rowIndices,
  readOnly,
  onCommitTable,
  blockKeyPrefix,
}: DbCollectionViewProps) {
  const fields = resolveVisibleFields(table, view);
  const colTypes = resolveColumnTypes(table);
  const titleCol = fields[0] ?? 0;
  const metaCols = fields.slice(1);

  return (
    <div className="qe-db-cards-root" data-db-interactive="">
      {(view.title || view.subtitle) && (
        <div className="qe-db-chart-head">
          {view.title && <div className="qe-db-chart-title">{view.title}</div>}
          {view.subtitle && <div className="qe-db-chart-subtitle">{view.subtitle}</div>}
        </div>
      )}
      <div className="qe-db-cards-grid">
        {rowIndices.map((ri) => {
          const row = table.rows[ri]!;
          return (
            <div key={ri} className="qe-db-card-item">
              <div className="qe-db-card-title">
                <InlineFieldValue
                  value={row[titleCol] ?? ''}
                  colType={colTypes[titleCol] ?? 'text'}
                  readOnly={readOnly}
                  ariaLabel={`${table.headers[titleCol] ?? '标题'} 第 ${ri + 1} 行`}
                  onSave={(next) =>
                    onCommitTable(serializePipeTable(updateTableCell(table, ri, titleCol, next)), {
                      undoKind: 'typing',
                      coalesceKey: `${blockKeyPrefix}:cell:${ri}:${titleCol}`,
                    })
                  }
                />
              </div>
              {metaCols.length > 0 && (
                <div className="qe-db-card-fields">
                  {metaCols.map((ci) => (
                    <div key={ci} className="qe-db-card-field-row">
                      <span className="qe-db-card-field-key">{table.headers[ci]}</span>
                      <InlineFieldValue
                        value={row[ci] ?? ''}
                        colType={colTypes[ci] ?? 'text'}
                        readOnly={readOnly}
                        ariaLabel={`${table.headers[ci]} 第 ${ri + 1} 行`}
                        onSave={(next) =>
                          onCommitTable(serializePipeTable(updateTableCell(table, ri, ci, next)), {
                            undoKind: 'typing',
                            coalesceKey: `${blockKeyPrefix}:cell:${ri}:${ci}`,
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DbKanbanView({
  table,
  view,
  rowIndices,
  palette,
  readOnly,
  onCommitTable,
  blockKeyPrefix,
}: DbCollectionViewProps) {
  const colTypes = useMemo(() => resolveColumnTypes(table), [table]);
  const groupCol =
    view.groupByCol !== undefined && view.groupByCol < table.headers.length
      ? view.groupByCol
      : Math.max(0, colTypes.findIndex((t) => t === 'select' || t === 'checkbox'));
  const groupMeta = table.db?.columns?.[String(groupCol)];
  const isCheckboxGroup = colTypes[groupCol] === 'checkbox';
  const fields = resolveVisibleFields(table, view).filter((ci) => ci !== groupCol);
  const titleCol = fields[0] ?? (groupCol === 0 && table.headers.length > 1 ? 1 : 0);
  const detailCols = fields.filter((ci) => ci !== titleCol);

  const [dragState, setDragState] = useState<{
    rowIndex: number;
    fromGroup: string;
    overGroup: string;
    overRowIndex: number | null;
  } | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const colRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const movedCardRowRef = useRef<number | null>(null);
  const latestTableRef = useRef(table);
  useLayoutEffect(() => {
    latestTableRef.current = table;
  }, [table]);

  useEffect(() => {
    const movedRi = movedCardRowRef.current;
    if (movedRi === null) return;
    movedCardRowRef.current = null;
    const raf = window.requestAnimationFrame(() => {
      boardRef.current
        ?.querySelector<HTMLSelectElement>(`[data-kanban-row="${movedRi}"] select`)
        ?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [table]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const optionOrder = useMemo<string[]>(
    () =>
      isCheckboxGroup
        ? ['未完成', '已完成']
        : (groupMeta?.options?.map((o) => o.value) ?? []),
    [groupMeta?.options, isCheckboxGroup],
  );

  const { buckets, groupNames } = useMemo(() => {
    const resolveGroup = (ri: number): string => {
      const raw = (table.rows[ri]?.[groupCol] ?? '').trim();
      if (isCheckboxGroup) {
        return normalizeCheckboxCell(raw) === true ? '已完成' : '未完成';
      }
      return raw || UNGROUPED_LABEL;
    };
    const map = new Map<string, number[]>();
    for (const opt of optionOrder) {
      if (!map.has(opt)) map.set(opt, []);
    }
    for (const ri of rowIndices) {
      const g = resolveGroup(ri);
      const list = map.get(g);
      if (list) list.push(ri);
      else map.set(g, [ri]);
    }
    if (!isCheckboxGroup && !map.has(UNGROUPED_LABEL) && map.size === 0) {
      map.set(UNGROUPED_LABEL, []);
    }
    return { buckets: map, groupNames: Array.from(map.keys()) };
  }, [groupCol, isCheckboxGroup, optionOrder, rowIndices, table.rows]);

  const colorForGroup = (group: string, idx: number): string => {
    const opt = groupMeta?.options?.find((o) => o.value === group);
    if (opt?.color) return opt.color;
    if (group === UNGROUPED_LABEL) return palette.muted;
    if (group === '已完成') return '#30d158';
    return palette.series[idx % palette.series.length]!;
  };

  const beginCardPointerDrag = (
    rowIndex: number,
    fromGroup: string,
    ev: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (readOnly || ev.button !== 0) return;
    const tgt = ev.target as HTMLElement | null;
    if (tgt?.closest('input, textarea, select, button, [role="button"]')) return;
    if (ev.pointerType === 'touch' && !tgt?.closest('[data-kanban-grip]')) return;
    dragCleanupRef.current?.();
    ev.stopPropagation();
    const el = ev.currentTarget;
    const pointerId = ev.pointerId;
    const startX = ev.clientX;
    const startY = ev.clientY;
    let started = false;
    let curOverGroup = fromGroup;
    let curOverRow: number | null = null;
    let rectsDirty = true;
    let colRects = new Map<string, DOMRect>();
    let cardMidsByGroup = new Map<string, Array<{ ri: number; midY: number }>>();

    const refreshRects = () => {
      colRects = new Map();
      cardMidsByGroup = new Map();
      for (const [gName, colEl] of colRefs.current.entries()) {
        colRects.set(gName, colEl.getBoundingClientRect());
        const mids: Array<{ ri: number; midY: number }> = [];
        const cardEls = Array.from(colEl.querySelectorAll<HTMLElement>('[data-kanban-row]'));
        for (const cardEl of cardEls) {
          const ri = Number(cardEl.dataset.kanbanRow);
          if (!Number.isInteger(ri) || ri === rowIndex) continue;
          const cr = cardEl.getBoundingClientRect();
          mids.push({ ri, midY: cr.top + cr.height / 2 });
        }
        cardMidsByGroup.set(gName, mids);
      }
      rectsDirty = false;
    };

    const markRectsDirty = () => {
      rectsDirty = true;
    };

    const prevSelect = document.body.style.userSelect;
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events
    }

    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      if (!started && Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < 5) return;
      if (!started) {
        started = true;
        document.body.style.userSelect = 'none';
        rectsDirty = true;
      }
      const board = boardRef.current;
      if (board && board.scrollWidth > board.clientWidth + 1) {
        const br = board.getBoundingClientRect();
        const edge = 36;
        const maxScroll = board.scrollWidth - board.clientWidth;
        const rtl = getComputedStyle(board).direction === 'rtl';
        const minScroll = rtl ? -maxScroll : 0;
        const maxScrollBound = rtl ? 0 : maxScroll;
        if (moveEv.clientX > br.right - edge) {
          const next = Math.min(maxScrollBound, board.scrollLeft + 14);
          if (next !== board.scrollLeft) {
            board.scrollLeft = next;
            rectsDirty = true;
          }
        } else if (moveEv.clientX < br.left + edge) {
          const next = Math.max(minScroll, board.scrollLeft - 14);
          if (next !== board.scrollLeft) {
            board.scrollLeft = next;
            rectsDirty = true;
          }
        }
      }
      if (rectsDirty) refreshRects();
      let matchedGroup = fromGroup;
      for (const [gName, r] of colRects.entries()) {
        if (moveEv.clientX >= r.left && moveEv.clientX <= r.right && moveEv.clientY >= r.top && moveEv.clientY <= r.bottom) {
          matchedGroup = gName;
          break;
        }
      }
      curOverGroup = matchedGroup;
      let hitRow: number | null = null;
      const mids = cardMidsByGroup.get(matchedGroup);
      if (mids) {
        for (const m of mids) {
          if (moveEv.clientY < m.midY) {
            hitRow = m.ri;
            break;
          }
        }
      }
      curOverRow = hitRow;
      setDragState((prev) =>
        prev &&
        prev.rowIndex === rowIndex &&
        prev.fromGroup === fromGroup &&
        prev.overGroup === matchedGroup &&
        prev.overRowIndex === hitRow
          ? prev
          : {
              rowIndex,
              fromGroup,
              overGroup: matchedGroup,
              overRowIndex: hitRow,
            },
      );
    };

    const onKeyDown = (keyEv: KeyboardEvent) => {
      if (keyEv.defaultPrevented || keyEv.isComposing || keyEv.keyCode === 229) return;
      if (keyEv.key === 'Escape') {
        keyEv.preventDefault();
        keyEv.stopPropagation();
        cleanup();
      }
    };

    const cleanup = () => {
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('scroll', markRectsDirty, true);
      window.removeEventListener('resize', markRectsDirty);
      window.removeEventListener('keydown', onKeyDown, true);
      try {
        if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId);
      } catch {
        // ignore
      }
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
      setDragState(null);
    };

    const onCancel = (cancelEv: PointerEvent) => {
      if (cancelEv.pointerId !== pointerId) return;
      cleanup();
    };

    const finish = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      cleanup();
      if (!started) return;

      const curTable = latestTableRef.current;
      if (rowIndex >= curTable.rows.length || groupCol >= curTable.headers.length) return;
      let next = curTable;
      if (curOverGroup !== fromGroup) {
        const nextCellVal = isCheckboxGroup
          ? curOverGroup === '已完成'
            ? '[x]'
            : '[ ]'
          : curOverGroup === UNGROUPED_LABEL
            ? ''
            : curOverGroup;
        next = updateTableCell(next, rowIndex, groupCol, nextCellVal);
      }
      if (!view.sort && curOverRow !== null && curOverRow !== rowIndex && curOverRow < next.rows.length) {
        const targetPos = rowIndex < curOverRow ? Math.max(0, curOverRow - 1) : curOverRow;
        next = moveTableRow(next, rowIndex, targetPos);
      }
      if (next !== curTable) {
        onCommitTable(serializePipeTable(next), { undoKind: 'boundary' });
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('scroll', markRectsDirty, true);
    window.addEventListener('resize', markRectsDirty);
    window.addEventListener('keydown', onKeyDown, true);
  };

  return (
    <div className="qe-db-kanban-root" data-db-interactive="">
      {(view.title || view.subtitle) && (
        <div className="qe-db-chart-head">
          {view.title && <div className="qe-db-chart-title">{view.title}</div>}
          {view.subtitle && <div className="qe-db-chart-subtitle">{view.subtitle}</div>}
        </div>
      )}
      <div ref={boardRef} className="qe-db-kanban-board">
        {groupNames.map((group, gi) => {
          const items = buckets.get(group) ?? [];
          const colColor = colorForGroup(group, gi);
          const isOverCol = dragState?.overGroup === group;
          return (
            <div
              key={group}
              ref={(el) => {
                if (el) colRefs.current.set(group, el);
                else colRefs.current.delete(group);
              }}
              data-kanban-col={group}
              className={`qe-db-kanban-col${isOverCol ? ' is-drag-over' : ''}`}
            >
              <div className="qe-db-kanban-col-head">
                <span
                  className="qe-db-kanban-dot"
                  style={{ background: colColor }}
                  aria-hidden="true"
                />
                <span className="qe-db-kanban-col-name">{group}</span>
                <span className="qe-db-kanban-count">{items.length}</span>
              </div>

              <div
                className={`qe-db-kanban-cards${isOverCol && dragState?.overRowIndex === null ? ' is-drop-end' : ''}`}
              >
                {items.map((ri) => {
                  const row = table.rows[ri]!;
                  const isDragging = dragState?.rowIndex === ri;
                  const isInsertBefore = dragState?.overRowIndex === ri && dragState.overGroup === group;
                  return (
                    <div
                      key={ri}
                      data-kanban-row={ri}
                      className={`qe-db-kanban-card${isDragging ? ' is-dragging' : ''}${isInsertBefore ? ' is-drop-before' : ''}`}
                      style={
                        isDragging
                          ? { opacity: 0.45, borderColor: colorWithAlpha(colColor, 0.7) }
                          : undefined
                      }
                      onPointerDown={(ev) => beginCardPointerDrag(ri, group, ev)}
                    >
                      <div className="qe-db-card-title qe-db-card-title--with-grip">
                        {!readOnly && (
                          <span
                            className="qe-db-kanban-grip"
                            data-kanban-grip=""
                            aria-hidden="true"
                            title="拖拽移动卡片"
                          >
                            ⋮⋮
                          </span>
                        )}
                        <InlineFieldValue
                          value={row[titleCol] ?? ''}
                          colType={colTypes[titleCol] ?? 'text'}
                          readOnly={readOnly}
                          ariaLabel={`${table.headers[titleCol] ?? '标题'} 第 ${ri + 1} 行`}
                          onSave={(next) =>
                            onCommitTable(serializePipeTable(updateTableCell(table, ri, titleCol, next)), {
                              undoKind: 'typing',
                              coalesceKey: `${blockKeyPrefix}:cell:${ri}:${titleCol}`,
                            })
                          }
                        />
                      </div>
                      {detailCols.length > 0 && (
                        <div className="qe-db-card-fields">
                          {detailCols.map((ci) => (
                            <div key={ci} className="qe-db-card-field-row">
                              <span className="qe-db-card-field-key">{table.headers[ci]}</span>
                              <InlineFieldValue
                                value={row[ci] ?? ''}
                                colType={colTypes[ci] ?? 'text'}
                                readOnly={readOnly}
                                ariaLabel={`${table.headers[ci]} 第 ${ri + 1} 行`}
                                onSave={(next) =>
                                  onCommitTable(serializePipeTable(updateTableCell(table, ri, ci, next)), {
                                    undoKind: 'typing',
                                    coalesceKey: `${blockKeyPrefix}:cell:${ri}:${ci}`,
                                  })
                                }
                              />
                            </div>
                          ))}
                        </div>
                      )}
                      {!readOnly && groupNames.length > 1 && (
                        <div
                          className="qe-db-card-field-row"
                          onPointerDown={(ev) => ev.stopPropagation()}
                          onClick={(ev) => ev.stopPropagation()}
                        >
                          <select
                            className="qe-db-mini-type-select"
                            data-db-local-input=""
                            aria-label={`移动卡片「${row[titleCol] || `第 ${ri + 1} 行`}」到列`}
                            value={group}
                            onChange={(ev) => {
                              const nextGroup = ev.currentTarget.value;
                              if (nextGroup === group) return;
                              const nextCellVal = isCheckboxGroup
                                ? nextGroup === '已完成'
                                  ? '[x]'
                                  : '[ ]'
                                : nextGroup === UNGROUPED_LABEL
                                  ? ''
                                  : nextGroup;
                              movedCardRowRef.current = ri;
                              onCommitTable(
                                serializePipeTable(updateTableCell(table, ri, groupCol, nextCellVal)),
                                { undoKind: 'boundary' },
                              );
                            }}
                          >
                            {groupNames.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {!readOnly && (
                <button
                  type="button"
                  className="qe-db-kanban-add"
                  onClick={() => {
                    const values = table.headers.map((_, ci) => {
                      if (ci === groupCol) {
                        if (isCheckboxGroup) return group === '已完成' ? '[x]' : '[ ]';
                        return group === UNGROUPED_LABEL ? '' : group;
                      }
                      if (ci === titleCol) return '新卡片';
                      return '';
                    });
                    onCommitTable(serializePipeTable(insertTableRowAt(table, table.rows.length, values)), {
                      undoKind: 'boundary',
                    });
                  }}
                >
                  + 添加卡片
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DbListView({
  table,
  view,
  rowIndices,
  readOnly,
  onCommitTable,
  blockKeyPrefix,
}: DbCollectionViewProps) {
  const colTypes = resolveColumnTypes(table);
  const fields = resolveVisibleFields(table, view);
  const checkCol = fields.find((ci) => colTypes[ci] === 'checkbox');
  const textFields = fields.filter((ci) => ci !== checkCol);
  const titleCol = textFields[0] ?? 0;
  const metaCols = textFields.slice(1);

  return (
    <div className="qe-db-list-root" data-db-interactive="">
      {(view.title || view.subtitle) && (
        <div className="qe-db-chart-head">
          {view.title && <div className="qe-db-chart-title">{view.title}</div>}
          {view.subtitle && <div className="qe-db-chart-subtitle">{view.subtitle}</div>}
        </div>
      )}
      <div className="qe-db-list-rows" role="list">
        {rowIndices.map((ri) => {
          const row = table.rows[ri]!;
          const checked = checkCol !== undefined && normalizeCheckboxCell(row[checkCol] ?? '') === true;
          return (
            <div key={ri} role="listitem" className={`qe-db-list-row${checked ? ' is-checked' : ''}`}>
              {checkCol !== undefined && (
                <InlineFieldValue
                  value={row[checkCol] ?? ''}
                  colType="checkbox"
                  readOnly={readOnly}
                  ariaLabel={`${table.headers[checkCol] ?? '完成'} 第 ${ri + 1} 行`}
                  onSave={(next) =>
                    onCommitTable(serializePipeTable(updateTableCell(table, ri, checkCol, next)), {
                      undoKind: 'boundary',
                    })
                  }
                />
              )}
              <div className="qe-db-list-title">
                <InlineFieldValue
                  value={row[titleCol] ?? ''}
                  colType={colTypes[titleCol] ?? 'text'}
                  readOnly={readOnly}
                  ariaLabel={`${table.headers[titleCol] ?? '项目'} 第 ${ri + 1} 行`}
                  onSave={(next) =>
                    onCommitTable(serializePipeTable(updateTableCell(table, ri, titleCol, next)), {
                      undoKind: 'typing',
                      coalesceKey: `${blockKeyPrefix}:cell:${ri}:${titleCol}`,
                    })
                  }
                />
              </div>
              {metaCols.length > 0 && (
                <div className="qe-db-list-meta">
                  {metaCols.map((ci) => (
                    <span key={ci} className="qe-db-list-pill">
                      <span className="qe-db-list-pill-key">{table.headers[ci]}</span>
                      <InlineFieldValue
                        value={row[ci] ?? ''}
                        colType={colTypes[ci] ?? 'text'}
                        readOnly={readOnly}
                        ariaLabel={`${table.headers[ci]} 第 ${ri + 1} 行`}
                        onSave={(next) =>
                          onCommitTable(serializePipeTable(updateTableCell(table, ri, ci, next)), {
                            undoKind: 'typing',
                            coalesceKey: `${blockKeyPrefix}:cell:${ri}:${ci}`,
                          })
                        }
                      />
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
