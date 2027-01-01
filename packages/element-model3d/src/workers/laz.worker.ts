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
  if (view.byteLength < 227) throw new Error('无效的 LAS/LAZ 文件头（长度不足 227 字节）');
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
    if (Number.isFinite(ext) && ext > 0) pointCount = ext;
  }
  const scaleX = view.getFloat64(131, true);
  const scaleY = view.getFloat64(139, true);
  const scaleZ = view.getFloat64(147, true);
  const offX = view.getFloat64(155, true);
  const offY = view.getFloat64(163, true);
  const offZ = view.getFloat64(171, true);
  if (
    !Number.isFinite(scaleX) ||
    !Number.isFinite(scaleY) ||
    !Number.isFinite(scaleZ) ||
    !Number.isFinite(offX) ||
    !Number.isFinite(offY) ||
    !Number.isFinite(offZ)
  ) {
    throw new Error('LAS_INVALID_SCALE_OR_OFFSET');
  }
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
    if (!Number.isFinite(hdr.pointLen) || hdr.pointLen < 20) {
      throw new Error('LAS_INVALID_POINT_LEN');
    }
    const MAX_TOTAL_BYTES = 160 * 1024 * 1024;
    const BYTES_PER_STORED_POINT = 3 * 8 + 3 * 4 + 4 + 4; // rawPos + colors + intensity + class = 44 B
    const availBytes = Math.max(0, raw.byteLength - hdr.offsetToPoints);
    const maxUncompPoints = hdr.compressed ? Math.max(0, hdr.pointCount) : Math.floor(availBytes / hdr.pointLen);
    const HARD_POINT_LIMIT = 20_000_000;
    const total = Math.max(
      0,
      Math.min(
        hdr.pointCount,
        hdr.compressed ? HARD_POINT_LIMIT : maxUncompPoints,
      ),
    );
    const memCap = Math.floor(MAX_TOTAL_BYTES / BYTES_PER_STORED_POINT);
    const cap = Math.max(10_000, Math.min(maxPoints || 2_000_000, 5_000_000, memCap));
    const stride = total > cap ? Math.ceil(total / cap) : 1;
    const targetCount = Math.ceil(total / stride);
    const rgbOff = rgbOffsetForFormat(hdr.pointFormat);
    const clsOff = classOffsetForFormat(hdr.pointFormat);
    const hasRgb = rgbOff >= 0 && rgbOff + 6 <= hdr.pointLen;

    let capacity = hdr.compressed ? Math.min(targetCount, 65_536) : targetCount;
    let rawPos = new Float64Array(capacity * 3);
    let colors = new Float32Array(capacity * 3);
    let intensities = new Float32Array(capacity);
    let classifications = new Float32Array(capacity);
    const growBuffers = () => {
      if (capacity >= targetCount) return;
      const nextCap = Math.min(targetCount, Math.max(capacity * 2, 65_536));
      const nextRaw = new Float64Array(nextCap * 3);
      nextRaw.set(rawPos.subarray(0, outIdx * 3));
      rawPos = nextRaw;
      const nextCol = new Float32Array(nextCap * 3);
      nextCol.set(colors.subarray(0, outIdx * 3));
      colors = nextCol;
      const nextInt = new Float32Array(nextCap);
      nextInt.set(intensities.subarray(0, outIdx));
      intensities = nextInt;
      const nextCls = new Float32Array(nextCap);
      nextCls.set(classifications.subarray(0, outIdx));
      classifications = nextCls;
      capacity = nextCap;
    };
    let outIdx = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let minI = Infinity, maxI = -Infinity;
    let rgbMax = 1;

    const processPoint = (dv: DataView, base: number) => {
      if (outIdx >= capacity) growBuffers();
      const x = dv.getInt32(base, true) * hdr.scaleX + hdr.offX;
      const y = dv.getInt32(base + 4, true) * hdr.scaleY + hdr.offY;
      const z = dv.getInt32(base + 8, true) * hdr.scaleZ + hdr.offZ;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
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
      if (!filePtr) throw new Error('LAS_OOM_FILE_BUFFER');
      let ptPtr = 0;
      let zip: InstanceType<typeof laz.LASZip> | null = null;
      try {
        laz.HEAPU8.set(raw, filePtr);
        zip = new laz.LASZip();
        zip.open(filePtr, raw.byteLength);
        ptPtr = laz._malloc(hdr.pointLen);
        if (!ptPtr) throw new Error('LAS_OOM_POINT_BUFFER');
        let ptDv = new DataView(laz.HEAPU8.buffer, ptPtr, hdr.pointLen);
        for (let i = 0; i < total; i += 1) {
          zip.getPoint(ptPtr);
          if (ptDv.buffer !== laz.HEAPU8.buffer) {
            ptDv = new DataView(laz.HEAPU8.buffer, ptPtr, hdr.pointLen);
          }
          if (i % stride === 0 && outIdx < targetCount) processPoint(ptDv, 0);
          if (i > 0 && i % 200_000 === 0) {
            self.postMessage({ type: 'progress', pct: Math.round((i / total) * 100) });
          }
        }
      } finally {
        zip?.delete();
        if (ptPtr) laz._free(ptPtr);
        laz._free(filePtr);
      }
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

    const hasValidBounds =
      outIdx > 0 &&
      Number.isFinite(minX) &&
      Number.isFinite(minY) &&
      Number.isFinite(minZ) &&
      Number.isFinite(maxX) &&
      Number.isFinite(maxY) &&
      Number.isFinite(maxZ);
    const safeMinX = hasValidBounds ? minX : 0;
    const safeMinY = hasValidBounds ? minY : 0;
    const safeMinZ = hasValidBounds ? minZ : 0;
    const safeMaxX = hasValidBounds ? maxX : 0;
    const safeMaxY = hasValidBounds ? maxY : 0;
    const safeMaxZ = hasValidBounds ? maxZ : 0;
    const cxRaw = safeMinX * 0.5 + safeMaxX * 0.5;
    const cyRaw = safeMinY * 0.5 + safeMaxY * 0.5;
    const czRaw = safeMinZ * 0.5 + safeMaxZ * 0.5;
    const cx = Number.isFinite(cxRaw) ? cxRaw : 0;
    const cy = Number.isFinite(cyRaw) ? cyRaw : 0;
    const cz = Number.isFinite(czRaw) ? czRaw : 0;
    const positions = new Float32Array(outIdx * 3);
    const rgbDiv = hasRgb ? (rgbMax > 255 ? 65535 : 255) : 1;
    const iSpan = maxI - minI || 1;
    for (let i = 0; i < outIdx; i += 1) {
      const fx = Math.fround(rawPos[i * 3]! - cx);
      const fy = Math.fround(rawPos[i * 3 + 1]! - cy);
      const fz = Math.fround(rawPos[i * 3 + 2]! - cz);
      positions[i * 3] = Number.isFinite(fx) ? fx : 0;
      positions[i * 3 + 1] = Number.isFinite(fy) ? fy : 0;
      positions[i * 3 + 2] = Number.isFinite(fz) ? fz : 0;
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
    const sx = safeMaxX - safeMinX;
    const sy = safeMaxY - safeMinY;
    const sz = safeMaxZ - safeMinZ;
    const size = {
      x: Number.isFinite(sx) ? sx : 0,
      y: Number.isFinite(sy) ? sy : 0,
      z: Number.isFinite(sz) ? sz : 0,
    };
    const radiusRaw = Math.hypot(size.x, size.y, size.z) * 0.5;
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
          min: { x: safeMinX, y: safeMinY, z: safeMinZ },
          max: { x: safeMaxX, y: safeMaxY, z: safeMaxZ },
          center: { x: cx, y: cy, z: cz },
          size,
          radius: Number.isFinite(radiusRaw) ? Math.max(1e-6, radiusRaw) : 1e-6,
        },
      },
      [positions.buffer, finalCols.buffer, finalInt.buffer, finalCls.buffer],
    );
  } catch (err) {
    self.postMessage({ type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
};
