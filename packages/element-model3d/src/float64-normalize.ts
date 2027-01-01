/**
 * Float64 precision bounding box & origin shift normalization.
 * Eliminates WebGL Float32 jitter on large engineering / UTM / survey coordinates while
 * restoring exact Float64 measurements (`L × W × H`, caliper distance, pick coordinates).
 */

export interface Vec3d {
  x: number;
  y: number;
  z: number;
}

export interface Float64Bounds {
  min: Vec3d;
  max: Vec3d;
  center: Vec3d;
  size: Vec3d;
  radius: number;
}

export function createEmptyBounds(): Float64Bounds {
  return {
    min: { x: Infinity, y: Infinity, z: Infinity },
    max: { x: -Infinity, y: -Infinity, z: -Infinity },
    center: { x: 0, y: 0, z: 0 },
    size: { x: 0, y: 0, z: 0 },
    radius: 1,
  };
}

const MAX_F32 = 3.4e38;

export function finalizeBounds(min: Vec3d, max: Vec3d): Float64Bounds {
  if (
    !Number.isFinite(min.x) ||
    !Number.isFinite(min.y) ||
    !Number.isFinite(min.z) ||
    !Number.isFinite(max.x) ||
    !Number.isFinite(max.y) ||
    !Number.isFinite(max.z)
  ) {
    return {
      min: { x: 0, y: 0, z: 0 },
      max: { x: 1, y: 1, z: 1 },
      center: { x: 0.5, y: 0.5, z: 0.5 },
      size: { x: 1, y: 1, z: 1 },
      radius: 1,
    };
  }
  const center = {
    x: min.x * 0.5 + max.x * 0.5,
    y: min.y * 0.5 + max.y * 0.5,
    z: min.z * 0.5 + max.z * 0.5,
  };
  const dx = max.x - min.x;
  const dy = max.y - min.y;
  const dz = max.z - min.z;
  const size = {
    x: Number.isFinite(dx) ? Math.max(0, dx) : Number.MAX_VALUE,
    y: Number.isFinite(dy) ? Math.max(0, dy) : Number.MAX_VALUE,
    z: Number.isFinite(dz) ? Math.max(0, dz) : Number.MAX_VALUE,
  };
  const rawHalfRadius = Math.hypot(size.x * 0.5, size.y * 0.5, size.z * 0.5);
  const radius = Number.isFinite(rawHalfRadius)
    ? Math.max(1e-6, rawHalfRadius)
    : Number.MAX_VALUE * 0.5;
  return { min, max, center, size, radius };
}

export function computeBoundsFromFloat64Positions(positions: ArrayLike<number>): Float64Bounds {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const n = positions.length;
  for (let i = 0; i + 2 < n; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < min.x) min.x = x;
    if (y < min.y) min.y = y;
    if (z < min.z) min.z = z;
    if (x > max.x) max.x = x;
    if (y > max.y) max.y = y;
    if (z > max.z) max.z = z;
  }
  return finalizeBounds(min, max);
}

/** Shift Float64 coordinates to local origin (`x - center.x`, ...) and emit crisp Float32Array. */
export function shiftToLocalFloat32(
  positions: ArrayLike<number>,
  originOffset: Vec3d,
): Float32Array {
  const out = new Float32Array(positions.length);
  const clampF32 = (v: number): number => {
    if (!Number.isFinite(v)) return 0;
    if (v > MAX_F32) return MAX_F32;
    if (v < -MAX_F32) return -MAX_F32;
    return v;
  };
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const dx = positions[i]! - originOffset.x;
    const dy = positions[i + 1]! - originOffset.y;
    const dz = positions[i + 2]! - originOffset.z;
    out[i] = clampF32(dx);
    out[i + 1] = clampF32(dy);
    out[i + 2] = clampF32(dz);
  }
  return out;
}

export function distanceFloat64(a: Vec3d, b: Vec3d, _originOffset: Vec3d): number {
  void _originOffset;
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.hypot(dx, dy, dz);
}

export function formatDimension(val: number): string {
  if (!Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  if (abs >= 1000) return val.toFixed(1);
  if (abs >= 10) return val.toFixed(2);
  if (abs >= 0.1) return val.toFixed(3);
  return val.toFixed(4);
}
