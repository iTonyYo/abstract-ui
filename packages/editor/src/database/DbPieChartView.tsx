/**
 * Zero-extra-dependency crisp responsive SVG Pie & Donut chart view.
 * - Filters out `null` and non-positive values (shows calm note when negative values are skipped).
 * - Donut center displays Hero total (click to toggle average / total).
 * - Hover pops slice outward with glassmorphic tooltip; clicking legend temporarily hides slices.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  formatDbNumber,
  normalizeNumberCell,
  type CompiledChartData,
  type DbTableViewConfig,
  type ParsedPipeTable,
} from '@qipao/markdown';
import { makeSketchRng } from '../whiteboard-sketch.ts';
import type { DbResolvedPalette } from './db-palettes.ts';

export interface DbPieChartViewProps {
  table: ParsedPipeTable;
  view: DbTableViewConfig;
  compiled: CompiledChartData;
  palette: DbResolvedPalette;
  height: number;
  readOnly: boolean;
  svgRef?: React.RefObject<SVGSVGElement | null>;
  onOpenDataEditor?: () => void;
  onOpenInspector?: () => void;
}

interface PieSlice {
  key: string;
  label: string;
  value: number;
  color: string;
  startAngle: number;
  endAngle: number;
  midAngle: number;
  pct: number;
}

function polarPoint(cx: number, cy: number, r: number, angle: number): [number, number] {
  return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
}

function buildArcPath(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const sweep = endAngle - startAngle;
  if (sweep >= Math.PI * 2 - 1e-4) {
    // Full circle path
    const mid = startAngle + Math.PI;
    const [ox1, oy1] = polarPoint(cx, cy, outerR, startAngle);
    const [ox2, oy2] = polarPoint(cx, cy, outerR, mid);
    if (innerR <= 0.5) {
      return `M ${ox1} ${oy1} A ${outerR} ${outerR} 0 1 1 ${ox2} ${oy2} A ${outerR} ${outerR} 0 1 1 ${ox1} ${oy1} Z`;
    }
    const [ix1, iy1] = polarPoint(cx, cy, innerR, startAngle);
    const [ix2, iy2] = polarPoint(cx, cy, innerR, mid);
    return [
      `M ${ox1} ${oy1}`,
      `A ${outerR} ${outerR} 0 1 1 ${ox2} ${oy2}`,
      `A ${outerR} ${outerR} 0 1 1 ${ox1} ${oy1}`,
      `M ${ix1} ${iy1}`,
      `A ${innerR} ${innerR} 0 1 0 ${ix2} ${iy2}`,
      `A ${innerR} ${innerR} 0 1 0 ${ix1} ${iy1}`,
      'Z',
    ].join(' ');
  }
  const large = sweep > Math.PI ? 1 : 0;
  const [ox1, oy1] = polarPoint(cx, cy, outerR, startAngle);
  const [ox2, oy2] = polarPoint(cx, cy, outerR, endAngle);
  if (innerR <= 0.5) {
    return `M ${cx} ${cy} L ${ox1} ${oy1} A ${outerR} ${outerR} 0 ${large} 1 ${ox2} ${oy2} Z`;
  }
  const [ix1, iy1] = polarPoint(cx, cy, innerR, endAngle);
  const [ix2, iy2] = polarPoint(cx, cy, innerR, startAngle);
  return [
    `M ${ox1} ${oy1}`,
    `A ${outerR} ${outerR} 0 ${large} 1 ${ox2} ${oy2}`,
    `L ${ix1} ${iy1}`,
    `A ${innerR} ${innerR} 0 ${large} 0 ${ix2} ${iy2}`,
    'Z',
  ].join(' ');
}

export function DbPieChartView({
  table,
  view,
  compiled,
  palette,
  height,
  readOnly,
  svgRef,
  onOpenDataEditor,
  onOpenInspector,
}: DbPieChartViewProps) {
  const isDonut = view.type === 'donut';
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [centerMode, setCenterMode] = useState<'sum' | 'avg'>('sum');
  const [tipPos, setTipPos] = useState<{ x: number; y: number } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const primarySeries = useMemo(() => {
    if (view.valueCol !== undefined) {
      const hit = compiled.series.find((s) => s.col === view.valueCol);
      if (hit) return hit;
    }
    return compiled.series.find((s) => !s.hidden) ?? compiled.series[0];
  }, [compiled.series, view.valueCol]);

  const rawItems = useMemo(() => {
    let negFiltered = 0;
    const out: Array<{ key: string; label: string; value: number; color: string }> = [];
    if (view.orientation === 'rows' && compiled.series.length > 0 && view.valueCol === undefined) {
      compiled.series.forEach((s, idx) => {
        if (s.stats.latest === null) return;
        if (s.stats.latest <= 0) {
          if (s.stats.latest < 0) negFiltered += 1;
          return;
        }
        out.push({
          key: `row-${s.col}`,
          label: s.label,
          value: s.stats.latest,
          color: s.color || palette.series[idx % palette.series.length]!,
        });
      });
      return { items: out, negFiltered, unit: compiled.series[0]?.unit ?? '', decimals: compiled.series[0]?.decimals };
    }
    if (primarySeries) {
      for (let i = 0; i < compiled.xLabels.length; i += 1) {
        const v = primarySeries.values[i];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        if (v <= 0) {
          if (v < 0) negFiltered += 1;
          continue;
        }
        out.push({
          key: `cat-${compiled.sourceIndices[i] ?? i}`,
          label: compiled.xLabels[i] || `项 ${i + 1}`,
          value: v,
          color: palette.series[out.length % palette.series.length]!,
        });
      }
      return { items: out, negFiltered, unit: primarySeries.unit, decimals: primarySeries.decimals };
    }
    // Fallback if explicit valueCol wasn't compiled in series array
    if (view.valueCol !== undefined && view.valueCol < table.headers.length) {
      const xCol = view.xCol ?? 0;
      for (const ri of compiled.filteredRowIndices) {
        const v = normalizeNumberCell(table.rows[ri]?.[view.valueCol] ?? '');
        if (v === null) continue;
        if (v <= 0) {
          if (v < 0) negFiltered += 1;
          continue;
        }
        out.push({
          key: `raw-${ri}`,
          label: table.rows[ri]?.[xCol] || `项 ${ri + 1}`,
          value: v,
          color: palette.series[out.length % palette.series.length]!,
        });
      }
    }
    return { items: out, negFiltered, unit: '', decimals: undefined };
  }, [compiled, palette.series, primarySeries, table.headers.length, table.rows, view.orientation, view.valueCol, view.xCol]);

  const visibleItems = useMemo(
    () => rawItems.items.filter((it) => !hiddenKeys.has(it.key)),
    [hiddenKeys, rawItems.items],
  );

  const total = useMemo(
    () => visibleItems.reduce((sum, it) => sum + it.value, 0),
    [visibleItems],
  );

  const slices = useMemo<PieSlice[]>(() => {
    if (total <= 0) return [];
    let angle = -Math.PI / 2;
    return visibleItems.map((it) => {
      const sweep = (it.value / total) * Math.PI * 2;
      const startAngle = angle;
      const endAngle = angle + sweep;
      angle = endAngle;
      return {
        ...it,
        startAngle,
        endAngle,
        midAngle: startAngle + sweep / 2,
        pct: (it.value / total) * 100,
      };
    });
  }, [total, visibleItems]);

  const toggleKey = useCallback(
    (key: string) => {
      setHiddenKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else if (rawItems.items.length - next.size > 1) next.add(key);
        return next;
      });
      setHoverIdx(null);
    },
    [rawItems.items.length],
  );

  if (rawItems.items.length === 0) {
    return (
      <div className="qe-db-empty-stage" style={{ minHeight: `${height}px` }}>
        <div className="qe-db-empty-title">暂无有效正数值数据，空行已自动跳过</div>
        {rawItems.negFiltered > 0 && (
          <div className="qe-db-empty-sub">已过滤 {rawItems.negFiltered} 条非正数记录</div>
        )}
        {!readOnly && (
          <div className="qe-db-empty-actions">
            {onOpenDataEditor && (
              <button type="button" className="qe-db-action-btn" onClick={onOpenDataEditor}>
                填入数据
              </button>
            )}
            {onOpenInspector && (
              <button type="button" className="qe-db-action-btn" onClick={onOpenInspector}>
                配置字段
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  const svgSize = Math.max(180, Math.min(340, height - 24));
  const cx = svgSize / 2;
  const cy = svgSize / 2;
  const outerR = svgSize * 0.41;
  const innerR = isDonut ? outerR * 0.62 : 0;
  const hovered = hoverIdx !== null ? slices[hoverIdx] ?? null : null;
  const centerValue =
    centerMode === 'sum' ? total : visibleItems.length > 0 ? total / visibleItems.length : 0;

  return (
    <div
      className={`qe-db-pie-root${view.legendPos === 'right' ? ' is-legend-right' : ''}`}
      data-db-interactive=""
      style={{ minHeight: `${height}px` }}
    >
      {(view.title || view.subtitle) && (
        <div className="qe-db-chart-head">
          {view.title && <div className="qe-db-chart-title">{view.title}</div>}
          {view.subtitle && <div className="qe-db-chart-subtitle">{view.subtitle}</div>}
        </div>
      )}

      <div className="qe-db-pie-layout">
        <div
          ref={stageRef}
          className="qe-db-pie-stage"
          onPointerLeave={() => {
            setHoverIdx(null);
            setTipPos(null);
          }}
        >
          <svg
            ref={svgRef}
            width={svgSize}
            height={svgSize}
            viewBox={`0 0 ${svgSize} ${svgSize}`}
            role="img"
            aria-label={view.title || (isDonut ? '环形图' : '饼图')}
            style={{ fontFamily: palette.fontFamily }}
          >
            {slices.map((s, idx) => {
              const isHover = hoverIdx === idx;
              const offset = isHover ? 7 : 0;
              const dx = Math.cos(s.midAngle) * offset;
              const dy = Math.sin(s.midAngle) * offset;
              const sweep = s.endAngle - s.startAngle;
              const gap = slices.length > 1 && !palette.isSketch ? Math.min(0.018, sweep * 0.25) : 0;
              const pathD = buildArcPath(cx, cy, outerR, innerR, s.startAngle + gap / 2, s.endAngle - gap / 2);
              const sketchSeed = palette.isSketch ? makeSketchRng(idx * 997 + 13) : null;
              const wobble = sketchSeed ? (sketchSeed() - 0.5) * 0.6 : 0;
              return (
                <path
                  key={s.key}
                  d={pathD}
                  fill={s.color}
                  fillOpacity={hoverIdx !== null && !isHover ? 0.52 : 0.92}
                  stroke={palette.isSketch ? palette.ink : 'none'}
                  strokeWidth={palette.isSketch ? 1.5 : 0}
                  strokeLinejoin="round"
                  transform={`translate(${dx.toFixed(2)}, ${dy.toFixed(2)}) rotate(${wobble.toFixed(2)} ${cx} ${cy})`}
                  style={{
                    transition: 'transform 160ms cubic-bezier(0.22,1,0.36,1), fill-opacity 140ms ease',
                    cursor: 'pointer',
                  }}
                  onPointerEnter={(ev) => {
                    setHoverIdx(idx);
                    const sr = stageRef.current?.getBoundingClientRect();
                    if (sr) setTipPos({ x: ev.clientX - sr.left, y: ev.clientY - sr.top });
                  }}
                  onPointerMove={(ev) => {
                    const sr = stageRef.current?.getBoundingClientRect();
                    if (sr) setTipPos({ x: ev.clientX - sr.left, y: ev.clientY - sr.top });
                  }}
                />
              );
            })}

            {isDonut && (
              <g
                className="qe-pie-center-btn"
                role="button"
                tabIndex={0}
                aria-label={centerMode === 'sum' ? '当前显示合计，切换为均值' : '当前显示均值，切换为合计'}
                style={{ cursor: 'pointer' }}
                onClick={() => setCenterMode((m) => (m === 'sum' ? 'avg' : 'sum'))}
                onKeyDown={(ev) => {
                  if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    setCenterMode((m) => (m === 'sum' ? 'avg' : 'sum'));
                  }
                }}
              >
                <text
                  x={cx}
                  y={cy - 6}
                  textAnchor="middle"
                  fill={palette.ink}
                  fontSize="22"
                  fontWeight="700"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatDbNumber(centerValue, { decimals: rawItems.decimals })}
                </text>
                <text
                  x={cx}
                  y={cy + 14}
                  textAnchor="middle"
                  fill={palette.muted}
                  fontSize="11.5"
                  fontWeight="500"
                >
                  {centerMode === 'sum' ? '合计' : '均值'}
                  {rawItems.unit ? ` (${rawItems.unit})` : ''}
                </text>
              </g>
            )}
          </svg>

          {hovered && tipPos && (
            <div
              className="qe-db-tooltip"
              style={{
                left: `${
                  tipPos.x + 12 + 240 > svgSize - 8
                    ? Math.max(8, tipPos.x - 12 - 240)
                    : Math.max(8, tipPos.x + 12)
                }px`,
                top: `${Math.max(8, tipPos.y - 36)}px`,
              }}
            >
              <div className="qe-db-tip-row">
                <span className="qe-db-tip-swatch" style={{ background: hovered.color }} />
                <span className="qe-db-tip-label">{hovered.label}</span>
              </div>
              <div className="qe-db-tip-val">
                {formatDbNumber(hovered.value, { unit: rawItems.unit, decimals: rawItems.decimals })}
                <span className="qe-db-tip-pct">{hovered.pct.toFixed(1)}%</span>
              </div>
            </div>
          )}
        </div>

        {view.legendPos !== 'none' && (
          <div className="qe-db-pie-legend" role="group" aria-label="图例">
            {rawItems.items.map((it) => {
              const hidden = hiddenKeys.has(it.key);
              const slice = slices.find((s) => s.key === it.key);
              return (
                <button
                  key={it.key}
                  type="button"
                  aria-pressed={!hidden}
                  className={`qe-db-legend-item${hidden ? ' is-hidden' : ''}`}
                  onClick={() => toggleKey(it.key)}
                >
                  <span className="qe-db-legend-swatch" style={{ background: it.color }} />
                  <span className="qe-db-legend-label">{it.label}</span>
                  <span className="qe-db-legend-meta">
                    {hidden
                      ? '—'
                      : `${formatDbNumber(it.value, { unit: rawItems.unit, decimals: rawItems.decimals })} · ${(slice?.pct ?? 0).toFixed(1)}%`}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {(rawItems.negFiltered > 0 || compiled.omittedEmptyCount > 0) && (
        <div className="qe-db-footnote">
          {compiled.omittedEmptyCount > 0 && `已自动跳过 ${compiled.omittedEmptyCount} 条空记录`}
          {compiled.omittedEmptyCount > 0 && rawItems.negFiltered > 0 && ' · '}
          {rawItems.negFiltered > 0 && `已过滤 ${rawItems.negFiltered} 条非正数`}
        </div>
      )}
    </div>
  );
}
