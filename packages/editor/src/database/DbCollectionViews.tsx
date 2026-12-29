/**
 * Database collection views: `cards`, `kanban` (100% Pointer Capture cross-column & intra-column
 * drag-and-drop, zero HTML5 `draggable`), and Bear-style compact `list`.
 */

import { useRef, useState } from 'react';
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
        aria-label={ariaLabel}
        value={draft}
        autoFocus
        onClick={(ev) => ev.stopPropagation()}
        onChange={(ev) => setDraft(ev.currentTarget.value)}
        onBlur={() => {
          setEditing(false);
          if (draft !== value) onSave(draft);
        }}
        onKeyDown={(ev) => {
          if (ev.nativeEvent.isComposing || ev.keyCode === 229) return;
          if (ev.key === 'Enter') {
            ev.preventDefault();
            setEditing(false);
            if (draft !== value) onSave(draft);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            setDraft(value);
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <span
      className={`qe-db-inline-val${!value.trim() ? ' is-empty' : ''}`}
      role={readOnly ? undefined : 'button'}
      tabIndex={readOnly ? undefined : 0}
      onClick={(ev) => {
        if (readOnly) return;
        ev.stopPropagation();
        setDraft(value);
        setEditing(true);
      }}
      onKeyDown={(ev) => {
        if (readOnly) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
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
  const colTypes = resolveColumnTypes(table);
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
    ghostX: number;
    ghostY: number;
  } | null>(null);
  const colRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const optionOrder: string[] = isCheckboxGroup
    ? ['未完成', '已完成']
    : (groupMeta?.options?.map((o) => o.value) ?? []);

  const resolveGroupOfRow = (ri: number): string => {
    const raw = (table.rows[ri]?.[groupCol] ?? '').trim();
    if (isCheckboxGroup) {
      return normalizeCheckboxCell(raw) === true ? '已完成' : '未完成';
    }
    return raw || UNGROUPED_LABEL;
  };

  const buckets = new Map<string, number[]>();
  for (const opt of optionOrder) {
    if (!buckets.has(opt)) buckets.set(opt, []);
  }
  for (const ri of rowIndices) {
    const g = resolveGroupOfRow(ri);
    const list = buckets.get(g);
    if (list) list.push(ri);
    else buckets.set(g, [ri]);
  }
  if (!isCheckboxGroup && !buckets.has(UNGROUPED_LABEL)) {
    // Only show ungrouped fallback when rows actually lack group value or no options exist.
    if (buckets.size === 0) buckets.set(UNGROUPED_LABEL, []);
  }

  const groupNames = Array.from(buckets.keys());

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
    ev.stopPropagation();
    const el = ev.currentTarget;
    const startX = ev.clientX;
    const startY = ev.clientY;
    let started = false;
    let curOverGroup = fromGroup;
    let curOverRow: number | null = null;

    const prevSelect = document.body.style.userSelect;
    try {
      el.setPointerCapture(ev.pointerId);
    } catch {
      // ignore synthetic events
    }

    const onMove = (moveEv: PointerEvent) => {
      if (!started && Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < 5) return;
      if (!started) {
        started = true;
        document.body.style.userSelect = 'none';
      }
      let matchedGroup = fromGroup;
      for (const [gName, colEl] of colRefs.current.entries()) {
        const r = colEl.getBoundingClientRect();
        if (moveEv.clientX >= r.left && moveEv.clientX <= r.right && moveEv.clientY >= r.top && moveEv.clientY <= r.bottom) {
          matchedGroup = gName;
          break;
        }
      }
      curOverGroup = matchedGroup;
      let hitRow: number | null = null;
      const colEl = colRefs.current.get(matchedGroup);
      if (colEl) {
        const cardEls = Array.from(colEl.querySelectorAll<HTMLElement>('[data-kanban-row]'));
        for (const cardEl of cardEls) {
          const ri = Number(cardEl.dataset.kanbanRow);
          if (!Number.isInteger(ri) || ri === rowIndex) continue;
          const cr = cardEl.getBoundingClientRect();
          if (moveEv.clientY < cr.top + cr.height / 2) {
            hitRow = ri;
            break;
          }
        }
      }
      curOverRow = hitRow;
      setDragState({
        rowIndex,
        fromGroup,
        overGroup: matchedGroup,
        overRowIndex: hitRow,
        ghostX: moveEv.clientX,
        ghostY: moveEv.clientY,
      });
    };

    const finish = () => {
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      try {
        if (el.hasPointerCapture?.(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      setDragState(null);
      if (!started) return;

      let next = table;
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
      if (curOverRow !== null && curOverRow !== rowIndex) {
        const targetPos = rowIndex < curOverRow ? Math.max(0, curOverRow - 1) : curOverRow;
        next = moveTableRow(next, rowIndex, targetPos);
      }
      if (next !== table) {
        onCommitTable(serializePipeTable(next), { undoKind: 'boundary' });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  return (
    <div className="qe-db-kanban-root" data-db-interactive="">
      {(view.title || view.subtitle) && (
        <div className="qe-db-chart-head">
          {view.title && <div className="qe-db-chart-title">{view.title}</div>}
          {view.subtitle && <div className="qe-db-chart-subtitle">{view.subtitle}</div>}
        </div>
      )}
      <div className="qe-db-kanban-board">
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

              <div className="qe-db-kanban-cards">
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
