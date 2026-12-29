/**
 * Minimalist Apple-style KPI cards view with latest non-null value, delta Δ badge,
 * null-safe SVG sparkline, and min / avg / max / count summary footer.
 */

import { formatDbNumber, type CompiledChartData, type DbTableViewConfig } from '@qipao/markdown';
import type { DbResolvedPalette } from './db-palettes.ts';

export interface DbKpiViewProps {
  view: DbTableViewConfig;
  compiled: CompiledChartData;
  palette: DbResolvedPalette;
  readOnly: boolean;
  onOpenDataEditor?: () => void;
  onOpenInspector?: () => void;
}

function KpiSparkline({
  values,
  color,
  breakGaps,
}: {
  values: ReadonlyArray<number | null>;
  color: string;
  breakGaps: boolean;
}) {
  const validPts = values
    .map((v, i) => (v !== null && Number.isFinite(v) ? { v, i } : null))
    .filter((p): p is { v: number; i: number } => p !== null);
  if (validPts.length === 0) return null;

  const w = 132;
  const h = 36;
  const padX = 4;
  const padY = 4;
  let min = Infinity;
  let max = -Infinity;
  for (const p of validPts) {
    if (p.v < min) min = p.v;
    if (p.v > max) max = p.v;
  }
  const span = max - min || 1;
  const xStep = values.length > 1 ? (w - padX * 2) / (values.length - 1) : 0;
  const toX = (idx: number) => (values.length > 1 ? padX + idx * xStep : w / 2);
  const toY = (val: number) => h - padY - ((val - min) / span) * (h - padY * 2);

  let d = '';
  let drawing = false;
  if (breakGaps) {
    for (let i = 0; i < values.length; i += 1) {
      const v = values[i];
      if (v === null || v === undefined || !Number.isFinite(v)) {
        drawing = false;
        continue;
      }
      const px = toX(i).toFixed(1);
      const py = toY(v).toFixed(1);
      d += drawing ? ` L ${px} ${py}` : `M ${px} ${py}`;
      drawing = true;
    }
  } else {
    validPts.forEach((pt, idx) => {
      const px = toX(pt.i).toFixed(1);
      const py = toY(pt.v).toFixed(1);
      d += idx === 0 ? `M ${px} ${py}` : ` L ${px} ${py}`;
    });
  }

  const last = validPts[validPts.length - 1]!;
  return (
    <svg className="qe-db-kpi-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      {validPts.length > 1 && (
        <path
          d={d}
          fill="none"
          stroke={color}
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {breakGaps &&
        values.map((v, i) => {
          if (v === null || v === undefined || !Number.isFinite(v)) return null;
          const prevOk = i > 0 && values[i - 1] !== null && values[i - 1] !== undefined;
          const nextOk = i < values.length - 1 && values[i + 1] !== null && values[i + 1] !== undefined;
          if (prevOk || nextOk) return null;
          return <circle key={i} cx={toX(i)} cy={toY(v)} r={2.8} fill={color} />;
        })}
      <circle cx={toX(last.i)} cy={toY(last.v)} r={3} fill={color} />
    </svg>
  );
}

export function DbKpiView({
  view,
  compiled,
  palette,
  readOnly,
  onOpenDataEditor,
  onOpenInspector,
}: DbKpiViewProps) {
  const activeSeries = compiled.series.filter((s) => !s.hidden && s.stats.count > 0);

  if (activeSeries.length === 0) {
    return (
      <div className="qe-db-empty-stage">
        <div className="qe-db-empty-title">暂无有效数值数据，空行已自动跳过</div>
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

  return (
    <div className="qe-db-kpi-root" data-db-interactive="">
      {(view.title || view.subtitle) && (
        <div className="qe-db-chart-head">
          {view.title && <div className="qe-db-chart-title">{view.title}</div>}
          {view.subtitle && <div className="qe-db-chart-subtitle">{view.subtitle}</div>}
        </div>
      )}

      <div className="qe-db-kpi-grid">
        {activeSeries.map((s, idx) => {
          const color = s.color || palette.series[idx % palette.series.length]!;
          const delta = s.stats.delta;
          const deltaSign = delta !== null && delta > 0 ? '+' : '';
          const deltaClass =
            delta === null
              ? 'is-flat'
              : delta > 0
                ? 'is-up'
                : delta < 0
                  ? 'is-down'
                  : 'is-flat';
          return (
            <div
              key={`${s.col}-${s.label}`}
              className="qe-db-kpi-card"
            >
              <div className="qe-db-kpi-head">
                <span className="qe-db-kpi-label-wrap">
                  <span
                    className="qe-db-kpi-dot"
                    style={{ background: color }}
                    aria-hidden="true"
                  />
                  <span className="qe-db-kpi-label">{s.label}</span>
                </span>
                {s.unit && <span className="qe-db-kpi-unit">{s.unit}</span>}
              </div>

              <div className="qe-db-kpi-main">
                <div className="qe-db-kpi-value">
                  {formatDbNumber(s.stats.latest, { decimals: s.decimals })}
                </div>
                {delta !== null && (
                  <span className={`qe-db-kpi-delta ${deltaClass}`}>
                    {deltaSign}
                    {formatDbNumber(delta, { decimals: s.decimals })}
                  </span>
                )}
              </div>

              <KpiSparkline
                values={s.values}
                color={color}
                breakGaps={compiled.emptyPolicy === 'break'}
              />

              <div className="qe-db-kpi-stats">
                <span>低 {formatDbNumber(s.stats.min, { decimals: s.decimals })}</span>
                <span>均 {formatDbNumber(s.stats.avg, { decimals: s.decimals })}</span>
                <span>高 {formatDbNumber(s.stats.max, { decimals: s.decimals })}</span>
                <span>{s.stats.count} 条</span>
              </div>
            </div>
          );
        })}
      </div>

      {compiled.omittedEmptyCount > 0 && (
        <div className="qe-db-footnote">已自动跳过 {compiled.omittedEmptyCount} 条空记录</div>
      )}
    </div>
  );
}
