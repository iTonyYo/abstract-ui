/**
 * Custom Canvas 2D plugins for `uplot@1.6.32`:
 * reference bands, reference lines, grouped bars, stacked bars, horizontal bars (barh),
 * scatter/bubble rendering, trend overlays, isolated break-point dots, and value labels.
 */

import type uPlot from 'uplot';
import {
  formatDbNumber,
  type DbEmptyPolicy,
  type DbRefBand,
  type DbRefLine,
} from '@qipao/markdown';
import { makeSketchRng, sketchMultiLine } from '../whiteboard-sketch.ts';
import { colorWithAlpha, type DbResolvedPalette } from './db-palettes.ts';

export interface DbRuntimeSeries {
  label: string;
  unit: string;
  decimals?: number;
  color: string;
  axis: 'left' | 'right';
  scaleKey: 'y' | 'y2';
  lineStyle: 'solid' | 'dashed' | 'dotted';
  lineWidth: number;
  fillAlpha: number;
  hidden: boolean;
  showPoints: boolean;
  showValueLabels: boolean;
  values: ReadonlyArray<number | null>;
  deltas: ReadonlyArray<number | null>;
  trendValues: ReadonlyArray<number | null> | null;
}

export interface DbPlotRuntimeContext {
  viewType: 'line' | 'area' | 'bar' | 'barh' | 'scatter';
  stacked: boolean;
  emptyPolicy: DbEmptyPolicy;
  palette: DbResolvedPalette;
  xLabels: ReadonlyArray<string>;
  series: ReadonlyArray<DbRuntimeSeries>;
  refLines: ReadonlyArray<DbRefLine>;
  refBands: ReadonlyArray<DbRefBand>;
  sizeValues?: ReadonlyArray<number | null>;
  hoveredIdx: number | null;
  scatterXValues?: ReadonlyArray<number | null>;
  scatterYValues?: ReadonlyArray<number | null>;
  scatterMinSize?: number;
  scatterMaxSize?: number;
  dpr: number;
}

function drawRoundedTopRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h);
  if (rad <= 0.5) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();
}

function drawRoundedRightRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w, h / 2);
  if (rad <= 0.5) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fill();
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function makeRefBandsPlugin(getCtx: () => DbPlotRuntimeContext): uPlot.Plugin {
  return {
    hooks: {
      drawClear: [
        (u) => {
          const rt = getCtx();
          if (rt.refBands.length === 0) return;
          const { left, top, width, height } = u.bbox;
          const dpr = rt.dpr;
          const ctx = u.ctx;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, top, width, height);
          ctx.clip();

          for (let i = 0; i < rt.refBands.length; i += 1) {
            const band = rt.refBands[i]!;
            const loVal = Math.min(band.min, band.max);
            const hiVal = Math.max(band.min, band.max);
            const scaleKey = band.axis === 'right' && u.scales.y2 ? 'y2' : 'y';
            const yTop = u.valToPos(hiVal, scaleKey, true);
            const yBot = u.valToPos(loVal, scaleKey, true);
            if (!Number.isFinite(yTop) || !Number.isFinite(yBot)) continue;
            const rectTop = Math.min(yTop, yBot);
            const rectH = Math.max(1, Math.abs(yBot - yTop));
            const baseColor = band.color || (rt.palette.isDark ? '#46c88a' : '#15803d');
            ctx.fillStyle = colorWithAlpha(baseColor, rt.palette.isDark ? 0.14 : 0.1);
            ctx.fillRect(left, rectTop, width, rectH);
            if (band.label) {
              const labelY = Math.max(top + 3 * dpr, rectTop + 4 * dpr);
              const labelX = left + width - 6 * dpr;
              ctx.font = `500 ${Math.round(10.5 * dpr)}px ${rt.palette.fontFamily}`;
              ctx.textAlign = 'right';
              ctx.textBaseline = 'top';
              ctx.lineWidth = 3 * dpr;
              ctx.lineJoin = 'round';
              ctx.strokeStyle = colorWithAlpha(rt.palette.surface, 0.85);
              ctx.strokeText(band.label, labelX, labelY);
              ctx.fillStyle = colorWithAlpha(baseColor, rt.palette.isDark ? 0.88 : 0.92);
              ctx.fillText(band.label, labelX, labelY);
            }
          }
          ctx.restore();
        },
      ],
    },
  };
}

export function makeRefLinesPlugin(getCtx: () => DbPlotRuntimeContext): uPlot.Plugin {
  return {
    hooks: {
      draw: [
        (u) => {
          const rt = getCtx();
          if (rt.refLines.length === 0) return;
          const { left, top, width, height } = u.bbox;
          const dpr = rt.dpr;
          const ctx = u.ctx;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, top, width, height);
          ctx.clip();

          for (let i = 0; i < rt.refLines.length; i += 1) {
            const rl = rt.refLines[i]!;
            const scaleKey = rl.axis === 'right' && u.scales.y2 ? 'y2' : 'y';
            const yPos = u.valToPos(rl.value, scaleKey, true);
            if (!Number.isFinite(yPos) || yPos < top - 2 || yPos > top + height + 2) continue;
            const color = rl.color || '#f0a13a';
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.25 * dpr;
            ctx.setLineDash(rl.lineStyle === 'solid' ? [] : [5 * dpr, 4 * dpr]);
            if (rt.palette.isSketch) {
              const rng = makeSketchRng(hashSeed(`refline:${i}:${rl.value}:${rl.label ?? ''}`));
              sketchMultiLine(ctx, left, yPos, left + width, yPos, rng, 1.5 * dpr, 1.1 * dpr);
            } else {
              ctx.beginPath();
              ctx.moveTo(left, yPos);
              ctx.lineTo(left + width, yPos);
              ctx.stroke();
            }
            ctx.setLineDash([]);
            if (rl.label) {
              ctx.fillStyle = color;
              ctx.font = `600 ${Math.round(10.5 * dpr)}px ${rt.palette.fontFamily}`;
              ctx.textAlign = 'right';
              ctx.textBaseline = 'bottom';
              const textY = yPos - top < 16 * dpr ? yPos + 13 * dpr : yPos - 4 * dpr;
              ctx.fillText(rl.label, left + width - 5 * dpr, textY);
            }
          }
          ctx.restore();
        },
      ],
    },
  };
}

export function makeTrendOverlayPlugin(getCtx: () => DbPlotRuntimeContext): uPlot.Plugin {
  return {
    hooks: {
      draw: [
        (u) => {
          const rt = getCtx();
          if (rt.viewType !== 'line' && rt.viewType !== 'area') return;
          const xData = u.data[0];
          if (!xData || xData.length < 2) return;
          const { left, top, width, height } = u.bbox;
          const dpr = rt.dpr;
          const ctx = u.ctx;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, top, width, height);
          ctx.clip();

          for (const s of rt.series) {
            if (s.hidden || !s.trendValues) continue;
            ctx.strokeStyle = colorWithAlpha(s.color, 0.7);
            ctx.lineWidth = 1.3 * dpr;
            ctx.setLineDash([4 * dpr, 4 * dpr]);
            ctx.beginPath();
            let started = false;
            for (let i = 0; i < xData.length; i += 1) {
              const tv = s.trendValues[i];
              if (tv === null || tv === undefined || !Number.isFinite(tv)) {
                started = false;
                continue;
              }
              const px = u.valToPos(xData[i]!, 'x', true);
              const py = u.valToPos(tv, s.scaleKey, true);
              if (!started) {
                ctx.moveTo(px, py);
                started = true;
              } else {
                ctx.lineTo(px, py);
              }
            }
            ctx.stroke();
          }
          ctx.restore();
        },
      ],
    },
  };
}

/**
 * Grouped & stacked vertical bars drawn directly on Canvas 2D so multiple series sit side-by-side
 * cleanly (unlike uPlot's default overlapping bars), with rounded top caps and hover highlight.
 */
export function makeVerticalBarsPlugin(getCtx: () => DbPlotRuntimeContext): uPlot.Plugin {
  return {
    hooks: {
      draw: [
        (u) => {
          const rt = getCtx();
          if (rt.viewType !== 'bar') return;
          const visible = rt.series.filter((s) => !s.hidden);
          const xData = u.data[0];
          if (visible.length === 0 || !xData || xData.length === 0) return;

          const { left, top, width, height } = u.bbox;
          const dpr = rt.dpr;
          const ctx = u.ctx;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, top, width, height);
          ctx.clip();

          const n = xData.length;
          const slotW = width / Math.max(1, n);
          const groupW = Math.max(4 * dpr, Math.min(72 * dpr, slotW * 0.68));
          const gapPx = visible.length > 1 ? Math.min(4 * dpr, groupW * 0.08) : 0;

          if (rt.stacked) {
            const barW = Math.max(3 * dpr, Math.min(54 * dpr, groupW));
            for (let i = 0; i < n; i += 1) {
              const cx = u.valToPos(xData[i]!, 'x', true);
              const xLeft = cx - barW / 2;
              let cumPos = 0;
              let cumNeg = 0;
              const isHover = rt.hoveredIdx === i;
              let topIdx = -1;
              for (let k = visible.length - 1; k >= 0; k -= 1) {
                const val = visible[k]!.values[i];
                if (val !== null && val !== undefined && val > 0) {
                  topIdx = k;
                  break;
                }
              }
              for (let k = 0; k < visible.length; k += 1) {
                const s = visible[k]!;
                const v = s.values[i];
                if (v === null || v === undefined || !Number.isFinite(v) || v === 0) continue;
                const y0 = u.valToPos(v >= 0 ? cumPos : cumNeg, s.scaleKey, true);
                const nextCum = v >= 0 ? cumPos + v : cumNeg + v;
                const y1 = u.valToPos(nextCum, s.scaleKey, true);
                if (v >= 0) cumPos = nextCum;
                else cumNeg = nextCum;
                const yTop = Math.min(y0, y1);
                const segH = Math.max(1.5 * dpr, Math.abs(y1 - y0));
                ctx.fillStyle = colorWithAlpha(s.color, isHover ? 0.96 : rt.palette.isDark ? 0.84 : 0.86);
                if (k === topIdx && barW >= 6 * dpr && segH >= 4 * dpr) {
                  drawRoundedTopRect(ctx, xLeft, yTop, barW, segH, 4 * dpr);
                } else {
                  ctx.fillRect(xLeft, yTop, barW, segH);
                }
              }
              if (visible.some((s) => s.showValueLabels) && cumPos > 0) {
                const labelY = u.valToPos(cumPos, visible[0]!.scaleKey, true);
                ctx.fillStyle = rt.palette.inkSecondary;
                ctx.font = `500 ${Math.round(10 * dpr)}px ${rt.palette.fontFamily}`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(formatDbNumber(cumPos), cx, Math.max(top + 11 * dpr, labelY - 3 * dpr));
              }
            }
          } else {
            const perBarW = Math.max(
              2 * dpr,
              (groupW - gapPx * (visible.length - 1)) / visible.length,
            );
            const totalW = perBarW * visible.length + gapPx * (visible.length - 1);
            for (let i = 0; i < n; i += 1) {
              const cx = u.valToPos(xData[i]!, 'x', true);
              const startX = cx - totalW / 2;
              const isHover = rt.hoveredIdx === i;
              for (let k = 0; k < visible.length; k += 1) {
                const s = visible[k]!;
                const v = s.values[i];
                if (v === null || v === undefined || !Number.isFinite(v)) continue;
                const yBase = u.valToPos(0, s.scaleKey, true);
                const clampedBase = Math.max(top, Math.min(top + height, yBase));
                const yVal = u.valToPos(v, s.scaleKey, true);
                const yTop = Math.min(clampedBase, yVal);
                const segH = Math.max(1.5 * dpr, Math.abs(clampedBase - yVal));
                const xLeft = startX + k * (perBarW + gapPx);
                ctx.fillStyle = colorWithAlpha(s.color, isHover ? 0.98 : rt.palette.isDark ? 0.85 : 0.88);
                if (v >= 0 && perBarW >= 6 * dpr && segH >= 4 * dpr) {
                  drawRoundedTopRect(ctx, xLeft, yTop, perBarW, segH, 4 * dpr);
                } else {
                  ctx.fillRect(xLeft, yTop, perBarW, segH);
                }
                if (s.showValueLabels) {
                  ctx.fillStyle = rt.palette.inkSecondary;
                  ctx.font = `500 ${Math.round(10 * dpr)}px ${rt.palette.fontFamily}`;
                  ctx.textAlign = 'center';
                  ctx.textBaseline = v >= 0 ? 'bottom' : 'top';
                  const ly = v >= 0 ? Math.max(top + 11 * dpr, yTop - 3 * dpr) : Math.min(top + height - 2 * dpr, yTop + segH + 3 * dpr);
                  ctx.fillText(formatDbNumber(v, { decimals: s.decimals }), xLeft + perBarW / 2, ly);
                }
              }
            }
          }
          ctx.restore();
        },
      ],
    },
  };
}

/** Horizontal bars drawn on rotated uPlot axes (`scales.x = { ori: 1, dir: -1, distr: 2 }`). */
export function makeHorizontalBarsPlugin(getCtx: () => DbPlotRuntimeContext): uPlot.Plugin {
  return {
    hooks: {
      draw: [
        (u) => {
          const rt = getCtx();
          if (rt.viewType !== 'barh') return;
          const visible = rt.series.filter((s) => !s.hidden);
          const xData = u.data[0];
          if (visible.length === 0 || !xData || xData.length === 0) return;

          const { left, top, width, height } = u.bbox;
          const dpr = rt.dpr;
          const ctx = u.ctx;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, top, width, height);
          ctx.clip();

          const n = xData.length;
          const slotH = height / Math.max(1, n);
          const groupH = Math.max(5 * dpr, Math.min(36 * dpr, slotH * 0.68));
          const gapPx = visible.length > 1 ? Math.min(3 * dpr, groupH * 0.1) : 0;

          if (rt.stacked) {
            const barH = Math.max(4 * dpr, Math.min(28 * dpr, groupH));
            for (let i = 0; i < n; i += 1) {
              const cy = u.valToPos(xData[i]!, 'x', true);
              const yTop = cy - barH / 2;
              let cum = 0;
              const isHover = rt.hoveredIdx === i;
              let topIdx = -1;
              for (let k = visible.length - 1; k >= 0; k -= 1) {
                const v = visible[k]!.values[i];
                if (v !== null && v !== undefined && v > 0) {
                  topIdx = k;
                  break;
                }
              }
              for (let k = 0; k < visible.length; k += 1) {
                const s = visible[k]!;
                const v = s.values[i];
                if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) continue;
                const x0 = u.valToPos(cum, 'y', true);
                cum += v;
                const x1 = u.valToPos(cum, 'y', true);
                const segW = Math.max(1.5 * dpr, x1 - x0);
                ctx.fillStyle = colorWithAlpha(s.color, isHover ? 0.96 : rt.palette.isDark ? 0.84 : 0.88);
                if (k === topIdx && barH >= 6 * dpr && segW >= 4 * dpr) {
                  drawRoundedRightRect(ctx, x0, yTop, segW, barH, 4 * dpr);
                } else {
                  ctx.fillRect(x0, yTop, segW, barH);
                }
              }
            }
          } else {
            const perH = Math.max(
              3 * dpr,
              (groupH - gapPx * (visible.length - 1)) / visible.length,
            );
            const totalH = perH * visible.length + gapPx * (visible.length - 1);
            for (let i = 0; i < n; i += 1) {
              const cy = u.valToPos(xData[i]!, 'x', true);
              const startY = cy - totalH / 2;
              const isHover = rt.hoveredIdx === i;
              for (let k = 0; k < visible.length; k += 1) {
                const s = visible[k]!;
                const v = s.values[i];
                if (v === null || v === undefined || !Number.isFinite(v)) continue;
                const xBase = Math.max(left, Math.min(left + width, u.valToPos(0, 'y', true)));
                const xVal = u.valToPos(v, 'y', true);
                const xStart = Math.min(xBase, xVal);
                const segW = Math.max(1.5 * dpr, Math.abs(xVal - xBase));
                const yTop = startY + k * (perH + gapPx);
                ctx.fillStyle = colorWithAlpha(s.color, isHover ? 0.98 : rt.palette.isDark ? 0.85 : 0.88);
                if (v >= 0 && perH >= 6 * dpr && segW >= 4 * dpr) {
                  drawRoundedRightRect(ctx, xStart, yTop, segW, perH, 4 * dpr);
                } else {
                  ctx.fillRect(xStart, yTop, segW, perH);
                }
                if (s.showValueLabels) {
                  ctx.fillStyle = rt.palette.inkSecondary;
                  ctx.font = `500 ${Math.round(10 * dpr)}px ${rt.palette.fontFamily}`;
                  ctx.textAlign = 'left';
                  ctx.textBaseline = 'middle';
                  ctx.fillText(
                    formatDbNumber(v, { unit: s.unit, decimals: s.decimals }),
                    Math.min(left + width - 4 * dpr, xStart + segW + 5 * dpr),
                    yTop + perH / 2,
                  );
                }
              }
            }
          }
          ctx.restore();
        },
      ],
    },
  };
}

/**
 * Scatter / bubble points renderer supporting unsorted `(x, y)` coordinates and optional sizeCol.
 */
export function makeScatterPlugin(getCtx: () => DbPlotRuntimeContext): uPlot.Plugin {
  return {
    hooks: {
      draw: [
        (u) => {
          const rt = getCtx();
          if (rt.viewType !== 'scatter') return;
          const xs = rt.scatterXValues ?? u.data[0];
          const primary = rt.series.find((s) => !s.hidden);
          if (!xs || !primary) return;

          const { left, top, width, height } = u.bbox;
          const dpr = rt.dpr;
          const ctx = u.ctx;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, top, width, height);
          ctx.clip();

          const sizeArr = rt.sizeValues;
          const minSz = rt.scatterMinSize ?? 0;
          const maxSz = rt.scatterMaxSize ?? 0;
          const hasBubble = Boolean(sizeArr && maxSz > minSz);

          for (const s of rt.series) {
            if (s.hidden) continue;
            for (let i = 0; i < xs.length; i += 1) {
              const xv = xs[i];
              const yv = s.values[i];
              if (
                xv === null ||
                xv === undefined ||
                !Number.isFinite(xv) ||
                yv === null ||
                yv === undefined ||
                !Number.isFinite(yv)
              ) {
                continue;
              }
              const px = u.valToPos(xv, 'x', true);
              const py = u.valToPos(yv, s.scaleKey, true);
              let radius = 5 * dpr;
              if (hasBubble && sizeArr) {
                const sv = sizeArr[i];
                if (sv !== null && sv !== undefined && Number.isFinite(sv)) {
                  const t = Math.max(0, Math.min(1, (sv - minSz) / Math.max(1e-9, maxSz - minSz)));
                  radius = (4.5 + t * 14) * dpr;
                }
              }
              const isHover = rt.hoveredIdx === i;
              ctx.beginPath();
              ctx.arc(px, py, isHover ? radius + 2 * dpr : radius, 0, Math.PI * 2);
              ctx.fillStyle = colorWithAlpha(s.color, isHover ? 0.92 : hasBubble ? 0.56 : 0.8);
              ctx.fill();
              ctx.lineWidth = (isHover ? 2 : 1.2) * dpr;
              ctx.strokeStyle = isHover ? rt.palette.ink : s.color;
              ctx.stroke();

              if (s.showValueLabels) {
                ctx.fillStyle = rt.palette.inkSecondary;
                ctx.font = `500 ${Math.round(9.5 * dpr)}px ${rt.palette.fontFamily}`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(formatDbNumber(yv, { decimals: s.decimals }), px, py - radius - 3 * dpr);
              }
            }
          }
          ctx.restore();
        },
      ],
    },
  };
}

/**
 * Ensures isolated single non-null values in `emptyPolicy: 'break'` mode remain visible
 * as crisp dots instead of disappearing as zero-length line segments, and renders optional value labels.
 */
export function makeLineDecorationsPlugin(getCtx: () => DbPlotRuntimeContext): uPlot.Plugin {
  return {
    hooks: {
      draw: [
        (u) => {
          const rt = getCtx();
          if (rt.viewType !== 'line' && rt.viewType !== 'area') return;
          const xData = u.data[0];
          if (!xData || xData.length === 0) return;

          const { left, top, width, height } = u.bbox;
          const dpr = rt.dpr;
          const ctx = u.ctx;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, top, width, height);
          ctx.clip();

          for (const s of rt.series) {
            if (s.hidden) continue;
            for (let i = 0; i < xData.length; i += 1) {
              const v = s.values[i];
              if (v === null || v === undefined || !Number.isFinite(v)) continue;
              const prevValid = i > 0 && s.values[i - 1] !== null && s.values[i - 1] !== undefined;
              const nextValid =
                i < xData.length - 1 && s.values[i + 1] !== null && s.values[i + 1] !== undefined;
              const isIsolated = !prevValid && !nextValid;
              const shouldDrawDot = rt.emptyPolicy === 'break' && isIsolated;
              const shouldDrawLabel = s.showValueLabels && !rt.stacked;
              if (!shouldDrawDot && !shouldDrawLabel) continue;

              const px = u.valToPos(xData[i]!, 'x', true);
              const py = u.valToPos(v, s.scaleKey, true);
              if (shouldDrawDot) {
                ctx.beginPath();
                ctx.arc(px, py, 3.8 * dpr, 0, Math.PI * 2);
                ctx.fillStyle = s.color;
                ctx.fill();
                ctx.lineWidth = 1.6 * dpr;
                ctx.strokeStyle = rt.palette.surface;
                ctx.stroke();
              }
              if (shouldDrawLabel) {
                const label = formatDbNumber(v, { decimals: s.decimals });
                ctx.font = `600 ${Math.round(10 * dpr)}px ${rt.palette.fontFamily}`;
                const tw = ctx.measureText(label).width;
                const edgePad = 4 * dpr;
                let tx = px;
                let align: CanvasTextAlign = 'center';
                if (px - tw / 2 < left + edgePad) {
                  tx = Math.max(left + edgePad, px - 2 * dpr);
                  align = 'left';
                } else if (px + tw / 2 > left + width - edgePad) {
                  tx = Math.min(left + width - edgePad, px + 2 * dpr);
                  align = 'right';
                }
                const placeBelow = py - top < 18 * dpr;
                const ty = placeBelow
                  ? Math.min(top + height - 4 * dpr, py + 9 * dpr)
                  : Math.max(top + 12 * dpr, py - 8 * dpr);
                ctx.textAlign = align;
                ctx.textBaseline = placeBelow ? 'top' : 'bottom';
                ctx.lineWidth = 3 * dpr;
                ctx.lineJoin = 'round';
                ctx.strokeStyle = colorWithAlpha(rt.palette.surface, 0.9);
                ctx.strokeText(label, tx, ty);
                ctx.fillStyle = rt.palette.inkSecondary;
                ctx.fillText(label, tx, ty);
              }
            }
          }
          ctx.restore();
        },
      ],
    },
  };
}
