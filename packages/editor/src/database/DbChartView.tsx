/**
 * High-performance `uplot@1.6.32` Canvas 2D chart engine covering:
 * - `line` (spline/linear, lineStyle solid/dashed/dotted, dual Y-axes, trend overlays)
 * - `area` (gradient fill or stacked bands)
 * - `bar` (grouped side-by-side & stacked rounded-cap vertical bars)
 * - `barh` (rotated horizontal grouped/stacked bars)
 * - `scatter` (unsorted `(x, y)` points + optional bubble sizeCol + 2D nearest-neighbor hit)
 *
 * Zero CLS: container reserves exact pixel `height` before dynamic `import('uplot')` and while
 * offscreen under `IntersectionObserver` (`rootMargin: '260px 0px'`).
 * Zero flicker: updates use `plot.setData(alignedData, !isZoomed)` whenever chart signature matches.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type uPlot from 'uplot';
import {
  formatDbNumber,
  formatUnixDateLabel,
  normalizeNumberCell,
  type CompiledChartData,
  type DbTableViewConfig,
  type ParsedPipeTable,
} from '@qipao/markdown';
import { colorWithAlpha, type DbResolvedPalette } from './db-palettes.ts';
import {
  makeHorizontalBarsPlugin,
  makeLineDecorationsPlugin,
  makeRefBandsPlugin,
  makeRefLinesPlugin,
  makeScatterPlugin,
  makeTrendOverlayPlugin,
  makeVerticalBarsPlugin,
  type DbPlotRuntimeContext,
  type DbRuntimeSeries,
} from './db-uplot-plugins.ts';

export interface DbChartViewProps {
  table: ParsedPipeTable;
  view: DbTableViewConfig;
  compiled: CompiledChartData;
  palette: DbResolvedPalette;
  height: number;
  readOnly: boolean;
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
  onOpenDataEditor?: () => void;
  onOpenInspector?: () => void;
}

interface TooltipState {
  idx: number;
  left: number;
  top: number;
  xLabel: string;
  rows: Array<{
    label: string;
    color: string;
    valueText: string;
    deltaText: string | null;
    pctText: string | null;
  }>;
  totalText: string | null;
  plotW?: number;
}

function niceBounds(rawMin: number, rawMax: number, showZero: boolean): [number, number] {
  let lo = Number.isFinite(rawMin) ? rawMin : 0;
  let hi = Number.isFinite(rawMax) ? rawMax : 10;
  if (showZero) {
    if (lo > 0) lo = 0;
    if (hi < 0) hi = 0;
  }
  if (lo === hi) {
    const pad = lo === 0 ? 5 : Math.abs(lo) * 0.15;
    const outLo = lo - pad;
    const outHi = hi + pad;
    return [Number.isFinite(outLo) ? outLo : lo, Number.isFinite(outHi) ? outHi : hi];
  }
  const span = hi - lo;
  if (!Number.isFinite(span)) return [lo, hi];
  const pad = showZero ? span * 0.1 : span * 0.12;
  const outLo = showZero && lo === 0 ? 0 : lo - pad;
  const outHi = showZero && hi === 0 ? 0 : hi + pad;
  return [Number.isFinite(outLo) ? outLo : lo, Number.isFinite(outHi) ? outHi : hi];
}

function collectSeriesMinMax(
  seriesList: ReadonlyArray<DbRuntimeSeries>,
  scaleKey: 'y' | 'y2',
  stacked: boolean,
): [number, number] | null {
  const active = seriesList.filter((s) => !s.hidden && s.scaleKey === scaleKey);
  if (active.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  const len = active[0]!.values.length;
  if (stacked && active.length > 1) {
    for (let i = 0; i < len; i += 1) {
      let pos = 0;
      let neg = 0;
      let has = false;
      for (const s of active) {
        const v = s.values[i];
        if (v !== null && v !== undefined && Number.isFinite(v)) {
          has = true;
          if (v >= 0) pos += v;
          else neg += v;
        }
      }
      if (has) {
        if (pos > max) max = pos;
        if (neg < min) min = neg;
        if (pos < min && neg === 0) min = pos;
      }
    }
  } else {
    for (const s of active) {
      for (const v of s.values) {
        if (v !== null && v !== undefined && Number.isFinite(v)) {
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
    }
  }
  return Number.isFinite(min) && Number.isFinite(max) ? [min, max] : null;
}

function buildLineDash(style: 'solid' | 'dashed' | 'dotted', dpr: number): number[] | undefined {
  if (style === 'dashed') return [6 * dpr, 4 * dpr];
  if (style === 'dotted') return [2 * dpr, 3 * dpr];
  return undefined;
}

export function DbChartView({
  table,
  view,
  compiled,
  palette,
  height,
  readOnly,
  canvasRef,
  onOpenDataEditor,
  onOpenInspector,
}: DbChartViewProps) {
  const chartType = view.type as 'line' | 'area' | 'bar' | 'barh' | 'scatter';
  const hostRef = useRef<HTMLDivElement | null>(null);
  const plotHostRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<uPlot | null>(null);
  const plotSigRef = useRef<string>('');
  const isZoomedRef = useRef(false);
  const runtimeRef = useRef<DbPlotRuntimeContext | null>(null);
  const pointerOverRef = useRef(false);
  const lastSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const latestWidthRef = useRef(0);

  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === 'undefined',
  );
  const [uplotCtor, setUplotCtor] = useState<typeof uPlot | null>(null);
  const [hiddenLabels, setHiddenLabels] = useState<Set<string>>(() => new Set());
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const runtimeSeries = useMemo<DbRuntimeSeries[]>(() => {
    return compiled.series.map((s, idx) => {
      const color = s.color || palette.series[idx % palette.series.length]!;
      const hidden = s.hidden || hiddenLabels.has(`${s.col}:${s.label}`);
      return {
        label: s.label,
        unit: s.unit,
        decimals: s.decimals,
        color,
        axis: chartType === 'barh' ? 'left' : s.axis,
        scaleKey: chartType !== 'barh' && s.axis === 'right' ? 'y2' : 'y',
        lineStyle: s.lineStyle,
        lineWidth: s.lineWidth ?? palette.defaultLineWidth,
        fillAlpha: s.fillAlpha ?? palette.defaultAreaAlpha,
        hidden,
        showPoints: Boolean(s.showPoints ?? (compiled.xValues.length <= 24 && (chartType === 'line' || chartType === 'area'))),
        showValueLabels: Boolean(s.showValueLabels),
        values: s.values,
        deltas: s.deltas,
        trendValues: s.trendValues,
      };
    });
  }, [chartType, compiled.series, compiled.xValues.length, hiddenLabels, palette]);

  // Scatter X values come from numeric xCol; size values come from optional sizeCol.
  const scatterData = useMemo(() => {
    if (chartType !== 'scatter') return null;
    const xCol = Math.max(0, Math.min(table.headers.length - 1, view.xCol ?? 0));
    const xs = compiled.sourceIndices.map((ri) => normalizeNumberCell(table.rows[ri]?.[xCol] ?? ''));
    const sizeCol = view.sizeCol;
    const sizes =
      sizeCol !== undefined && sizeCol < table.headers.length
        ? compiled.sourceIndices.map((ri) => normalizeNumberCell(table.rows[ri]?.[sizeCol] ?? ''))
        : undefined;
    let minSz = Infinity;
    let maxSz = -Infinity;
    if (sizes) {
      for (const sv of sizes) {
        if (sv !== null && Number.isFinite(sv)) {
          if (sv < minSz) minSz = sv;
          if (sv > maxSz) maxSz = sv;
        }
      }
    }
    return {
      xValues: xs,
      sizeValues: sizes,
      minSize: Number.isFinite(minSz) ? minSz : 0,
      maxSize: Number.isFinite(maxSz) ? maxSz : 0,
    };
  }, [chartType, compiled.sourceIndices, table.headers.length, table.rows, view.sizeCol, view.xCol]);

  const hasValidData = useMemo(() => {
    if (compiled.xValues.length === 0) return false;
    return runtimeSeries.some((s) =>
      s.values.some((v) => v !== null && v !== undefined && Number.isFinite(v)),
    );
  }, [compiled.xValues.length, runtimeSeries]);

  // Observe viewport entry lazily (`rootMargin: '260px 0px'`).
  useEffect(() => {
    if (inView) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          obs.disconnect();
        }
      },
      { rootMargin: '260px 0px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [inView]);

  // Dynamically load `uplot@1.6.32` once entering viewport.
  useEffect(() => {
    if (!inView || uplotCtor || !hasValidData) return;
    let cancelled = false;
    void import('uplot')
      .then((mod) => {
        if (!cancelled) {
          const Ctor = (mod.default ?? mod) as typeof uPlot;
          setUplotCtor(() => Ctor);
        }
      })
      .catch(() => {
        // Ignore dynamic load errors in stripped test environments
      });
    return () => {
      cancelled = true;
    };
  }, [hasValidData, inView, uplotCtor]);

  const isStacked =
    Boolean(view.stacked) && (chartType === 'area' || chartType === 'bar' || chartType === 'barh');

  const alignedData = useMemo<uPlot.AlignedData>(() => {
    const xArr =
      chartType === 'scatter' && scatterData
        ? scatterData.xValues.map((v, i) => (v !== null && Number.isFinite(v) ? v : i))
        : compiled.xValues;
    if (chartType === 'area' && isStacked) {
      const running = Array.from<number>({ length: xArr.length }).fill(0);
      const cols = runtimeSeries.map((s) =>
        s.values.map((v, i) => {
          if (s.hidden) return null;
          if (v !== null && v !== undefined && Number.isFinite(v)) {
            running[i] = running[i]! + Math.max(0, v);
            return running[i]!;
          }
          return running[i]!;
        }),
      );
      return [xArr, ...cols];
    }
    return [
      xArr,
      ...runtimeSeries.map((s) =>
        s.values.map((v) => (v !== null && v !== undefined && Number.isFinite(v) ? v : null)),
      ),
    ];
  }, [chartType, compiled.xValues, isStacked, runtimeSeries, scatterData]);

  const latestAlignedDataRef = useRef<uPlot.AlignedData>(alignedData);
  useLayoutEffect(() => {
    latestAlignedDataRef.current = alignedData;
  });

  const signature = useMemo(() => {
    const curveMode = view.curve ?? palette.defaultCurve;
    const hasRightAxis =
      chartType !== 'barh' && runtimeSeries.some((s) => !s.hidden && s.scaleKey === 'y2');
    return [
      chartType,
      isStacked ? 'stk' : 'grp',
      hasRightAxis ? 'r1' : 'r0',
      compiled.xScale,
      compiled.hasTime ? 't' : 'd',
      compiled.emptyPolicy,
      curveMode,
      palette.paletteId,
      palette.isDark ? 'D' : 'L',
      palette.isSketch ? 'S' : 'N',
      view.yLeft?.label ?? '',
      view.yLeft?.showZero ? 'z1' : 'z0',
      view.yLeft?.showGrid === false ? 'g0' : 'g1',
      view.yLeft?.min ?? 'a',
      view.yLeft?.max ?? 'a',
      view.yRight?.label ?? '',
      view.yRight?.showZero ? 'z1' : 'z0',
      view.yRight?.min ?? 'a',
      view.yRight?.max ?? 'a',
      runtimeSeries
        .map(
          (s) =>
            `${s.label}:${s.color}:${s.scaleKey}:${s.lineStyle}:${s.lineWidth}:${s.fillAlpha}:${s.showPoints ? 1 : 0}:${s.showValueLabels ? 1 : 0}:${isStacked ? (s.hidden ? 0 : 1) : 'x'}`,
        )
        .join('|'),
      (view.refLines ?? []).map((r) => `${r.value}:${r.label ?? ''}:${r.color ?? ''}:${r.axis ?? 'l'}`).join(','),
      (view.refBands ?? []).map((b) => `${b.min}-${b.max}:${b.label ?? ''}:${b.color ?? ''}:${b.axis ?? 'l'}`).join(','),
    ].join('::');
  }, [chartType, compiled.emptyPolicy, compiled.hasTime, compiled.xScale, isStacked, palette, runtimeSeries, view]);

  const buildTooltipForIdx = useCallback(
    (u: uPlot, idx: number | null): TooltipState | null => {
      if (idx === null || idx < 0 || idx >= compiled.xValues.length) return null;
      const left = u.cursor.left ?? -1;
      const top = u.cursor.top ?? 0;
      if (left < 0) return null;

      let stackTotal = 0;
      let hasStack = false;
      if (isStacked) {
        for (const s of runtimeSeries) {
          if (s.hidden) continue;
          const v = s.values[idx];
          if (v !== null && v !== undefined && Number.isFinite(v)) {
            stackTotal += Math.max(0, v);
            hasStack = true;
          }
        }
      }
      const rows = runtimeSeries
        .filter((s) => !s.hidden)
        .map((s) => {
          const v = s.values[idx];
          const delta = s.deltas[idx];
          const deltaSign = delta !== null && delta !== undefined && delta > 0 ? '+' : '';
          const deltaText =
            delta !== null && delta !== undefined && Number.isFinite(delta)
              ? `Δ ${deltaSign}${formatDbNumber(delta, { decimals: s.decimals })}`
              : null;
          const pctText =
            isStacked && hasStack && stackTotal > 0 && v !== null && v !== undefined && v > 0
              ? `${Math.round((v / stackTotal) * 100)}%`
              : null;
          return {
            label: s.label,
            color: s.color,
            valueText: formatDbNumber(v, { unit: s.unit, decimals: s.decimals }),
            deltaText,
            pctText,
          };
        });
      const xLabel =
        compiled.xScale === 'time'
          ? formatUnixDateLabel(compiled.xValues[idx]!, compiled.hasTime, false)
          : compiled.xLabels[idx] || '';
      return {
        idx,
        left,
        top,
        plotW: u.width || latestWidthRef.current || 0,
        xLabel,
        rows,
        totalText:
          isStacked && hasStack && rows.length > 1
            ? formatDbNumber(stackTotal, { unit: runtimeSeries[0]?.unit })
            : null,
      };
    },
    [compiled.hasTime, compiled.xLabels, compiled.xScale, compiled.xValues, isStacked, runtimeSeries],
  );
  const latestBuildTooltipRef = useRef(buildTooltipForIdx);
  useLayoutEffect(() => {
    latestBuildTooltipRef.current = buildTooltipForIdx;
  }, [buildTooltipForIdx]);

  // Sync runtime context and mount / in-place update uPlot.
  useEffect(() => {
    if (!uplotCtor || !inView || !hasValidData) {
      if (plotRef.current) {
        plotRef.current.destroy();
        plotRef.current = null;
        plotSigRef.current = '';
        if (canvasRef) canvasRef.current = null;
      }
      return;
    }
    const target = plotHostRef.current;
    if (!target) return;

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    runtimeRef.current = {
      viewType: chartType,
      stacked: isStacked,
      emptyPolicy: compiled.emptyPolicy,
      palette,
      xLabels: compiled.xLabels,
      series: runtimeSeries,
      refLines: view.refLines ?? [],
      refBands: view.refBands ?? [],
      sizeValues: scatterData?.sizeValues,
      scatterXValues: scatterData?.xValues,
      scatterMinSize: scatterData?.minSize,
      scatterMaxSize: scatterData?.maxSize,
      hoveredIdx: null,
      dpr,
    };

    const existing = plotRef.current;
    if (existing && plotSigRef.current === signature) {
      latestAlignedDataRef.current = alignedData;
      latestBuildTooltipRef.current = buildTooltipForIdx;
      if (lastSizeRef.current.h !== height && lastSizeRef.current.w > 0) {
        existing.setSize({ width: lastSizeRef.current.w, height });
        lastSizeRef.current.h = height;
      }
      // Sync series visibility (legend toggles & inspector `hidden` flags) in place with zero flicker.
      runtimeSeries.forEach((s, idx) => {
        const si = idx + 1;
        if (existing.series[si] && Boolean(existing.series[si].show) !== !s.hidden) {
          existing.setSeries(si, { show: !s.hidden }, false);
        }
      });
      // `setData(..., true)` already triggers full scale recalculation & repaint; avoid chaining
      // `redraw()` with no args which calls `_setScale(min, max)` on already-padded bounds.
      existing.setData(alignedData, !isZoomedRef.current);
      if (isZoomedRef.current) existing.redraw(false);
      return;
    }

    if (existing) {
      existing.destroy();
      plotRef.current = null;
    }
    target.textContent = '';

    const rect = target.getBoundingClientRect();
    const width = Math.max(240, Math.round(rect.width || target.clientWidth || 640));
    lastSizeRef.current = { w: width, h: height };
    latestWidthRef.current = width;
    isZoomedRef.current = false;

    const hasRightAxis =
      chartType !== 'barh' && runtimeSeries.some((s) => !s.hidden && s.scaleKey === 'y2');
    const curveMode = view.curve ?? palette.defaultCurve;
    const lineBuilder =
      curveMode === 'spline' && uplotCtor.paths.spline
        ? uplotCtor.paths.spline()
        : uplotCtor.paths.linear
          ? uplotCtor.paths.linear()
          : undefined;
    const noopBuilder: uPlot.Series.PathBuilder = () => null;
    const isCustomShape = chartType === 'bar' || chartType === 'barh' || chartType === 'scatter';

    const makeYRangeFn =
      (scaleKey: 'y' | 'y2'): uPlot.Range.Function =>
      (_u, dMin, dMax) => {
        const axisCfg = scaleKey === 'y2' ? view.yRight : view.yLeft;
        const defaultShowZero = chartType === 'bar' || chartType === 'barh';
        const showZero = axisCfg?.showZero ?? defaultShowZero;
        const mm = collectSeriesMinMax(runtimeRef.current?.series ?? [], scaleKey, isStacked);
        let lo = mm ? mm[0] : (dMin ?? 0);
        let hi = mm ? mm[1] : (dMax ?? 10);
        // Include reference lines/bands in auto range so thresholds stay visible!
        for (const rl of runtimeRef.current?.refLines ?? []) {
          const targetKey = rl.axis === 'right' ? 'y2' : 'y';
          if (targetKey === scaleKey && Number.isFinite(rl.value)) {
            if (rl.value < lo) lo = rl.value;
            if (rl.value > hi) hi = rl.value;
          }
        }
        for (const rb of runtimeRef.current?.refBands ?? []) {
          const targetKey = rb.axis === 'right' ? 'y2' : 'y';
          if (targetKey === scaleKey && Number.isFinite(rb.min) && Number.isFinite(rb.max)) {
            if (Math.min(rb.min, rb.max) < lo) lo = Math.min(rb.min, rb.max);
            if (Math.max(rb.min, rb.max) > hi) hi = Math.max(rb.min, rb.max);
          }
        }
        const [autoLo, autoHi] = niceBounds(lo, hi, showZero);
        const finalLo =
          axisCfg?.min !== null && axisCfg?.min !== undefined && Number.isFinite(axisCfg.min)
            ? axisCfg.min
            : autoLo;
        const finalHi =
          axisCfg?.max !== null && axisCfg?.max !== undefined && Number.isFinite(axisCfg.max)
            ? axisCfg.max
            : autoHi;
        return finalHi > finalLo ? [finalLo, finalHi] : [finalLo, finalLo + 1];
      };

    const bands: uPlot.Band[] = [];
    if (chartType === 'area' && isStacked) {
      const visibleIdxs = runtimeSeries
        .map((s, idx) => (!s.hidden ? idx : -1))
        .filter((i) => i >= 0);
      for (let k = 1; k < visibleIdxs.length; k += 1) {
        const up = visibleIdxs[k]!;
        const lo = visibleIdxs[k - 1]!;
        bands.push({
          series: [up + 1, lo + 1],
          fill: colorWithAlpha(runtimeSeries[up]!.color, Math.max(0.18, runtimeSeries[up]!.fillAlpha)),
          dir: -1,
        });
      }
    }

    const uSeries: uPlot.Series[] = [
      {},
      ...runtimeSeries.map((s, idx): uPlot.Series => {
        const isFirstStacked =
          chartType === 'area' && isStacked && runtimeSeries.findIndex((x) => !x.hidden) === idx;
        return {
          label: s.label,
          scale: s.scaleKey,
          show: !s.hidden,
          spanGaps: compiled.emptyPolicy !== 'break',
          stroke: isCustomShape ? 'transparent' : s.color,
          width: isCustomShape ? 0 : s.lineWidth,
          dash: isCustomShape ? undefined : buildLineDash(s.lineStyle, dpr),
          paths: isCustomShape ? noopBuilder : lineBuilder,
          points: {
            show: !isCustomShape && s.showPoints,
            size: 8.5,
            width: 2,
            fill: s.color,
            stroke: palette.surface,
          },
          ...(chartType === 'area' && !isStacked
            ? {
                fill: (u: uPlot) => {
                  const { top, height: bh } = u.bbox;
                  if (!Number.isFinite(top) || !Number.isFinite(bh) || bh <= 0) {
                    return colorWithAlpha(s.color, s.fillAlpha);
                  }
                  const g = u.ctx.createLinearGradient(0, top, 0, top + bh);
                  g.addColorStop(0, colorWithAlpha(s.color, s.fillAlpha));
                  g.addColorStop(1, colorWithAlpha(s.color, 0));
                  return g;
                },
              }
            : isFirstStacked
              ? { fill: colorWithAlpha(s.color, Math.max(0.18, s.fillAlpha)) }
              : {}),
        };
      }),
    ];

    const isBarLike = chartType === 'bar' || chartType === 'barh';
    const xAxis: uPlot.Axis =
      chartType === 'barh'
        ? {
            side: 3,
            stroke: palette.muted,
            font: `11px ${palette.fontFamily}`,
            size: 76,
            gap: 8,
            grid: { show: false },
            ticks: { show: false },
            splits: (u) => Array.from(u.data[0] ?? []),
            values: (_u, splits) => splits.map((idx) => runtimeRef.current?.xLabels[Math.round(idx)] ?? ''),
          }
        : {
            stroke: palette.muted,
            font: `11px ${palette.fontFamily}`,
            size: 28,
            gap: 6,
            grid: { show: false },
            ticks: { show: false },
            ...(compiled.xScale === 'category' && chartType !== 'scatter'
              ? {
                  splits: (_u, _axisIdx, min, max) => {
                    const out: number[] = [];
                    const n = runtimeRef.current?.xLabels.length ?? 0;
                    const maxTicks = Math.max(2, Math.floor((latestWidthRef.current || width) / 74));
                    const step = Math.max(1, Math.ceil(n / maxTicks));
                    for (let i = 0; i < n; i += step) {
                      if (i >= min - 0.5 && i <= max + 0.5) out.push(i);
                    }
                    return out;
                  },
                  values: (_u, splits) =>
                    splits.map((v) => {
                      const idx = Math.round(v);
                      return runtimeRef.current?.xLabels[idx] ?? '';
                    }),
                }
              : compiled.xScale === 'time'
                ? {
                    ...(!compiled.hasTime
                      ? {
                          splits: (u, _axisIdx, min, max) => {
                            const xs = u.data[0] ?? [];
                            if (xs.length > 0 && xs.length <= 10) {
                              const seen = new Set<number>();
                              const out: number[] = [];
                              for (let i = 0; i < xs.length; i += 1) {
                                const sec = xs[i]!;
                                if (sec >= min - 1 && sec <= max + 1 && !seen.has(sec)) {
                                  seen.add(sec);
                                  out.push(sec);
                                }
                              }
                              return out.length > 0 ? out : [min, max];
                            }
                            const maxTicks = Math.max(2, Math.floor((latestWidthRef.current || width) / 74));
                            const spanDays = Math.max(1, Math.ceil((max - min) / 86_400));
                            const stepDays = Math.max(1, Math.ceil(spanDays / maxTicks));
                            const startDay = Math.ceil(min / 86_400) * 86_400;
                            const out: number[] = [];
                            for (let t = startDay; t <= max; t += stepDays * 86_400) {
                              out.push(t);
                            }
                            return out.length > 0 ? out : [min, max];
                          },
                        }
                      : {}),
                    values: (_u, splits) => {
                      const used = new Set<string>();
                      return splits.map((sec) => {
                        const label = formatUnixDateLabel(sec, compiled.hasTime, true);
                        if (!compiled.hasTime && used.has(label)) return '';
                        used.add(label);
                        return label;
                      });
                    },
                  }
                : {
                    values: (_u, splits) => splits.map((v) => formatDbNumber(v)),
                  }),
          };

    const yAxis: uPlot.Axis =
      chartType === 'barh'
        ? {
            scale: 'y',
            side: 2,
            stroke: palette.muted,
            font: `11px ${palette.fontFamily}`,
            size: 28,
            gap: 6,
            grid: { show: view.yLeft?.showGrid !== false, stroke: palette.gridLine, width: 1 },
            ticks: { show: false },
            values: (_u, splits) => splits.map((v) => formatDbNumber(v)),
          }
        : {
            scale: 'y',
            stroke: palette.muted,
            font: `11px ${palette.fontFamily}`,
            size: 48,
            gap: 6,
            label: view.yLeft?.label,
            labelSize: view.yLeft?.label ? 14 : 0,
            labelFont: `11px ${palette.fontFamily}`,
            grid: { show: view.yLeft?.showGrid !== false, stroke: palette.gridLine, width: 1 },
            ticks: { show: false },
            values: (_u, splits) => splits.map((v) => formatDbNumber(v)),
          };

    const axes: uPlot.Axis[] = [xAxis, yAxis];
    if (hasRightAxis) {
      axes.push({
        scale: 'y2',
        side: 1,
        stroke: palette.muted,
        font: `11px ${palette.fontFamily}`,
        size: 46,
        gap: 6,
        label: view.yRight?.label,
        labelSize: view.yRight?.label ? 14 : 0,
        labelFont: `11px ${palette.fontFamily}`,
        grid: { show: false },
        ticks: { show: false },
        values: (_u, splits) => splits.map((v) => formatDbNumber(v)),
      });
    }

    const opts: uPlot.Options = {
      width,
      height,
      padding: [22, hasRightAxis ? 10 : 18, 0, 6],
      legend: { show: false },
      ...(bands.length > 0 ? { bands } : {}),
      cursor: {
        x: !isBarLike && chartType !== 'scatter',
        y: chartType === 'scatter',
        drag: {
          x: !isBarLike && chartType !== 'scatter',
          y: false,
          uni: 24,
          setScale: !isBarLike && chartType !== 'scatter',
        },
        ...(chartType === 'scatter'
          ? {
              dataIdx: (u, _si, _closestIdx, xValue) => {
                const rt = runtimeRef.current;
                const xs = rt?.scatterXValues;
                const targetSeries = _si > 0 ? rt?.series[_si - 1] : undefined;
                const chosen =
                  targetSeries && !targetSeries.hidden
                    ? targetSeries
                    : rt?.series.find((s) => !s.hidden);
                const ys = chosen?.values;
                const yScale = chosen?.scaleKey ?? 'y';
                if (!xs || !ys || xs.length === 0) return 0;
                const cx = u.valToPos(xValue, 'x', true);
                const pxRatio =
                  u.over && u.over.clientHeight > 0
                    ? u.bbox.height / u.over.clientHeight
                    : (rt?.dpr ?? 1);
                const cy = u.bbox.top + (u.cursor.top ?? 0) * pxRatio;
                let best = 0;
                let bestDist = Infinity;
                for (let i = 0; i < xs.length; i += 1) {
                  const xv = xs[i];
                  const yv = ys[i];
                  if (
                    typeof xv !== 'number' ||
                    typeof yv !== 'number' ||
                    !Number.isFinite(xv) ||
                    !Number.isFinite(yv)
                  ) {
                    continue;
                  }
                  const px = u.valToPos(xv, 'x', true);
                  const py = u.valToPos(yv, yScale, true);
                  const d = Math.hypot(px - cx, py - cy);
                  if (d < bestDist) {
                    bestDist = d;
                    best = i;
                  }
                }
                return best;
              },
            }
          : {}),
        points: {
          show: !isCustomShape,
          size: 7.5,
          width: 2,
          fill: (_u, si) => runtimeRef.current?.series[si - 1]?.color ?? palette.accent,
          stroke: () => palette.surface,
        },
      },
      scales: {
        x:
          chartType === 'barh'
            ? {
                time: false,
                ori: 1,
                dir: -1,
                distr: 2,
                range: (u, _min, _max) => [-0.5, Math.max(0.5, (u.data[0]?.length ?? 1) - 0.5)],
              }
            : chartType === 'scatter'
              ? {
                  time: false,
                  range: (_u, min, max) => niceBounds(min, max, false),
                }
              : compiled.xScale === 'time'
                ? {
                    time: true,
                    range: (u, min, max) => {
                      const xs = u.data[0];
                      const len = xs?.length ?? 0;
                      const fullLo = len > 0 ? xs![0]! : min;
                      const fullHi = len > 0 ? xs![len - 1]! : max;
                      if (min === max) return [min - 43_200, max + 43_200];
                      // Only add edge padding when incoming bounds match raw data bounds (idempotent).
                      if (Math.abs(min - fullLo) > 1 || Math.abs(max - fullHi) > 1) {
                        return [min, max];
                      }
                      const pad = isBarLike
                        ? Math.max(43_200, (max - min) * 0.15)
                        : len <= 12
                          ? Math.max(10_800, (max - min) * 0.06)
                          : (max - min) * 0.02;
                      return [min - pad, max + pad];
                    },
                  }
                : {
                    time: false,
                    range: (u, min, max) => {
                      const len = u.data[0]?.length ?? 1;
                      if (isBarLike) return [-0.5, Math.max(0.5, len - 0.5)];
                      if (min === max) return [min - 0.5, max + 0.5];
                      if (Math.abs(min - 0) > 0.01 || Math.abs(max - (len - 1)) > 0.01) {
                        return [min, max];
                      }
                      return [min - 0.25, max + 0.25];
                    },
                  },
        y: {
          ori: chartType === 'barh' ? 0 : 1,
          dir: 1,
          range: makeYRangeFn('y'),
        },
        ...(hasRightAxis ? { y2: { range: makeYRangeFn('y2') } } : {}),
      },
      axes,
      series: uSeries,
      plugins: [
        makeRefBandsPlugin(() => runtimeRef.current!),
        makeVerticalBarsPlugin(() => runtimeRef.current!),
        makeHorizontalBarsPlugin(() => runtimeRef.current!),
        makeScatterPlugin(() => runtimeRef.current!),
        makeTrendOverlayPlugin(() => runtimeRef.current!),
        makeLineDecorationsPlugin(() => runtimeRef.current!),
        makeRefLinesPlugin(() => runtimeRef.current!),
      ],
      hooks: {
        setCursor: [
          (u) => {
            const idx = u.cursor.idx ?? null;
            if (runtimeRef.current && runtimeRef.current.hoveredIdx !== idx) {
              runtimeRef.current.hoveredIdx = idx;
              if (isCustomShape) u.redraw(false);
            }
            if (!pointerOverRef.current || idx === null) {
              setTooltip(null);
              return;
            }
            setTooltip(latestBuildTooltipRef.current(u, idx));
          },
        ],
        setScale: [
          (u, key) => {
            if (key !== 'x' || chartType === 'barh' || chartType === 'scatter') return;
            const lo = u.scales.x?.min;
            const hi = u.scales.x?.max;
            const xs = u.data[0];
            const fullLo = xs?.[0];
            const fullHi = xs && xs.length > 0 ? xs[xs.length - 1] : undefined;
            if (lo !== undefined && hi !== undefined && fullLo !== undefined && fullHi !== undefined) {
              const fullSpan = Math.max(1, fullHi - fullLo);
              isZoomedRef.current = hi - lo < fullSpan * 0.98;
            }
          },
        ],
      },
    };

    const plot = new uplotCtor(opts, alignedData, target);
    plotRef.current = plot;
    plotSigRef.current = signature;
    if (canvasRef) canvasRef.current = plot.ctx.canvas;

    const onEnter = () => {
      pointerOverRef.current = true;
    };
    const onLeave = () => {
      pointerOverRef.current = false;
      if (runtimeRef.current) {
        runtimeRef.current.hoveredIdx = null;
        if (isCustomShape) plot.redraw(false);
      }
      setTooltip(null);
    };
    const onDblClick = () => {
      if (chartType === 'barh' || chartType === 'scatter') return;
      isZoomedRef.current = false;
      plot.setData(latestAlignedDataRef.current, true);
    };
    plot.over.addEventListener('pointerenter', onEnter);
    plot.over.addEventListener('pointerleave', onLeave);
    plot.over.addEventListener('dblclick', onDblClick);
  }, [
    alignedData,
    buildTooltipForIdx,
    canvasRef,
    chartType,
    compiled.emptyPolicy,
    compiled.hasTime,
    compiled.xLabels,
    compiled.xScale,
    compiled.xValues,
    hasValidData,
    height,
    inView,
    isStacked,
    palette,
    runtimeSeries,
    scatterData,
    signature,
    uplotCtor,
    view.curve,
    view.refBands,
    view.refLines,
    view.yLeft,
    view.yRight,
  ]);

  // ResizeObserver updates width smoothly only when delta > 1px.
  useEffect(() => {
    const el = plotHostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const plot = plotRef.current;
      if (!plot) return;
      const w = Math.round(entries[0]?.contentRect.width ?? el.clientWidth);
      if (w >= 160 && Math.abs(w - lastSizeRef.current.w) > 1) {
        lastSizeRef.current.w = w;
        latestWidthRef.current = w;
        plot.setSize({ width: w, height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [height, uplotCtor, hasValidData]);

  // Strict teardown on unmount.
  useEffect(() => {
    return () => {
      if (plotRef.current) {
        plotRef.current.destroy();
        plotRef.current = null;
        plotSigRef.current = '';
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (canvasRef) canvasRef.current = null;
    };
  }, [canvasRef]);

  const toggleSeriesVisibility = (key: string) => {
    setHiddenLabels((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else if (runtimeSeries.filter((s) => !s.hidden).length > 1) next.add(key);
      return next;
    });
  };

  const legendPos = view.legendPos ?? 'top';
  const legendNode =
    legendPos !== 'none' && runtimeSeries.length > 0 ? (
      <div className={`qe-db-legend is-${legendPos}`} role="group" aria-label="图例">
        {runtimeSeries.map((s, idx) => {
          const orig = compiled.series[idx]!;
          const key = `${orig.col}:${orig.label}`;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={!s.hidden}
              className={`qe-db-legend-item${s.hidden ? ' is-hidden' : ''}`}
              onClick={() => toggleSeriesVisibility(key)}
            >
              <span className="qe-db-legend-swatch" style={{ background: s.color }} />
              <span className="qe-db-legend-label">
                {s.label}
                {s.axis === 'right' ? ' (右轴)' : ''}
              </span>
            </button>
          );
        })}
      </div>
    ) : null;

  return (
    <div
      ref={hostRef}
      className={`qe-db-chart-root${legendPos === 'right' ? ' is-legend-right' : ''}`}
      data-db-interactive=""
      style={{ fontFamily: palette.fontFamily }}
    >
      {(view.title || view.subtitle) && (
        <div className="qe-db-chart-head">
          {view.title && <div className="qe-db-chart-title">{view.title}</div>}
          {view.subtitle && <div className="qe-db-chart-subtitle">{view.subtitle}</div>}
        </div>
      )}

      {!hasValidData ? (
        <div className="qe-db-empty-stage" style={{ minHeight: `${height}px` }}>
          <div className="qe-db-empty-title">暂无有效数值数据，空行已自动跳过</div>
          {compiled.omittedEmptyCount > 0 && (
            <div className="qe-db-empty-sub">已跳过 {compiled.omittedEmptyCount} 条空记录</div>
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
      ) : (
        <>
          {legendPos === 'top' && legendNode}
          <div className="qe-db-plot-wrap">
            <div
              ref={plotHostRef}
              className="qe-db-plot-host"
              style={{ height: `${height}px`, minHeight: `${height}px` }}
            />
            {tooltip && (
              <div
                className="qe-db-tooltip"
                style={{
                  left: `${(() => {
                    const plotW = tooltip.plotW ?? 0;
                    const rawLeft = tooltip.left + 14;
                    if (plotW > 0 && rawLeft + 240 > plotW - 8) {
                      return Math.max(8, Math.min(tooltip.left - 248, plotW - 248));
                    }
                    return Math.max(8, rawLeft);
                  })()}px`,
                  top: `${Math.max(8, Math.min(height - 96, tooltip.top - 24))}px`,
                }}
              >
                <div className="qe-db-tip-title">{tooltip.xLabel}</div>
                {tooltip.rows.map((r, idx) => (
                  <div key={`${idx}:${r.label}`} className="qe-db-tip-row">
                    <span className="qe-db-tip-key">
                      <span className="qe-db-tip-swatch" style={{ background: r.color }} />
                      <span className="qe-db-tip-label">{r.label}</span>
                    </span>
                    <span className="qe-db-tip-val">
                      {r.valueText}
                      {r.pctText && <span className="qe-db-tip-pct">{r.pctText}</span>}
                      {r.deltaText && <span className="qe-db-tip-delta">{r.deltaText}</span>}
                    </span>
                  </div>
                ))}
                {tooltip.totalText && (
                  <div className="qe-db-tip-total">
                    <span>合计</span>
                    <span>{tooltip.totalText}</span>
                  </div>
                )}
              </div>
            )}
          </div>
          {(legendPos === 'bottom' || legendPos === 'right') && legendNode}
          {compiled.omittedEmptyCount > 0 && (
            <div className="qe-db-footnote">
              已自动跳过 {compiled.omittedEmptyCount} 条空记录
            </div>
          )}
        </>
      )}
    </div>
  );
}
