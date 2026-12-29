/**
 * Shared persisted state & UI control types for `qipao.model3d`.
 * Persisted state stays compact and deterministic in Markdown (`state` JSON field).
 */

import type { ElevationRamp, PointColorMode } from './point-cloud-material.ts';
import type { Float64Bounds, Vec3d } from './float64-normalize.ts';

export type UpAxis = 'z' | 'y';
export type MeshRenderMode = 'shaded' | 'wireframe' | 'edges' | 'xray';
export type SectionAxis = 'none' | 'x' | 'y' | 'z';
export type OrthoView = 'front' | 'back' | 'left' | 'right' | 'top' | 'iso';
export type StepQuality = 'draft' | 'standard' | 'fine';
export type LazQuality = 'perf' | 'balanced' | 'fine';

export interface CameraBookmark {
  id: string;
  name: string;
  cam: [number, number, number];
  target: [number, number, number];
}

export interface SpatialPin {
  id: string;
  label: string;
  pos: [number, number, number]; // local shifted coords
  cam: [number, number, number];
  target: [number, number, number];
}

export interface Model3dPersistedState {
  up?: UpAxis;
  cam?: [number, number, number];
  target?: [number, number, number];
  mode?: MeshRenderMode;
  pointMode?: PointColorMode;
  pointRamp?: ElevationRamp;
  pointSize?: number;
  attenuation?: boolean;
  edl?: boolean;
  sectionAxis?: SectionAxis;
  sectionOffset?: number; // -1..1 normalized across bounds
  sectionFlip?: boolean;
  lazQuality?: LazQuality;
  stepQuality?: StepQuality;
  bookmarks?: CameraBookmark[];
  pins?: SpatialPin[];
  hiddenParts?: string[];
}

export interface Model3dStats {
  kind: 'mesh' | 'pointcloud';
  bounds: Float64Bounds;
  faceCount: number;
  displayedPoints: number;
  totalSourcePoints: number;
  partNames: string[];
  hasRgb: boolean;
  hasIntensity: boolean;
  hasClassification: boolean;
}

export const LAZ_MAX_POINTS: Record<LazQuality, number> = {
  perf: 1_000_000,
  balanced: 2_000_000,
  fine: 5_000_000,
};

export function detectFileExtension(nameOrHref?: string): string {
  if (!nameOrHref) return '';
  const clean = nameOrHref.split(/[?#]/)[0] ?? '';
  const stripped = clean.replace(/\.qpe$/i, '');
  const idx = stripped.lastIndexOf('.');
  return idx >= 0 ? stripped.slice(idx + 1).toLowerCase() : '';
}

export function isTierBLazExtension(ext: string): boolean {
  return ext === 'las' || ext === 'laz';
}

export function isTierCStepExtension(ext: string): boolean {
  return ext === 'step' || ext === 'stp' || ext === 'iges' || ext === 'igs';
}

export function defaultUpAxisForExt(ext: string): UpAxis {
  return ext === 'glb' || ext === 'gltf' ? 'y' : 'z';
}

export function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.max(min, Math.min(max, n));
}

export function asVec3Tuple(v: unknown): [number, number, number] | undefined {
  if (!Array.isArray(v) || v.length !== 3) return undefined;
  const a = Number(v[0]);
  const b = Number(v[1]);
  const c = Number(v[2]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return undefined;
  return [
    Math.round(a * 1000) / 1000,
    Math.round(b * 1000) / 1000,
    Math.round(c * 1000) / 1000,
  ];
}

export function worldToTuple(v: Vec3d): [number, number, number] {
  return [
    Math.round(v.x * 1000) / 1000,
    Math.round(v.y * 1000) / 1000,
    Math.round(v.z * 1000) / 1000,
  ];
}
