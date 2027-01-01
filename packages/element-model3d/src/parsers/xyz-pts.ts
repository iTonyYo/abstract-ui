/**
 * Zero-dep `.xyz` / `.pts` point cloud parser with Float64 origin shift.
 * Handles optional header line count (`.pts`), RGB (0..255 or 0..1), and intensity columns.
 */

import {
  computeBoundsFromFloat64Positions,
  shiftToLocalFloat32,
  type Float64Bounds,
} from '../float64-normalize.ts';

export interface ParsedPointCloud {
  positions: Float32Array;
  colors: Float32Array;
  intensities: Float32Array;
  classifications: Float32Array;
  bounds: Float64Bounds;
  totalPoints: number;
  displayedPoints: number;
  hasRgb: boolean;
  hasIntensity: boolean;
  hasClassification: boolean;
}

export function parseXyzOrPts(bytes: Uint8Array, isPts: boolean, maxPoints = 2_000_000): ParsedPointCloud {
  const text = new TextDecoder('utf-8').decode(bytes);
  const lines = text.split(/\r\n|\r|\n/);
  let startLine = 0;
  if (isPts) {
    for (let i = 0; i < Math.min(4, lines.length); i += 1) {
      const t = lines[i]!.trim();
      if (!t || t.startsWith('#') || t.startsWith('//')) continue;
      if (/^\d+$/.test(t)) {
        startLine = i + 1;
        break;
      }
      break;
    }
  }

  const rawPos: number[] = [];
  const rawRgb: number[] = [];
  const rawInt: number[] = [];
  let hasRgb = false;
  let hasIntensity = false;
  let maxRgbSeen = 1;
  let totalValid = 0;

  for (let i = startLine; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const parts = line.split(/[\s,;]+/);
    if (parts.length < 3) continue;
    const x = Number(parts[0]);
    const y = Number(parts[1]);
    const z = Number(parts[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    totalValid += 1;
    if (rawPos.length / 3 >= maxPoints) continue;
    rawPos.push(x, y, z);

    if (parts.length >= 6) {
      const a = Number(parts[3]);
      const b = Number(parts[4]);
      const c = Number(parts[5]);
      if (isPts && parts.length >= 7) {
        if (Number.isFinite(a)) {
          hasIntensity = true;
          rawInt.push(a);
        } else {
          rawInt.push(Number.NaN);
        }
        const r = Number(parts[4]);
        const g = Number(parts[5]);
        const bl = Number(parts[6]);
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(bl)) {
          hasRgb = true;
          maxRgbSeen = Math.max(maxRgbSeen, r, g, bl);
          rawRgb.push(r, g, bl);
        } else {
          rawRgb.push(0.72, 0.78, 0.86);
        }
      } else if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) {
        hasRgb = true;
        maxRgbSeen = Math.max(maxRgbSeen, a, b, c);
        rawRgb.push(a, b, c);
        rawInt.push(Number.NaN);
      } else {
        rawRgb.push(0.72, 0.78, 0.86);
        rawInt.push(Number.NaN);
      }
    } else if (parts.length >= 4) {
      const iv = Number(parts[3]);
      if (Number.isFinite(iv)) {
        hasIntensity = true;
        rawInt.push(iv);
      } else {
        rawInt.push(Number.NaN);
      }
      rawRgb.push(0.72, 0.78, 0.86);
    } else {
      rawRgb.push(0.72, 0.78, 0.86);
      rawInt.push(Number.NaN);
    }
  }

  const count = rawPos.length / 3;
  const bounds = computeBoundsFromFloat64Positions(rawPos);
  const positions = shiftToLocalFloat32(rawPos, bounds.center);
  const colors = new Float32Array(count * 3);
  const rgbScale = maxRgbSeen > 1.5 ? 1 / 255 : 1;
  for (let i = 0; i < count * 3; i += 1) {
    colors[i] = Math.max(0, Math.min(1, (rawRgb[i] ?? 0.75) * rgbScale));
  }
  let minI = Infinity;
  let maxI = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const v = rawInt[i];
    if (v === undefined || !Number.isFinite(v)) continue;
    if (v < minI) minI = v;
    if (v > maxI) maxI = v;
  }
  const intensities = new Float32Array(count);
  const spanI = maxI - minI;
  const halfMinI = minI * 0.5;
  const halfSpanI = maxI * 0.5 - halfMinI;
  for (let i = 0; i < count; i += 1) {
    const v = rawInt[i];
    if (!hasIntensity || v === undefined || !Number.isFinite(v)) {
      intensities[i] = 0.75;
    } else if (Number.isFinite(spanI) && spanI > 0) {
      intensities[i] = (v - minI) / spanI;
    } else if (Number.isFinite(halfSpanI) && halfSpanI > 0) {
      intensities[i] = (v * 0.5 - halfMinI) / halfSpanI;
    } else {
      intensities[i] = 0.75;
    }
  }
  return {
    positions,
    colors,
    intensities,
    classifications: new Float32Array(count),
    bounds,
    totalPoints: totalValid,
    displayedPoints: count,
    hasRgb,
    hasIntensity,
    hasClassification: false,
  };
}
