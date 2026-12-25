import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAssetUrlResolver } from './asset-url-resolver.ts';
import { isSafeLiveUrl } from '@qipao/markdown';
import {
  drawMosaicOverlay,
  drawStepCounterSticker,
  drawTextAnnotationSticker,
  makeSketchRng,
  resolveSketchStrands,
  sketchMultiEllipse,
  sketchMultiLine,
  sketchMultiQuadArrow,
} from './whiteboard-sketch.ts';
import {
  finalizeWhiteboardExportBlob,
  hasAnyExportMetadata,
  triggerBlobDownload,
  type ImageExportMetadata,
  type WhiteboardExportBackground,
  type WhiteboardExportFormat,
} from './whiteboard-export.ts';

export type WhiteboardTool =
  | 'select'
  | 'pan'
  | 'pen'
  | 'highlighter'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'arrow'
  | 'counter'
  | 'text'
  | 'mosaic'
  | 'eraser';

export type WhiteboardShapeKind = 'rect' | 'ellipse' | 'diamond' | 'arrow';
export type WhiteboardArrowHead = 'end' | 'both' | 'none';
export type WhiteboardLineDash = 'solid' | 'dashed' | 'dotted';
export type WhiteboardImageFrame = 'none' | 'solid' | 'dashed' | 'polaroid' | 'sketch' | 'rounded';
export type WhiteboardViewMode = 'note' | 'editor' | 'fullscreen';

export interface WhiteboardStroke {
  /** Hex color or `'ink'` (adapts cleanly between dark and light themes). */
  c: string;
  /** Stroke base width in CSS px. */
  w: number;
  /** Tool mode. */
  t: 'pen' | 'highlighter';
  /** Flat array of rounded world-space coordinates: `[x0, y0, x1, y1, ...]`. */
  p: number[];
}

export type WhiteboardSnapAnchor = 't' | 'r' | 'b' | 'l';

export interface WhiteboardSnapBinding {
  /** Bound target kind: non-arrow shape (`s`), image (`i`), counter (`c`), mosaic (`m`). */
  k: 's' | 'i' | 'c' | 'm';
  id: number;
  /** Legacy cardinal edge midpoint (`t` / `r` / `b` / `l`). */
  a?: WhiteboardSnapAnchor;
  /** Normalized bounding-box coordinates (`0..1`) for arbitrary perimeter snapping. */
  u?: number;
  v?: number;
}

export interface WhiteboardShape {
  /** Deterministic seed for hand-drawn wobble (prevents stroke boiling across redraws). */
  id: number;
  k: WhiteboardShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  c: string;
  w: number;
  /** Optional quadratic Bezier control point for curved arrows (`k === 'arrow'`). */
  cx?: number;
  cy?: number;
  /** Arrow variant (`k === 'arrow'`). Defaults to `'end'`. */
  head?: WhiteboardArrowHead;
  /** Line dash style for shapes & arrows. Defaults to `'solid'`. */
  dash?: WhiteboardLineDash;
  /** Optional magnetic anchor bindings (`k === 'arrow'`). */
  from?: WhiteboardSnapBinding;
  to?: WhiteboardSnapBinding;
}

export interface WhiteboardImage {
  id: number;
  src: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Optional border/frame style around embedded image. Defaults to `'none'`. */
  frame?: WhiteboardImageFrame;
  /** Optional border/frame color (`'ink'` or hex). */
  fc?: string;
}

export interface WhiteboardCounter {
  id: number;
  x: number;
  y: number;
  /** Step numeral (`1..999`), inspired by `snap` CLI's `builtin.counter`. */
  n: number;
  c: string;
  r?: number;
}

export interface WhiteboardText {
  id: number;
  x: number;
  y: number;
  /** Readable text sticker, inspired by `snap` CLI's `builtin.text`. */
  text: string;
  c: string;
  fs?: number;
}

export interface WhiteboardMosaic {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Pixel block size in CSS px (`8`..`28`), inspired by `snap` CLI's `builtin.mosaic`. */
  bs?: number;
}

export interface WhiteboardData {
  v: 1;
  h: number;
  /** Optional infinite-canvas camera origin in world coordinates. */
  vx?: number;
  vy?: number;
  strokes: WhiteboardStroke[];
  shapes?: WhiteboardShape[];
  images?: WhiteboardImage[];
  counters?: WhiteboardCounter[];
  texts?: WhiteboardText[];
  mosaics?: WhiteboardMosaic[];
}

type WhiteboardScene = {
  strokes: WhiteboardStroke[];
  shapes: WhiteboardShape[];
  images: WhiteboardImage[];
  counters: WhiteboardCounter[];
  texts: WhiteboardText[];
  mosaics: WhiteboardMosaic[];
};

type SelectedItem =
  | { kind: 'shape'; id: number }
  | { kind: 'stroke'; index: number }
  | { kind: 'image'; id: number }
  | { kind: 'counter'; id: number }
  | { kind: 'text'; id: number }
  | { kind: 'mosaic'; id: number }
  | null;

type NonNullSelectedItem = Exclude<SelectedItem, null>;

type ShapeCorner = 'nw' | 'ne' | 'sw' | 'se';
type ArrowHandle = 'start' | 'end' | 'curve';
type BBox = readonly [minX: number, minY: number, maxX: number, maxY: number];

type DragAction =
  | { kind: 'none' }
  | { kind: 'pan'; startClientX: number; startClientY: number; origVx: number; origVy: number; moved: boolean }
  | { kind: 'marquee'; startX: number; startY: number; x: number; y: number; w: number; h: number; additive: boolean; baseSelection: NonNullSelectedItem[] }
  | { kind: 'stroke'; stroke: WhiteboardStroke }
  | { kind: 'shape'; shape: WhiteboardShape }
  | { kind: 'mosaic'; startX: number; startY: number; x: number; y: number; w: number; h: number }
  | { kind: 'erase'; dirty: boolean }
  | { kind: 'move-multi'; startX: number; startY: number; origScene: WhiteboardScene; items: NonNullSelectedItem[]; moved: boolean }
  | { kind: 'move-shape'; id: number; startX: number; startY: number; orig: WhiteboardShape; moved: boolean }
  | { kind: 'move-stroke'; index: number; startX: number; startY: number; orig: WhiteboardStroke; moved: boolean }
  | { kind: 'resize-shape'; id: number; corner: ShapeCorner; anchorX: number; anchorY: number; orig: WhiteboardShape; moved: boolean }
  | { kind: 'drag-arrow-handle'; id: number; handle: ArrowHandle; orig: WhiteboardShape; moved: boolean }
  | { kind: 'move-image'; id: number; startX: number; startY: number; orig: WhiteboardImage; moved: boolean }
  | { kind: 'resize-image'; id: number; startX: number; orig: WhiteboardImage; ratio: number; moved: boolean }
  | { kind: 'move-counter'; id: number; startX: number; startY: number; orig: WhiteboardCounter; moved: boolean }
  | { kind: 'move-text'; id: number; startX: number; startY: number; orig: WhiteboardText; moved: boolean }
  | { kind: 'move-mosaic'; id: number; startX: number; startY: number; orig: WhiteboardMosaic; moved: boolean };

export const EMPTY_WHITEBOARD_BLOCK = '```whiteboard\n{"v":1,"h":300,"strokes":[]}\n```';

const WHITEBOARD_FENCE_RE = /^```whiteboard[ \t]*\n([\s\S]*?)\n?```[ \t]*$/;
const SAFE_COLOR_RE = /^(?:ink|#[0-9a-fA-F]{3,8})$/;
const MAX_STROKES = 2000;
const MAX_SHAPES = 500;
const MAX_IMAGES = 40;
const MAX_POINTS_PER_STROKE = 4000;
const MAX_UNDO = 60;
const MIN_HEIGHT = 200;
const MAX_HEIGHT = 760;
const CULL_PAD = 48;
const IMAGE_PREFETCH_PAD = 320;
const MAX_CACHED_IMAGES = 24;
const globalWhiteboardImgCache = new Map<string, HTMLImageElement>();
const GRID_STEP = 28;
const MAX_CAM_COORD = 100_000;

const COLOR_SWATCHES: ReadonlyArray<{ id: string; label: string; dark: string; light: string }> = [
  { id: 'ink', label: '墨色', dark: '#f0f1f3', light: '#1f2328' },
  { id: '#6aa8f8', label: '蓝色', dark: '#6aa8f8', light: '#2563eb' },
  { id: '#34d399', label: '绿色', dark: '#34d399', light: '#059669' },
  { id: '#f59e0b', label: '琥珀', dark: '#f59e0b', light: '#d97706' },
  { id: '#f87171', label: '珊瑚红', dark: '#f87171', light: '#dc2626' },
];

const WIDTH_PRESETS: ReadonlyArray<{ value: number; dot: number; label: string }> = [
  { value: 2, dot: 5, label: '细' },
  { value: 4, dot: 8, label: '中' },
  { value: 7, dot: 11, label: '粗' },
];

const IMAGE_FRAME_OPTIONS: ReadonlyArray<{ id: WhiteboardImageFrame; label: string }> = [
  { id: 'none', label: '无框' },
  { id: 'solid', label: '细线' },
  { id: 'dashed', label: '虚线' },
  { id: 'rounded', label: '圆角卡' },
  { id: 'sketch', label: '手绘框' },
  { id: 'polaroid', label: '拍立得' },
];

const ARROW_HEAD_OPTIONS: ReadonlyArray<{ id: WhiteboardArrowHead; label: string }> = [
  { id: 'end', label: '单向' },
  { id: 'both', label: '双向' },
  { id: 'none', label: '直线' },
];

const LINE_DASH_OPTIONS: ReadonlyArray<{ id: WhiteboardLineDash; label: string }> = [
  { id: 'solid', label: '实线' },
  { id: 'dashed', label: '虚线' },
  { id: 'dotted', label: '点线' },
];

let seedCounter = 1;
function nextSeedId(): number {
  seedCounter = (seedCounter + 1) & 0x7fffffff;
  return (Math.floor(Date.now() % 1000000) * 1000 + seedCounter) & 0x7fffffff || 1;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clampCam(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(-MAX_CAM_COORD, Math.min(MAX_CAM_COORD, Math.round(n)));
}

function isArrowHead(v: unknown): v is WhiteboardArrowHead {
  return v === 'end' || v === 'both' || v === 'none';
}

function isLineDash(v: unknown): v is WhiteboardLineDash {
  return v === 'solid' || v === 'dashed' || v === 'dotted';
}

function isImageFrame(v: unknown): v is WhiteboardImageFrame {
  return (
    v === 'none' ||
    v === 'solid' ||
    v === 'dashed' ||
    v === 'polaroid' ||
    v === 'sketch' ||
    v === 'rounded'
  );
}

export function isWhiteboardCodeBlock(raw: string): boolean {
  return WHITEBOARD_FENCE_RE.test((raw ?? '').trim());
}

export function parseWhiteboardBlock(raw: string): WhiteboardData {
  const m = WHITEBOARD_FENCE_RE.exec((raw ?? '').trim());
  const body = m?.[1]?.trim() ?? '';
  if (!body) return { v: 1, h: 300, strokes: [] };
  try {
    const parsed = JSON.parse(body) as {
      v?: unknown;
      h?: unknown;
      vx?: unknown;
      vy?: unknown;
      strokes?: unknown;
      shapes?: unknown;
      images?: unknown;
      counters?: unknown;
      texts?: unknown;
      mosaics?: unknown;
    };
    const h =
      typeof parsed.h === 'number' && Number.isFinite(parsed.h)
        ? Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(parsed.h)))
        : 300;
    const vx = typeof parsed.vx === 'number' ? clampCam(parsed.vx) : 0;
    const vy = typeof parsed.vy === 'number' ? clampCam(parsed.vy) : 0;
    const strokes: WhiteboardStroke[] = [];
    if (Array.isArray(parsed.strokes)) {
      for (const s of parsed.strokes.slice(0, MAX_STROKES)) {
        if (!s || typeof s !== 'object') continue;
        const rec = s as { c?: unknown; w?: unknown; t?: unknown; p?: unknown };
        if (!Array.isArray(rec.p) || rec.p.length < 2) continue;
        const c = typeof rec.c === 'string' && SAFE_COLOR_RE.test(rec.c) ? rec.c : 'ink';
        const w =
          typeof rec.w === 'number' && Number.isFinite(rec.w)
            ? Math.max(1, Math.min(32, round1(rec.w)))
            : 3;
        const t: 'pen' | 'highlighter' = rec.t === 'highlighter' ? 'highlighter' : 'pen';
        const p: number[] = [];
        const lim = Math.min(rec.p.length - (rec.p.length % 2), MAX_POINTS_PER_STROKE * 2);
        for (let i = 0; i < lim; i += 1) {
          const val = rec.p[i];
          p.push(typeof val === 'number' && Number.isFinite(val) ? round1(val) : 0);
        }
        if (p.length >= 2) strokes.push({ c, w, t, p });
      }
    }
    const shapes: WhiteboardShape[] = [];
    if (Array.isArray(parsed.shapes)) {
      for (let idx = 0; idx < Math.min(parsed.shapes.length, MAX_SHAPES); idx += 1) {
        const s = parsed.shapes[idx];
        if (!s || typeof s !== 'object') continue;
        const rec = s as {
          id?: unknown;
          k?: unknown;
          x1?: unknown;
          y1?: unknown;
          x2?: unknown;
          y2?: unknown;
          c?: unknown;
          w?: unknown;
          cx?: unknown;
          cy?: unknown;
          head?: unknown;
          dash?: unknown;
        };
        const k = rec.k;
        if (k !== 'rect' && k !== 'ellipse' && k !== 'diamond' && k !== 'arrow') continue;
        if (
          typeof rec.x1 !== 'number' || !Number.isFinite(rec.x1) ||
          typeof rec.y1 !== 'number' || !Number.isFinite(rec.y1) ||
          typeof rec.x2 !== 'number' || !Number.isFinite(rec.x2) ||
          typeof rec.y2 !== 'number' || !Number.isFinite(rec.y2)
        ) {
          continue;
        }
        const id =
          typeof rec.id === 'number' && Number.isFinite(rec.id) && rec.id > 0
            ? Math.round(rec.id)
            : idx + 1;
        const c = typeof rec.c === 'string' && SAFE_COLOR_RE.test(rec.c) ? rec.c : 'ink';
        const w =
          typeof rec.w === 'number' && Number.isFinite(rec.w)
            ? Math.max(1, Math.min(32, round1(rec.w)))
            : 2;
        const hasCtrl =
          k === 'arrow' &&
          typeof rec.cx === 'number' && Number.isFinite(rec.cx) &&
          typeof rec.cy === 'number' && Number.isFinite(rec.cy);
        const head = k === 'arrow' && isArrowHead(rec.head) && rec.head !== 'end' ? rec.head : undefined;
        const dash = isLineDash(rec.dash) && rec.dash !== 'solid' ? rec.dash : undefined;
        const recSnap = rec as { from?: unknown; to?: unknown };
        const from = k === 'arrow' ? parseSnapBinding(recSnap.from) : undefined;
        const to = k === 'arrow' ? parseSnapBinding(recSnap.to) : undefined;
        shapes.push({
          id,
          k,
          x1: round1(rec.x1),
          y1: round1(rec.y1),
          x2: round1(rec.x2),
          y2: round1(rec.y2),
          c,
          w,
          ...(hasCtrl ? { cx: round1(rec.cx as number), cy: round1(rec.cy as number) } : {}),
          ...(head ? { head } : {}),
          ...(dash ? { dash } : {}),
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
        });
      }
    }
    const images: WhiteboardImage[] = [];
    if (Array.isArray(parsed.images)) {
      for (let idx = 0; idx < Math.min(parsed.images.length, MAX_IMAGES); idx += 1) {
        const im = parsed.images[idx];
        if (!im || typeof im !== 'object') continue;
        const rec = im as {
          id?: unknown;
          src?: unknown;
          x?: unknown;
          y?: unknown;
          w?: unknown;
          h?: unknown;
          frame?: unknown;
          fc?: unknown;
        };
        if (typeof rec.src !== 'string' || !isSafeLiveUrl(rec.src)) continue;
        if (
          typeof rec.x !== 'number' || !Number.isFinite(rec.x) ||
          typeof rec.y !== 'number' || !Number.isFinite(rec.y) ||
          typeof rec.w !== 'number' || !Number.isFinite(rec.w) || rec.w <= 0 ||
          typeof rec.h !== 'number' || !Number.isFinite(rec.h) || rec.h <= 0
        ) {
          continue;
        }
        const id =
          typeof rec.id === 'number' && Number.isFinite(rec.id) && rec.id > 0
            ? Math.round(rec.id)
            : idx + 1;
        const frame = isImageFrame(rec.frame) && rec.frame !== 'none' ? rec.frame : undefined;
        const fc = typeof rec.fc === 'string' && SAFE_COLOR_RE.test(rec.fc) ? rec.fc : undefined;
        images.push({
          id,
          src: rec.src,
          x: round1(rec.x),
          y: round1(rec.y),
          w: round1(Math.max(24, Math.min(2400, rec.w))),
          h: round1(Math.max(24, Math.min(2400, rec.h))),
          ...(frame ? { frame } : {}),
          ...(fc ? { fc } : {}),
        });
      }
    }
    const counters: WhiteboardCounter[] = [];
    if (Array.isArray(parsed.counters)) {
      for (let idx = 0; idx < Math.min(parsed.counters.length, 200); idx += 1) {
        const rec = parsed.counters[idx] as { id?: unknown; x?: unknown; y?: unknown; n?: unknown; c?: unknown; r?: unknown } | null;
        if (!rec || typeof rec !== 'object') continue;
        if (typeof rec.x !== 'number' || !Number.isFinite(rec.x) || typeof rec.y !== 'number' || !Number.isFinite(rec.y)) continue;
        const n = typeof rec.n === 'number' && Number.isFinite(rec.n) ? Math.max(1, Math.min(999, Math.round(rec.n))) : idx + 1;
        const c = typeof rec.c === 'string' && SAFE_COLOR_RE.test(rec.c) ? rec.c : '#f87171';
        const r = typeof rec.r === 'number' && Number.isFinite(rec.r) ? Math.max(10, Math.min(36, round1(rec.r))) : 15;
        const id = typeof rec.id === 'number' && Number.isFinite(rec.id) && rec.id > 0 ? Math.round(rec.id) : idx + 1;
        counters.push({ id, x: round1(rec.x), y: round1(rec.y), n, c, r });
      }
    }
    const texts: WhiteboardText[] = [];
    if (Array.isArray(parsed.texts)) {
      for (let idx = 0; idx < Math.min(parsed.texts.length, 200); idx += 1) {
        const rec = parsed.texts[idx] as { id?: unknown; x?: unknown; y?: unknown; text?: unknown; c?: unknown; fs?: unknown } | null;
        if (!rec || typeof rec !== 'object' || typeof rec.text !== 'string' || !rec.text.trim()) continue;
        if (typeof rec.x !== 'number' || !Number.isFinite(rec.x) || typeof rec.y !== 'number' || !Number.isFinite(rec.y)) continue;
        const c = typeof rec.c === 'string' && SAFE_COLOR_RE.test(rec.c) ? rec.c : 'ink';
        const fs = typeof rec.fs === 'number' && Number.isFinite(rec.fs) ? Math.max(12, Math.min(48, Math.round(rec.fs))) : 16;
        const id = typeof rec.id === 'number' && Number.isFinite(rec.id) && rec.id > 0 ? Math.round(rec.id) : idx + 1;
        texts.push({ id, x: round1(rec.x), y: round1(rec.y), text: rec.text.slice(0, 120), c, fs });
      }
    }
    const mosaics: WhiteboardMosaic[] = [];
    if (Array.isArray(parsed.mosaics)) {
      for (let idx = 0; idx < Math.min(parsed.mosaics.length, 100); idx += 1) {
        const rec = parsed.mosaics[idx] as { id?: unknown; x?: unknown; y?: unknown; w?: unknown; h?: unknown; bs?: unknown } | null;
        if (!rec || typeof rec !== 'object') continue;
        if (
          typeof rec.x !== 'number' || !Number.isFinite(rec.x) ||
          typeof rec.y !== 'number' || !Number.isFinite(rec.y) ||
          typeof rec.w !== 'number' || !Number.isFinite(rec.w) || rec.w < 4 ||
          typeof rec.h !== 'number' || !Number.isFinite(rec.h) || rec.h < 4
        ) continue;
        const bs = typeof rec.bs === 'number' && Number.isFinite(rec.bs) ? Math.max(6, Math.min(36, Math.round(rec.bs))) : 12;
        const id = typeof rec.id === 'number' && Number.isFinite(rec.id) && rec.id > 0 ? Math.round(rec.id) : idx + 1;
        mosaics.push({ id, x: round1(rec.x), y: round1(rec.y), w: round1(Math.min(2400, rec.w)), h: round1(Math.min(2400, rec.h)), bs });
      }
    }
    return {
      v: 1,
      h,
      ...(vx !== 0 ? { vx } : {}),
      ...(vy !== 0 ? { vy } : {}),
      strokes,
      ...(shapes.length > 0 ? { shapes } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(counters.length > 0 ? { counters } : {}),
      ...(texts.length > 0 ? { texts } : {}),
      ...(mosaics.length > 0 ? { mosaics } : {}),
    };
  } catch {
    return { v: 1, h: 300, strokes: [] };
  }
}

export function serializeWhiteboardBlock(data: WhiteboardData): string {
  const cleanShapes = (data.shapes ?? []).slice(-MAX_SHAPES).map((sh) => {
    const out: WhiteboardShape = {
      id: sh.id,
      k: sh.k,
      x1: sh.x1,
      y1: sh.y1,
      x2: sh.x2,
      y2: sh.y2,
      c: sh.c,
      w: sh.w,
    };
    if (sh.k === 'arrow' && typeof sh.cx === 'number' && typeof sh.cy === 'number') {
      out.cx = sh.cx;
      out.cy = sh.cy;
    }
    if (sh.k === 'arrow' && sh.head && sh.head !== 'end') out.head = sh.head;
    if (sh.dash && sh.dash !== 'solid') out.dash = sh.dash;
    if (sh.k === 'arrow' && sh.from) out.from = sh.from;
    if (sh.k === 'arrow' && sh.to) out.to = sh.to;
    return out;
  });
  const cleanImages = (data.images ?? [])
    .filter((im) => isSafeLiveUrl(im.src))
    .slice(-MAX_IMAGES)
    .map((im) => ({
      id: im.id,
      src: im.src,
      x: im.x,
      y: im.y,
      w: im.w,
      h: im.h,
      ...(im.frame && im.frame !== 'none' ? { frame: im.frame } : {}),
      ...(im.fc ? { fc: im.fc } : {}),
    }));
  const cleanCounters = (data.counters ?? []).slice(-200).map((ct) => ({
    id: ct.id, x: ct.x, y: ct.y, n: ct.n, c: ct.c, ...(ct.r && ct.r !== 15 ? { r: ct.r } : {}),
  }));
  const cleanTexts = (data.texts ?? []).filter((t) => t.text.trim()).slice(-200).map((t) => ({
    id: t.id, x: t.x, y: t.y, text: t.text.slice(0, 120), c: t.c, ...(t.fs && t.fs !== 16 ? { fs: t.fs } : {}),
  }));
  const cleanMosaics = (data.mosaics ?? []).filter((m) => m.w >= 4 && m.h >= 4).slice(-100).map((m) => ({
    id: m.id, x: m.x, y: m.y, w: m.w, h: m.h, ...(m.bs && m.bs !== 12 ? { bs: m.bs } : {}),
  }));
  const vx = data.vx ? clampCam(data.vx) : 0;
  const vy = data.vy ? clampCam(data.vy) : 0;
  const clean: WhiteboardData = {
    v: 1,
    h: Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(data.h))),
    ...(vx !== 0 ? { vx } : {}),
    ...(vy !== 0 ? { vy } : {}),
    strokes: data.strokes.slice(-MAX_STROKES),
    ...(cleanShapes.length > 0 ? { shapes: cleanShapes } : {}),
    ...(cleanImages.length > 0 ? { images: cleanImages } : {}),
    ...(cleanCounters.length > 0 ? { counters: cleanCounters } : {}),
    ...(cleanTexts.length > 0 ? { texts: cleanTexts } : {}),
    ...(cleanMosaics.length > 0 ? { mosaics: cleanMosaics } : {}),
  };
  return `\`\`\`whiteboard\n${JSON.stringify(clean)}\n\`\`\``;
}

function resolveStrokeColor(color: string, colorScheme: 'dark' | 'light'): string {
  if (color === 'ink') return colorScheme === 'light' ? '#1f2328' : '#f0f1f3';
  return color;
}

function applyLineDash(ctx: CanvasRenderingContext2D, dash: WhiteboardLineDash | undefined, width: number): void {
  if (dash === 'dashed') ctx.setLineDash([Math.max(8, width * 3.5), Math.max(6, width * 2.5)]);
  else if (dash === 'dotted') ctx.setLineDash([Math.max(1, width * 0.6), Math.max(5, width * 2.2)]);
  else ctx.setLineDash([]);
}

function getStrokeBBox(stroke: WhiteboardStroke, cache: WeakMap<WhiteboardStroke, BBox>): BBox {
  const hit = cache.get(stroke);
  if (hit) return hit;
  const pts = stroke.p;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i]!;
    const y = pts[i + 1]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const pad = stroke.t === 'highlighter' ? Math.max(12, stroke.w * 2.5) : stroke.w + 4;
  const box: BBox = [minX - pad, minY - pad, maxX + pad, maxY + pad];
  cache.set(stroke, box);
  return box;
}

function getArrowControlPoint(shape: WhiteboardShape): [number, number] {
  if (typeof shape.cx === 'number' && typeof shape.cy === 'number') {
    return [shape.cx, shape.cy];
  }
  return [(shape.x1 + shape.x2) / 2, (shape.y1 + shape.y2) / 2];
}

function getArrowMidpoint(shape: WhiteboardShape): [number, number] {
  const [cx, cy] = getArrowControlPoint(shape);
  return [
    0.25 * shape.x1 + 0.5 * cx + 0.25 * shape.x2,
    0.25 * shape.y1 + 0.5 * cy + 0.25 * shape.y2,
  ];
}

function getShapeBBox(shape: WhiteboardShape): BBox {
  const pad = Math.max(24, shape.w + 18);
  if (shape.k === 'arrow') {
    const [cx, cy] = getArrowControlPoint(shape);
    const minX = Math.min(shape.x1, shape.x2, cx) - pad;
    const minY = Math.min(shape.y1, shape.y2, cy) - pad;
    const maxX = Math.max(shape.x1, shape.x2, cx) + pad;
    const maxY = Math.max(shape.y1, shape.y2, cy) + pad;
    return [minX, minY, maxX, maxY];
  }
  return [
    Math.min(shape.x1, shape.x2) - pad,
    Math.min(shape.y1, shape.y2) - pad,
    Math.max(shape.x1, shape.x2) + pad,
    Math.max(shape.y1, shape.y2) + pad,
  ];
}

/** Tight visual bounds (without culling pad) so contextual micro-bar hugs the selected element snugly. */
function getTightShapeBBox(shape: WhiteboardShape): BBox {
  const pad = Math.max(6, Math.round(shape.w * 0.5) + 5);
  if (shape.k === 'arrow') {
    const [mx, my] = getArrowMidpoint(shape);
    return [
      Math.min(shape.x1, shape.x2, mx) - pad,
      Math.min(shape.y1, shape.y2, my) - pad,
      Math.max(shape.x1, shape.x2, mx) + pad,
      Math.max(shape.y1, shape.y2, my) + pad,
    ];
  }
  return [
    Math.min(shape.x1, shape.x2) - pad,
    Math.min(shape.y1, shape.y2) - pad,
    Math.max(shape.x1, shape.x2) + pad,
    Math.max(shape.y1, shape.y2) + pad,
  ];
}

function getTightImageBBox(img: WhiteboardImage): BBox {
  if (img.frame === 'polaroid') return [img.x - 10, img.y - 10, img.x + img.w + 10, img.y + img.h + 34];
  if (img.frame === 'rounded' || img.frame === 'sketch') {
    return [img.x - 8, img.y - 8, img.x + img.w + 8, img.y + img.h + 8];
  }
  return [img.x - 2, img.y - 2, img.x + img.w + 2, img.y + img.h + 2];
}

function getImageBBox(img: WhiteboardImage): BBox {
  if (img.frame === 'polaroid') return [img.x - 14, img.y - 14, img.x + img.w + 14, img.y + img.h + 44];
  if (img.frame === 'rounded' || img.frame === 'sketch') {
    return [img.x - 12, img.y - 12, img.x + img.w + 12, img.y + img.h + 12];
  }
  return [img.x - 8, img.y - 8, img.x + img.w + 8, img.y + img.h + 8];
}

function bboxIntersects(box: BBox, minX: number, minY: number, maxX: number, maxY: number): boolean {
  return box[2] >= minX && box[0] <= maxX && box[3] >= minY && box[1] <= maxY;
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  totalLen: number,
  baseW: number,
  rng: () => number,
): void {
  const tx = tipX - fromX;
  const ty = tipY - fromY;
  if (Math.hypot(tx, ty) < 0.5 || totalLen < 6) return;
  const ang = Math.atan2(ty, tx);
  const headLen = Math.max(12, Math.min(26, totalLen * 0.24 + baseW * 0.9));
  const spread = 0.46;
  const lx = tipX - headLen * Math.cos(ang - spread);
  const ly = tipY - headLen * Math.sin(ang - spread);
  const rx = tipX - headLen * Math.cos(ang + spread);
  const ry = tipY - headLen * Math.sin(ang + spread);
  ctx.setLineDash([]);
  sketchMultiLine(ctx, tipX, tipY, lx, ly, rng, baseW, 1.15);
  sketchMultiLine(ctx, tipX, tipY, rx, ry, rng, baseW, 1.15);
}

function getShapeCornerPoints(shape: WhiteboardShape): Record<ShapeCorner, [number, number]> {
  const left = Math.min(shape.x1, shape.x2);
  const top = Math.min(shape.y1, shape.y2);
  const right = Math.max(shape.x1, shape.x2);
  const bottom = Math.max(shape.y1, shape.y2);
  return {
    nw: [left - 5, top - 5],
    ne: [right + 5, top - 5],
    sw: [left - 5, bottom + 5],
    se: [right + 5, bottom + 5],
  };
}

function drawHandleDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  fill: string,
  ring = '#ffffff',
  radius = 5.2,
): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.fillStyle = fill;
  ctx.strokeStyle = ring;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawImageWithFrame(
  ctx: CanvasRenderingContext2D,
  img: WhiteboardImage,
  el: HTMLImageElement | undefined,
  colorScheme: 'dark' | 'light',
): void {
  const frame = img.frame ?? 'none';
  const strokeColor = resolveStrokeColor(img.fc ?? 'ink', colorScheme);

  // Frame backing (drawn behind image)
  if (frame === 'polaroid') {
    ctx.save();
    ctx.shadowColor = colorScheme === 'light' ? 'rgba(15,23,42,0.18)' : 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = colorScheme === 'light' ? '#ffffff' : '#eceef1';
    drawRoundedRectPath(ctx, img.x - 10, img.y - 10, img.w + 20, img.h + 44, 6);
    ctx.fill();
    ctx.restore();
    if (img.fc) {
      ctx.save();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.6;
      drawRoundedRectPath(ctx, img.x - 10, img.y - 10, img.w + 20, img.h + 44, 6);
      ctx.stroke();
      ctx.restore();
    }
  } else if (frame === 'rounded') {
    ctx.save();
    ctx.fillStyle = colorScheme === 'light' ? 'rgba(255,255,255,0.92)' : 'rgba(34,37,42,0.92)';
    drawRoundedRectPath(ctx, img.x - 8, img.y - 8, img.w + 16, img.h + 16, 14);
    ctx.fill();
    ctx.strokeStyle = img.fc
      ? strokeColor
      : colorScheme === 'light'
        ? 'rgba(15,23,42,0.18)'
        : 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // Clipped image content
  ctx.save();
  const radius = frame === 'polaroid' ? 2 : frame === 'rounded' ? 9 : 8;
  drawRoundedRectPath(ctx, img.x, img.y, img.w, img.h, radius);
  if (el && el.complete && el.naturalWidth > 0) {
    ctx.clip();
    ctx.drawImage(el, img.x, img.y, img.w, img.h);
  } else {
    ctx.fillStyle = colorScheme === 'light' ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.06)';
    ctx.fill();
  }
  ctx.restore();

  // Frame outline overlay
  if (frame === 'solid' || frame === 'dashed') {
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    if (frame === 'dashed') ctx.setLineDash([7, 5]);
    drawRoundedRectPath(ctx, img.x - 2, img.y - 2, img.w + 4, img.h + 4, 9);
    ctx.stroke();
    ctx.restore();
  } else if (frame === 'sketch') {
    const rng = makeSketchRng(img.id * 31 + 7);
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const x1 = img.x - 4;
    const y1 = img.y - 4;
    const x2 = img.x + img.w + 4;
    const y2 = img.y + img.h + 4;
    sketchMultiLine(ctx, x1, y1, x2, y1, rng, 4, 1.9);
    sketchMultiLine(ctx, x2, y1, x2, y2, rng, 4, 1.9);
    sketchMultiLine(ctx, x2, y2, x1, y2, rng, 4, 1.9);
    sketchMultiLine(ctx, x1, y2, x1, y1, rng, 4, 1.9);
    ctx.restore();
  }
}

function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: WhiteboardShape,
  colorScheme: 'dark' | 'light',
  selected: boolean,
  hovered = false,
): void {
  const rng = makeSketchRng(shape.id);
  const color = resolveStrokeColor(shape.c, colorScheme);
  const accent = colorScheme === 'light' ? '#2563eb' : '#6aa8f8';
  const left = Math.min(shape.x1, shape.x2);
  const top = Math.min(shape.y1, shape.y2);
  const right = Math.max(shape.x1, shape.x2);
  const bottom = Math.max(shape.y1, shape.y2);
  const w = right - left;
  const h = bottom - top;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  applyLineDash(ctx, shape.dash, Math.max(2, shape.w * 0.5));

  if (shape.k === 'rect') {
    const rough = Math.min(2.4, Math.max(1.0, Math.min(w, h) * 0.022));
    sketchMultiLine(ctx, left, top, right, top, rng, shape.w, rough);
    sketchMultiLine(ctx, right, top, right, bottom, rng, shape.w, rough);
    sketchMultiLine(ctx, right, bottom, left, bottom, rng, shape.w, rough);
    sketchMultiLine(ctx, left, bottom, left, top, rng, shape.w, rough);
  } else if (shape.k === 'diamond') {
    const mx = (left + right) / 2;
    const my = (top + bottom) / 2;
    const rough = Math.min(2.4, Math.max(1.0, Math.min(w, h) * 0.022));
    sketchMultiLine(ctx, mx, top, right, my, rng, shape.w, rough);
    sketchMultiLine(ctx, right, my, mx, bottom, rng, shape.w, rough);
    sketchMultiLine(ctx, mx, bottom, left, my, rng, shape.w, rough);
    sketchMultiLine(ctx, left, my, mx, top, rng, shape.w, rough);
  } else if (shape.k === 'ellipse') {
    sketchMultiEllipse(
      ctx,
      (left + right) / 2,
      (top + bottom) / 2,
      Math.max(1, w / 2),
      Math.max(1, h / 2),
      rng,
      shape.w,
    );
  } else if (shape.k === 'arrow') {
    const [cx, cy] = getArrowControlPoint(shape);
    const curved = typeof shape.cx === 'number' && typeof shape.cy === 'number';
    const len = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
    const headMode: WhiteboardArrowHead = shape.head ?? 'end';
    if (curved) {
      sketchMultiQuadArrow(ctx, shape.x1, shape.y1, cx, cy, shape.x2, shape.y2, rng, shape.w, 1.5);
    } else {
      sketchMultiLine(ctx, shape.x1, shape.y1, shape.x2, shape.y2, rng, shape.w, 1.65);
    }
    if (headMode === 'end' || headMode === 'both') {
      drawArrowHead(ctx, shape.x2, shape.y2, cx, cy, len, shape.w, rng);
    }
    if (headMode === 'both') {
      drawArrowHead(ctx, shape.x1, shape.y1, cx, cy, len, shape.w, rng);
    }
  }

  if (selected || hovered) {
    ctx.save();
    ctx.lineWidth = selected ? 1.25 : 1.0;
    ctx.strokeStyle = selected
      ? accent
      : colorScheme === 'light'
        ? 'rgba(37,99,235,0.45)'
        : 'rgba(106,168,248,0.45)';
    if (shape.k === 'arrow') {
      const [mx, my] = getArrowMidpoint(shape);
      if (selected) {
        drawHandleDot(ctx, shape.x1, shape.y1, accent);
        drawHandleDot(ctx, shape.x2, shape.y2, accent);
        drawHandleDot(ctx, mx, my, colorScheme === 'light' ? '#f59e0b' : '#fbbf24', '#ffffff', 5.6);
      } else {
        drawHandleDot(ctx, mx, my, 'rgba(251,191,36,0.78)', '#ffffff', 4.4);
      }
    } else {
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(left - 5, top - 5, w + 10, h + 10);
      ctx.setLineDash([]);
      if (selected) {
        const corners = getShapeCornerPoints(shape);
        for (const key of ['nw', 'ne', 'sw', 'se'] as const) {
          drawHandleDot(ctx, corners[key][0], corners[key][1], accent);
        }
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: WhiteboardStroke,
  colorScheme: 'dark' | 'light',
): void {
  const pts = stroke.p;
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = resolveStrokeColor(stroke.c, colorScheme);
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (stroke.t === 'highlighter') {
    ctx.globalAlpha = colorScheme === 'light' ? 0.34 : 0.3;
    ctx.lineWidth = Math.max(10, stroke.w * 4);
    if (pts.length === 2) {
      ctx.beginPath();
      ctx.arc(pts[0]!, pts[1]!, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0]!, pts[1]!);
    for (let i = 2; i < pts.length - 2; i += 2) {
      const mx = (pts[i]! + pts[i + 2]!) / 2;
      const my = (pts[i + 1]! + pts[i + 3]!) / 2;
      ctx.quadraticCurveTo(pts[i]!, pts[i + 1]!, mx, my);
    }
    ctx.lineTo(pts[pts.length - 2]!, pts[pts.length - 1]!);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Freehand pen: render multi-strand fine ink lines instead of a single blunt bar
  const strands = resolveSketchStrands(stroke.w);
  const seed =
    ((pts.length * 2654435761) ^ Math.round(pts[0]! * 13) ^ Math.round(pts[1]! * 31)) >>> 0;
  const rng = makeSketchRng(seed || 1);
  if (pts.length === 2) {
    for (let s = 0; s < strands.length; s += 1) {
      const st = strands[s]!;
      ctx.globalAlpha = st.alpha;
      ctx.beginPath();
      ctx.arc(
        pts[0]! + (rng() - 0.5) * st.spread,
        pts[1]! + (rng() - 0.5) * st.spread,
        Math.max(0.7, st.lineWidth * 0.72),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  for (let s = 0; s < strands.length; s += 1) {
    const st = strands[s]!;
    const biasX =
      strands.length === 1 ? 0 : ((s / (strands.length - 1)) * 2 - 1) * st.spread * 0.42;
    const biasY =
      strands.length === 1 ? 0 : ((s % 2 === 0 ? 1 : -1) * st.spread * 0.34);
    ctx.lineWidth = st.lineWidth;
    ctx.globalAlpha = st.alpha;
    ctx.beginPath();
    ctx.moveTo(pts[0]! + biasX, pts[1]! + biasY);
    for (let i = 2; i < pts.length - 2; i += 2) {
      const jitter = (rng() - 0.5) * st.spread * 0.48;
      const cx = pts[i]! + biasX + jitter;
      const cy = pts[i + 1]! + biasY + (rng() - 0.5) * st.spread * 0.48;
      const mx = (pts[i]! + pts[i + 2]!) / 2 + biasX;
      const my = (pts[i + 1]! + pts[i + 3]!) / 2 + biasY;
      ctx.quadraticCurveTo(cx, cy, mx, my);
    }
    ctx.lineTo(pts[pts.length - 2]! + biasX, pts[pts.length - 1]! + biasY);
    ctx.stroke();
  }
  ctx.restore();
}

function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distanceToStroke(stroke: WhiteboardStroke, x: number, y: number): number {
  const pts = stroke.p;
  if (pts.length < 2) return Infinity;
  if (pts.length < 4) return Math.hypot(pts[0]! - x, pts[1]! - y);
  let min = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const d = distanceToSegment(x, y, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!);
    if (d < min) min = d;
  }
  return min;
}

function hitTestShapeCorner(shape: WhiteboardShape, x: number, y: number): ShapeCorner | null {
  if (shape.k === 'arrow') return null;
  const corners = getShapeCornerPoints(shape);
  for (const key of ['nw', 'ne', 'sw', 'se'] as const) {
    if (Math.hypot(x - corners[key][0], y - corners[key][1]) <= 11) return key;
  }
  return null;
}

function hitTestArrowHandle(shape: WhiteboardShape, x: number, y: number): ArrowHandle | null {
  if (shape.k !== 'arrow') return null;
  const [mx, my] = getArrowMidpoint(shape);
  if (Math.hypot(x - mx, y - my) <= 12) return 'curve';
  if (Math.hypot(x - shape.x1, y - shape.y1) <= 12) return 'start';
  if (Math.hypot(x - shape.x2, y - shape.y2) <= 12) return 'end';
  return null;
}

function hitTestShape(shape: WhiteboardShape, x: number, y: number, tol = 10): boolean {
  if (shape.k === 'arrow') {
    const [cx, cy] = getArrowControlPoint(shape);
    const maxDist = Math.max(tol, shape.w + 6);
    const steps = 16;
    let px = shape.x1;
    let py = shape.y1;
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const omt = 1 - t;
      const nx = omt * omt * shape.x1 + 2 * omt * t * cx + t * t * shape.x2;
      const ny = omt * omt * shape.y1 + 2 * omt * t * cy + t * t * shape.y2;
      if (distanceToSegment(x, y, px, py, nx, ny) <= maxDist) return true;
      px = nx;
      py = ny;
    }
    return false;
  }
  const left = Math.min(shape.x1, shape.x2);
  const top = Math.min(shape.y1, shape.y2);
  const right = Math.max(shape.x1, shape.x2);
  const bottom = Math.max(shape.y1, shape.y2);
  if (shape.k === 'rect') {
    return (
      x >= left - tol && x <= right + tol && y >= top - tol && y <= bottom + tol &&
      !(x > left + tol && x < right - tol && y > top + tol && y < bottom - tol)
    );
  }
  if (shape.k === 'diamond') {
    const mx = (left + right) / 2;
    const my = (top + bottom) / 2;
    return (
      distanceToSegment(x, y, mx, top, right, my) <= tol ||
      distanceToSegment(x, y, right, my, mx, bottom) <= tol ||
      distanceToSegment(x, y, mx, bottom, left, my) <= tol ||
      distanceToSegment(x, y, left, my, mx, top) <= tol
    );
  }
  const rx = Math.max(8, (right - left) / 2);
  const ry = Math.max(8, (bottom - top) / 2);
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const norm = Math.hypot((x - cx) / rx, (y - cy) / ry);
  const pad = tol / Math.min(rx, ry);
  return norm >= Math.max(0, 1 - pad) && norm <= 1 + pad;
}

function hitTestShapeInterior(shape: WhiteboardShape, x: number, y: number): boolean {
  if (shape.k === 'arrow') return false;
  const left = Math.min(shape.x1, shape.x2);
  const top = Math.min(shape.y1, shape.y2);
  const right = Math.max(shape.x1, shape.x2);
  const bottom = Math.max(shape.y1, shape.y2);
  if (shape.k === 'rect') {
    return x >= left && x <= right && y >= top && y <= bottom;
  }
  const rx = Math.max(8, (right - left) / 2);
  const ry = Math.max(8, (bottom - top) / 2);
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  if (shape.k === 'diamond') {
    return Math.abs(x - cx) / rx + Math.abs(y - cy) / ry <= 1;
  }
  return Math.hypot((x - cx) / rx, (y - cy) / ry) <= 1;
}

const SNAP_ANCHOR_RADIUS = 26;
const CARDINAL_MAGNET_RADIUS = 10;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function parseSnapBinding(raw: unknown): WhiteboardSnapBinding | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { k?: unknown; id?: unknown; a?: unknown; u?: unknown; v?: unknown };
  if (r.k !== 's' && r.k !== 'i' && r.k !== 'c' && r.k !== 'm') return undefined;
  if (typeof r.id !== 'number' || !Number.isFinite(r.id) || r.id <= 0) return undefined;
  if (r.a === 't' || r.a === 'r' || r.a === 'b' || r.a === 'l') {
    return { k: r.k, id: Math.round(r.id), a: r.a };
  }
  if (
    typeof r.u === 'number' && Number.isFinite(r.u) && r.u >= 0 && r.u <= 1 &&
    typeof r.v === 'number' && Number.isFinite(r.v) && r.v >= 0 && r.v <= 1
  ) {
    return { k: r.k, id: Math.round(r.id), u: round3(r.u), v: round3(r.v) };
  }
  return undefined;
}

interface SnapAnchorCandidate {
  x: number;
  y: number;
  binding: WhiteboardSnapBinding;
}

function projectPointToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { x: number; y: number; dist: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return { x: x1, y: y1, dist: Math.hypot(px - x1, py - y1) };
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const qx = x1 + t * dx;
  const qy = y1 + t * dy;
  return { x: qx, y: qy, dist: Math.hypot(px - qx, py - qy) };
}

function projectToTargetPerimeter(
  kind: 'rect' | 'ellipse' | 'diamond',
  left: number,
  top: number,
  right: number,
  bottom: number,
  px: number,
  py: number,
): { x: number; y: number; dist: number } {
  if (kind === 'rect') {
    const edges: Array<[number, number, number, number]> = [
      [left, top, right, top],
      [right, top, right, bottom],
      [right, bottom, left, bottom],
      [left, bottom, left, top],
    ];
    let best = projectPointToSegment(px, py, ...edges[0]!);
    for (let i = 1; i < edges.length; i += 1) {
      const c = projectPointToSegment(px, py, ...edges[i]!);
      if (c.dist < best.dist) best = c;
    }
    return best;
  }
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  if (kind === 'diamond') {
    const edges: Array<[number, number, number, number]> = [
      [cx, top, right, cy],
      [right, cy, cx, bottom],
      [cx, bottom, left, cy],
      [left, cy, cx, top],
    ];
    let best = projectPointToSegment(px, py, ...edges[0]!);
    for (let i = 1; i < edges.length; i += 1) {
      const c = projectPointToSegment(px, py, ...edges[i]!);
      if (c.dist < best.dist) best = c;
    }
    return best;
  }
  // Ellipse / circle boundary projection via normalized angle (exact on circles, smooth on ellipses).
  const rx = Math.max(4, (right - left) / 2);
  const ry = Math.max(4, (bottom - top) / 2);
  const dx = px - cx;
  const dy = py - cy;
  const theta = Math.atan2(dy / ry, dx / rx);
  const qx = cx + rx * Math.cos(theta);
  const qy = cy + ry * Math.sin(theta);
  return { x: qx, y: qy, dist: Math.hypot(px - qx, py - qy) };
}

function rectAnchors(
  left: number,
  top: number,
  right: number,
  bottom: number,
  k: WhiteboardSnapBinding['k'],
  id: number,
): SnapAnchorCandidate[] {
  const mx = round1((left + right) / 2);
  const my = round1((top + bottom) / 2);
  return [
    { x: mx, y: round1(top), binding: { k, id, a: 't' } },
    { x: round1(right), y: my, binding: { k, id, a: 'r' } },
    { x: mx, y: round1(bottom), binding: { k, id, a: 'b' } },
    { x: round1(left), y: my, binding: { k, id, a: 'l' } },
  ];
}

interface SnapTargetBox {
  k: WhiteboardSnapBinding['k'];
  id: number;
  shapeKind: 'rect' | 'ellipse' | 'diamond';
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function getSceneSnapTargets(scene: WhiteboardScene, excludeShapeId?: number): SnapTargetBox[] {
  const out: SnapTargetBox[] = [];
  for (const sh of scene.shapes) {
    if (sh.k === 'arrow' || sh.id === excludeShapeId) continue;
    out.push({
      k: 's',
      id: sh.id,
      shapeKind: sh.k,
      left: Math.min(sh.x1, sh.x2),
      top: Math.min(sh.y1, sh.y2),
      right: Math.max(sh.x1, sh.x2),
      bottom: Math.max(sh.y1, sh.y2),
    });
  }
  for (const im of scene.images) {
    out.push({ k: 'i', id: im.id, shapeKind: 'rect', left: im.x, top: im.y, right: im.x + im.w, bottom: im.y + im.h });
  }
  for (const m of scene.mosaics) {
    out.push({ k: 'm', id: m.id, shapeKind: 'rect', left: m.x, top: m.y, right: m.x + m.w, bottom: m.y + m.h });
  }
  for (const ct of scene.counters) {
    const r = ct.r ?? 15;
    out.push({ k: 'c', id: ct.id, shapeKind: 'ellipse', left: ct.x - r, top: ct.y - r, right: ct.x + r, bottom: ct.y + r });
  }
  return out;
}

function getSceneSnapAnchors(scene: WhiteboardScene, excludeShapeId?: number): SnapAnchorCandidate[] {
  const out: SnapAnchorCandidate[] = [];
  for (const t of getSceneSnapTargets(scene, excludeShapeId)) {
    out.push(...rectAnchors(t.left, t.top, t.right, t.bottom, t.k, t.id));
  }
  return out;
}

function findNearestSnapAnchor(
  scene: WhiteboardScene,
  x: number,
  y: number,
  excludeShapeId?: number,
  threshold = SNAP_ANCHOR_RADIUS,
): SnapAnchorCandidate | null {
  const targets = getSceneSnapTargets(scene, excludeShapeId);
  // 1. Soft magnet priority for cardinal midpoints (`t/r/b/l`) when very close.
  let bestMid: SnapAnchorCandidate | null = null;
  let bestMidDist = CARDINAL_MAGNET_RADIUS;
  for (const t of targets) {
    for (const cand of rectAnchors(t.left, t.top, t.right, t.bottom, t.k, t.id)) {
      const d = Math.hypot(cand.x - x, cand.y - y);
      if (d <= bestMidDist) {
        bestMidDist = d;
        bestMid = cand;
      }
    }
  }
  if (bestMid) return bestMid;

  // 2. Arbitrary point along ANY edge/perimeter of shapes, images, mosaics, or counters.
  let bestEdge: SnapAnchorCandidate | null = null;
  let bestEdgeDist = threshold;
  for (const t of targets) {
    const proj = projectToTargetPerimeter(t.shapeKind, t.left, t.top, t.right, t.bottom, x, y);
    if (proj.dist <= bestEdgeDist) {
      bestEdgeDist = proj.dist;
      const w = Math.max(1, t.right - t.left);
      const h = Math.max(1, t.bottom - t.top);
      const u = round3(Math.max(0, Math.min(1, (proj.x - t.left) / w)));
      const v = round3(Math.max(0, Math.min(1, (proj.y - t.top) / h)));
      bestEdge = {
        x: round1(proj.x),
        y: round1(proj.y),
        binding: { k: t.k, id: t.id, u, v },
      };
    }
  }
  return bestEdge;
}

function resolveSnapPoint(
  scene: WhiteboardScene,
  binding: WhiteboardSnapBinding,
): { x: number; y: number } | null {
  let left = 0;
  let top = 0;
  let right = 0;
  let bottom = 0;
  let shapeKind: 'rect' | 'ellipse' | 'diamond' = 'rect';
  if (binding.k === 's') {
    const sh = scene.shapes.find((s) => s.id === binding.id && s.k !== 'arrow');
    if (!sh || sh.k === 'arrow') return null;
    shapeKind = sh.k;
    left = Math.min(sh.x1, sh.x2);
    top = Math.min(sh.y1, sh.y2);
    right = Math.max(sh.x1, sh.x2);
    bottom = Math.max(sh.y1, sh.y2);
  } else if (binding.k === 'i') {
    const im = scene.images.find((x) => x.id === binding.id);
    if (!im) return null;
    left = im.x;
    top = im.y;
    right = im.x + im.w;
    bottom = im.y + im.h;
  } else if (binding.k === 'm') {
    const m = scene.mosaics.find((x) => x.id === binding.id);
    if (!m) return null;
    left = m.x;
    top = m.y;
    right = m.x + m.w;
    bottom = m.y + m.h;
  } else {
    const ct = scene.counters.find((x) => x.id === binding.id);
    if (!ct) return null;
    shapeKind = 'ellipse';
    const r = ct.r ?? 15;
    left = ct.x - r;
    top = ct.y - r;
    right = ct.x + r;
    bottom = ct.y + r;
  }
  if (typeof binding.u === 'number' && typeof binding.v === 'number') {
    const rawX = left + binding.u * (right - left);
    const rawY = top + binding.v * (bottom - top);
    const proj = projectToTargetPerimeter(shapeKind, left, top, right, bottom, rawX, rawY);
    return { x: round1(proj.x), y: round1(proj.y) };
  }
  const mx = round1((left + right) / 2);
  const my = round1((top + bottom) / 2);
  if (binding.a === 't') return { x: mx, y: round1(top) };
  if (binding.a === 'r') return { x: round1(right), y: my };
  if (binding.a === 'b') return { x: mx, y: round1(bottom) };
  return { x: round1(left), y: my };
}

function syncBoundArrows(
  scene: WhiteboardScene,
  pruneDangling = false,
  skipArrowIds?: ReadonlySet<number>,
): WhiteboardScene {
  let changed = false;
  const shapes = scene.shapes.map((sh) => {
    if (sh.k !== 'arrow' || (!sh.from && !sh.to)) return sh;
    if (skipArrowIds?.has(sh.id)) return sh;
    let nextX1 = sh.x1;
    let nextY1 = sh.y1;
    let nextX2 = sh.x2;
    let nextY2 = sh.y2;
    let nextFrom = sh.from;
    let nextTo = sh.to;
    let dxSum = 0;
    let dySum = 0;
    let movedEnds = 0;
    if (sh.from) {
      const pt = resolveSnapPoint(scene, sh.from);
      if (pt) {
        if (pt.x !== sh.x1 || pt.y !== sh.y1) {
          dxSum += pt.x - sh.x1;
          dySum += pt.y - sh.y1;
          movedEnds += 1;
          nextX1 = pt.x;
          nextY1 = pt.y;
        }
      } else if (pruneDangling) {
        nextFrom = undefined;
      }
    }
    if (sh.to) {
      const pt = resolveSnapPoint(scene, sh.to);
      if (pt) {
        if (pt.x !== sh.x2 || pt.y !== sh.y2) {
          dxSum += pt.x - sh.x2;
          dySum += pt.y - sh.y2;
          movedEnds += 1;
          nextX2 = pt.x;
          nextY2 = pt.y;
        }
      } else if (pruneDangling) {
        nextTo = undefined;
      }
    }
    if (
      nextX1 === sh.x1 && nextY1 === sh.y1 &&
      nextX2 === sh.x2 && nextY2 === sh.y2 &&
      nextFrom === sh.from && nextTo === sh.to
    ) {
      return sh;
    }
    changed = true;
    const hasCtrl = typeof sh.cx === 'number' && typeof sh.cy === 'number';
    const next: WhiteboardShape = {
      ...sh,
      x1: nextX1,
      y1: nextY1,
      x2: nextX2,
      y2: nextY2,
      ...(hasCtrl && movedEnds > 0
        ? {
            cx: round1((sh.cx as number) + dxSum * 0.5),
            cy: round1((sh.cy as number) + dySum * 0.5),
          }
        : {}),
    };
    if (nextFrom) next.from = nextFrom;
    else delete next.from;
    if (nextTo) next.to = nextTo;
    else delete next.to;
    return next;
  });
  return changed ? { ...scene, shapes } : scene;
}

function hitTestImage(img: WhiteboardImage, x: number, y: number): boolean {
  return x >= img.x && x <= img.x + img.w && y >= img.y && y <= img.y + img.h;
}

function sameSelectedItem(a: NonNullSelectedItem, b: NonNullSelectedItem): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'stroke' && b.kind === 'stroke') return a.index === b.index;
  return a.kind !== 'stroke' && b.kind !== 'stroke' && a.id === b.id;
}

function getSelectedItemBBox(
  scene: WhiteboardScene,
  item: NonNullSelectedItem,
  strokeCache: WeakMap<WhiteboardStroke, BBox>,
  textCache: Map<number, { w: number; h: number }>,
): BBox | null {
  if (item.kind === 'shape') {
    const sh = scene.shapes.find((s) => s.id === item.id);
    return sh ? getTightShapeBBox(sh) : null;
  }
  if (item.kind === 'stroke') {
    const st = scene.strokes[item.index];
    return st ? getStrokeBBox(st, strokeCache) : null;
  }
  if (item.kind === 'image') {
    const im = scene.images.find((x) => x.id === item.id);
    return im ? getTightImageBBox(im) : null;
  }
  if (item.kind === 'counter') {
    const ct = scene.counters.find((x) => x.id === item.id);
    if (!ct) return null;
    const r = (ct.r ?? 15) + 3;
    return [ct.x - r, ct.y - r, ct.x + r, ct.y + r];
  }
  if (item.kind === 'text') {
    const t = scene.texts.find((x) => x.id === item.id);
    if (!t) return null;
    const dims = textCache.get(t.id) ?? {
      w: Math.max(24, t.text.length * (t.fs ?? 16)),
      h: (t.fs ?? 16) * 1.4,
    };
    return [t.x - 4, t.y - 3, t.x + dims.w + 4, t.y + dims.h + 3];
  }
  const m = scene.mosaics.find((x) => x.id === item.id);
  return m ? [m.x, m.y, m.x + m.w, m.y + m.h] : null;
}

function computeMultiBBox(
  scene: WhiteboardScene,
  items: NonNullSelectedItem[],
  strokeCache: WeakMap<WhiteboardStroke, BBox>,
  textCache: Map<number, { w: number; h: number }>,
): BBox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const it of items) {
    const b = getSelectedItemBBox(scene, it, strokeCache, textCache);
    if (!b) continue;
    if (b[0] < minX) minX = b[0];
    if (b[1] < minY) minY = b[1];
    if (b[2] > maxX) maxX = b[2];
    if (b[3] > maxY) maxY = b[3];
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}

function collectItemsInRect(
  scene: WhiteboardScene,
  rx1: number,
  ry1: number,
  rx2: number,
  ry2: number,
  strokeCache: WeakMap<WhiteboardStroke, BBox>,
  textCache: Map<number, { w: number; h: number }>,
): NonNullSelectedItem[] {
  const minX = Math.min(rx1, rx2);
  const minY = Math.min(ry1, ry2);
  const maxX = Math.max(rx1, rx2);
  const maxY = Math.max(ry1, ry2);
  const out: NonNullSelectedItem[] = [];
  for (const sh of scene.shapes) {
    if (bboxIntersects(getTightShapeBBox(sh), minX, minY, maxX, maxY)) out.push({ kind: 'shape', id: sh.id });
  }
  for (let i = 0; i < scene.strokes.length; i += 1) {
    if (bboxIntersects(getStrokeBBox(scene.strokes[i]!, strokeCache), minX, minY, maxX, maxY)) {
      out.push({ kind: 'stroke', index: i });
    }
  }
  for (const im of scene.images) {
    if (bboxIntersects(getTightImageBBox(im), minX, minY, maxX, maxY)) out.push({ kind: 'image', id: im.id });
  }
  for (const ct of scene.counters) {
    const r = (ct.r ?? 15) + 3;
    if (bboxIntersects([ct.x - r, ct.y - r, ct.x + r, ct.y + r], minX, minY, maxX, maxY)) {
      out.push({ kind: 'counter', id: ct.id });
    }
  }
  for (const t of scene.texts) {
    const dims = textCache.get(t.id) ?? {
      w: Math.max(24, t.text.length * (t.fs ?? 16)),
      h: (t.fs ?? 16) * 1.4,
    };
    if (bboxIntersects([t.x - 4, t.y - 3, t.x + dims.w + 4, t.y + dims.h + 3], minX, minY, maxX, maxY)) {
      out.push({ kind: 'text', id: t.id });
    }
  }
  for (const m of scene.mosaics) {
    if (bboxIntersects([m.x, m.y, m.x + m.w, m.y + m.h], minX, minY, maxX, maxY)) {
      out.push({ kind: 'mosaic', id: m.id });
    }
  }
  return out;
}

function collectAllSceneItems(scene: WhiteboardScene): NonNullSelectedItem[] {
  const out: NonNullSelectedItem[] = [];
  for (const sh of scene.shapes) out.push({ kind: 'shape', id: sh.id });
  for (let i = 0; i < scene.strokes.length; i += 1) out.push({ kind: 'stroke', index: i });
  for (const im of scene.images) out.push({ kind: 'image', id: im.id });
  for (const ct of scene.counters) out.push({ kind: 'counter', id: ct.id });
  for (const t of scene.texts) out.push({ kind: 'text', id: t.id });
  for (const m of scene.mosaics) out.push({ kind: 'mosaic', id: m.id });
  return out;
}

function hitTestTopItem(
  scene: WhiteboardScene,
  x: number,
  y: number,
  strokeCache: WeakMap<WhiteboardStroke, BBox>,
  textCache: Map<number, { w: number; h: number }>,
): NonNullSelectedItem | null {
  for (let i = scene.counters.length - 1; i >= 0; i -= 1) {
    const ct = scene.counters[i]!;
    if (Math.hypot(x - ct.x, y - ct.y) <= (ct.r ?? 15) + 6) return { kind: 'counter', id: ct.id };
  }
  for (let i = scene.texts.length - 1; i >= 0; i -= 1) {
    const t = scene.texts[i]!;
    const dims = textCache.get(t.id) ?? { w: Math.max(24, t.text.length * (t.fs ?? 16)), h: (t.fs ?? 16) * 1.4 };
    if (x >= t.x - 6 && x <= t.x + dims.w + 6 && y >= t.y - 4 && y <= t.y + dims.h + 4) {
      return { kind: 'text', id: t.id };
    }
  }
  for (let i = scene.shapes.length - 1; i >= 0; i -= 1) {
    const sh = scene.shapes[i]!;
    if (sh.k === 'arrow') {
      const [mx, my] = getArrowMidpoint(sh);
      if (Math.hypot(x - mx, y - my) <= 12) return { kind: 'shape', id: sh.id };
    }
    if (hitTestShape(sh, x, y, 12)) return { kind: 'shape', id: sh.id };
  }
  for (let i = scene.strokes.length - 1; i >= 0; i -= 1) {
    const st = scene.strokes[i]!;
    const box = getStrokeBBox(st, strokeCache);
    if (x < box[0] - 18 || x > box[2] + 18 || y < box[1] - 18 || y > box[3] + 18) continue;
    const tol = st.t === 'highlighter' ? Math.max(18, st.w * 2.5) : Math.max(12, st.w * 2 + 6);
    if (distanceToStroke(st, x, y) <= tol) return { kind: 'stroke', index: i };
  }
  for (let i = scene.mosaics.length - 1; i >= 0; i -= 1) {
    const m = scene.mosaics[i]!;
    if (x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h) return { kind: 'mosaic', id: m.id };
  }
  for (let i = scene.images.length - 1; i >= 0; i -= 1) {
    const im = scene.images[i]!;
    if (hitTestImage(im, x, y)) return { kind: 'image', id: im.id };
  }
  return null;
}

function translateSelectedItems(
  origScene: WhiteboardScene,
  items: NonNullSelectedItem[],
  dx: number,
  dy: number,
): WhiteboardScene {
  const shapeIds = new Set<number>();
  const strokeIdxs = new Set<number>();
  const imageIds = new Set<number>();
  const counterIds = new Set<number>();
  const textIds = new Set<number>();
  const mosaicIds = new Set<number>();
  for (const it of items) {
    if (it.kind === 'shape') shapeIds.add(it.id);
    else if (it.kind === 'stroke') strokeIdxs.add(it.index);
    else if (it.kind === 'image') imageIds.add(it.id);
    else if (it.kind === 'counter') counterIds.add(it.id);
    else if (it.kind === 'text') textIds.add(it.id);
    else mosaicIds.add(it.id);
  }
  const hasBindingTarget = (b: WhiteboardSnapBinding | undefined) => {
    if (!b) return false;
    if (b.k === 's') return shapeIds.has(b.id);
    if (b.k === 'i') return imageIds.has(b.id);
    if (b.k === 'c') return counterIds.has(b.id);
    return mosaicIds.has(b.id);
  };
  const movedArrowIds = new Set<number>();
  const shapes = origScene.shapes.map((sh) => {
    if (!shapeIds.has(sh.id)) return sh;
    if (sh.k === 'arrow') movedArrowIds.add(sh.id);
    const hasCtrl = typeof sh.cx === 'number' && typeof sh.cy === 'number';
    const moved: WhiteboardShape = {
      ...sh,
      x1: round1(sh.x1 + dx),
      y1: round1(sh.y1 + dy),
      x2: round1(sh.x2 + dx),
      y2: round1(sh.y2 + dy),
      ...(hasCtrl
        ? { cx: round1((sh.cx as number) + dx), cy: round1((sh.cy as number) + dy) }
        : {}),
    };
    if (moved.k === 'arrow') {
      if (moved.from && !hasBindingTarget(moved.from)) delete moved.from;
      if (moved.to && !hasBindingTarget(moved.to)) delete moved.to;
    }
    return moved;
  });
  const strokes = origScene.strokes.map((st, idx) =>
    strokeIdxs.has(idx)
      ? { ...st, p: st.p.map((v, i) => round1(v + (i % 2 === 0 ? dx : dy))) }
      : st,
  );
  const images = origScene.images.map((im) =>
    imageIds.has(im.id) ? { ...im, x: round1(im.x + dx), y: round1(im.y + dy) } : im,
  );
  const counters = origScene.counters.map((ct) =>
    counterIds.has(ct.id) ? { ...ct, x: round1(ct.x + dx), y: round1(ct.y + dy) } : ct,
  );
  const texts = origScene.texts.map((t) =>
    textIds.has(t.id) ? { ...t, x: round1(t.x + dx), y: round1(t.y + dy) } : t,
  );
  const mosaics = origScene.mosaics.map((m) =>
    mosaicIds.has(m.id) ? { ...m, x: round1(m.x + dx), y: round1(m.y + dy) } : m,
  );
  return syncBoundArrows({ shapes, strokes, images, counters, texts, mosaics }, false, movedArrowIds);
}

function hitTestImageResizeHandle(img: WhiteboardImage, x: number, y: number): boolean {
  return Math.hypot(x - (img.x + img.w), y - (img.y + img.h)) <= 12;
}

function constrainShapePoint(
  kind: WhiteboardShapeKind,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  shiftKey: boolean,
): [number, number] {
  if (!shiftKey) return [x2, y2];
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (kind === 'arrow') {
    const len = Math.hypot(dx, dy);
    const snapAng = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    return [round1(x1 + Math.cos(snapAng) * len), round1(y1 + Math.sin(snapAng) * len)];
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return [round1(x1 + Math.sign(dx || 1) * side), round1(y1 + Math.sign(dy || 1) * side)];
}

function extractImageFilesFromDataTransfer(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const out: File[] = [];
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i += 1) {
      const it = dt.items[i]!;
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) out.push(f);
      }
    }
    if (out.length > 0) return out;
  }
  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i += 1) {
      const f = dt.files[i]!;
      if (f.type.startsWith('image/') || /\.(?:png|jpe?g|gif|webp)$/i.test(f.name)) {
        out.push(f);
      }
    }
  }
  return out;
}

function measureImageDimensions(src: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (dim: { w: number; h: number }) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve(dim);
    };
    const timer = window.setTimeout(() => finish({ w: 240, h: 180 }), 2500);
    const el = new Image();
    el.onload = () => finish({ w: el.naturalWidth || 320, h: el.naturalHeight || 220 });
    el.onerror = () => finish({ w: 240, h: 180 });
    el.src = src;
  });
}

export interface WhiteboardBlockProps {
  raw: string;
  readOnly?: boolean;
  colorScheme?: 'dark' | 'light';
  /** Optional stable key for persisting per-user view mode (`note` / `editor` / `fullscreen`). */
  storageKey?: string;
  /** Optional server-hydrated initial view mode (avoids refresh flash). */
  initialViewMode?: WhiteboardViewMode;
  /** Called whenever the user switches view mode (`note` / `editor` / `fullscreen`). */
  onViewModeChange?: (mode: WhiteboardViewMode) => void;
  /** Default metadata embedded into exported PNG/JPEG/WebP images. */
  exportMetaDefaults?: ImageExportMetadata;
  /** Reuse host image upload endpoint so pasted/dropped whiteboard images store cleanly via ACL URLs. */
  onUploadImage?: (file: File) => Promise<{ url: string; alt?: string } | null>;
  onChange: (nextRaw: string) => void;
  onDelete?: () => void;
}

function readStoredWhiteboardMode(storageKey: string | undefined): WhiteboardViewMode | null {
  if (!storageKey || typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(`qipao-wb-mode:${storageKey}`);
    if (val === 'note' || val === 'editor' || val === 'fullscreen') return val;
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeStoredWhiteboardMode(storageKey: string | undefined, mode: WhiteboardViewMode): void {
  if (!storageKey || typeof window === 'undefined') return;
  try {
    if (mode === 'note') window.localStorage.removeItem(`qipao-wb-mode:${storageKey}`);
    else window.localStorage.setItem(`qipao-wb-mode:${storageKey}`, mode);
  } catch {
    // ignore storage errors
  }
}

export function WhiteboardBlock({
  raw,
  readOnly = false,
  colorScheme = 'dark',
  storageKey,
  initialViewMode,
  onViewModeChange,
  exportMetaDefaults,
  onUploadImage,
  onChange,
  onDelete,
}: WhiteboardBlockProps) {
  const parsed = parseWhiteboardBlock(raw);
  const [tool, setTool] = useState<WhiteboardTool>(() => {
    const hasExisting =
      parsed.strokes.length > 0 ||
      (parsed.shapes?.length ?? 0) > 0 ||
      (parsed.images?.length ?? 0) > 0 ||
      (parsed.counters?.length ?? 0) > 0 ||
      (parsed.texts?.length ?? 0) > 0 ||
      (parsed.mosaics?.length ?? 0) > 0;
    return hasExisting ? 'select' : 'pen';
  });
  const [color, setColor] = useState<string>('ink');
  const [width, setWidth] = useState<number>(2);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const [localScene, setLocalScene] = useState<WhiteboardScene | null>(null);
  const [selected, setSelected] = useState<SelectedItem>(null);
  const [multiSelected, setMultiSelected] = useState<NonNullSelectedItem[]>([]);
  const [hovered, setHovered] = useState<SelectedItem>(null);
  const selectedRef = useRef<SelectedItem>(selected);
  selectedRef.current = selected;
  const multiSelectedRef = useRef<NonNullSelectedItem[]>(multiSelected);
  multiSelectedRef.current = multiSelected;
  const applySelection = useCallback((items: NonNullSelectedItem[]) => {
    if (items.length === 0) {
      selectedRef.current = null;
      multiSelectedRef.current = [];
      setSelected(null);
      setMultiSelected([]);
    } else if (items.length === 1) {
      selectedRef.current = items[0]!;
      multiSelectedRef.current = [];
      setSelected(items[0]!);
      setMultiSelected([]);
    } else {
      selectedRef.current = null;
      multiSelectedRef.current = items;
      setSelected(null);
      setMultiSelected(items);
    }
  }, []);
  const setSingleSelected = useCallback((item: SelectedItem) => {
    selectedRef.current = item;
    multiSelectedRef.current = [];
    setSelected(item);
    setMultiSelected((prev) => (prev.length === 0 ? prev : []));
  }, []);
  const [dragging, setDragging] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [canvasCursor, setCanvasCursor] = useState<string>('');
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [viewMode, setViewModeState] = useState<WhiteboardViewMode>(
    () => initialViewMode ?? readStoredWhiteboardMode(storageKey) ?? 'note',
  );
  const setViewMode = useCallback(
    (action: WhiteboardViewMode | ((prev: WhiteboardViewMode) => WhiteboardViewMode)) => {
      setViewModeState((prev) => {
        const next = typeof action === 'function' ? action(prev) : action;
        if (next === prev) return prev;
        writeStoredWhiteboardMode(storageKey, next);
        onViewModeChange?.(next);
        return next;
      });
    },
    [onViewModeChange, storageKey],
  );
  useEffect(() => {
    if (initialViewMode && initialViewMode !== viewMode) {
      setViewModeState(initialViewMode);
      writeStoredWhiteboardMode(storageKey, initialViewMode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialViewMode, storageKey]);
  const [camera, setCamera] = useState<{ vx: number; vy: number }>({
    vx: parsed.vx ?? 0,
    vy: parsed.vy ?? 0,
  });
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 640, h: parsed.h });
  const [editorPaneRect, setEditorPaneRect] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const [textDraft, setTextDraft] = useState<{
    id?: number;
    wx: number;
    wy: number;
    value: string;
    c: string;
    fs: number;
  } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<WhiteboardExportFormat>(
    exportMetaDefaults?.format ?? 'png',
  );
  const [exportScale, setExportScale] = useState<1 | 2>(exportMetaDefaults?.scale ?? 2);
  const [exportBg, setExportBg] = useState<WhiteboardExportBackground>(
    exportMetaDefaults?.background ?? 'theme',
  );
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    if (exportMetaDefaults?.format) setExportFormat(exportMetaDefaults.format);
    if (exportMetaDefaults?.scale) setExportScale(exportMetaDefaults.scale);
    if (exportMetaDefaults?.background) setExportBg(exportMetaDefaults.background);
  }, [exportMetaDefaults?.background, exportMetaDefaults?.format, exportMetaDefaults?.scale]);

  const rootAnchorRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const actionRef = useRef<DragAction>({ kind: 'none' });
  const snapIndicatorRef = useRef<{ x: number; y: number } | null>(null);
  const viewRef = useRef<{ vx: number; vy: number }>({ vx: parsed.vx ?? 0, vy: parsed.vy ?? 0 });
  const [canvasReady, setCanvasReady] = useState(false);
  const [portalReady, setPortalReady] = useState(false);
  const ssrGridId = `qe-wb-grid-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  useLayoutEffect(() => {
    if (viewMode === 'editor') {
      const anchor = rootAnchorRef.current;
      const host =
        (anchor?.closest('.ed-main-pane') as HTMLElement | null) ??
        (anchor?.closest('.qe-root') as HTMLElement | null);
      if (host) {
        const r = host.getBoundingClientRect();
        setEditorPaneRect({
          top: Math.round(r.top),
          left: Math.round(r.left),
          width: Math.round(r.width),
          height: Math.round(r.height),
        });
      }
    }
    setPortalReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Lightweight remount tracker (silent on normal single mount; logs only if the same key remounts).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const key = storageKey ?? '__anon__';
    const w = window as unknown as {
      __wbDiag?: {
        mounts: Record<string, number>;
        unmounts: Record<string, number>;
        events: Array<{ t: number; ev: string; key: string; mode: string }>;
      };
    };
    const diag = (w.__wbDiag ??= { mounts: {}, unmounts: {}, events: [] });
    const count = (diag.mounts[key] = (diag.mounts[key] ?? 0) + 1);
    diag.events.push({ t: Math.round(performance.now()), ev: 'mount', key, mode: viewMode });
    if (diag.events.length > 40) diag.events.shift();
    if (count > 1) {
      console.warn('[wb-diag] remount detected', { key, count, mode: viewMode });
    }
    return () => {
      diag.unmounts[key] = (diag.unmounts[key] ?? 0) + 1;
      diag.events.push({ t: Math.round(performance.now()), ev: 'unmount', key, mode: viewMode });
      if (diag.events.length > 40) diag.events.shift();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);
  const strokeBBoxCacheRef = useRef<WeakMap<WhiteboardStroke, BBox>>(new WeakMap());
  const textBoxCacheRef = useRef<Map<number, { w: number; h: number }>>(new Map());
  const imgCacheRef = useRef<Map<string, HTMLImageElement>>(globalWhiteboardImgCache);
  const { resolveAssetUrl } = useAssetUrlResolver();
  const resolvedBlobMapRef = useRef<Map<string, { url: string; revoke?: () => void }>>(new Map());
  const pendingResolveRef = useRef<Set<string>>(new Set());
  const [resolvedImgTick, setResolvedImgTick] = useState(0);
  useEffect(() => {
    const map = resolvedBlobMapRef.current;
    const pending = pendingResolveRef.current;
    return () => {
      for (const entry of map.values()) {
        entry.revoke?.();
      }
      map.clear();
      pending.clear();
    };
  }, []);
  const rafRef = useRef<number | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const undoRef = useRef<WhiteboardScene[]>([]);

  // Sync camera from external document updates when not actively panning.
  useEffect(() => {
    if (actionRef.current.kind === 'pan') return;
    const nextVx = parsed.vx ?? 0;
    const nextVy = parsed.vy ?? 0;
    if (viewRef.current.vx !== nextVx || viewRef.current.vy !== nextVy) {
      viewRef.current = { vx: nextVx, vy: nextVy };
      setCamera({ vx: nextVx, vy: nextVy });
    }
  }, [parsed.vx, parsed.vy]);

  const expanded = viewMode !== 'note';
  const fullscreen = viewMode === 'fullscreen';
  const scene: WhiteboardScene = useMemo(
    () =>
      localScene ?? {
        strokes: parsed.strokes,
        shapes: parsed.shapes ?? [],
        images: parsed.images ?? [],
        counters: parsed.counters ?? [],
        texts: parsed.texts ?? [],
        mosaics: parsed.mosaics ?? [],
      },
    [localScene, parsed.strokes, parsed.shapes, parsed.images, parsed.counters, parsed.texts, parsed.mosaics],
  );
  const selectedShape =
    selected?.kind === 'shape' ? (scene.shapes.find((sh) => sh.id === selected.id) ?? null) : null;
  const selectedStroke =
    selected?.kind === 'stroke' ? (scene.strokes[selected.index] ?? null) : null;
  const selectedImage =
    selected?.kind === 'image' ? (scene.images.find((im) => im.id === selected.id) ?? null) : null;
  const selectedCounter =
    selected?.kind === 'counter' ? (scene.counters.find((c) => c.id === selected.id) ?? null) : null;
  const selectedText =
    selected?.kind === 'text' ? (scene.texts.find((t) => t.id === selected.id) ?? null) : null;
  const selectedMosaic =
    selected?.kind === 'mosaic' ? (scene.mosaics.find((m) => m.id === selected.id) ?? null) : null;
  const activeColor = selectedShape
    ? selectedShape.c
    : selectedStroke
      ? selectedStroke.c
      : selectedCounter
        ? selectedCounter.c
        : selectedText
          ? selectedText.c
          : color;
  const activeWidth = selectedShape ? selectedShape.w : selectedStroke ? selectedStroke.w : width;

  const latestSceneRef = useRef<WhiteboardScene>(scene);
  latestSceneRef.current = scene;
  const height = dragHeight ?? parsed.h;
  const latestHeightRef = useRef(height);
  latestHeightRef.current = height;

  const emitData = useCallback(
    (nextScene: WhiteboardScene, nextVx = viewRef.current.vx, nextVy = viewRef.current.vy, nextH = latestHeightRef.current) => {
      onChange(
        serializeWhiteboardBlock({
          v: 1,
          h: nextH,
          vx: nextVx,
          vy: nextVy,
          strokes: nextScene.strokes,
          shapes: nextScene.shapes,
          images: nextScene.images,
          counters: nextScene.counters,
          texts: nextScene.texts,
          mosaics: nextScene.mosaics,
        }),
      );
    },
    [onChange],
  );

  const commitScene = useCallback(
    (next: WhiteboardScene, pushUndo = true) => {
      if (pushUndo) {
        undoRef.current = [...undoRef.current.slice(-(MAX_UNDO - 1)), latestSceneRef.current];
      }
      latestSceneRef.current = next;
      setLocalScene(null);
      emitData(next);
    },
    [emitData],
  );

  const evictImageLru = useCallback((cache: Map<string, HTMLImageElement>) => {
    while (cache.size > MAX_CACHED_IMAGES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }, []);

  const paintAll = useCallback(
    (
      cur: WhiteboardScene = latestSceneRef.current,
      preview: DragAction = actionRef.current,
      sel: SelectedItem = selected,
      hov: SelectedItem = hovered,
      multiSel: NonNullSelectedItem[] = multiSelected,
    ) => {
      const hasMulti = (kind: NonNullSelectedItem['kind'], key: number) =>
        multiSel.some((it) => it.kind === kind && (it.kind === 'stroke' ? it.index === key : it.id === key));
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const rect = canvas.getBoundingClientRect();
      const viewW = rect.width;
      const viewH = rect.height;
      if (viewW <= 0 || viewH <= 0) return;
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const targetW = Math.max(1, Math.round(viewW * dpr));
      const targetH = Math.max(1, Math.round(viewH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const { vx, vy } = viewRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewW, viewH);

      // Subtle infinite world-anchored dot grid
      ctx.fillStyle = colorScheme === 'light' ? 'rgba(15,23,42,0.09)' : 'rgba(255,255,255,0.075)';
      const offX = ((-vx % GRID_STEP) + GRID_STEP) % GRID_STEP;
      const offY = ((-vy % GRID_STEP) + GRID_STEP) % GRID_STEP;
      for (let gx = offX; gx < viewW; gx += GRID_STEP) {
        for (let gy = offY; gy < viewH; gy += GRID_STEP) {
          ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
        }
      }

      // World-space viewport culling bounds
      const minX = vx - CULL_PAD;
      const minY = vy - CULL_PAD;
      const maxX = vx + viewW + CULL_PAD;
      const maxY = vy + viewH + CULL_PAD;
      const imgMinX = vx - IMAGE_PREFETCH_PAD;
      const imgMinY = vy - IMAGE_PREFETCH_PAD;
      const imgMaxX = vx + viewW + IMAGE_PREFETCH_PAD;
      const imgMaxY = vy + viewH + IMAGE_PREFETCH_PAD;

      ctx.save();
      ctx.translate(-vx, -vy);

      // 1. Embedded images (back layer, lazy decoded & LRU-capped)
      for (const img of cur.images) {
        const box = getImageBBox(img);
        if (!bboxIntersects(box, imgMinX, imgMinY, imgMaxX, imgMaxY)) continue;

        const needsResolver = Boolean(
          resolveAssetUrl &&
            (img.src.startsWith('/api/uploads/files/') || img.src.startsWith('/api/public/share/')),
        );
        const resolvedEntry = needsResolver ? resolvedBlobMapRef.current.get(img.src) : undefined;
        const effectiveSrc = needsResolver ? resolvedEntry?.url ?? null : img.src;
        if (needsResolver && !effectiveSrc && !pendingResolveRef.current.has(img.src) && resolveAssetUrl) {
          pendingResolveRef.current.add(img.src);
          void Promise.resolve(resolveAssetUrl(img.src)).then((res) => {
            pendingResolveRef.current.delete(img.src);
            if (!res) return;
            const entry = typeof res === 'string' ? { url: res } : res;
            resolvedBlobMapRef.current.set(img.src, entry);
            setResolvedImgTick((t) => t + 1);
            if (rafRef.current === null && typeof requestAnimationFrame !== 'undefined') {
              rafRef.current = requestAnimationFrame(() => {
                rafRef.current = null;
                paintAll(latestSceneRef.current, actionRef.current);
              });
            }
          }).catch(() => {
            pendingResolveRef.current.delete(img.src);
          });
        }

        const cacheKey = effectiveSrc ? (needsResolver ? `${img.src}::${effectiveSrc}` : img.src) : null;
        let el = cacheKey ? imgCacheRef.current.get(cacheKey) : undefined;
        if (el && cacheKey) {
          // Refresh LRU position
          imgCacheRef.current.delete(cacheKey);
          imgCacheRef.current.set(cacheKey, el);
        } else if (effectiveSrc && cacheKey && typeof Image !== 'undefined') {
          el = new Image();
          el.decoding = 'async';
          el.onload = () => {
            if (rafRef.current === null && typeof requestAnimationFrame !== 'undefined') {
              rafRef.current = requestAnimationFrame(() => {
                rafRef.current = null;
                paintAll(latestSceneRef.current, actionRef.current);
              });
            }
          };
          el.src = effectiveSrc;
          imgCacheRef.current.set(cacheKey, el);
          evictImageLru(imgCacheRef.current);
        }

        if (!bboxIntersects(box, minX, minY, maxX, maxY)) continue;
        drawImageWithFrame(ctx, img, el, colorScheme);

        if (
          (sel?.kind === 'image' && sel.id === img.id) ||
          hasMulti('image', img.id) ||
          (hov?.kind === 'image' && hov.id === img.id)
        ) {
          const isSel = (sel?.kind === 'image' && sel.id === img.id) || hasMulti('image', img.id);
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = isSel ? 1.4 : 1.0;
          ctx.strokeStyle = isSel
            ? (colorScheme === 'light' ? '#2563eb' : '#6aa8f8')
            : (colorScheme === 'light' ? 'rgba(37,99,235,0.45)' : 'rgba(106,168,248,0.45)');
          ctx.strokeRect(img.x - 2, img.y - 2, img.w + 4, img.h + 4);
          ctx.setLineDash([]);
          if (sel?.kind === 'image' && sel.id === img.id) {
            drawHandleDot(ctx, img.x + img.w, img.y + img.h, colorScheme === 'light' ? '#2563eb' : '#6aa8f8', '#ffffff', 5.5);
          }
          ctx.restore();
        }
      }

      // 2. Mosaic privacy redaction blocks (sample pixels live from images underneath)
      for (const m of cur.mosaics) {
        const mBox: BBox = [m.x - 4, m.y - 4, m.x + m.w + 4, m.y + m.h + 4];
        if (!bboxIntersects(mBox, minX, minY, maxX, maxY)) continue;
        drawMosaicOverlay(
          ctx,
          m.x,
          m.y,
          m.w,
          m.h,
          m.bs ?? 12,
          vx,
          vy,
          dpr,
          colorScheme,
          (sel?.kind === 'mosaic' && sel.id === m.id) || hasMulti('mosaic', m.id),
          hov?.kind === 'mosaic' && hov.id === m.id,
        );
      }

      // 3. Hand-drawn multi-strand shapes & arrows (viewport-culled)
      for (const sh of cur.shapes) {
        if (!bboxIntersects(getShapeBBox(sh), minX, minY, maxX, maxY)) continue;
        drawShape(
          ctx,
          sh,
          colorScheme,
          (sel?.kind === 'shape' && sel.id === sh.id) || hasMulti('shape', sh.id),
          hov?.kind === 'shape' && hov.id === sh.id,
        );
      }

      // 4. Freehand strokes (cached bbox viewport-culled + selection/hover frame)
      for (let i = 0; i < cur.strokes.length; i += 1) {
        const s = cur.strokes[i]!;
        const sBox = getStrokeBBox(s, strokeBBoxCacheRef.current);
        if (!bboxIntersects(sBox, minX, minY, maxX, maxY)) {
          continue;
        }
        drawStroke(ctx, s, colorScheme);
        const isSel = (sel?.kind === 'stroke' && sel.index === i) || hasMulti('stroke', i);
        const isHov = hov?.kind === 'stroke' && hov.index === i;
        if (isSel || isHov) {
          ctx.save();
          ctx.strokeStyle = isSel
            ? (colorScheme === 'light' ? '#2563eb' : '#6aa8f8')
            : (colorScheme === 'light' ? 'rgba(37,99,235,0.45)' : 'rgba(106,168,248,0.45)');
          ctx.lineWidth = isSel ? 1.4 : 1.0;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(sBox[0], sBox[1], Math.max(8, sBox[2] - sBox[0]), Math.max(8, sBox[3] - sBox[1]));
          ctx.restore();
        }
      }

      // 5. Snap-inspired step counters & readable text stickers (top layer)
      for (const ct of cur.counters) {
        const r = ct.r ?? 15;
        if (!bboxIntersects([ct.x - r - 10, ct.y - r - 10, ct.x + r + 10, ct.y + r + 10], minX, minY, maxX, maxY)) {
          continue;
        }
        drawStepCounterSticker(
          ctx,
          ct.x,
          ct.y,
          ct.n,
          resolveStrokeColor(ct.c, colorScheme),
          r,
          colorScheme,
          (sel?.kind === 'counter' && sel.id === ct.id) || hasMulti('counter', ct.id),
          hov?.kind === 'counter' && hov.id === ct.id,
        );
      }

      for (const t of cur.texts) {
        if (textDraft?.id === t.id) continue;
        const fs = t.fs ?? 16;
        const approxW = Math.max(24, t.text.length * fs);
        if (!bboxIntersects([t.x - 10, t.y - 10, t.x + approxW + 16, t.y + fs * 1.6], minX, minY, maxX, maxY)) {
          continue;
        }
        const dims = drawTextAnnotationSticker(
          ctx,
          t.x,
          t.y,
          t.text,
          resolveStrokeColor(t.c, colorScheme),
          fs,
          colorScheme,
          (sel?.kind === 'text' && sel.id === t.id) || hasMulti('text', t.id),
          hov?.kind === 'text' && hov.id === t.id,
        );
        textBoxCacheRef.current.set(t.id, dims);
      }

      // 6. Group bounding box (when 2+ items selected) & live marquee / preview
      if (multiSel.length >= 2) {
        const gb = computeMultiBBox(cur, multiSel, strokeBBoxCacheRef.current, textBoxCacheRef.current);
        if (gb) {
          ctx.save();
          ctx.setLineDash([6, 4]);
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = colorScheme === 'light' ? 'rgba(37,99,235,0.72)' : 'rgba(106,168,248,0.78)';
          ctx.strokeRect(gb[0] - 6, gb[1] - 6, Math.max(12, gb[2] - gb[0] + 12), Math.max(12, gb[3] - gb[1] + 12));
          ctx.restore();
        }
      }
      if (preview.kind === 'stroke') drawStroke(ctx, preview.stroke, colorScheme);
      else if (preview.kind === 'shape') drawShape(ctx, preview.shape, colorScheme, false, false);
      else if (preview.kind === 'mosaic' && preview.w >= 4 && preview.h >= 4) {
        drawMosaicOverlay(ctx, preview.x, preview.y, preview.w, preview.h, 12, vx, vy, dpr, colorScheme, true, false);
      } else if (preview.kind === 'marquee' && (preview.w >= 2 || preview.h >= 2)) {
        ctx.save();
        ctx.fillStyle = colorScheme === 'light' ? 'rgba(37,99,235,0.09)' : 'rgba(106,168,248,0.12)';
        ctx.strokeStyle = colorScheme === 'light' ? 'rgba(37,99,235,0.75)' : 'rgba(106,168,248,0.8)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.fillRect(preview.x, preview.y, preview.w, preview.h);
        ctx.strokeRect(preview.x, preview.y, preview.w, preview.h);
        ctx.restore();
      }

      // 7. Magnetic snap anchor hints (visible while drawing arrow or dragging arrow endpoints)
      const showAnchorHints =
        (preview.kind === 'shape' && preview.shape.k === 'arrow') ||
        (preview.kind === 'drag-arrow-handle' && preview.handle !== 'curve');
      if (showAnchorHints) {
        const excludeId =
          preview.kind === 'shape' ? preview.shape.id : preview.id;
        const accent = colorScheme === 'light' ? '#2563eb' : '#6aa8f8';
        for (const cand of getSceneSnapAnchors(cur, excludeId)) {
          if (cand.x < minX - 12 || cand.x > maxX + 12 || cand.y < minY - 12 || cand.y > maxY + 12) continue;
          ctx.save();
          ctx.fillStyle = colorScheme === 'light' ? 'rgba(37,99,235,0.28)' : 'rgba(106,168,248,0.32)';
          ctx.beginPath();
          ctx.arc(cand.x, cand.y, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.restore();
        }
      }
      const snapPt = snapIndicatorRef.current;
      if (snapPt) {
        const accent = colorScheme === 'light' ? '#2563eb' : '#6aa8f8';
        ctx.save();
        ctx.fillStyle = colorScheme === 'light' ? 'rgba(37,99,235,0.22)' : 'rgba(106,168,248,0.26)';
        ctx.beginPath();
        ctx.arc(snapPt.x, snapPt.y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(snapPt.x, snapPt.y, 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(snapPt.x, snapPt.y, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
    },
    [colorScheme, evictImageLru, hovered, multiSelected, resolveAssetUrl, selected, textDraft?.id],
  );

  const schedulePaint = useCallback(
    (cur: WhiteboardScene = latestSceneRef.current, preview: DragAction = actionRef.current) => {
      if (typeof requestAnimationFrame === 'undefined') {
        paintAll(cur, preview);
        return;
      }
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        paintAll(cur, preview);
      });
    },
    [paintAll],
  );

  useEffect(() => {
    return () => {
      if (rafRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(rafRef.current);
      }
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
    };
  }, []);

  const paintAllRef = useRef(paintAll);
  paintAllRef.current = paintAll;

  // Synchronous pre-paint redraw eliminates single-frame white/blank flash on width slider resize, refresh, or mode switch.
  useLayoutEffect(() => {
    paintAll(scene, actionRef.current, selected, hovered, multiSelected);
    if (!canvasReady) setCanvasReady(true);
  }, [scene, height, camera, colorScheme, selected, multiSelected, hovered, viewMode, editorPaneRect, portalReady, paintAll, canvasReady]);

  // Decouple ResizeObserver from `hovered`/`selected` so mouse moves never tear down & recreate observer.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const sync = () => {
      const r = canvas.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const rw = Math.round(r.width);
        const rh = Math.round(r.height);
        setStageSize((prev) =>
          Math.round(prev.w) === rw && Math.round(prev.h) === rh ? prev : { w: rw, h: rh },
        );
      }
      paintAllRef.current(latestSceneRef.current, actionRef.current);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [viewMode, portalReady]);

  // Native wheel listener for smooth 2D panning without hijacking normal inline document scroll.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (ev: WheelEvent) => {
      const allowPan =
        viewMode !== 'note' ||
        ev.shiftKey ||
        ev.metaKey ||
        ev.ctrlKey ||
        Math.abs(ev.deltaX) > Math.abs(ev.deltaY);
      if (!allowPan) return;
      ev.preventDefault();
      ev.stopPropagation();
      const nextVx = clampCam(viewRef.current.vx + ev.deltaX);
      const nextVy = clampCam(viewRef.current.vy + ev.deltaY);
      if (nextVx === viewRef.current.vx && nextVy === viewRef.current.vy) return;
      viewRef.current = { vx: nextVx, vy: nextVy };
      schedulePaint();
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      wheelCommitTimerRef.current = window.setTimeout(() => {
        wheelCommitTimerRef.current = null;
        setCamera({ vx: viewRef.current.vx, vy: viewRef.current.vy });
        emitData(latestSceneRef.current, viewRef.current.vx, viewRef.current.vy);
      }, 240);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [emitData, schedulePaint, viewMode, portalReady]);

  // Track `.ed-main-pane` geometry synchronously before paint for `'editor'` view mode so refresh never flashes fullscreen.
  useLayoutEffect(() => {
    if (viewMode !== 'editor') {
      setEditorPaneRect(null);
      return;
    }
    const anchor = rootAnchorRef.current;
    const host =
      (anchor?.closest('.ed-main-pane') as HTMLElement | null) ??
      (anchor?.closest('.qe-root') as HTMLElement | null);
    if (!host) {
      setEditorPaneRect({
        top: 0,
        left: 0,
        width: typeof window !== 'undefined' ? window.innerWidth : 1024,
        height: typeof window !== 'undefined' ? window.innerHeight : 768,
      });
      return;
    }
    const sync = () => {
      const r = host.getBoundingClientRect();
      const next = {
        top: Math.round(r.top),
        left: Math.round(r.left),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
      setEditorPaneRect((prev) =>
        prev &&
        prev.top === next.top &&
        prev.left === next.left &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next,
      );
    };
    sync();
    window.addEventListener('resize', sync);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(host);
    return () => {
      window.removeEventListener('resize', sync);
      ro?.disconnect();
    };
  }, [viewMode]);

  // Escape exits expanded/fullscreen whiteboard cleanly without closing parent windows (IME-safe).
  useEffect(() => {
    if (!expanded) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      const native = ev as KeyboardEvent & { isComposing?: boolean; keyCode?: number };
      if (native.isComposing || native.keyCode === 229) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      setViewMode('note');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [expanded, setViewMode]);

  const insertImageFiles = useCallback(
    async (files: File[], dropScreenPoint?: { x: number; y: number }) => {
      if (readOnly || !onUploadImage || files.length === 0) return;
      setUploading(true);
      const canvasRect = canvasRef.current?.getBoundingClientRect();
      const stageW = canvasRect?.width || 600;
      const stageH = canvasRect?.height || latestHeightRef.current;
      const { vx, vy } = viewRef.current;
      const added: WhiteboardImage[] = [];
      let nextH = latestHeightRef.current;
      try {
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i]!;
          const uploaded = await onUploadImage(file);
          if (!uploaded?.url || !isSafeLiveUrl(uploaded.url)) continue;
          let measureUrl = uploaded.url;
          let revokeMeasure: (() => void) | undefined;
          if (
            resolveAssetUrl &&
            (uploaded.url.startsWith('/api/uploads/files/') ||
              uploaded.url.startsWith('/api/public/share/'))
          ) {
            const res = await Promise.resolve(resolveAssetUrl(uploaded.url)).catch(() => null);
            if (res) {
              const entry = typeof res === 'string' ? { url: res } : res;
              resolvedBlobMapRef.current.set(uploaded.url, entry);
              measureUrl = entry.url;
              revokeMeasure = undefined;
            }
          }
          const dim = await measureImageDimensions(measureUrl);
          if (revokeMeasure) revokeMeasure();
          const maxW = Math.min(260, stageW * 0.62);
          const scale = Math.min(1, maxW / Math.max(1, dim.w));
          const w = round1(Math.max(48, dim.w * scale));
          const h = round1(Math.max(40, dim.h * scale));
          const baseX = dropScreenPoint
            ? vx + dropScreenPoint.x - w / 2
            : vx + (stageW - w) / 2;
          const baseY = dropScreenPoint
            ? vy + dropScreenPoint.y - h / 2
            : vy + (stageH - h) / 2;
          const x = round1(baseX + i * 18);
          const y = round1(Math.max(vy + 44, baseY + i * 18));
          if (viewMode === 'note' && vy === 0 && y + h + 20 > nextH && nextH < MAX_HEIGHT) {
            nextH = Math.min(MAX_HEIGHT, Math.round(y + h + 24));
          }
          added.push({ id: nextSeedId(), src: uploaded.url, x, y, w, h });
        }
      } finally {
        setUploading(false);
      }
      if (added.length === 0) return;
      const cur = latestSceneRef.current;
      const nextScene: WhiteboardScene = {
        ...cur,
        images: [...cur.images, ...added].slice(-MAX_IMAGES),
      };
      undoRef.current = [...undoRef.current.slice(-(MAX_UNDO - 1)), cur];
      latestSceneRef.current = nextScene;
      latestHeightRef.current = nextH;
      setLocalScene(null);
      setTool('select');
      setSingleSelected({ kind: 'image', id: added[added.length - 1]!.id });
      emitData(nextScene, vx, vy, nextH);
    },
    [emitData, onUploadImage, readOnly, resolveAssetUrl, setSingleSelected, viewMode],
  );

  /** Returns world-space coordinates `(wx, wy)` by adding current camera origin `(vx, vy)`. */
  const getWorldPoint = (ev: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = ev.currentTarget.getBoundingClientRect();
    return [
      round1(ev.clientX - rect.left + viewRef.current.vx),
      round1(ev.clientY - rect.top + viewRef.current.vy),
    ];
  };

  const eraseAt = (wx: number, wy: number) => {
    const cur = latestSceneRef.current;
    const nextStrokes = cur.strokes.filter((s) => {
      const box = getStrokeBBox(s, strokeBBoxCacheRef.current);
      if (wx < box[0] - 18 || wx > box[2] + 18 || wy < box[1] - 18 || wy > box[3] + 18) {
        return true;
      }
      const threshold = s.t === 'highlighter' ? 18 : Math.max(12, s.w * 2 + 6);
      return distanceToStroke(s, wx, wy) > threshold;
    });
    const nextShapes = cur.shapes.filter((sh) => !hitTestShape(sh, wx, wy, 10));
    const nextImages = cur.images.filter((im) => !hitTestImage(im, wx, wy));
    const nextCounters = cur.counters.filter((ct) => Math.hypot(wx - ct.x, wy - ct.y) > (ct.r ?? 15) + 6);
    const nextTexts = cur.texts.filter((t) => {
      const dims = textBoxCacheRef.current.get(t.id) ?? { w: Math.max(24, t.text.length * (t.fs ?? 16)), h: (t.fs ?? 16) * 1.4 };
      return !(wx >= t.x - 6 && wx <= t.x + dims.w + 6 && wy >= t.y - 4 && wy <= t.y + dims.h + 4);
    });
    const nextMosaics = cur.mosaics.filter((m) => !(wx >= m.x && wx <= m.x + m.w && wy >= m.y && wy <= m.y + m.h));
    if (
      nextStrokes.length !== cur.strokes.length ||
      nextShapes.length !== cur.shapes.length ||
      nextImages.length !== cur.images.length ||
      nextCounters.length !== cur.counters.length ||
      nextTexts.length !== cur.texts.length ||
      nextMosaics.length !== cur.mosaics.length
    ) {
      if (actionRef.current.kind === 'erase') actionRef.current.dirty = true;
      const next: WhiteboardScene = {
        strokes: nextStrokes,
        shapes: nextShapes,
        images: nextImages,
        counters: nextCounters,
        texts: nextTexts,
        mosaics: nextMosaics,
      };
      latestSceneRef.current = next;
      setLocalScene(next);
    }
  };

  const handlePointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    // Allow middle-button pan even in readonly mode.
    if (ev.button === 1 || ((tool === 'pan' || spaceHeld) && ev.button === 0)) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.currentTarget.focus({ preventScroll: true });
      try {
        ev.currentTarget.setPointerCapture(ev.pointerId);
      } catch {
        // ignore synthetic events
      }
      setDragging(true);
      setCanvasCursor('grabbing');
      actionRef.current = {
        kind: 'pan',
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        origVx: viewRef.current.vx,
        origVy: viewRef.current.vy,
        moved: false,
      };
      return;
    }

    if (readOnly || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.currentTarget.focus({ preventScroll: true });
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
    const [x, y] = getWorldPoint(ev);
    const cur = latestSceneRef.current;

    if (tool === 'select') {
      const curSingle = selectedRef.current;
      const curMulti = multiSelectedRef.current;
      if (ev.shiftKey) {
        const hit = hitTestTopItem(cur, x, y, strokeBBoxCacheRef.current, textBoxCacheRef.current);
        const base = curMulti.length > 0 ? curMulti : curSingle ? [curSingle] : [];
        if (hit) {
          const exists = base.some((it) => sameSelectedItem(it, hit));
          const next = exists ? base.filter((it) => !sameSelectedItem(it, hit)) : [...base, hit];
          applySelection(next);
          actionRef.current = { kind: 'none' };
          return;
        }
        setDragging(true);
        actionRef.current = {
          kind: 'marquee',
          startX: x,
          startY: y,
          x,
          y,
          w: 0,
          h: 0,
          additive: true,
          baseSelection: base,
        };
        return;
      }

      if (curMulti.length >= 2) {
        const gb = computeMultiBBox(cur, curMulti, strokeBBoxCacheRef.current, textBoxCacheRef.current);
        const hit = hitTestTopItem(cur, x, y, strokeBBoxCacheRef.current, textBoxCacheRef.current);
        const inGroupBox =
          gb !== null && x >= gb[0] - 6 && x <= gb[2] + 6 && y >= gb[1] - 6 && y <= gb[3] + 6;
        const hitInGroup = hit !== null && curMulti.some((it) => sameSelectedItem(it, hit));
        if (hitInGroup || inGroupBox) {
          setDragging(true);
          actionRef.current = {
            kind: 'move-multi',
            startX: x,
            startY: y,
            origScene: cur,
            items: curMulti,
            moved: false,
          };
          setCanvasCursor('move');
          return;
        }
      }

      if (curSingle?.kind === 'shape') {
        const selShape = cur.shapes.find((sh) => sh.id === curSingle.id);
        if (selShape) {
          const arrowHandle = hitTestArrowHandle(selShape, x, y);
          if (arrowHandle) {
            setDragging(true);
            actionRef.current = {
              kind: 'drag-arrow-handle',
              id: selShape.id,
              handle: arrowHandle,
              orig: selShape,
              moved: false,
            };
            setCanvasCursor('grabbing');
            return;
          }
          const corner = hitTestShapeCorner(selShape, x, y);
          if (corner) {
            const left = Math.min(selShape.x1, selShape.x2);
            const top = Math.min(selShape.y1, selShape.y2);
            const right = Math.max(selShape.x1, selShape.x2);
            const bottom = Math.max(selShape.y1, selShape.y2);
            setDragging(true);
            actionRef.current = {
              kind: 'resize-shape',
              id: selShape.id,
              corner,
              anchorX: corner === 'nw' || corner === 'sw' ? right : left,
              anchorY: corner === 'nw' || corner === 'ne' ? bottom : top,
              orig: selShape,
              moved: false,
            };
            setCanvasCursor(corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize');
            return;
          }
        }
      }
      if (selected?.kind === 'image') {
        const selImg = cur.images.find((im) => im.id === selected.id);
        if (selImg && hitTestImageResizeHandle(selImg, x, y)) {
          setDragging(true);
          actionRef.current = {
            kind: 'resize-image',
            id: selImg.id,
            startX: x,
            orig: selImg,
            ratio: selImg.h / Math.max(1, selImg.w),
            moved: false,
          };
          setCanvasCursor('nwse-resize');
          return;
        }
      }
      for (let i = cur.counters.length - 1; i >= 0; i -= 1) {
        const ct = cur.counters[i]!;
        if (Math.hypot(x - ct.x, y - ct.y) <= (ct.r ?? 15) + 6) {
          setSingleSelected({ kind: 'counter', id: ct.id });
          setDragging(true);
          actionRef.current = { kind: 'move-counter', id: ct.id, startX: x, startY: y, orig: ct, moved: false };
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.texts.length - 1; i >= 0; i -= 1) {
        const t = cur.texts[i]!;
        const dims = textBoxCacheRef.current.get(t.id) ?? { w: Math.max(24, t.text.length * (t.fs ?? 16)), h: (t.fs ?? 16) * 1.4 };
        if (x >= t.x - 6 && x <= t.x + dims.w + 6 && y >= t.y - 4 && y <= t.y + dims.h + 4) {
          setSingleSelected({ kind: 'text', id: t.id });
          setDragging(true);
          actionRef.current = { kind: 'move-text', id: t.id, startX: x, startY: y, orig: t, moved: false };
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.shapes.length - 1; i >= 0; i -= 1) {
        const sh = cur.shapes[i]!;
        if (sh.k === 'arrow') {
          const [mx, my] = getArrowMidpoint(sh);
          if (Math.hypot(x - mx, y - my) <= 12) {
            setSingleSelected({ kind: 'shape', id: sh.id });
            setDragging(true);
            actionRef.current = {
              kind: 'drag-arrow-handle',
              id: sh.id,
              handle: 'curve',
              orig: sh,
              moved: false,
            };
            setCanvasCursor('grabbing');
            return;
          }
        }
        if (hitTestShape(sh, x, y, 12)) {
          setSingleSelected({ kind: 'shape', id: sh.id });
          setDragging(true);
          actionRef.current = {
            kind: 'move-shape',
            id: sh.id,
            startX: x,
            startY: y,
            orig: sh,
            moved: false,
          };
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.strokes.length - 1; i >= 0; i -= 1) {
        const st = cur.strokes[i]!;
        const box = getStrokeBBox(st, strokeBBoxCacheRef.current);
        if (x < box[0] - 18 || x > box[2] + 18 || y < box[1] - 18 || y > box[3] + 18) {
          continue;
        }
        const tol = st.t === 'highlighter' ? Math.max(18, st.w * 2.5) : Math.max(12, st.w * 2 + 6);
        if (distanceToStroke(st, x, y) <= tol) {
          setSingleSelected({ kind: 'stroke', index: i });
          setDragging(true);
          actionRef.current = { kind: 'move-stroke', index: i, startX: x, startY: y, orig: st, moved: false };
          setCanvasCursor('move');
          return;
        }
      }
      if (curSingle?.kind === 'shape') {
        const selShape = cur.shapes.find((sh) => sh.id === curSingle.id);
        if (selShape && hitTestShapeInterior(selShape, x, y)) {
          setDragging(true);
          actionRef.current = {
            kind: 'move-shape',
            id: selShape.id,
            startX: x,
            startY: y,
            orig: selShape,
            moved: false,
          };
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.mosaics.length - 1; i >= 0; i -= 1) {
        const m = cur.mosaics[i]!;
        if (x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h) {
          setSingleSelected({ kind: 'mosaic', id: m.id });
          setDragging(true);
          actionRef.current = { kind: 'move-mosaic', id: m.id, startX: x, startY: y, orig: m, moved: false };
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.images.length - 1; i >= 0; i -= 1) {
        const im = cur.images[i]!;
        if (hitTestImage(im, x, y)) {
          setSingleSelected({ kind: 'image', id: im.id });
          setDragging(true);
          actionRef.current = {
            kind: 'move-image',
            id: im.id,
            startX: x,
            startY: y,
            orig: im,
            moved: false,
          };
          setCanvasCursor('move');
          return;
        }
      }
      applySelection([]);
      setDragging(true);
      actionRef.current = {
        kind: 'marquee',
        startX: x,
        startY: y,
        x,
        y,
        w: 0,
        h: 0,
        additive: false,
        baseSelection: [],
      };
      setCanvasCursor('crosshair');
      return;
    }

    applySelection([]);
    if (tool === 'counter') {
      const nextNum = Math.min(999, cur.counters.reduce((m, ct) => Math.max(m, ct.n), 0) + 1);
      const ct: WhiteboardCounter = {
        id: nextSeedId(),
        x,
        y,
        n: nextNum,
        c: color === 'ink' ? 'red' : color,
        r: 15,
      };
      setSingleSelected({ kind: 'counter', id: ct.id });
      commitScene({ ...cur, counters: [...cur.counters, ct].slice(-200) });
      return;
    }
    if (tool === 'text') {
      setTextDraft({ wx: x, wy: y, value: '', c: color, fs: 16 });
      window.setTimeout(() => textInputRef.current?.focus(), 0);
      return;
    }
    if (tool === 'mosaic') {
      setDragging(true);
      actionRef.current = { kind: 'mosaic', startX: x, startY: y, x, y, w: 0, h: 0 };
      return;
    }
    if (tool === 'eraser') {
      setDragging(true);
      actionRef.current = { kind: 'erase', dirty: false };
      undoRef.current = [...undoRef.current.slice(-(MAX_UNDO - 1)), cur];
      eraseAt(x, y);
      return;
    }

    if (tool === 'rect' || tool === 'ellipse' || tool === 'diamond' || tool === 'arrow') {
      const snapStart = tool === 'arrow' ? findNearestSnapAnchor(cur, x, y) : null;
      snapIndicatorRef.current = snapStart ? { x: snapStart.x, y: snapStart.y } : null;
      const sx = snapStart ? snapStart.x : x;
      const sy = snapStart ? snapStart.y : y;
      const shape: WhiteboardShape = {
        id: nextSeedId(),
        k: tool,
        x1: sx,
        y1: sy,
        x2: sx,
        y2: sy,
        c: color,
        w: width,
        ...(snapStart ? { from: snapStart.binding } : {}),
      };
      setDragging(true);
      actionRef.current = { kind: 'shape', shape };
      schedulePaint(cur, actionRef.current);
      return;
    }

    if (tool !== 'pen' && tool !== 'highlighter') return;
    const stroke: WhiteboardStroke = { c: color, w: width, t: tool, p: [x, y] };
    setDragging(true);
    actionRef.current = { kind: 'stroke', stroke };
    schedulePaint(cur, actionRef.current);
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const act = actionRef.current;

    if (act.kind === 'pan') {
      ev.preventDefault();
      const dx = ev.clientX - act.startClientX;
      const dy = ev.clientY - act.startClientY;
      if (Math.hypot(dx, dy) > 1.5) act.moved = true;
      viewRef.current = {
        vx: clampCam(act.origVx - dx),
        vy: clampCam(act.origVy - dy),
      };
      schedulePaint();
      return;
    }

    if (readOnly) return;
    const [x, y] = getWorldPoint(ev);

    if (act.kind === 'none') {
      if (spaceHeld || tool === 'pan') {
        if (canvasCursor !== 'grab') setCanvasCursor('grab');
        return;
      }
      if (tool !== 'select') {
        if (hovered) setHovered(null);
        if (canvasCursor) setCanvasCursor('');
        return;
      }
      const cur = latestSceneRef.current;
      if (multiSelectedRef.current.length >= 2) {
        const gb = computeMultiBBox(cur, multiSelectedRef.current, strokeBBoxCacheRef.current, textBoxCacheRef.current);
        if (gb && x >= gb[0] - 6 && x <= gb[2] + 6 && y >= gb[1] - 6 && y <= gb[3] + 6) {
          if (hovered) setHovered(null);
          setCanvasCursor('move');
          return;
        }
      }
      if (selected?.kind === 'shape') {
        const selShape = cur.shapes.find((sh) => sh.id === selected.id);
        if (selShape) {
          if (hitTestArrowHandle(selShape, x, y)) {
            setHovered(selected);
            setCanvasCursor('grab');
            return;
          }
          const corner = hitTestShapeCorner(selShape, x, y);
          if (corner) {
            setHovered(selected);
            setCanvasCursor(corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize');
            return;
          }
        }
      }
      if (selected?.kind === 'image') {
        const selImg = cur.images.find((im) => im.id === selected.id);
        if (selImg && hitTestImageResizeHandle(selImg, x, y)) {
          setHovered(selected);
          setCanvasCursor('nwse-resize');
          return;
        }
      }
      for (let i = cur.counters.length - 1; i >= 0; i -= 1) {
        const ct = cur.counters[i]!;
        if (Math.hypot(x - ct.x, y - ct.y) <= (ct.r ?? 15) + 6) {
          if (hovered?.kind !== 'counter' || hovered.id !== ct.id) setHovered({ kind: 'counter', id: ct.id });
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.texts.length - 1; i >= 0; i -= 1) {
        const t = cur.texts[i]!;
        const dims = textBoxCacheRef.current.get(t.id) ?? { w: Math.max(24, t.text.length * (t.fs ?? 16)), h: (t.fs ?? 16) * 1.4 };
        if (x >= t.x - 6 && x <= t.x + dims.w + 6 && y >= t.y - 4 && y <= t.y + dims.h + 4) {
          if (hovered?.kind !== 'text' || hovered.id !== t.id) setHovered({ kind: 'text', id: t.id });
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.shapes.length - 1; i >= 0; i -= 1) {
        const sh = cur.shapes[i]!;
        if (sh.k === 'arrow') {
          const [mx, my] = getArrowMidpoint(sh);
          if (Math.hypot(x - mx, y - my) <= 12) {
            if (hovered?.kind !== 'shape' || hovered.id !== sh.id) setHovered({ kind: 'shape', id: sh.id });
            setCanvasCursor('grab');
            return;
          }
        }
        if (hitTestShape(sh, x, y, 12)) {
          if (hovered?.kind !== 'shape' || hovered.id !== sh.id) setHovered({ kind: 'shape', id: sh.id });
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.strokes.length - 1; i >= 0; i -= 1) {
        const st = cur.strokes[i]!;
        const box = getStrokeBBox(st, strokeBBoxCacheRef.current);
        if (x < box[0] - 18 || x > box[2] + 18 || y < box[1] - 18 || y > box[3] + 18) {
          continue;
        }
        const tol = st.t === 'highlighter' ? Math.max(18, st.w * 2.5) : Math.max(12, st.w * 2 + 6);
        if (distanceToStroke(st, x, y) <= tol) {
          if (hovered?.kind !== 'stroke' || hovered.index !== i) setHovered({ kind: 'stroke', index: i });
          setCanvasCursor('move');
          return;
        }
      }
      const curHoverSel = selectedRef.current;
      if (curHoverSel?.kind === 'shape') {
        const selShape = cur.shapes.find((sh) => sh.id === curHoverSel.id);
        if (selShape && hitTestShapeInterior(selShape, x, y)) {
          if (hovered?.kind !== 'shape' || hovered.id !== selShape.id) setHovered(curHoverSel);
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.mosaics.length - 1; i >= 0; i -= 1) {
        const m = cur.mosaics[i]!;
        if (x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h) {
          if (hovered?.kind !== 'mosaic' || hovered.id !== m.id) setHovered({ kind: 'mosaic', id: m.id });
          setCanvasCursor('move');
          return;
        }
      }
      for (let i = cur.images.length - 1; i >= 0; i -= 1) {
        const im = cur.images[i]!;
        if (hitTestImage(im, x, y)) {
          if (hovered?.kind !== 'image' || hovered.id !== im.id) setHovered({ kind: 'image', id: im.id });
          setCanvasCursor('move');
          return;
        }
      }
      if (hovered) setHovered(null);
      if (canvasCursor) setCanvasCursor('');
      return;
    }

    ev.preventDefault();

    if (act.kind === 'marquee') {
      act.x = round1(Math.min(act.startX, x));
      act.y = round1(Math.min(act.startY, y));
      act.w = round1(Math.abs(x - act.startX));
      act.h = round1(Math.abs(y - act.startY));
      schedulePaint(latestSceneRef.current, act);
      return;
    }
    if (act.kind === 'move-multi') {
      const dx = x - act.startX;
      const dy = y - act.startY;
      if (Math.hypot(dx, dy) > 1.5) act.moved = true;
      const next = translateSelectedItems(act.origScene, act.items, dx, dy);
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'mosaic') {
      act.x = round1(Math.min(act.startX, x));
      act.y = round1(Math.min(act.startY, y));
      act.w = round1(Math.abs(x - act.startX));
      act.h = round1(Math.abs(y - act.startY));
      schedulePaint(latestSceneRef.current, act);
      return;
    }
    if (act.kind === 'move-counter') {
      const dx = x - act.startX;
      const dy = y - act.startY;
      if (Math.hypot(dx, dy) > 1.5) act.moved = true;
      const cur = latestSceneRef.current;
      const next = syncBoundArrows({
        ...cur,
        counters: cur.counters.map((ct) =>
          ct.id === act.id ? { ...ct, x: round1(act.orig.x + dx), y: round1(act.orig.y + dy) } : ct,
        ),
      });
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'move-text') {
      const dx = x - act.startX;
      const dy = y - act.startY;
      if (Math.hypot(dx, dy) > 1.5) act.moved = true;
      const cur = latestSceneRef.current;
      const next: WhiteboardScene = {
        ...cur,
        texts: cur.texts.map((t) =>
          t.id === act.id ? { ...t, x: round1(act.orig.x + dx), y: round1(act.orig.y + dy) } : t,
        ),
      };
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'move-mosaic') {
      const dx = x - act.startX;
      const dy = y - act.startY;
      if (Math.hypot(dx, dy) > 1.5) act.moved = true;
      const cur = latestSceneRef.current;
      const next = syncBoundArrows({
        ...cur,
        mosaics: cur.mosaics.map((m) =>
          m.id === act.id ? { ...m, x: round1(act.orig.x + dx), y: round1(act.orig.y + dy) } : m,
        ),
      });
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'erase') {
      eraseAt(x, y);
      return;
    }
    if (act.kind === 'stroke') {
      const len = act.stroke.p.length;
      if (len >= 2) {
        const dx = x - act.stroke.p[len - 2]!;
        const dy = y - act.stroke.p[len - 1]!;
        if (dx * dx + dy * dy < 2.25) return;
      }
      if (act.stroke.p.length < MAX_POINTS_PER_STROKE * 2) {
        act.stroke.p.push(x, y);
        schedulePaint(latestSceneRef.current, act);
      }
      return;
    }
    if (act.kind === 'shape') {
      if (act.shape.k === 'arrow') {
        const snapEnd = findNearestSnapAnchor(latestSceneRef.current, x, y, act.shape.id);
        snapIndicatorRef.current = snapEnd ? { x: snapEnd.x, y: snapEnd.y } : null;
        if (snapEnd) {
          act.shape.x2 = snapEnd.x;
          act.shape.y2 = snapEnd.y;
          act.shape.to = snapEnd.binding;
        } else {
          const [cx, cy] = constrainShapePoint('arrow', act.shape.x1, act.shape.y1, x, y, ev.shiftKey);
          act.shape.x2 = cx;
          act.shape.y2 = cy;
          delete act.shape.to;
        }
      } else {
        snapIndicatorRef.current = null;
        const [cx, cy] = constrainShapePoint(act.shape.k, act.shape.x1, act.shape.y1, x, y, ev.shiftKey);
        act.shape.x2 = cx;
        act.shape.y2 = cy;
      }
      schedulePaint(latestSceneRef.current, act);
      return;
    }
    if (act.kind === 'move-stroke') {
      const dx = x - act.startX;
      const dy = y - act.startY;
      if (Math.hypot(dx, dy) > 1.5) act.moved = true;
      const movedPts = act.orig.p.map((val, idx) => round1(val + (idx % 2 === 0 ? dx : dy)));
      const cur = latestSceneRef.current;
      const next: WhiteboardScene = {
        ...cur,
        strokes: cur.strokes.map((st, idx) =>
          idx === act.index ? { ...st, p: movedPts } : st,
        ),
      };
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'move-shape') {
      const dx = x - act.startX;
      const dy = y - act.startY;
      if (Math.hypot(dx, dy) > 1.5) act.moved = true;
      const hasCtrl = typeof act.orig.cx === 'number' && typeof act.orig.cy === 'number';
      const cur = latestSceneRef.current;
      const next = syncBoundArrows({
        ...cur,
        shapes: cur.shapes.map((sh) => {
          if (sh.id !== act.id) return sh;
          const moved: WhiteboardShape = {
            ...sh,
            x1: round1(act.orig.x1 + dx),
            y1: round1(act.orig.y1 + dy),
            x2: round1(act.orig.x2 + dx),
            y2: round1(act.orig.y2 + dy),
            ...(hasCtrl
              ? {
                  cx: round1((act.orig.cx as number) + dx),
                  cy: round1((act.orig.cy as number) + dy),
                }
              : {}),
          };
          if (moved.k === 'arrow') {
            delete moved.from;
            delete moved.to;
          }
          return moved;
        }),
      });
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'resize-shape') {
      act.moved = true;
      const [nx, ny] = constrainShapePoint(act.orig.k, act.anchorX, act.anchorY, x, y, ev.shiftKey);
      const minSize = 10;
      const x1 = round1(Math.min(act.anchorX, nx));
      const y1 = round1(Math.min(act.anchorY, ny));
      const x2 = round1(Math.max(x1 + minSize, Math.max(act.anchorX, nx)));
      const y2 = round1(Math.max(y1 + minSize, Math.max(act.anchorY, ny)));
      const cur = latestSceneRef.current;
      const next = syncBoundArrows({
        ...cur,
        shapes: cur.shapes.map((sh) => (sh.id === act.id ? { ...sh, x1, y1, x2, y2 } : sh)),
      });
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'drag-arrow-handle') {
      act.moved = true;
      const cur = latestSceneRef.current;
      const next: WhiteboardScene = {
        ...cur,
        shapes: cur.shapes.map((sh) => {
          if (sh.id !== act.id) return sh;
          if (act.handle === 'curve') {
            snapIndicatorRef.current = null;
            return {
              ...sh,
              cx: round1(2 * x - 0.5 * (act.orig.x1 + act.orig.x2)),
              cy: round1(2 * y - 0.5 * (act.orig.y1 + act.orig.y2)),
            };
          }
          if (act.handle === 'start') {
            const snap = findNearestSnapAnchor(cur, x, y, sh.id);
            snapIndicatorRef.current = snap ? { x: snap.x, y: snap.y } : null;
            const [tx, ty] = snap
              ? [snap.x, snap.y]
              : constrainShapePoint('arrow', act.orig.x2, act.orig.y2, x, y, ev.shiftKey);
            const hasCtrl = typeof act.orig.cx === 'number' && typeof act.orig.cy === 'number';
            const updated: WhiteboardShape = {
              ...sh,
              x1: tx,
              y1: ty,
              ...(hasCtrl
                ? {
                    cx: round1((act.orig.cx as number) + (tx - act.orig.x1) * 0.5),
                    cy: round1((act.orig.cy as number) + (ty - act.orig.y1) * 0.5),
                  }
                : {}),
            };
            if (snap) updated.from = snap.binding;
            else delete updated.from;
            return updated;
          }
          const snap = findNearestSnapAnchor(cur, x, y, sh.id);
          snapIndicatorRef.current = snap ? { x: snap.x, y: snap.y } : null;
          const [tx, ty] = snap
            ? [snap.x, snap.y]
            : constrainShapePoint('arrow', act.orig.x1, act.orig.y1, x, y, ev.shiftKey);
          const hasCtrl = typeof act.orig.cx === 'number' && typeof act.orig.cy === 'number';
          const updated: WhiteboardShape = {
            ...sh,
            x2: tx,
            y2: ty,
            ...(hasCtrl
              ? {
                  cx: round1((act.orig.cx as number) + (tx - act.orig.x2) * 0.5),
                  cy: round1((act.orig.cy as number) + (ty - act.orig.y2) * 0.5),
                }
              : {}),
          };
          if (snap) updated.to = snap.binding;
          else delete updated.to;
          return updated;
        }),
      };
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'move-image') {
      const dx = x - act.startX;
      const dy = y - act.startY;
      if (Math.hypot(dx, dy) > 1.5) act.moved = true;
      const cur = latestSceneRef.current;
      const next = syncBoundArrows({
        ...cur,
        images: cur.images.map((im) =>
          im.id === act.id
            ? { ...im, x: round1(act.orig.x + dx), y: round1(act.orig.y + dy) }
            : im,
        ),
      });
      latestSceneRef.current = next;
      schedulePaint(next);
      return;
    }
    if (act.kind === 'resize-image') {
      const dx = x - act.startX;
      if (Math.abs(dx) > 1) act.moved = true;
      const nextW = round1(Math.max(48, Math.min(1000, act.orig.w + dx)));
      const nextH = round1(Math.max(36, nextW * act.ratio));
      const cur = latestSceneRef.current;
      const next = syncBoundArrows({
        ...cur,
        images: cur.images.map((im) => (im.id === act.id ? { ...im, w: nextW, h: nextH } : im)),
      });
      latestSceneRef.current = next;
      schedulePaint(next);
    }
  };

  const finishPointer = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    } catch {
      // ignore if not captured
    }
    const act = actionRef.current;
    actionRef.current = { kind: 'none' };
    snapIndicatorRef.current = null;
    setDragging(false);
    if (act.kind === 'none') return;

    if (act.kind === 'pan') {
      setCanvasCursor(spaceHeld || tool === 'pan' ? 'grab' : '');
      if (act.moved) {
        setCamera({ vx: viewRef.current.vx, vy: viewRef.current.vy });
        emitData(latestSceneRef.current, viewRef.current.vx, viewRef.current.vy);
      }
      return;
    }
    if (act.kind === 'marquee') {
      setCanvasCursor('');
      if (act.w >= 4 || act.h >= 4) {
        const found = collectItemsInRect(
          latestSceneRef.current,
          act.x,
          act.y,
          act.x + act.w,
          act.y + act.h,
          strokeBBoxCacheRef.current,
          textBoxCacheRef.current,
        );
        if (act.additive) {
          const merged = [...act.baseSelection];
          for (const it of found) {
            if (!merged.some((m) => sameSelectedItem(m, it))) merged.push(it);
          }
          applySelection(merged);
        } else {
          applySelection(found);
        }
      }
      schedulePaint();
      return;
    }
    if (act.kind === 'move-multi') {
      if (act.moved) commitScene(latestSceneRef.current, true);
      return;
    }
    if (act.kind === 'mosaic') {
      if (act.w >= 6 && act.h >= 6) {
        const cur = latestSceneRef.current;
        const m: WhiteboardMosaic = {
          id: nextSeedId(),
          x: act.x,
          y: act.y,
          w: act.w,
          h: act.h,
          bs: 12,
        };
        setSingleSelected({ kind: 'mosaic', id: m.id });
        setTool('select');
        commitScene({ ...cur, mosaics: [...cur.mosaics, m].slice(-100) });
      } else {
        schedulePaint();
      }
      return;
    }
    if (act.kind === 'erase') {
      if (act.dirty) commitScene(latestSceneRef.current, false);
      else undoRef.current.pop();
      return;
    }
    if (act.kind === 'stroke') {
      const cur = latestSceneRef.current;
      commitScene({
        ...cur,
        strokes: [...cur.strokes, act.stroke].slice(-MAX_STROKES),
      });
      return;
    }
    if (act.kind === 'shape') {
      const dist = Math.hypot(act.shape.x2 - act.shape.x1, act.shape.y2 - act.shape.y1);
      if (dist < 4) {
        paintAll(latestSceneRef.current, { kind: 'none' }, null, null);
        return;
      }
      const cur = latestSceneRef.current;
      // Auto-select newly created shape AND switch to select tool (Excalidraw/Freeform UX)
      // so dragging it immediately moves/resizes instead of drawing stray mini-shapes on top.
      setSingleSelected({ kind: 'shape', id: act.shape.id });
      setTool('select');
      commitScene({
        ...cur,
        shapes: [...cur.shapes, act.shape].slice(-MAX_SHAPES),
      });
      return;
    }
    if (
      (act.kind === 'move-shape' ||
        act.kind === 'move-stroke' ||
        act.kind === 'resize-shape' ||
        act.kind === 'drag-arrow-handle' ||
        act.kind === 'move-image' ||
        act.kind === 'resize-image' ||
        act.kind === 'move-counter' ||
        act.kind === 'move-text' ||
        act.kind === 'move-mosaic') &&
      act.moved
    ) {
      commitScene(latestSceneRef.current, true);
    }
    if (act.kind === 'drag-arrow-handle') setCanvasCursor('grab');
  };

  const handleCanvasDoubleClick = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    if (readOnly) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const x = round1(ev.clientX - rect.left + viewRef.current.vx);
    const y = round1(ev.clientY - rect.top + viewRef.current.vy);
    const cur = latestSceneRef.current;
    for (let i = cur.texts.length - 1; i >= 0; i -= 1) {
      const t = cur.texts[i]!;
      const dims = textBoxCacheRef.current.get(t.id) ?? { w: Math.max(24, t.text.length * (t.fs ?? 16)), h: (t.fs ?? 16) * 1.4 };
      if (x >= t.x - 6 && x <= t.x + dims.w + 6 && y >= t.y - 4 && y <= t.y + dims.h + 4) {
        setSingleSelected({ kind: 'text', id: t.id });
        setTextDraft({ id: t.id, wx: t.x, wy: t.y, value: t.text, c: t.c, fs: t.fs ?? 16 });
        window.setTimeout(() => textInputRef.current?.focus(), 0);
        return;
      }
    }
    for (let i = cur.shapes.length - 1; i >= 0; i -= 1) {
      const sh = cur.shapes[i]!;
      if (sh.k === 'arrow' && hitTestShape(sh, x, y, 12)) {
        const next: WhiteboardScene = {
          ...cur,
          shapes: cur.shapes.map((item) => {
            if (item.id !== sh.id) return item;
            const { cx: _cx, cy: _cy, ...straight } = item;
            return straight;
          }),
        };
        commitScene(next, true);
        return;
      }
    }
  };

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const target = ev.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    if (ev.code === 'Space' && !ev.repeat) {
      ev.preventDefault();
      ev.stopPropagation();
      setSpaceHeld(true);
      setCanvasCursor('grab');
      return;
    }
    if (readOnly) return;
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
      ev.preventDefault();
      ev.stopPropagation();
      handleUndo();
      return;
    }
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'a') {
      ev.preventDefault();
      ev.stopPropagation();
      const all = collectAllSceneItems(latestSceneRef.current);
      if (all.length > 0) {
        setTool('select');
        applySelection(all);
      }
      return;
    }
    if (ev.key === 'Escape' && (selectedRef.current || multiSelectedRef.current.length > 0)) {
      ev.preventDefault();
      ev.stopPropagation();
      applySelection([]);
      return;
    }
    if ((ev.key === 'Backspace' || ev.key === 'Delete') && (selectedRef.current || multiSelectedRef.current.length > 0)) {
      ev.preventDefault();
      ev.stopPropagation();
      deleteSelected();
    }
  };

  const handleKeyUp = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.code === 'Space') {
      setSpaceHeld(false);
      if (tool !== 'pan') setCanvasCursor('');
    }
  };

  const updateSelectedShape = (patch: Partial<WhiteboardShape>) => {
    if (!selectedShape) return;
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      shapes: cur.shapes.map((sh) => (sh.id === selectedShape.id ? { ...sh, ...patch } : sh)),
    });
  };

  const straightenSelectedArrow = () => {
    if (!selectedShape || selectedShape.k !== 'arrow') return;
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      shapes: cur.shapes.map((sh) => {
        if (sh.id !== selectedShape.id) return sh;
        const { cx: _cx, cy: _cy, ...straight } = sh;
        return straight;
      }),
    });
  };

  const updateSelectedImage = (patch: Partial<WhiteboardImage>) => {
    if (!selectedImage) return;
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      images: cur.images.map((im) => (im.id === selectedImage.id ? { ...im, ...patch } : im)),
    });
  };

  const updateSelectedStroke = (patch: Partial<Pick<WhiteboardStroke, 'c' | 'w'>>) => {
    if (selected?.kind !== 'stroke' || !selectedStroke) return;
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      strokes: cur.strokes.map((st, idx) => (idx === selected.index ? { ...st, ...patch } : st)),
    });
  };

  const updateMultiColor = (c: string) => {
    const items = multiSelectedRef.current;
    if (items.length < 2) return;
    const shapeIds = new Set<number>();
    const strokeIdxs = new Set<number>();
    const imageIds = new Set<number>();
    const counterIds = new Set<number>();
    const textIds = new Set<number>();
    for (const it of items) {
      if (it.kind === 'shape') shapeIds.add(it.id);
      else if (it.kind === 'stroke') strokeIdxs.add(it.index);
      else if (it.kind === 'image') imageIds.add(it.id);
      else if (it.kind === 'counter') counterIds.add(it.id);
      else if (it.kind === 'text') textIds.add(it.id);
    }
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      shapes: cur.shapes.map((sh) => (shapeIds.has(sh.id) ? { ...sh, c } : sh)),
      strokes: cur.strokes.map((st, idx) => (strokeIdxs.has(idx) ? { ...st, c } : st)),
      images: cur.images.map((im) =>
        imageIds.has(im.id) && (im.frame ?? 'none') !== 'none' ? { ...im, fc: c } : im,
      ),
      counters: cur.counters.map((ct) => (counterIds.has(ct.id) ? { ...ct, c } : ct)),
      texts: cur.texts.map((t) => (textIds.has(t.id) ? { ...t, c } : t)),
    });
  };

  const updateMultiWidth = (w: number) => {
    const items = multiSelectedRef.current;
    if (items.length < 2) return;
    const shapeIds = new Set<number>();
    const strokeIdxs = new Set<number>();
    for (const it of items) {
      if (it.kind === 'shape') shapeIds.add(it.id);
      else if (it.kind === 'stroke') strokeIdxs.add(it.index);
    }
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      shapes: cur.shapes.map((sh) => (shapeIds.has(sh.id) ? { ...sh, w } : sh)),
      strokes: cur.strokes.map((st, idx) => (strokeIdxs.has(idx) ? { ...st, w } : st)),
    });
  };

  const deleteSelected = () => {
    const curMulti = multiSelectedRef.current;
    if (curMulti.length >= 2) {
      const shapeIds = new Set<number>();
      const strokeIdxs = new Set<number>();
      const imageIds = new Set<number>();
      const counterIds = new Set<number>();
      const textIds = new Set<number>();
      const mosaicIds = new Set<number>();
      for (const it of curMulti) {
        if (it.kind === 'shape') shapeIds.add(it.id);
        else if (it.kind === 'stroke') strokeIdxs.add(it.index);
        else if (it.kind === 'image') imageIds.add(it.id);
        else if (it.kind === 'counter') counterIds.add(it.id);
        else if (it.kind === 'text') textIds.add(it.id);
        else mosaicIds.add(it.id);
      }
      const cur = latestSceneRef.current;
      const next: WhiteboardScene = {
        shapes: cur.shapes.filter((s) => !shapeIds.has(s.id)),
        strokes: cur.strokes.filter((_, idx) => !strokeIdxs.has(idx)),
        images: cur.images.filter((im) => !imageIds.has(im.id)),
        counters: cur.counters.filter((c) => !counterIds.has(c.id)),
        texts: cur.texts.filter((t) => !textIds.has(t.id)),
        mosaics: cur.mosaics.filter((m) => !mosaicIds.has(m.id)),
      };
      commitScene(syncBoundArrows(next, true));
      applySelection([]);
      return;
    }
    const curSel = selectedRef.current;
    if (!curSel) return;
    const cur = latestSceneRef.current;
    let next: WhiteboardScene = cur;
    if (curSel.kind === 'shape') next = { ...cur, shapes: cur.shapes.filter((s) => s.id !== curSel.id) };
    else if (curSel.kind === 'stroke') next = { ...cur, strokes: cur.strokes.filter((_, idx) => idx !== curSel.index) };
    else if (curSel.kind === 'image') next = { ...cur, images: cur.images.filter((im) => im.id !== curSel.id) };
    else if (curSel.kind === 'counter') next = { ...cur, counters: cur.counters.filter((c) => c.id !== curSel.id) };
    else if (curSel.kind === 'text') next = { ...cur, texts: cur.texts.filter((t) => t.id !== curSel.id) };
    else next = { ...cur, mosaics: cur.mosaics.filter((m) => m.id !== curSel.id) };
    commitScene(syncBoundArrows(next, true));
    applySelection([]);
  };

  const commitTextDraft = () => {
    if (!textDraft) return;
    const trimmed = textDraft.value.trim();
    const cur = latestSceneRef.current;
    if (textDraft.id) {
      if (trimmed) {
        commitScene({
          ...cur,
          texts: cur.texts.map((t) => (t.id === textDraft.id ? { ...t, text: trimmed } : t)),
        });
      } else {
        commitScene({ ...cur, texts: cur.texts.filter((t) => t.id !== textDraft.id) });
        applySelection([]);
      }
    } else if (trimmed) {
      const nextText: WhiteboardText = {
        id: nextSeedId(),
        x: textDraft.wx,
        y: textDraft.wy,
        text: trimmed.slice(0, 120),
        c: textDraft.c,
        fs: textDraft.fs,
      };
      setSingleSelected({ kind: 'text', id: nextText.id });
      commitScene({ ...cur, texts: [...cur.texts, nextText].slice(-200) });
    }
    setTextDraft(null);
  };

  const updateSelectedCounter = (patch: Partial<WhiteboardCounter>) => {
    if (!selectedCounter) return;
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      counters: cur.counters.map((c) => (c.id === selectedCounter.id ? { ...c, ...patch } : c)),
    });
  };

  const updateSelectedText = (patch: Partial<WhiteboardText>) => {
    if (!selectedText) return;
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      texts: cur.texts.map((t) => (t.id === selectedText.id ? { ...t, ...patch } : t)),
    });
  };

  const updateSelectedMosaic = (patch: Partial<WhiteboardMosaic>) => {
    if (!selectedMosaic) return;
    const cur = latestSceneRef.current;
    commitScene({
      ...cur,
      mosaics: cur.mosaics.map((m) => (m.id === selectedMosaic.id ? { ...m, ...patch } : m)),
    });
  };

  const handleUndo = () => {
    const prev = undoRef.current.pop();
    if (prev) {
      applySelection([]);
      latestSceneRef.current = prev;
      setLocalScene(null);
      emitData(prev);
      return;
    }
    const cur = latestSceneRef.current;
    if (cur.strokes.length > 0) commitScene({ ...cur, strokes: cur.strokes.slice(0, -1) }, false);
    else if (cur.shapes.length > 0) commitScene({ ...cur, shapes: cur.shapes.slice(0, -1) }, false);
    else if (cur.images.length > 0) commitScene({ ...cur, images: cur.images.slice(0, -1) }, false);
  };

  const resetOrigin = () => {
    viewRef.current = { vx: 0, vy: 0 };
    setCamera({ vx: 0, vy: 0 });
    emitData(latestSceneRef.current, 0, 0);
  };

  const startHeightResize = (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (readOnly) return;
    ev.preventDefault();
    ev.stopPropagation();
    const startY = ev.clientY;
    const startH = height;
    let latestH = startH;
    setDragHeight(startH);
    const onMove = (moveEv: PointerEvent) => {
      latestH = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(startH + (moveEv.clientY - startY))));
      setDragHeight(latestH);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragHeight(null);
      emitData(latestSceneRef.current, viewRef.current.vx, viewRef.current.vy, latestH);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Screen-space anchor for element-side contextual micro-bar (snug 8px gap from tight visual edge)
  const inlineBarStyle = (() => {
    if (readOnly || dragging || textDraft) return null;
    let box: BBox | null = null;
    if (multiSelected.length >= 2) {
      box = computeMultiBBox(scene, multiSelected, strokeBBoxCacheRef.current, textBoxCacheRef.current);
    } else if (selectedShape) box = getTightShapeBBox(selectedShape);
    else if (selectedStroke) box = getStrokeBBox(selectedStroke, strokeBBoxCacheRef.current);
    else if (selectedImage) box = getTightImageBBox(selectedImage);
    else if (selectedCounter) {
      const r = (selectedCounter.r ?? 15) + 3;
      box = [selectedCounter.x - r, selectedCounter.y - r, selectedCounter.x + r, selectedCounter.y + r];
    } else if (selectedText) {
      const dims = textBoxCacheRef.current.get(selectedText.id) ?? {
        w: Math.max(24, selectedText.text.length * (selectedText.fs ?? 16)),
        h: (selectedText.fs ?? 16) * 1.4,
      };
      box = [selectedText.x - 4, selectedText.y - 3, selectedText.x + dims.w + 4, selectedText.y + dims.h + 3];
    } else if (selectedMosaic) {
      box = [selectedMosaic.x, selectedMosaic.y, selectedMosaic.x + selectedMosaic.w, selectedMosaic.y + selectedMosaic.h];
    }
    if (!box) return null;
    const { vx, vy } = camera;
    const sLeft = box[0] - vx;
    const sRight = box[2] - vx;
    const sTop = box[1] - vy;
    const sBottom = box[3] - vy;
    // Skip bar if selected element is fully offscreen after panning.
    if (sRight < -20 || sLeft > stageSize.w + 20 || sBottom < -20 || sTop > stageSize.h + 20) {
      return null;
    }
    const barHalfW = 156;
    const cx = Math.max(barHalfW + 8, Math.min(Math.max(barHalfW + 8, stageSize.w - barHalfW - 8), (sLeft + sRight) / 2));
    // Place snugly 8px above element edge when clear of top toolbar (bar height ~30px), else 8px below.
    const preferTop = sTop >= 84;
    const topPx = preferTop
      ? Math.max(44, sTop - 38)
      : Math.min(Math.max(44, stageSize.h - 42), sBottom + 8);
    return { left: `${Math.round(cx)}px`, top: `${Math.round(topPx)}px` };
  })();

  const handleExportImage = async () => {
    setExportBusy(true);
    setExportError('');
    try {
      const cur = latestSceneRef.current;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const expand = (b: BBox) => {
        if (b[0] < minX) minX = b[0];
        if (b[1] < minY) minY = b[1];
        if (b[2] > maxX) maxX = b[2];
        if (b[3] > maxY) maxY = b[3];
      };
      for (const s of cur.strokes) expand(getStrokeBBox(s, strokeBBoxCacheRef.current));
      for (const sh of cur.shapes) expand(getTightShapeBBox(sh));
      for (const im of cur.images) expand(getTightImageBBox(im));
      for (const ct of cur.counters) {
        const r = (ct.r ?? 15) + 6;
        expand([ct.x - r, ct.y - r, ct.x + r, ct.y + r]);
      }
      for (const t of cur.texts) {
        const fs = t.fs ?? 16;
        const dims = textBoxCacheRef.current.get(t.id) ?? { w: Math.max(24, t.text.length * fs), h: fs * 1.4 };
        expand([t.x - 8, t.y - 6, t.x + dims.w + 8, t.y + dims.h + 6]);
      }
      for (const m of cur.mosaics) expand([m.x, m.y, m.x + m.w, m.y + m.h]);

      if (!Number.isFinite(minX)) {
        minX = camera.vx;
        minY = camera.vy;
        maxX = camera.vx + Math.max(320, stageSize.w);
        maxY = camera.vy + Math.max(240, stageSize.h);
      }

      const pad = 28;
      const logicalW = Math.max(64, Math.ceil(maxX - minX + pad * 2));
      const logicalH = Math.max(64, Math.ceil(maxY - minY + pad * 2));
      const offVx = minX - pad;
      const offVy = minY - pad;
      const targetScheme: 'dark' | 'light' =
        exportBg === 'light' ? 'light' : exportBg === 'dark' ? 'dark' : colorScheme;
      const allowTransparent = exportFormat !== 'jpg' && exportBg === 'transparent';

      // Preload embedded images with soft timeout so export never stalls
      const loadedImgs = new Map<string, HTMLImageElement>();
      await Promise.all(
        cur.images.map(async (im) => {
          const resolvedEntry = resolvedBlobMapRef.current.get(im.src);
          const needsResolver = Boolean(
            resolveAssetUrl &&
              (im.src.startsWith('/api/uploads/files/') || im.src.startsWith('/api/public/share/')),
          );
          let effectiveSrc = needsResolver ? resolvedEntry?.url ?? null : im.src;
          if (needsResolver && !effectiveSrc && resolveAssetUrl) {
            const res = await Promise.resolve(resolveAssetUrl(im.src)).catch(() => null);
            if (res) {
              const entry = typeof res === 'string' ? { url: res } : res;
              resolvedBlobMapRef.current.set(im.src, entry);
              effectiveSrc = entry.url;
            }
          }
          if (!effectiveSrc) return;
          const cacheKey = needsResolver ? `${im.src}::${effectiveSrc}` : im.src;
          const cached = imgCacheRef.current.get(cacheKey);
          if (cached && cached.complete && cached.naturalWidth > 0) {
            loadedImgs.set(im.src, cached);
            return;
          }
          await new Promise<void>((resolve) => {
            const el = new Image();
            if (!effectiveSrc.startsWith('blob:')) el.crossOrigin = 'anonymous';
            const timer = window.setTimeout(() => resolve(), 2000);
            el.onload = () => {
              window.clearTimeout(timer);
              loadedImgs.set(im.src, el);
              resolve();
            };
            el.onerror = () => {
              window.clearTimeout(timer);
              resolve();
            };
            el.src = effectiveSrc;
          });
        }),
      );

      const scale = exportScale;
      const outCanvas = document.createElement('canvas');
      outCanvas.width = Math.max(1, Math.min(8192, Math.round(logicalW * scale)));
      outCanvas.height = Math.max(1, Math.min(8192, Math.round(logicalH * scale)));
      const ctx = outCanvas.getContext('2d');
      if (!ctx) throw new Error('浏览器不支持创建导出画布');

      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      if (!allowTransparent) {
        ctx.fillStyle = targetScheme === 'light' ? '#ffffff' : '#1b1d1e';
        ctx.fillRect(0, 0, logicalW, logicalH);
      }

      ctx.save();
      ctx.translate(-offVx, -offVy);
      for (const im of cur.images) drawImageWithFrame(ctx, im, loadedImgs.get(im.src), targetScheme);
      for (const m of cur.mosaics) {
        drawMosaicOverlay(ctx, m.x, m.y, m.w, m.h, m.bs ?? 12, offVx, offVy, scale, targetScheme, false, false);
      }
      for (const sh of cur.shapes) drawShape(ctx, sh, targetScheme, false, false);
      for (const s of cur.strokes) drawStroke(ctx, s, targetScheme);
      for (const ct of cur.counters) {
        drawStepCounterSticker(
          ctx,
          ct.x,
          ct.y,
          ct.n,
          resolveStrokeColor(ct.c, targetScheme),
          ct.r ?? 15,
          targetScheme,
          false,
          false,
        );
      }
      for (const t of cur.texts) {
        drawTextAnnotationSticker(
          ctx,
          t.x,
          t.y,
          t.text,
          resolveStrokeColor(t.c, targetScheme),
          t.fs ?? 16,
          targetScheme,
          false,
          false,
        );
      }
      ctx.restore();

      const { blob, filename } = await finalizeWhiteboardExportBlob(
        outCanvas,
        exportFormat,
        exportMetaDefaults,
        outCanvas.width,
        outCanvas.height,
      );
      triggerBlobDownload(blob, filename);
      setExportOpen(false);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : '导出图片失败');
    } finally {
      setExportBusy(false);
    }
  };

  const hasContent =
    scene.strokes.length > 0 ||
    scene.shapes.length > 0 ||
    scene.images.length > 0 ||
    scene.counters.length > 0 ||
    scene.texts.length > 0 ||
    scene.mosaics.length > 0;
  const isEmpty = !hasContent && actionRef.current.kind === 'none';
  const isPanned = Math.hypot(camera.vx, camera.vy) > 12;

  const whiteboardContent = (
    <div
      className={`qe-whiteboard-box${dragOver ? ' is-drag-image' : ''}${expanded ? ' is-fullscreen' : ''}`}
      data-md-whiteboard=""
      data-tool={readOnly ? 'readonly' : spaceHeld ? 'pan' : tool}
      data-view-mode={viewMode}
      data-fullscreen={fullscreen ? 'true' : undefined}
      onMouseDown={(ev) => ev.stopPropagation()}
      onClick={(ev) => ev.stopPropagation()}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={() => {
        if (spaceHeld) {
          setSpaceHeld(false);
          if (tool !== 'pan') setCanvasCursor('');
        }
      }}
      onPaste={(ev) => {
        if (readOnly || !onUploadImage) return;
        const files = extractImageFilesFromDataTransfer(ev.clipboardData);
        if (files.length > 0) {
          ev.preventDefault();
          ev.stopPropagation();
          void insertImageFiles(files);
        }
      }}
      onDragOver={(ev) => {
        if (readOnly || !onUploadImage) return;
        if (Array.from(ev.dataTransfer?.types ?? []).includes('Files')) {
          ev.preventDefault();
          ev.stopPropagation();
          setDragOver(true);
        }
      }}
      onDragLeave={(ev) => {
        const rel = ev.relatedTarget as Node | null;
        if (!rel || !ev.currentTarget.contains(rel)) setDragOver(false);
      }}
      onDrop={(ev) => {
        setDragOver(false);
        if (readOnly || !onUploadImage) return;
        const files = extractImageFilesFromDataTransfer(ev.dataTransfer);
        if (files.length > 0) {
          ev.preventDefault();
          ev.stopPropagation();
          const rect = canvasRef.current?.getBoundingClientRect();
          const pt = rect ? { x: ev.clientX - rect.left, y: ev.clientY - rect.top } : undefined;
          void insertImageFiles(files, pt);
        }
      }}
    >
      {!readOnly && (
        <div className="qe-wb-toolbar" role="toolbar" aria-label="白板工具栏">
          <button
            type="button"
            className={`qe-wb-btn${tool === 'select' ? ' is-active' : ''}`}
            data-wb-tool="select"
            aria-label="选择与移动"
            aria-pressed={tool === 'select'}
            title="选择 / 移动 / 缩放 / 改样式"
            onClick={() => setTool('select')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m4 4 7.07 17 2.51-7.39L21 11.07Z" />
            </svg>
          </button>
          <button
            type="button"
            className={`qe-wb-btn${tool === 'pan' ? ' is-active' : ''}`}
            data-wb-tool="pan"
            aria-label="拖动画布"
            aria-pressed={tool === 'pan'}
            title="抓手拖拽无限画布（也可按住空格或中键拖动）"
            onClick={() => setTool('pan')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 11V6a2 2 0 0 0-4 0v4" />
              <path d="M14 10V4a2 2 0 0 0-4 0v6" />
              <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
              <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
            </svg>
          </button>

          <span className="qe-wb-sep" aria-hidden="true" />

          {(
            [
              {
                key: 'pen' as const,
                label: '画笔',
                icon: <path d="M12 19l7-7 3 3-7 7-3-3zM18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />,
              },
              {
                key: 'highlighter' as const,
                label: '荧光笔',
                icon: (
                  <>
                    <path d="m9 11-6 6v3h9l3-3" />
                    <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
                  </>
                ),
              },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              className={`qe-wb-btn${tool === item.key ? ' is-active' : ''}`}
              data-wb-tool={item.key}
              aria-label={item.label}
              aria-pressed={tool === item.key}
              title={item.label}
              onClick={() => setTool(item.key)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {item.icon}
              </svg>
            </button>
          ))}

          <span className="qe-wb-sep" aria-hidden="true" />

          {(
            [
              { key: 'rect' as const, label: '手绘矩形框', icon: <rect x="4" y="5" width="16" height="14" rx="2" /> },
              { key: 'ellipse' as const, label: '手绘椭圆框', icon: <ellipse cx="12" cy="12" rx="8.5" ry="6.5" /> },
              { key: 'diamond' as const, label: '手绘菱形框', icon: <path d="M12 3.5 21 12l-9 8.5L3 12Z" /> },
              { key: 'arrow' as const, label: '手绘箭头连线', icon: (<><path d="M4 19 20 5" /><path d="M13 5h7v7" /></>) },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              className={`qe-wb-btn${tool === item.key ? ' is-active' : ''}`}
              data-wb-tool={item.key}
              aria-label={item.label}
              aria-pressed={tool === item.key}
              title={`${item.label}（按住 Shift 约束比例）`}
              onClick={() => setTool(item.key)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {item.icon}
              </svg>
            </button>
          ))}

          {onUploadImage && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                className="sr-only"
                accept="image/png,image/jpeg,image/gif,image/webp"
                multiple
                onChange={(ev) => {
                  const files = Array.from(ev.target.files ?? []);
                  ev.target.value = '';
                  if (files.length > 0) void insertImageFiles(files);
                }}
              />
              <button
                type="button"
                className="qe-wb-btn"
                data-wb-tool="image"
                aria-label="贴图到白板"
                title="贴图到白板（支持粘贴 / 拖入，选中可加各种边框）"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2.5" />
                  <circle cx="8.5" cy="9.5" r="1.5" />
                  <path d="m21 15-4.5-4.5L7 20" />
                </svg>
              </button>
            </>
          )}

          <button
            type="button"
            className={`qe-wb-btn${tool === 'counter' ? ' is-active' : ''}`}
            data-wb-tool="counter"
            aria-label="序号步骤贴纸"
            aria-pressed={tool === 'counter'}
            title="序号步骤贴纸（点击落点自动 +1，参考 snap）"
            onClick={() => setTool('counter')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M10.5 9.5 12 8v8" />
              <path d="M10 16h4" />
            </svg>
          </button>
          <button
            type="button"
            className={`qe-wb-btn${tool === 'text' ? ' is-active' : ''}`}
            data-wb-tool="text"
            aria-label="文字标注"
            aria-pressed={tool === 'text'}
            title="文字标注（点击输入，双击修改，参考 snap）"
            onClick={() => setTool('text')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 7V4h16v3" />
              <path d="M9 20h6" />
              <path d="M12 4v16" />
            </svg>
          </button>
          <button
            type="button"
            className={`qe-wb-btn${tool === 'mosaic' ? ' is-active' : ''}`}
            data-wb-tool="mosaic"
            aria-label="马赛克打码"
            aria-pressed={tool === 'mosaic'}
            title="马赛克打码（拖拽遮盖敏感内容，参考 snap）"
            onClick={() => setTool('mosaic')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="2" />
              <rect x="4" y="4" width="5.3" height="5.3" fill="currentColor" opacity="0.5" stroke="none" />
              <rect x="14.7" y="4" width="5.3" height="5.3" fill="currentColor" opacity="0.5" stroke="none" />
              <rect x="9.3" y="9.3" width="5.4" height="5.4" fill="currentColor" opacity="0.5" stroke="none" />
              <rect x="4" y="14.7" width="5.3" height="5.3" fill="currentColor" opacity="0.5" stroke="none" />
              <rect x="14.7" y="14.7" width="5.3" height="5.3" fill="currentColor" opacity="0.5" stroke="none" />
            </svg>
          </button>
          <button
            type="button"
            className={`qe-wb-btn${tool === 'eraser' ? ' is-active' : ''}`}
            data-wb-tool="eraser"
            aria-label="橡皮擦（触碰清除）"
            aria-pressed={tool === 'eraser'}
            title="橡皮擦（触碰清除笔迹 / 线框 / 贴图）"
            onClick={() => setTool('eraser')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
              <path d="M22 21H7" />
            </svg>
          </button>

          <span className="qe-wb-sep" aria-hidden="true" />

          {COLOR_SWATCHES.map((sw) => {
            const fill = colorScheme === 'light' ? sw.light : sw.dark;
            return (
              <button
                key={sw.id}
                type="button"
                className={`qe-wb-swatch${activeColor === sw.id ? ' is-active' : ''}`}
                aria-label={`颜色：${sw.label}`}
                aria-pressed={activeColor === sw.id}
                title={sw.label}
                onClick={() => {
                  setColor(sw.id);
                  if (multiSelectedRef.current.length >= 2) updateMultiColor(sw.id);
                  else if (selected?.kind === 'shape') updateSelectedShape({ c: sw.id });
                  else if (selected?.kind === 'stroke') updateSelectedStroke({ c: sw.id });
                  else if (selected?.kind === 'counter') updateSelectedCounter({ c: sw.id });
                  else if (selected?.kind === 'text') updateSelectedText({ c: sw.id });
                  else if (tool === 'eraser' || tool === 'select' || tool === 'pan') setTool('pen');
                }}
              >
                <span style={{ background: fill }} />
              </button>
            );
          })}

          <span className="qe-wb-sep" aria-hidden="true" />

          {WIDTH_PRESETS.map((wp) => (
            <button
              key={wp.value}
              type="button"
              className={`qe-wb-btn${activeWidth === wp.value ? ' is-active' : ''}`}
              aria-label={`粗细：${wp.label}`}
              aria-pressed={activeWidth === wp.value}
              title={`粗细：${wp.label}`}
              onClick={() => {
                setWidth(wp.value);
                if (multiSelectedRef.current.length >= 2) updateMultiWidth(wp.value);
                else if (selected?.kind === 'shape') updateSelectedShape({ w: wp.value });
                else if (selected?.kind === 'stroke') updateSelectedStroke({ w: wp.value });
              }}
            >
              <span className="qe-wb-dot" style={{ width: `${wp.dot}px`, height: `${wp.dot}px` }} />
            </button>
          ))}

          <span className="qe-wb-sep" aria-hidden="true" />

          <button
            type="button"
            className="qe-wb-btn"
            aria-label="撤销上一笔"
            title="撤销"
            disabled={!hasContent && undoRef.current.length === 0}
            onClick={handleUndo}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 14 4 9l5-5" />
              <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
            </svg>
          </button>
          <button
            type="button"
            className="qe-wb-btn"
            aria-label="清空白板"
            title="清空白板"
            disabled={!hasContent}
            onClick={() => {
              applySelection([]);
              commitScene({ strokes: [], shapes: [], images: [], counters: [], texts: [], mosaics: [] });
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 6h18" />
              <path d="M8 6V4h8v2" />
              <path d="M19 6l-1 14H6L5 6" />
            </svg>
          </button>

          <button
            type="button"
            className={`qe-wb-btn${exportOpen ? ' is-active' : ''}`}
            data-wb-export-toggle=""
            aria-label="导出白板图片"
            aria-expanded={exportOpen}
            title="导出为图片 (AVIF / WebP / JPG / PNG)"
            onClick={() => {
              setExportError('');
              setExportOpen((v) => !v);
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12" />
              <path d="m7 10 5 5 5-5" />
              <path d="M5 19h14" />
            </svg>
          </button>

          <span className="qe-wb-sep" aria-hidden="true" />

          <button
            type="button"
            className={`qe-wb-btn${viewMode === 'note' ? ' is-active' : ''}`}
            data-wb-mode="note"
            aria-label="笔记宽度模式"
            aria-pressed={viewMode === 'note'}
            title="笔记宽度"
            onClick={() => setViewMode('note')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="6" y="4" width="12" height="16" rx="2" />
              <path d="M2 8v8M22 8v8" />
            </svg>
          </button>
          <button
            type="button"
            className={`qe-wb-btn${viewMode === 'editor' ? ' is-active' : ''}`}
            data-wb-mode="editor"
            aria-label="编辑器区域模式"
            aria-pressed={viewMode === 'editor'}
            title="铺满编辑器区域"
            onClick={() => setViewMode((m) => (m === 'editor' ? 'note' : 'editor'))}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
              <rect x="11.5" y="7.5" width="7" height="9" rx="1" fill="currentColor" opacity="0.28" stroke="none" />
            </svg>
          </button>
          <button
            type="button"
            className={`qe-wb-btn${viewMode === 'fullscreen' ? ' is-active' : ''}`}
            data-wb-fullscreen=""
            data-wb-mode="fullscreen"
            aria-label={viewMode === 'fullscreen' ? '退出全屏白板' : '全屏展开白板'}
            aria-pressed={viewMode === 'fullscreen'}
            title={viewMode === 'fullscreen' ? '退出全屏 (Esc)' : '全屏展开'}
            onClick={() => setViewMode((m) => (m === 'fullscreen' ? 'note' : 'fullscreen'))}
          >
            {viewMode === 'fullscreen' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
              </svg>
            )}
          </button>
        </div>
      )}

      {!readOnly && onDelete && !expanded && (
        <button
          type="button"
          className="qe-wb-delete-btn"
          data-md-whiteboard-delete=""
          aria-label="删除白板"
          title="删除白板"
          onClick={onDelete}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      )}

      <div
        className="qe-wb-stage"
        style={{
          height:
            viewMode === 'fullscreen'
              ? 'calc(100dvh - 30px)'
              : viewMode === 'editor'
                ? '100%'
                : `${height}px`,
        }}
      >
        {isEmpty && !readOnly && (
          <div className="qe-wb-empty" aria-hidden="true">
            {uploading ? '正在上传贴图…' : '自由绘制 · 线框/箭头 · 空格或抓手无限拖拽画布'}
          </div>
        )}
        {uploading && !isEmpty && (
          <div className="qe-wb-uploading" role="status">
            正在贴图…
          </div>
        )}

        {/* Floating inline editor for snap-style TextSticker annotations */}
        {textDraft && (
          <input
            ref={textInputRef}
            type="text"
            className="qe-wb-inline-text-input"
            data-wb-text-input=""
            placeholder="输入标注文字，回车确认"
            value={textDraft.value}
            style={{
              left: `${Math.round(textDraft.wx - camera.vx)}px`,
              top: `${Math.round(textDraft.wy - camera.vy - 4)}px`,
              color: resolveStrokeColor(textDraft.c, colorScheme),
              fontSize: `${textDraft.fs}px`,
            }}
            onChange={(ev) => setTextDraft((prev) => (prev ? { ...prev, value: ev.target.value } : null))}
            onBlur={commitTextDraft}
            onKeyDown={(ev) => {
              ev.stopPropagation();
              if (ev.key === 'Enter') {
                ev.preventDefault();
                commitTextDraft();
              } else if (ev.key === 'Escape') {
                ev.preventDefault();
                setTextDraft(null);
              }
            }}
          />
        )}

        {/* Contextual element-side variant micro-bar */}
        {inlineBarStyle && (multiSelected.length >= 2 || selectedShape || selectedStroke || selectedImage || selectedCounter || selectedText || selectedMosaic) && (
          <div
            className="qe-wb-inline-bar"
            data-wb-inline-bar=""
            role="toolbar"
            aria-label={multiSelected.length >= 2 ? '批量操作选中元素' : '选中元素样式'}
            style={inlineBarStyle}
            onPointerDown={(ev) => ev.stopPropagation()}
            onMouseDown={(ev) => ev.stopPropagation()}
            onClick={(ev) => ev.stopPropagation()}
          >
            {multiSelected.length >= 2 && (
              <>
                <span className="qe-wb-inline-count" data-wb-multi-count="">
                  已选 {multiSelected.length} 项
                </span>
                <span className="qe-wb-sep" aria-hidden="true" />
                {COLOR_SWATCHES.map((sw) => {
                  const fill = colorScheme === 'light' ? sw.light : sw.dark;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      className="qe-wb-swatch qe-wb-swatch--sm"
                      aria-label={`全部改为${sw.label}`}
                      onClick={() => {
                        setColor(sw.id);
                        updateMultiColor(sw.id);
                      }}
                    >
                      <span style={{ background: fill }} />
                    </button>
                  );
                })}
              </>
            )}

            {multiSelected.length < 2 && selectedShape && selectedShape.k === 'arrow' && (
              <>
                {ARROW_HEAD_OPTIONS.map((opt) => {
                  const curHead = selectedShape.head ?? 'end';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`qe-wb-chip${curHead === opt.id ? ' is-active' : ''}`}
                      data-wb-arrow-head={opt.id}
                      aria-pressed={curHead === opt.id}
                      onClick={() => updateSelectedShape({ head: opt.id })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                {typeof selectedShape.cx === 'number' && typeof selectedShape.cy === 'number' && (
                  <button
                    type="button"
                    className="qe-wb-chip"
                    data-wb-arrow-straighten=""
                    title="拉直为直线"
                    onClick={straightenSelectedArrow}
                  >
                    拉直
                  </button>
                )}
                <span className="qe-wb-sep" aria-hidden="true" />
              </>
            )}

            {selectedShape && (
              <>
                {LINE_DASH_OPTIONS.map((opt) => {
                  const curDash = selectedShape.dash ?? 'solid';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`qe-wb-chip${curDash === opt.id ? ' is-active' : ''}`}
                      data-wb-line-dash={opt.id}
                      aria-pressed={curDash === opt.id}
                      onClick={() => updateSelectedShape({ dash: opt.id })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                <span className="qe-wb-sep" aria-hidden="true" />
                {COLOR_SWATCHES.map((sw) => {
                  const fill = colorScheme === 'light' ? sw.light : sw.dark;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      className={`qe-wb-swatch qe-wb-swatch--sm${selectedShape.c === sw.id ? ' is-active' : ''}`}
                      aria-label={`改为${sw.label}`}
                      aria-pressed={selectedShape.c === sw.id}
                      onClick={() => {
                        setColor(sw.id);
                        updateSelectedShape({ c: sw.id });
                      }}
                    >
                      <span style={{ background: fill }} />
                    </button>
                  );
                })}
              </>
            )}

            {selectedStroke && (
              <>
                {COLOR_SWATCHES.map((sw) => {
                  const fill = colorScheme === 'light' ? sw.light : sw.dark;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      className={`qe-wb-swatch qe-wb-swatch--sm${selectedStroke.c === sw.id ? ' is-active' : ''}`}
                      aria-label={`改为${sw.label}`}
                      aria-pressed={selectedStroke.c === sw.id}
                      onClick={() => {
                        setColor(sw.id);
                        updateSelectedStroke({ c: sw.id });
                      }}
                    >
                      <span style={{ background: fill }} />
                    </button>
                  );
                })}
              </>
            )}

            {selectedImage && (
              <>
                {IMAGE_FRAME_OPTIONS.map((opt) => {
                  const curFrame = selectedImage.frame ?? 'none';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`qe-wb-chip${curFrame === opt.id ? ' is-active' : ''}`}
                      data-wb-image-frame={opt.id}
                      aria-pressed={curFrame === opt.id}
                      onClick={() => updateSelectedImage({ frame: opt.id })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                {(selectedImage.frame ?? 'none') !== 'none' && (
                  <>
                    <span className="qe-wb-sep" aria-hidden="true" />
                    {COLOR_SWATCHES.map((sw) => {
                      const fill = colorScheme === 'light' ? sw.light : sw.dark;
                      return (
                        <button
                          key={sw.id}
                          type="button"
                          className={`qe-wb-swatch qe-wb-swatch--sm${(selectedImage.fc ?? 'ink') === sw.id ? ' is-active' : ''}`}
                          aria-label={`边框色：${sw.label}`}
                          onClick={() => updateSelectedImage({ fc: sw.id })}
                        >
                          <span style={{ background: fill }} />
                        </button>
                      );
                    })}
                  </>
                )}
              </>
            )}

            {selectedCounter && (
              <>
                <button
                  type="button"
                  className="qe-wb-chip"
                  aria-label="序号减一"
                  onClick={() => updateSelectedCounter({ n: Math.max(1, selectedCounter.n - 1) })}
                >
                  −
                </button>
                <span className="qe-wb-inline-count">{selectedCounter.n}</span>
                <button
                  type="button"
                  className="qe-wb-chip"
                  aria-label="序号加一"
                  onClick={() => updateSelectedCounter({ n: Math.min(999, selectedCounter.n + 1) })}
                >
                  +
                </button>
                <span className="qe-wb-sep" aria-hidden="true" />
                {COLOR_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    className={`qe-wb-swatch qe-wb-swatch--sm${selectedCounter.c === sw.id ? ' is-active' : ''}`}
                    aria-label={`序号色：${sw.label}`}
                    onClick={() => updateSelectedCounter({ c: sw.id })}
                  >
                    <span style={{ background: colorScheme === 'light' ? sw.light : sw.dark }} />
                  </button>
                ))}
              </>
            )}

            {selectedText && (
              <>
                {([
                  { label: '小', fs: 13 },
                  { label: '中', fs: 16 },
                  { label: '大', fs: 22 },
                ] as const).map((opt) => (
                  <button
                    key={opt.fs}
                    type="button"
                    className={`qe-wb-chip${(selectedText.fs ?? 16) === opt.fs ? ' is-active' : ''}`}
                    onClick={() => updateSelectedText({ fs: opt.fs })}
                  >
                    {opt.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="qe-wb-chip"
                  onClick={() => {
                    setTextDraft({
                      id: selectedText.id,
                      wx: selectedText.x,
                      wy: selectedText.y,
                      value: selectedText.text,
                      c: selectedText.c,
                      fs: selectedText.fs ?? 16,
                    });
                    window.setTimeout(() => textInputRef.current?.focus(), 0);
                  }}
                >
                  编辑
                </button>
                <span className="qe-wb-sep" aria-hidden="true" />
                {COLOR_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    className={`qe-wb-swatch qe-wb-swatch--sm${selectedText.c === sw.id ? ' is-active' : ''}`}
                    aria-label={`文字色：${sw.label}`}
                    onClick={() => updateSelectedText({ c: sw.id })}
                  >
                    <span style={{ background: colorScheme === 'light' ? sw.light : sw.dark }} />
                  </button>
                ))}
              </>
            )}

            {selectedMosaic && (
              <>
                {([
                  { label: '细码', bs: 8 },
                  { label: '中码', bs: 12 },
                  { label: '粗码', bs: 20 },
                ] as const).map((opt) => (
                  <button
                    key={opt.bs}
                    type="button"
                    className={`qe-wb-chip${(selectedMosaic.bs ?? 12) === opt.bs ? ' is-active' : ''}`}
                    onClick={() => updateSelectedMosaic({ bs: opt.bs })}
                  >
                    {opt.label}
                  </button>
                ))}
              </>
            )}

            <span className="qe-wb-sep" aria-hidden="true" />
            <button
              type="button"
              className="qe-wb-btn qe-wb-btn--sm is-danger"
              data-wb-delete-selected=""
              aria-label="删除选中元素"
              title="删除 (Delete)"
              onClick={deleteSelected}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}

        {/* Frosted image export popover (AVIF / WebP / JPG / PNG + metadata summary) */}
        {exportOpen && (
          <div
            className="qe-wb-export-popover"
            data-wb-export-popover=""
            role="dialog"
            aria-label="导出白板图片"
            onPointerDown={(ev) => ev.stopPropagation()}
            onMouseDown={(ev) => ev.stopPropagation()}
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="qe-wb-export-row">
              <span className="qe-wb-export-label">格式</span>
              <div className="qe-wb-export-group" role="group" aria-label="导出图片格式">
                {(['avif', 'webp', 'jpg', 'png'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    className={`qe-wb-export-opt${exportFormat === fmt ? ' is-active' : ''}`}
                    data-wb-export-format={fmt}
                    aria-pressed={exportFormat === fmt}
                    onClick={() => {
                      setExportError('');
                      setExportFormat(fmt);
                      if (fmt === 'jpg' && exportBg === 'transparent') setExportBg('theme');
                    }}
                  >
                    {fmt.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="qe-wb-export-row">
              <span className="qe-wb-export-label">倍率</span>
              <div className="qe-wb-export-group" role="group" aria-label="导出倍率">
                {([1, 2] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    className={`qe-wb-export-opt${exportScale === sc ? ' is-active' : ''}`}
                    aria-pressed={exportScale === sc}
                    onClick={() => setExportScale(sc)}
                  >
                    {sc}x
                  </button>
                ))}
              </div>
            </div>
            <div className="qe-wb-export-row">
              <span className="qe-wb-export-label">背景</span>
              <div className="qe-wb-export-group" role="group" aria-label="导出背景">
                {(
                  [
                    { id: 'theme' as const, label: '当前' },
                    { id: 'light' as const, label: '浅色' },
                    { id: 'dark' as const, label: '深色' },
                    ...(exportFormat !== 'jpg' ? [{ id: 'transparent' as const, label: '透明' }] : []),
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`qe-wb-export-opt${exportBg === opt.id ? ' is-active' : ''}`}
                    aria-pressed={exportBg === opt.id}
                    onClick={() => setExportBg(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="qe-wb-export-meta-hint">
              {exportFormat === 'avif'
                ? 'AVIF 体积最小；需内嵌 EXIF/XMP 元数据请选 PNG / WebP / JPG。'
                : hasAnyExportMetadata(exportMetaDefaults)
                  ? `将内嵌偏好设置中的图片信息（${[
                      exportMetaDefaults?.title && '标题',
                      exportMetaDefaults?.author && '作者',
                      exportMetaDefaults?.copyright && '版权',
                      (exportMetaDefaults?.location || exportMetaDefaults?.city || exportMetaDefaults?.gps) && '位置',
                      exportMetaDefaults?.caption && '题注',
                      exportMetaDefaults?.alt && '替代文本',
                    ]
                      .filter(Boolean)
                      .slice(0, 4)
                      .join(' · ') || '时间戳'}）。`
                  : '可在偏好设置 →「图片导出」预设版权、作者、位置等内嵌信息。'}
            </div>
            {exportError && <div className="qe-wb-export-err">{exportError}</div>}
            <button
              type="button"
              className="qe-wb-export-cta"
              data-wb-export-confirm=""
              disabled={exportBusy}
              onClick={() => void handleExportImage()}
            >
              {exportBusy ? '正在导出…' : `导出 ${exportFormat.toUpperCase()}`}
            </button>
          </div>
        )}

        {/* Infinite canvas origin reset pill */}
        {isPanned && (
          <button
            type="button"
            className="qe-wb-hud"
            data-wb-reset-origin=""
            title="回到画布原点 (0, 0)"
            onClick={resetOrigin}
          >
            <span>{Math.round(camera.vx)}, {Math.round(camera.vy)}</span>
            <span className="qe-wb-hud-cta">回到原点</span>
          </button>
        )}

        {/* Instant 1:1 CSS-px declarative SSR mirror (no viewBox scaling!) eliminates zoom & blank-canvas flash */}
        {!canvasReady && hasContent && (
          <svg
            className="qe-wb-ssr-mirror"
            data-wb-ssr-mirror=""
            aria-hidden="true"
            width="100%"
            height="100%"
          >
            <defs>
              <pattern
                id={ssrGridId}
                x={((-camera.vx % GRID_STEP) + GRID_STEP) % GRID_STEP}
                y={((-camera.vy % GRID_STEP) + GRID_STEP) % GRID_STEP}
                width={GRID_STEP}
                height={GRID_STEP}
                patternUnits="userSpaceOnUse"
              >
                <rect
                  x={0}
                  y={0}
                  width={1.5}
                  height={1.5}
                  fill={colorScheme === 'light' ? 'rgba(15,23,42,0.09)' : 'rgba(255,255,255,0.075)'}
                />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${ssrGridId})`} />
            <g transform={camera.vx !== 0 || camera.vy !== 0 ? `translate(${-camera.vx} ${-camera.vy})` : undefined}>
              {scene.images.map((im) => {
                const resolvedEntry = resolvedBlobMapRef.current.get(im.src);
                const needsResolver = Boolean(
                  resolveAssetUrl &&
                    (im.src.startsWith('/api/uploads/files/') || im.src.startsWith('/api/public/share/')),
                );
                const href = needsResolver ? resolvedEntry?.url : im.src;
                if (!href) return null;
                return (
                  <image
                    key={`img-${im.id}-${resolvedImgTick}`}
                    href={href}
                    x={im.x}
                    y={im.y}
                    width={im.w}
                    height={im.h}
                    preserveAspectRatio="none"
                  />
                );
              })}
              {scene.shapes.map((sh) => {
                const stroke = resolveStrokeColor(sh.c, colorScheme);
                if (sh.k === 'rect') {
                  const l = Math.min(sh.x1, sh.x2);
                  const t = Math.min(sh.y1, sh.y2);
                  return <rect key={`sh-${sh.id}`} x={l} y={t} width={Math.abs(sh.x2 - sh.x1)} height={Math.abs(sh.y2 - sh.y1)} fill="none" stroke={stroke} strokeWidth={Math.min(2, sh.w)} />;
                }
                if (sh.k === 'ellipse') {
                  return <ellipse key={`sh-${sh.id}`} cx={(sh.x1 + sh.x2) / 2} cy={(sh.y1 + sh.y2) / 2} rx={Math.abs(sh.x2 - sh.x1) / 2} ry={Math.abs(sh.y2 - sh.y1) / 2} fill="none" stroke={stroke} strokeWidth={Math.min(2, sh.w)} />;
                }
                if (sh.k === 'diamond') {
                  const mx = (sh.x1 + sh.x2) / 2;
                  const my = (sh.y1 + sh.y2) / 2;
                  return <polygon key={`sh-${sh.id}`} points={`${mx},${Math.min(sh.y1, sh.y2)} ${Math.max(sh.x1, sh.x2)},${my} ${mx},${Math.max(sh.y1, sh.y2)} ${Math.min(sh.x1, sh.x2)},${my}`} fill="none" stroke={stroke} strokeWidth={Math.min(2, sh.w)} />;
                }
                const [cx, cy] = getArrowControlPoint(sh);
                return <path key={`sh-${sh.id}`} d={`M ${sh.x1} ${sh.y1} Q ${cx} ${cy} ${sh.x2} ${sh.y2}`} fill="none" stroke={stroke} strokeWidth={Math.min(2, sh.w)} strokeLinecap="round" />;
              })}
              {scene.strokes.map((s, idx) => {
                const pts = s.p;
                if (pts.length < 4) return null;
                let d = `M ${pts[0]!} ${pts[1]!}`;
                for (let i = 2; i < pts.length - 2; i += 2) {
                  const mx = (pts[i]! + pts[i + 2]!) / 2;
                  const my = (pts[i + 1]! + pts[i + 3]!) / 2;
                  d += ` Q ${pts[i]!} ${pts[i + 1]!} ${mx} ${my}`;
                }
                d += ` L ${pts[pts.length - 2]!} ${pts[pts.length - 1]!}`;
                return (
                  <path
                    key={`st-${idx}`}
                    d={d}
                    fill="none"
                    stroke={resolveStrokeColor(s.c, colorScheme)}
                    strokeWidth={s.t === 'highlighter' ? Math.max(10, s.w * 4) : Math.min(2.2, s.w)}
                    strokeOpacity={s.t === 'highlighter' ? (colorScheme === 'light' ? 0.34 : 0.3) : 0.92}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}
            </g>
          </svg>
        )}

        <canvas
          ref={canvasRef}
          tabIndex={readOnly ? -1 : 0}
          className="qe-wb-canvas"
          style={canvasCursor ? { cursor: canvasCursor } : undefined}
          aria-label="手绘白板无限画布"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => {
            if (actionRef.current.kind === 'none') {
              if (hovered) setHovered(null);
              if (canvasCursor && tool !== 'pan' && !spaceHeld) setCanvasCursor('');
            }
          }}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          onDoubleClick={handleCanvasDoubleClick}
        />
      </div>

      {!readOnly && !expanded && (
        <button
          type="button"
          className="qe-wb-resize-handle"
          aria-label="拖动调整白板高度"
          title="拖动调整白板高度"
          onPointerDown={startHeightResize}
        />
      )}
    </div>
  );

  if (viewMode === 'fullscreen') {
    const overlay = (
      <div
        className="qe-wb-fullscreen-backdrop qe-root qe-wb-portal"
        data-color-scheme={colorScheme}
        data-wb-fullscreen-overlay=""
      >
        <div className="qe-wb-backdrop-glass" aria-hidden="true" />
        {whiteboardContent}
      </div>
    );
    return (
      <div ref={rootAnchorRef}>
        <div className="qe-wb-placeholder" style={{ height: `${height}px` }} aria-hidden="true">
          白板已在全屏展开（Esc 退出）
        </div>
        {portalReady && typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay}
      </div>
    );
  }

  if (viewMode === 'editor') {
    const overlay = (
      <div
        className="qe-wb-editor-backdrop qe-root qe-wb-portal"
        data-color-scheme={colorScheme}
        data-wb-editor-overlay=""
        style={
          portalReady && editorPaneRect
            ? {
                top: `${editorPaneRect.top}px`,
                left: `${editorPaneRect.left}px`,
                width: `${editorPaneRect.width}px`,
                height: `${editorPaneRect.height}px`,
              }
            : undefined
        }
      >
        <div className="qe-wb-backdrop-glass" aria-hidden="true" />
        {whiteboardContent}
      </div>
    );
    return (
      <div ref={rootAnchorRef}>
        <div className="qe-wb-placeholder" style={{ height: `${height}px` }} aria-hidden="true">
          白板已在编辑器区域展开（Esc 退出）
        </div>
        {portalReady && typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay}
      </div>
    );
  }

  return <div ref={rootAnchorRef}>{whiteboardContent}</div>;
}
