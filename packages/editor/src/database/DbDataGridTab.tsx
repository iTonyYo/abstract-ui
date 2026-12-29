/**
 * Keynote Tab 2 — Compact Live Data Editor Grid inside `DbDataFieldEditor`.
 * Reuses `DbCellInput` (zero-jitter `.qe-table-cell-edit-wrap` + `.qe-table-cell-sizer` + `cols={1}`)
 * plus rectangular TSV/CSV paste, smart quick-log (`+ 记一笔`), column creator, type switcher,
 * summary selector, sort, and filter rules.
 */

import { useState } from 'react';
import {
  addTableColumn,
  applyRectangularPaste,
  DB_COLUMN_TYPES,
  findSmartQuickLogTarget,
  insertTableRowAt,
  removeTableColumn,
  removeTableRow,
  resolveColumnTypes,
  serializePipeTable,
  setTableDbMeta,
  updateTableCell,
  type DbColumnMeta,
  type DbColumnType,
  type DbFilterRule,
  type DbSummaryType,
  type DbTableViewConfig,
  type ParsedPipeTable,
} from '@qipao/markdown';
import { DbCellInput } from './DbCellInput.tsx';
import { IconClose, IconPlus } from './DbIcons.tsx';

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

export interface DbDataGridTabProps {
  table: ParsedPipeTable;
  view: DbTableViewConfig;
  blockKeyPrefix: string;
  initialFocusCell?: { row: number; col: number } | null;
  onCommitTable: (nextRaw: string, meta?: { undoKind?: 'typing' | 'boundary'; coalesceKey?: string }) => void;
  onUpdateView: (patch: Partial<DbTableViewConfig>) => void;
}

export function DbDataGridTab({
  table,
  view,
  blockKeyPrefix,
  initialFocusCell = null,
  onCommitTable,
  onUpdateView,
}: DbDataGridTabProps) {
  const [editing, setEditing] = useState<{ row: number; col: number } | null>(initialFocusCell);
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<DbColumnType>('number');
  const [newColUnit, setNewColUnit] = useState('');
  const [addingCol, setAddingCol] = useState(false);

  const colTypes = resolveColumnTypes(table);

  const updateColMeta = (colIdx: number, patch: Partial<DbColumnMeta>) => {
    const prevDb = table.db ?? {};
    const prevCols = prevDb.columns ?? {};
    const existing = prevCols[String(colIdx)] ?? {
      type: colTypes[colIdx] ?? 'text',
      header: table.headers[colIdx],
    };
    const nextMeta: DbColumnMeta = { ...existing, ...patch, header: table.headers[colIdx] };
    onCommitTable(
      serializePipeTable(
        setTableDbMeta(table, {
          ...prevDb,
          columns: { ...prevCols, [String(colIdx)]: nextMeta },
        }),
      ),
      { undoKind: 'boundary' },
    );
  };

  const handleQuickLog = (prefillToday = false) => {
    const target = findSmartQuickLogTarget(table, view);
    if (target.kind === 'focus-empty' && !prefillToday) {
      setEditing({ row: target.rowIndex, col: target.colIndex });
      return;
    }
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayStr = `${today.getFullYear()}/${pad(today.getMonth() + 1)}/${pad(today.getDate())}`;
    const insertAt = target.kind === 'append' ? target.insertAt : table.rows.length;
    const xCol = target.kind === 'append' ? target.xCol : 0;
    const focusCol = target.kind === 'append' ? target.focusCol : Math.min(1, table.headers.length - 1);
    const values = table.headers.map((_, ci) => {
      if (ci === xCol) {
        if (prefillToday) return todayStr;
        if (target.kind === 'append' && target.prefillDate) return target.prefillDate;
      }
      return '';
    });
    const next = insertTableRowAt(table, insertAt, values);
    onCommitTable(serializePipeTable(next), { undoKind: 'boundary' });
    setEditing({ row: insertAt, col: focusCol });
  };

  const handleAddField = () => {
    const title = newColName.trim() || `字段 ${table.headers.length + 1}`;
    let next = addTableColumn(table, title);
    const colIdx = next.headers.length - 1;
    const prevDb = next.db ?? {};
    next = setTableDbMeta(next, {
      ...prevDb,
      columns: {
        ...prevDb.columns,
        [String(colIdx)]: {
          type: newColType,
          header: title,
          ...(newColUnit.trim() ? { unit: newColUnit.trim() } : {}),
        },
      },
    });
    onCommitTable(serializePipeTable(next), { undoKind: 'boundary' });
    setNewColName('');
    setNewColUnit('');
    setAddingCol(false);
  };

  const navigate = (curRow: number, curCol: number, dr: number, dc: number) => {
    let nr = curRow + dr;
    let nc = curCol + dc;
    if (dc !== 0) {
      if (nc >= table.headers.length) {
        nc = 0;
        nr += 1;
      } else if (nc < 0) {
        nc = table.headers.length - 1;
        nr -= 1;
      }
    }
    if (nr >= -1 && nr < table.rows.length) {
      setEditing({ row: nr, col: nc });
    } else {
      setEditing(null);
    }
  };

  const filters = view.filters ?? [];
  const updateFilter = (idx: number, patch: Partial<DbFilterRule>) => {
    const next = filters.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    onUpdateView({ filters: next });
  };

  return (
    <div className="qe-db-data-tab" data-db-ui="">
      <div className="qe-db-data-toolbar">
        <button type="button" className="qe-db-action-btn is-primary" onClick={() => handleQuickLog(false)}>
          <IconPlus size={12} />
          <span>记一笔</span>
        </button>
        <button type="button" className="qe-db-action-btn" onClick={() => handleQuickLog(true)}>
          填入今天
        </button>
        <button
          type="button"
          className="qe-db-action-btn"
          onClick={() => setAddingCol((v) => !v)}
        >
          <IconPlus size={12} />
          <span>新增字段</span>
        </button>
      </div>

      {addingCol && (
        <div className="qe-db-inline-creator">
          <input
            type="text"
            className="qe-db-input"
            data-db-local-input=""
            placeholder="字段名称"
            value={newColName}
            onChange={(ev) => setNewColName(ev.currentTarget.value)}
          />
          <select
            className="qe-db-select"
            value={newColType}
            onChange={(ev) => setNewColType(ev.currentTarget.value as DbColumnType)}
          >
            {DB_COLUMN_TYPES.map((t) => (
              <option key={t} value={t}>
                {COL_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="qe-db-input"
            data-db-local-input=""
            placeholder="单位(可选)"
            value={newColUnit}
            onChange={(ev) => setNewColUnit(ev.currentTarget.value)}
          />
          <button type="button" className="qe-db-action-btn is-primary" onClick={handleAddField}>
            添加
          </button>
        </div>
      )}

      <div className="qe-db-mini-grid-scroll">
        <table className="qe-table qe-db-mini-grid">
          <thead>
            <tr>
              <th className="qe-db-mini-idx" aria-label="行号">#</th>
              {table.headers.map((h, ci) => {
                const isNumeric = (colTypes[ci] ?? 'text') === 'number';
                const isEditingHead = editing?.row === -1 && editing.col === ci;
                return (
                  <th key={ci} className={isNumeric ? 'is-num-col' : undefined}>
                    <div className="qe-db-mini-th-top">
                      <select
                        className="qe-db-mini-type-select"
                        aria-label={`第 ${ci + 1} 列类型`}
                        value={colTypes[ci] ?? 'text'}
                        onChange={(ev) =>
                          updateColMeta(ci, { type: ev.currentTarget.value as DbColumnType })
                        }
                      >
                        {DB_COLUMN_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {COL_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                      {table.headers.length > 1 && (
                        <button
                          type="button"
                          className="qe-db-mini-del qe-db-mini-th-del"
                          aria-label={`删除列 ${h}`}
                          title="删除此列"
                          onClick={() =>
                            onCommitTable(serializePipeTable(removeTableColumn(table, ci)), {
                              undoKind: 'boundary',
                            })
                          }
                        >
                          <IconClose size={10} />
                        </button>
                      )}
                    </div>
                    {isEditingHead ? (
                      <DbCellInput
                        value={h}
                        ariaLabel={`编辑表头 ${ci + 1}`}
                        align={isNumeric ? 'right' : 'start'}
                        readOnly={false}
                        localDraft
                        onChangeValue={(nextVal) =>
                          onCommitTable(serializePipeTable(updateTableCell(table, -1, ci, nextVal)), {
                            undoKind: 'typing',
                            coalesceKey: `${blockKeyPrefix}:cell:-1:${ci}`,
                          })
                        }
                        onNavigate={(dr, dc) => navigate(-1, ci, dr, dc)}
                        onExit={() => setEditing(null)}
                      />
                    ) : (
                      <div
                        className={`qe-table-cell-view qe-db-mini-th-title${!h.trim() ? ' is-placeholder' : ''}`}
                        role="textbox"
                        tabIndex={0}
                        onClick={() => setEditing({ row: -1, col: ci })}
                      >
                        {h || `列 ${ci + 1}`}
                      </div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, ri) => (
              <tr key={ri} className="qe-db-mini-row">
                <td className="qe-db-mini-idx">
                  <span className="qe-db-mini-row-num">{ri + 1}</span>
                  <button
                    type="button"
                    className="qe-db-mini-del qe-db-mini-row-del"
                    aria-label={`删除第 ${ri + 1} 行`}
                    title="删除此行"
                    onClick={() =>
                      onCommitTable(serializePipeTable(removeTableRow(table, ri)), {
                        undoKind: 'boundary',
                      })
                    }
                  >
                    <IconClose size={10} />
                  </button>
                </td>
                {table.headers.map((_, ci) => {
                  const val = row[ci] ?? '';
                  const isNumeric = (colTypes[ci] ?? 'text') === 'number';
                  const isEditingCell = editing?.row === ri && editing.col === ci;
                  return (
                    <td key={ci} className={isNumeric ? 'is-num-col' : undefined}>
                      {isEditingCell ? (
                        <DbCellInput
                          value={val}
                          ariaLabel={`编辑第 ${ri + 1} 行第 ${ci + 1} 列`}
                          align={isNumeric ? 'right' : 'start'}
                          readOnly={false}
                          localDraft
                          onChangeValue={(nextVal) =>
                            onCommitTable(
                              serializePipeTable(updateTableCell(table, ri, ci, nextVal)),
                              {
                                undoKind: 'typing',
                                coalesceKey: `${blockKeyPrefix}:cell:${ri}:${ci}`,
                              },
                            )
                          }
                          onPasteText={(text) => {
                            const pasted = applyRectangularPaste(table, ri, ci, text);
                            if (!pasted) return false;
                            onCommitTable(serializePipeTable(pasted), { undoKind: 'boundary' });
                            return true;
                          }}
                          onNavigate={(dr, dc) => navigate(ri, ci, dr, dc)}
                          onExit={() => setEditing(null)}
                        />
                      ) : (
                        <div
                          className={`qe-table-cell-view${!val.trim() ? ' is-empty' : ''}`}
                          role="textbox"
                          tabIndex={0}
                          aria-label={`数据格 ${ri + 1}-${ci + 1}`}
                          onClick={() => setEditing({ row: ri, col: ci })}
                          onKeyDown={(ev) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault();
                              setEditing({ row: ri, col: ci });
                            }
                          }}
                        >
                          {val || '\u00a0'}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="qe-db-mini-summary-foot">
              <td className="qe-db-mini-idx" title="汇总行">Σ</td>
              {table.headers.map((_, ci) => {
                const meta = table.db?.columns?.[String(ci)];
                const isNumeric = (colTypes[ci] ?? 'text') === 'number';
                return (
                  <td key={ci} className={isNumeric ? 'is-num-col' : undefined}>
                    <select
                      className="qe-db-mini-type-select qe-db-mini-summary-select"
                      aria-label={`第 ${ci + 1} 列汇总`}
                      value={meta?.summary ?? 'none'}
                      onChange={(ev) =>
                        updateColMeta(ci, { summary: ev.currentTarget.value as DbSummaryType })
                      }
                    >
                      {(Object.keys(SUMMARY_LABELS) as DbSummaryType[]).map((s) => (
                        <option key={s} value={s}>
                          {SUMMARY_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="qe-db-section">
        <div className="qe-db-section-title">排序</div>
        <div className="qe-db-field-grid">
          <select
            className="qe-db-select"
            aria-label="排序字段"
            value={view.sort ? String(view.sort.col) : ''}
            onChange={(ev) => {
              const v = ev.currentTarget.value;
              if (v === '') onUpdateView({ sort: null });
              else onUpdateView({ sort: { col: Number(v), dir: view.sort?.dir ?? 'asc' } });
            }}
          >
            <option value="">默认顺序</option>
            {table.headers.map((h, ci) => (
              <option key={ci} value={String(ci)}>
                {h || `列 ${ci + 1}`}
              </option>
            ))}
          </select>
          <select
            className="qe-db-select"
            aria-label="排序方向"
            disabled={!view.sort}
            value={view.sort?.dir ?? 'asc'}
            onChange={(ev) => {
              if (!view.sort) return;
              onUpdateView({
                sort: { col: view.sort.col, dir: ev.currentTarget.value === 'desc' ? 'desc' : 'asc' },
              });
            }}
          >
            <option value="asc">升序</option>
            <option value="desc">降序</option>
          </select>
        </div>
      </div>

      <div className="qe-db-section">
        <div className="qe-db-sub-head">
          <span>筛选条件</span>
          <button
            type="button"
            className="qe-db-link-btn"
            onClick={() =>
              onUpdateView({
                filters: [...filters, { col: 0, op: 'not_empty', value: '' }],
              })
            }
          >
            <IconPlus size={11} />
            <span>添加</span>
          </button>
        </div>
        {filters.map((f, idx) => (
          <div key={idx} className="qe-db-rule-row">
            <select
              className="qe-db-select"
              value={String(f.col)}
              onChange={(ev) => updateFilter(idx, { col: Number(ev.currentTarget.value) })}
            >
              {table.headers.map((h, ci) => (
                <option key={ci} value={String(ci)}>
                  {h}
                </option>
              ))}
            </select>
            <select
              className="qe-db-select"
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
                className="qe-db-input"
                data-db-local-input=""
                value={f.value ?? ''}
                placeholder="值"
                onChange={(ev) => updateFilter(idx, { value: ev.currentTarget.value })}
              />
            )}
            <button
              type="button"
              className="qe-db-mini-del"
              aria-label="删除筛选条件"
              onClick={() => {
                const next = filters.filter((_, i) => i !== idx);
                onUpdateView({ filters: next.length > 0 ? next : undefined });
              }}
            >
              <IconClose size={11} />
            </button>
          </div>
        ))}
      </div>

      <div className="qe-db-data-tip">提示：支持直接从 Excel / Apple Numbers 复制多行多列粘贴进任意单元格。</div>
    </div>
  );
}
