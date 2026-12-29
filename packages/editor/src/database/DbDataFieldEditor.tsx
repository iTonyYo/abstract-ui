/**
 * Apple Keynote / Pages style dual-tab Inspector (`样式与字段` + `数据编辑器`).
 * Supports host `renderFloatingPanel` (`PieceWindow` z-order stack above PopupDocWindow)
 * as well as a built-in inline/drawer fallback when no host panel wrapper is provided.
 */

import { useRef, useState } from 'react';
import {
  buildDefaultViewForType,
  DB_VIEW_LABELS,
  DB_VIEW_TYPES,
  resolveEffectiveSeriesConfigs,
  type DbAxisConfig,
  type DbChartSeriesConfig,
  type DbEmptyPolicy,
  type DbRefBand,
  type DbRefLine,
  type DbTableViewConfig,
  type DbXScaleMode,
  type ParsedPipeTable,
} from '@qipao/markdown';
import type { DbFloatingPanelParams } from '../types.ts';
import type { DbResolvedPalette } from './db-palettes.ts';
import { DbDataGridTab } from './DbDataGridTab.tsx';
import { DbSeriesInspector } from './DbSeriesInspector.tsx';
import {
  DbViewIcon,
  IconChevronRight,
  IconClose,
  IconGripDots,
  IconPlus,
  IconTranspose,
} from './DbIcons.tsx';

export interface DbDataFieldEditorProps {
  id: string;
  table: ParsedPipeTable;
  view: DbTableViewConfig;
  palette: DbResolvedPalette;
  anchor: HTMLElement | null;
  activeTab: 'style' | 'data';
  initialFocusCell?: { row: number; col: number } | null;
  blockKeyPrefix: string;
  renderFloatingPanel?: (params: DbFloatingPanelParams) => React.ReactNode;
  onTabChange: (tab: 'style' | 'data') => void;
  onUpdateView: (
    nextView: DbTableViewConfig,
    opts?: { undoKind?: 'typing' | 'boundary'; coalesceKey?: string },
  ) => void;
  onCommitTable: (nextRaw: string, meta?: { undoKind?: 'typing' | 'boundary'; coalesceKey?: string }) => void;
  onPreviewHeight?: (height: number | null) => void;
  onClose: () => void;
}

export function DbDataFieldEditor({
  id,
  table,
  view,
  palette,
  anchor,
  activeTab,
  initialFocusCell = null,
  blockKeyPrefix,
  renderFloatingPanel,
  onTabChange,
  onUpdateView,
  onCommitTable,
  onPreviewHeight,
  onClose,
}: DbDataFieldEditorProps) {
  const [editingSeriesCol, setEditingSeriesCol] = useState<number | null>(null);
  const [draftHeight, setDraftHeight] = useState<number | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const seriesListRef = useRef<HTMLDivElement | null>(null);

  const orientation = view.orientation ?? 'columns';
  const effectiveSeries = resolveEffectiveSeriesConfigs(table, view);
  const isChart =
    view.type === 'line' ||
    view.type === 'area' ||
    view.type === 'bar' ||
    view.type === 'barh' ||
    view.type === 'scatter' ||
    view.type === 'pie' ||
    view.type === 'donut';
  const isCartesian =
    view.type === 'line' ||
    view.type === 'area' ||
    view.type === 'bar' ||
    view.type === 'barh' ||
    view.type === 'scatter';

  const patchView = (
    patch: Partial<DbTableViewConfig>,
    opts?: { undoKind?: 'typing' | 'boundary'; coalesceKey?: string },
  ) => {
    onUpdateView({ ...view, ...patch }, opts);
  };

  const patchAxis = (side: 'yLeft' | 'yRight', patch: Partial<DbAxisConfig>) => {
    patchView({ [side]: { ...view[side], ...patch } });
  };

  const candidateSeriesIndices =
    orientation === 'rows'
      ? table.rows.map((r, i) => ({ col: i, label: r[0] || `行 ${i + 1}` }))
      : table.headers.map((h, i) => ({ col: i, label: h || `列 ${i + 1}` }));

  const toggleSeriesCol = (colIdx: number) => {
    const exists = effectiveSeries.find((s) => s.col === colIdx);
    const label = candidateSeriesIndices.find((c) => c.col === colIdx)?.label ?? `列 ${colIdx + 1}`;
    const nextSeries = exists
      ? effectiveSeries.filter((s) => s.col !== colIdx)
      : [...effectiveSeries, { col: colIdx, header: label }];
    patchView({ series: nextSeries });
  };

  const updateSeriesAt = (
    colIdx: number,
    patch: Partial<DbChartSeriesConfig>,
    opts?: { undoKind?: 'typing' | 'boundary'; coalesceKey?: string },
  ) => {
    const nextSeries = effectiveSeries.map((s) => (s.col === colIdx ? { ...s, ...patch } : s));
    patchView({ series: nextSeries }, opts);
  };

  const startSeriesReorderDrag = (fromPos: number, ev: React.PointerEvent<HTMLButtonElement>) => {
    if (effectiveSeries.length <= 1 || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const el = ev.currentTarget;
    let targetPos = fromPos;
    setDragIdx(fromPos);
    try {
      el.setPointerCapture(ev.pointerId);
    } catch {
      // ignore
    }
    const onMove = (moveEv: PointerEvent) => {
      const list = seriesListRef.current;
      if (!list) return;
      const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-series-pos]'));
      for (let i = 0; i < rows.length; i += 1) {
        const r = rows[i]!.getBoundingClientRect();
        if (moveEv.clientY >= r.top && moveEv.clientY <= r.bottom) {
          targetPos = i;
          break;
        }
      }
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      try {
        if (el.hasPointerCapture?.(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      setDragIdx(null);
      if (targetPos !== fromPos) {
        const copy = [...effectiveSeries];
        const [picked] = copy.splice(fromPos, 1);
        copy.splice(targetPos, 0, picked!);
        patchView({ series: copy });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const toggleOrientation = () => {
    const nextOrientation = orientation === 'rows' ? 'columns' : 'rows';
    const nextSeries =
      nextOrientation === 'rows'
        ? table.rows.slice(0, 6).map((r, ri) => ({ col: ri, header: r[0] || `系列 ${ri + 1}` }))
        : table.headers
            .slice(1, 7)
            .map((h, idx) => ({ col: idx + 1, header: h || `列 ${idx + 2}` }));
    setEditingSeriesCol(null);
    patchView({ orientation: nextOrientation, series: nextSeries, xCol: 0 });
  };

  const refLines = view.refLines ?? [];
  const refBands = view.refBands ?? [];
  const editingSeriesIdx =
    editingSeriesCol !== null ? effectiveSeries.findIndex((s) => s.col === editingSeriesCol) : -1;
  const editingSeries = editingSeriesIdx >= 0 ? effectiveSeries[editingSeriesIdx]! : null;
  const curHeight = draftHeight ?? view.height ?? 280;

  const panelBody = (
    <div className="qe-db-inspector-shell" data-db-ui="" data-db-inspector="">
      <div className="qe-db-inspector-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'style'}
          className={`qe-db-inspector-tab${activeTab === 'style' ? ' is-active' : ''}`}
          onClick={() => onTabChange('style')}
        >
          样式与字段
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'data'}
          className={`qe-db-inspector-tab${activeTab === 'data' ? ' is-active' : ''}`}
          onClick={() => onTabChange('data')}
        >
          数据编辑器
        </button>
      </div>

      <div className="qe-db-inspector-body">
        {activeTab === 'data' ? (
          <DbDataGridTab
            table={table}
            view={view}
            blockKeyPrefix={blockKeyPrefix}
            initialFocusCell={initialFocusCell}
            onCommitTable={onCommitTable}
            onUpdateView={(patch) => patchView(patch)}
          />
        ) : editingSeries ? (
          <DbSeriesInspector
            series={editingSeries}
            defaultLabel={
              candidateSeriesIndices.find((c) => c.col === editingSeries.col)?.label ??
              `系列 ${editingSeries.col + 1}`
            }
            defaultColor={palette.series[editingSeriesIdx % palette.series.length]!}
            blockKeyPrefix={blockKeyPrefix}
            onPatch={(patch, opts) => updateSeriesAt(editingSeries.col, patch, opts)}
            onClose={() => setEditingSeriesCol(null)}
          />
        ) : (
          <div className="qe-db-style-tab">
            <div className="qe-db-section">
              <div className="qe-db-section-title">视图类型</div>
              <div className="qe-db-view-grid" role="group" aria-label="视图类型选择">
                {DB_VIEW_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    className={`qe-db-type-tile${view.type === type ? ' is-active' : ''}`}
                    aria-pressed={view.type === type}
                    onClick={() => {
                      const next = buildDefaultViewForType(table, type, view);
                      onUpdateView(next);
                    }}
                  >
                    <span className="qe-db-type-glyph" aria-hidden="true">
                      <DbViewIcon type={type} size={18} />
                    </span>
                    <span className="qe-db-type-name">{DB_VIEW_LABELS[type]}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="qe-db-section">
              <div className="qe-db-sub-head">
                <span>数据绑定与方向</span>
                <button
                  type="button"
                  className={`qe-db-chip-btn${orientation === 'rows' ? ' is-active' : ''}`}
                  onClick={toggleOrientation}
                >
                  <IconTranspose size={12} />
                  <span>{orientation === 'rows' ? '行作系列' : '列作系列'} · 转置</span>
                </button>
              </div>

              {orientation === 'columns' && view.type !== 'table' && (
                <div className="qe-db-field-grid">
                  <label className="qe-db-field">
                    <span>{view.type === 'kanban' ? '分组列' : 'X 轴 / 标签列'}</span>
                    <select
                      className="qe-db-select"
                      value={String(
                        view.type === 'kanban' ? (view.groupByCol ?? 0) : (view.xCol ?? 0),
                      )}
                      onChange={(ev) => {
                        const col = Number(ev.currentTarget.value);
                        patchView(view.type === 'kanban' ? { groupByCol: col } : { xCol: col });
                      }}
                    >
                      {table.headers.map((h, ci) => (
                        <option key={ci} value={String(ci)}>
                          {h || `列 ${ci + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>

                  {view.type === 'scatter' && (
                    <label className="qe-db-field">
                      <span>气泡大小列</span>
                      <select
                        className="qe-db-select"
                        value={view.sizeCol !== undefined ? String(view.sizeCol) : ''}
                        onChange={(ev) => {
                          const v = ev.currentTarget.value;
                          patchView({ sizeCol: v === '' ? undefined : Number(v) });
                        }}
                      >
                        <option value="">固定圆点</option>
                        {table.headers.map((h, ci) => (
                          <option key={ci} value={String(ci)}>
                            {h || `列 ${ci + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {(view.type === 'pie' || view.type === 'donut' || view.type === 'barh') && (
                    <label className="qe-db-field">
                      <span>数值列</span>
                      <select
                        className="qe-db-select"
                        value={String(view.valueCol ?? effectiveSeries[0]?.col ?? 0)}
                        onChange={(ev) => patchView({ valueCol: Number(ev.currentTarget.value) })}
                      >
                        {table.headers.map((h, ci) => (
                          <option key={ci} value={String(ci)}>
                            {h || `列 ${ci + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              )}

              {(view.type === 'cards' || view.type === 'list' || view.type === 'kanban') && (
                <div className="qe-db-field">
                  <span>卡片显示字段</span>
                  <div className="qe-db-check-grid">
                    {table.headers.map((h, ci) => {
                      const activeFields = view.cardFields ?? table.headers.map((_, i) => i);
                      const checked = activeFields.includes(ci);
                      return (
                        <label key={ci} className="qe-db-check-row">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(ev) => {
                              const next = ev.currentTarget.checked
                                ? [...activeFields, ci]
                                : activeFields.filter((c) => c !== ci);
                              patchView({ cardFields: next.length > 0 ? next : [0] });
                            }}
                          />
                          <span>{h || `列 ${ci + 1}`}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {(isChart || view.type === 'kpi') && (
                <div className="qe-db-field">
                  <span>已启用系列（拖拽排序，点击精修）</span>
                  <div ref={seriesListRef} className="qe-db-series-list">
                    {effectiveSeries.map((s, pos) => {
                      const defLabel =
                        candidateSeriesIndices.find((c) => c.col === s.col)?.label ??
                        `系列 ${s.col + 1}`;
                      const color = s.color || palette.series[pos % palette.series.length]!;
                      return (
                        <div
                          key={s.col}
                          data-series-pos={pos}
                          className={`qe-db-series-row${dragIdx === pos ? ' is-dragging' : ''}`}
                        >
                          <button
                            type="button"
                            className="qe-db-drag-grip"
                            aria-label="拖拽排序系列"
                            onPointerDown={(ev) => startSeriesReorderDrag(pos, ev)}
                          >
                            <IconGripDots size={12} />
                          </button>
                          <span className="qe-db-legend-swatch" style={{ background: color }} />
                          <button
                            type="button"
                            className="qe-db-series-name"
                            onClick={() => setEditingSeriesCol(s.col)}
                          >
                            <span className="qe-db-series-label-text">{s.label || defLabel}</span>
                            {s.axis === 'right' && <span className="qe-db-mini-badge">右轴</span>}
                            {s.unit && <span className="qe-db-mini-badge">{s.unit}</span>}
                            <IconChevronRight size={12} className="qe-db-series-chevron" />
                          </button>
                          <button
                            type="button"
                            className="qe-db-mini-del"
                            aria-label={`移除系列 ${defLabel}`}
                            onClick={() => toggleSeriesCol(s.col)}
                          >
                            <IconClose size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="qe-db-chip-pool">
                    {candidateSeriesIndices
                      .filter((c) => !effectiveSeries.some((s) => s.col === c.col))
                      .map((c) => (
                        <button
                          key={c.col}
                          type="button"
                          className="qe-db-chip-btn is-dashed"
                          onClick={() => toggleSeriesCol(c.col)}
                        >
                          <IconPlus size={11} />
                          <span>{c.label}</span>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {view.type !== 'table' && (
              <div className="qe-db-section">
                <div className="qe-db-section-title">标题与布局</div>
                <div className="qe-db-field-grid">
                  <label className="qe-db-field">
                    <span>主标题</span>
                    <input
                      type="text"
                      className="qe-db-input"
                      data-db-local-input=""
                      value={view.title ?? ''}
                      placeholder="例如：血压与脉搏趋势"
                      onChange={(ev) =>
                        patchView(
                          { title: ev.currentTarget.value },
                          { undoKind: 'typing', coalesceKey: `${blockKeyPrefix}:v:${view.id}:title` },
                        )
                      }
                    />
                  </label>
                  <label className="qe-db-field">
                    <span>副标题</span>
                    <input
                      type="text"
                      className="qe-db-input"
                      data-db-local-input=""
                      value={view.subtitle ?? ''}
                      placeholder="可选说明"
                      onChange={(ev) =>
                        patchView(
                          { subtitle: ev.currentTarget.value },
                          { undoKind: 'typing', coalesceKey: `${blockKeyPrefix}:v:${view.id}:sub` },
                        )
                      }
                    />
                  </label>
                </div>

                {isChart && (
                  <label className="qe-db-field">
                    <span>图表高度 ({curHeight} px)</span>
                    <input
                      type="range"
                      min={180}
                      max={640}
                      step={10}
                      value={curHeight}
                      onChange={(ev) => {
                        const h = Number(ev.currentTarget.value);
                        setDraftHeight(h);
                        onPreviewHeight?.(h);
                      }}
                      onPointerUp={(ev) => {
                        const h = Number(ev.currentTarget.value);
                        setDraftHeight(null);
                        onPreviewHeight?.(null);
                        patchView({ height: h });
                      }}
                      onKeyUp={(ev) => {
                        const h = Number(ev.currentTarget.value);
                        setDraftHeight(null);
                        onPreviewHeight?.(null);
                        patchView({ height: h });
                      }}
                    />
                  </label>
                )}

                {isChart && (
                  <div className="qe-db-field-grid">
                    <label className="qe-db-field">
                      <span>图例位置</span>
                      <select
                        className="qe-db-select"
                        value={view.legendPos ?? 'top'}
                        onChange={(ev) =>
                          patchView({
                            legendPos: ev.currentTarget.value as DbTableViewConfig['legendPos'],
                          })
                        }
                      >
                        <option value="top">顶部</option>
                        <option value="bottom">底部</option>
                        <option value="right">右侧</option>
                        <option value="none">隐藏</option>
                      </select>
                    </label>
                    <label className="qe-db-field">
                      <span>空值策略</span>
                      <select
                        className="qe-db-select"
                        value={view.emptyPolicy ?? 'omit'}
                        onChange={(ev) =>
                          patchView({ emptyPolicy: ev.currentTarget.value as DbEmptyPolicy })
                        }
                      >
                        <option value="omit">跳过空行并跨空</option>
                        <option value="break">断线留白（单点补圆）</option>
                        <option value="bridge">跨空连线</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>
            )}

            {isCartesian && (
              <>
                <div className="qe-db-section">
                  <div className="qe-db-section-title">坐标轴与曲线</div>
                  <div className="qe-db-field-grid">
                    <label className="qe-db-field">
                      <span>X 轴模式</span>
                      <select
                        className="qe-db-select"
                        value={view.xScale ?? 'auto'}
                        onChange={(ev) =>
                          patchView({ xScale: ev.currentTarget.value as DbXScaleMode })
                        }
                      >
                        <option value="auto">自动识别</option>
                        <option value="time">真实时间轴</option>
                        <option value="category">等距分类轴</option>
                      </select>
                    </label>
                    {(view.type === 'line' || view.type === 'area') && (
                      <label className="qe-db-field">
                        <span>曲线样式</span>
                        <select
                          className="qe-db-select"
                          value={view.curve ?? palette.defaultCurve}
                          onChange={(ev) =>
                            patchView({
                              curve: ev.currentTarget.value === 'linear' ? 'linear' : 'spline',
                            })
                          }
                        >
                          <option value="spline">平滑曲线</option>
                          <option value="linear">折线直连</option>
                        </select>
                      </label>
                    )}
                  </div>

                  {(view.type === 'area' || view.type === 'bar' || view.type === 'barh') && (
                    <label className="qe-db-check-row">
                      <input
                        type="checkbox"
                        checked={Boolean(view.stacked)}
                        onChange={(ev) => patchView({ stacked: ev.currentTarget.checked })}
                      />
                      <span>堆叠显示</span>
                    </label>
                  )}

                  <div className="qe-db-axis-box">
                    <div className="qe-db-axis-head">左 Y 轴</div>
                    <div className="qe-db-field-grid">
                      <input
                        type="text"
                        className="qe-db-input"
                        data-db-local-input=""
                        placeholder="轴单位/名称"
                        value={view.yLeft?.label ?? ''}
                        onChange={(ev) => patchAxis('yLeft', { label: ev.currentTarget.value })}
                      />
                      <label className="qe-db-check-row">
                        <input
                          type="checkbox"
                          checked={Boolean(view.yLeft?.showZero)}
                          onChange={(ev) => patchAxis('yLeft', { showZero: ev.currentTarget.checked })}
                        />
                        <span>从 0 开始</span>
                      </label>
                      <input
                        type="number"
                        className="qe-db-input"
                        data-db-local-input=""
                        placeholder="最小(自动)"
                        value={view.yLeft?.min ?? ''}
                        onChange={(ev) =>
                          patchAxis('yLeft', {
                            min: ev.currentTarget.value === '' ? null : Number(ev.currentTarget.value),
                          })
                        }
                      />
                      <input
                        type="number"
                        className="qe-db-input"
                        data-db-local-input=""
                        placeholder="最大(自动)"
                        value={view.yLeft?.max ?? ''}
                        onChange={(ev) =>
                          patchAxis('yLeft', {
                            max: ev.currentTarget.value === '' ? null : Number(ev.currentTarget.value),
                          })
                        }
                      />
                    </div>
                    <label className="qe-db-check-row">
                      <input
                        type="checkbox"
                        checked={view.yLeft?.showGrid !== false}
                        onChange={(ev) => patchAxis('yLeft', { showGrid: ev.currentTarget.checked })}
                      />
                      <span>显示水平网格线</span>
                    </label>
                  </div>

                  {view.type !== 'barh' && (
                    <div className="qe-db-axis-box">
                      <div className="qe-db-axis-head">右 Y 轴</div>
                      <div className="qe-db-field-grid">
                        <input
                          type="text"
                          className="qe-db-input"
                          data-db-local-input=""
                          placeholder="右轴名称"
                          value={view.yRight?.label ?? ''}
                          onChange={(ev) => patchAxis('yRight', { label: ev.currentTarget.value })}
                        />
                        <label className="qe-db-check-row">
                          <input
                            type="checkbox"
                            checked={Boolean(view.yRight?.showZero)}
                            onChange={(ev) => patchAxis('yRight', { showZero: ev.currentTarget.checked })}
                          />
                          <span>从 0 开始</span>
                        </label>
                        <input
                          type="number"
                          className="qe-db-input"
                          data-db-local-input=""
                          placeholder="最小(自动)"
                          value={view.yRight?.min ?? ''}
                          onChange={(ev) =>
                            patchAxis('yRight', {
                              min: ev.currentTarget.value === '' ? null : Number(ev.currentTarget.value),
                            })
                          }
                        />
                        <input
                          type="number"
                          className="qe-db-input"
                          data-db-local-input=""
                          placeholder="最大(自动)"
                          value={view.yRight?.max ?? ''}
                          onChange={(ev) =>
                            patchAxis('yRight', {
                              max: ev.currentTarget.value === '' ? null : Number(ev.currentTarget.value),
                            })
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="qe-db-section">
                  <div className="qe-db-sub-head">
                    <span>参考线与区间色带</span>
                    <button
                      type="button"
                      className="qe-db-link-btn"
                      onClick={() =>
                        patchView({
                          refBands: [
                            ...refBands,
                            { min: 90, max: 120, label: '理想收缩压 90–120', color: '#46c88a', axis: 'left' },
                          ],
                          refLines: [
                            ...refLines,
                            { value: 140, label: '高血压警戒 140', color: '#ea514e', axis: 'left', lineStyle: 'dashed' },
                          ],
                        })
                      }
                    >
                      血压预设
                    </button>
                  </div>

                  <div className="qe-db-sub-head">
                    <span className="qe-db-muted">阈值参考线</span>
                    <button
                      type="button"
                      className="qe-db-link-btn"
                      onClick={() =>
                        patchView({
                          refLines: [
                            ...refLines,
                            { value: 100, label: '参考线', color: '#f0a13a', axis: 'left', lineStyle: 'dashed' },
                          ],
                        })
                      }
                    >
                      <IconPlus size={11} />
                      <span>参考线</span>
                    </button>
                  </div>
                  {refLines.map((rl, idx) => (
                    <div key={idx} className="qe-db-rule-row">
                      <input
                        type="number"
                        className="qe-db-input"
                        data-db-local-input=""
                        value={rl.value}
                        aria-label="参考线数值"
                        onChange={(ev) => {
                          const next: DbRefLine[] = refLines.map((r, i) =>
                            i === idx ? { ...r, value: Number(ev.currentTarget.value) || 0 } : r,
                          );
                          patchView({ refLines: next });
                        }}
                      />
                      <input
                        type="text"
                        className="qe-db-input"
                        data-db-local-input=""
                        value={rl.label ?? ''}
                        placeholder="标签"
                        onChange={(ev) => {
                          const next: DbRefLine[] = refLines.map((r, i) =>
                            i === idx ? { ...r, label: ev.currentTarget.value } : r,
                          );
                          patchView({ refLines: next });
                        }}
                      />
                      <select
                        className="qe-db-select"
                        value={rl.axis ?? 'left'}
                        onChange={(ev) => {
                          const next: DbRefLine[] = refLines.map((r, i) =>
                            i === idx ? { ...r, axis: ev.currentTarget.value === 'right' ? 'right' : 'left' } : r,
                          );
                          patchView({ refLines: next });
                        }}
                      >
                        <option value="left">左</option>
                        <option value="right">右</option>
                      </select>
                      <button
                        type="button"
                        className="qe-db-mini-del"
                        aria-label="删除参考线"
                        onClick={() => {
                          const next = refLines.filter((_, i) => i !== idx);
                          patchView({ refLines: next.length > 0 ? next : undefined });
                        }}
                      >
                        <IconClose size={11} />
                      </button>
                    </div>
                  ))}

                  <div className="qe-db-sub-head">
                    <span className="qe-db-muted">区间色带</span>
                    <button
                      type="button"
                      className="qe-db-link-btn"
                      onClick={() =>
                        patchView({
                          refBands: [
                            ...refBands,
                            { min: 60, max: 100, label: '正常区间', color: '#46c88a', axis: 'left' },
                          ],
                        })
                      }
                    >
                      <IconPlus size={11} />
                      <span>色带</span>
                    </button>
                  </div>
                  {refBands.map((rb, idx) => (
                    <div key={idx} className="qe-db-rule-row">
                      <input
                        type="number"
                        className="qe-db-input"
                        data-db-local-input=""
                        value={rb.min}
                        aria-label="色带下限"
                        onChange={(ev) => {
                          const next: DbRefBand[] = refBands.map((b, i) =>
                            i === idx ? { ...b, min: Number(ev.currentTarget.value) || 0 } : b,
                          );
                          patchView({ refBands: next });
                        }}
                      />
                      <input
                        type="number"
                        className="qe-db-input"
                        data-db-local-input=""
                        value={rb.max}
                        aria-label="色带上限"
                        onChange={(ev) => {
                          const next: DbRefBand[] = refBands.map((b, i) =>
                            i === idx ? { ...b, max: Number(ev.currentTarget.value) || 0 } : b,
                          );
                          patchView({ refBands: next });
                        }}
                      />
                      <input
                        type="text"
                        className="qe-db-input"
                        data-db-local-input=""
                        value={rb.label ?? ''}
                        placeholder="标签"
                        onChange={(ev) => {
                          const next: DbRefBand[] = refBands.map((b, i) =>
                            i === idx ? { ...b, label: ev.currentTarget.value } : b,
                          );
                          patchView({ refBands: next });
                        }}
                      />
                      <button
                        type="button"
                        className="qe-db-mini-del"
                        aria-label="删除色带"
                        onClick={() => {
                          const next = refBands.filter((_, i) => i !== idx);
                          patchView({ refBands: next.length > 0 ? next : undefined });
                        }}
                      >
                        <IconClose size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (renderFloatingPanel) {
    return (
      <>
        {renderFloatingPanel({
          id,
          title: activeTab === 'data' ? '编辑图表数据' : '字段与样式',
          anchor,
          width: activeTab === 'data' ? 620 : 360,
          onClose,
          children: panelBody,
        })}
      </>
    );
  }

  return (
    <div className="qe-db-drawer-inline" data-db-ui="" data-db-inspector="">
      <div className="qe-db-drawer-inline-head">
        <span>{activeTab === 'data' ? '编辑图表数据' : '字段与样式'}</span>
        <button type="button" className="qe-db-mini-del" aria-label="关闭检查器" onClick={onClose}>
          <IconClose size={12} />
        </button>
      </div>
      {panelBody}
    </div>
  );
}
