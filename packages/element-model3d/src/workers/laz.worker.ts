/// <reference lib="webworker" />
/**
 * Tier B dedicated Blob Web Worker for `.las` / `.laz` decoding via `laz-perf@0.0.7` WASM.
 * Receives both `wasmBinary` and source file `ArrayBuffer` zero-copy from the sandbox host
 * so zero `fetch()` calls occur inside the `connect-src 'none'` iframe.
 */

import { createLazPerf } from 'laz-perf';

interface LazDecodeRequest {
  wasmBinary: ArrayBuffer;
  fileBuffer: ArrayBuffer;
  maxPoints: number;
}

function readLasHeader(view: DataView) {
  const magic =
    String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== 'LASF') throw new Error('无效的 LAS/LAZ 文件头（缺少 LASF 魔数）');
  const offsetToPoints = view.getUint32(96, true);
  const rawFormat = view.getUint8(104);
  const compressed = (rawFormat & 0x80) !== 0;
  const pointFormat = rawFormat & 0x7f;
  const pointLen = view.getUint16(105, true);
  const legacyCount = view.getUint32(107, true);
  const major = view.getUint8(24);
  const minor = view.getUint8(25);
  let pointCount = legacyCount;
  if ((major > 1 || minor >= 4) && view.byteLength >= 255) {
    const ext = Number(view.getBigUint64(247, true));
    if (ext > 0) pointCount = ext;
  }
  const scaleX = view.getFloat64(131, true);
  const scaleY = view.getFloat64(139, true);
  const scaleZ = view.getFloat64(147, true);
  const offX = view.getFloat64(155, true);
  const offY = view.getFloat64(163, true);
  const offZ = view.getFloat64(171, true);
  return { offsetToPoints, compressed, pointFormat, pointLen, pointCount, scaleX, scaleY, scaleZ, offX, offY, offZ };
}

function rgbOffsetForFormat(fmt: number): number {
  if (fmt === 2) return 20;
  if (fmt === 3 || fmt === 5) return 28;
  if (fmt === 7) return 30;
  if (fmt === 8 || fmt === 10) return 30;
  return -1;
}

function classOffsetForFormat(fmt: number): number {
  return fmt >= 6 ? 16 : 15;
}

self.onmessage = async (ev: MessageEvent<LazDecodeRequest>) => {
  try {
    const { wasmBinary, fileBuffer, maxPoints } = ev.data;
    const raw = new Uint8Array(fileBuffer);
    const hdrView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const hdr = readLasHeader(hdrView);
    const total = Math.max(0, hdr.pointCount);
    const cap = Math.max(10_000, maxPoints || 2_000_000);
    const stride = total > cap ? Math.ceil(total / cap) : 1;
    const targetCount = Math.ceil(total / stride);
    const rgbOff = rgbOffsetForFormat(hdr.pointFormat);
    const clsOff = classOffsetForFormat(hdr.pointFormat);
    const hasRgb = rgbOff >= 0 && rgbOff + 6 <= hdr.pointLen;

    const rawPos = new Float64Array(targetCount * 3);
    const colors = new Float32Array(targetCount * 3);
    const intensities = new Float32Array(targetCount);
    const classifications = new Float32Array(targetCount);
    let outIdx = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let minI = Infinity, maxI = -Infinity;
    let rgbMax = 1;

    const processPoint = (dv: DataView, base: number) => {
      const x = dv.getInt32(base, true) * hdr.scaleX + hdr.offX;
      const y = dv.getInt32(base + 4, true) * hdr.scaleY + hdr.offY;
      const z = dv.getInt32(base + 8, true) * hdr.scaleZ + hdr.offZ;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      rawPos[outIdx * 3] = x;
      rawPos[outIdx * 3 + 1] = y;
      rawPos[outIdx * 3 + 2] = z;
      const iv = dv.getUint16(base + 12, true);
      intensities[outIdx] = iv;
      if (iv < minI) minI = iv; if (iv > maxI) maxI = iv;
      classifications[outIdx] = dv.getUint8(base + clsOff) & 0x1f;
      if (hasRgb) {
        const r = dv.getUint16(base + rgbOff, true);
        const g = dv.getUint16(base + rgbOff + 2, true);
        const b = dv.getUint16(base + rgbOff + 4, true);
        if (r > rgbMax) rgbMax = r;
        if (g > rgbMax) rgbMax = g;
        if (b > rgbMax) rgbMax = b;
        colors[outIdx * 3] = r;
        colors[outIdx * 3 + 1] = g;
        colors[outIdx * 3 + 2] = b;
      } else {
        colors[outIdx * 3] = 0.72;
        colors[outIdx * 3 + 1] = 0.79;
        colors[outIdx * 3 + 2] = 0.88;
      }
      outIdx += 1;
    };

    if (hdr.compressed) {
      const laz = await createLazPerf({ wasmBinary });
      const filePtr = laz._malloc(raw.byteLength);
      laz.HEAPU8.set(raw, filePtr);
      const zip = new laz.LASZip();
      zip.open(filePtr, raw.byteLength);
      const ptPtr = laz._malloc(hdr.pointLen);
      const ptDv = new DataView(laz.HEAPU8.buffer, ptPtr, hdr.pointLen);
      for (let i = 0; i < total; i += 1) {
        zip.getPoint(ptPtr);
        if (i % stride === 0 && outIdx < targetCount) processPoint(ptDv, 0);
        if (i > 0 && i % 200_000 === 0) {
          self.postMessage({ type: 'progress', pct: Math.round((i / total) * 100) });
        }
      }
      zip.delete();
      laz._free(ptPtr);
      laz._free(filePtr);
    } else {
      for (let i = 0; i < total; i += stride) {
        const base = hdr.offsetToPoints + i * hdr.pointLen;
        if (base + hdr.pointLen > raw.byteLength || outIdx >= targetCount) break;
        processPoint(hdrView, base);
        if (outIdx > 0 && outIdx % 200_000 === 0) {
          self.postMessage({ type: 'progress', pct: Math.round((i / total) * 100) });
        }
      }
    }

    const cx = Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
    const cy = Number.isFinite(minY) ? (minY + maxY) * 0.5 : 0;
    const cz = Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0;
    const positions = new Float32Array(outIdx * 3);
    const rgbDiv = hasRgb ? (rgbMax > 255 ? 65535 : 255) : 1;
    const iSpan = maxI - minI || 1;
    for (let i = 0; i < outIdx; i += 1) {
      positions[i * 3] = rawPos[i * 3]! - cx;
      positions[i * 3 + 1] = rawPos[i * 3 + 1]! - cy;
      positions[i * 3 + 2] = rawPos[i * 3 + 2]! - cz;
      if (hasRgb) {
        colors[i * 3] = colors[i * 3]! / rgbDiv;
        colors[i * 3 + 1] = colors[i * 3 + 1]! / rgbDiv;
        colors[i * 3 + 2] = colors[i * 3 + 2]! / rgbDiv;
      }
      intensities[i] = maxI > minI ? (intensities[i]! - minI) / iSpan : 0.75;
    }

    const finalCols = colors.slice(0, outIdx * 3);
    const finalInt = intensities.slice(0, outIdx);
    const finalCls = classifications.slice(0, outIdx);
    const size = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
    self.postMessage(
      {
        type: 'done',
        positions: positions.buffer,
        colors: finalCols.buffer,
        intensities: finalInt.buffer,
        classifications: finalCls.buffer,
        totalPoints: total,
        displayedPoints: outIdx,
        hasRgb,
        hasIntensity: maxI > minI,
        hasClassification: true,
        bounds: {
          min: { x: minX, y: minY, z: minZ },
          max: { x: maxX, y: maxY, z: maxZ },
          center: { x: cx, y: cy, z: cz },
          size,
          radius: Math.max(1e-6, Math.hypot(size.x, size.y, size.z) * 0.5),
        },
      },
      [positions.buffer, finalCols.buffer, finalInt.buffer, finalCls.buffer],
    );
  } catch (err) {
    self.postMessage({ type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
};
