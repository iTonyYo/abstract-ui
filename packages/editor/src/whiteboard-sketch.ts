/**
 * Multi-strand hand-drawn sketch primitives & snap-inspired annotation sticker renderers
 * for `@qipao/editor`'s WhiteboardBlock.
 *
 * Every function uses deterministic Mulberry32 PRNG seeds so strokes never flicker across redraws.
 */

export interface SketchStrandSpec {
  lineWidth: number;
  spread: number;
  alpha: number;
}

/**
 * Splits a logical stroke width (`2` = 细, `4` = 中, `7` = 粗) into multiple fine overlapping ink
 * strands rather than one solid fat bar — producing genuine hand-drawn pen & sketch character.
 */
export function resolveSketchStrands(baseW: number): ReadonlyArray<SketchStrandSpec> {
  if (baseW <= 2.5) {
    return [
      { lineWidth: 1.45, spread: 0.55, alpha: 0.94 },
      { lineWidth: 1.05, spread: 1.15, alpha: 0.54 },
    ];
  }
  if (baseW <= 5) {
    return [
      { lineWidth: 1.55, spread: 1.25, alpha: 0.92 },
      { lineWidth: 1.2, spread: 2.0, alpha: 0.62 },
      { lineWidth: 0.95, spread: 2.65, alpha: 0.4 },
    ];
  }
  return [
    { lineWidth: 1.8, spread: 2.05, alpha: 0.92 },
    { lineWidth: 1.35, spread: 3.15, alpha: 0.66 },
    { lineWidth: 1.1, spread: 4.15, alpha: 0.46 },
    { lineWidth: 0.9, spread: 4.95, alpha: 0.3 },
  ];
}

/** Deterministic Mulberry32 PRNG keyed by element ID. */
export function makeSketchRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Draws a multi-strand hand-drawn segment with gentle organic bow & corner overshoot. */
export function sketchMultiLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rng: () => number,
  baseW: number,
  roughness = 1.6,
): void {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 0.5) return;
  const dx = (x2 - x1) / len;
  const dy = (y2 - y1) / len;
  const nx = -dy;
  const ny = dx;
  const strands = resolveSketchStrands(baseW);
  const baseAlpha = ctx.globalAlpha;
  const bowScale = Math.min(roughness * 2.1, Math.max(0.7, len * 0.018));

  for (let i = 0; i < strands.length; i += 1) {
    const st = strands[i]!;
    const sideOffset =
      strands.length === 1 ? 0 : ((i / (strands.length - 1)) * 2 - 1) * st.spread * 0.55;
    const jitter = (rng() - 0.5) * bowScale * (i === 0 ? 1 : 1.35) + sideOffset;
    const overshoot = i > 0 ? (rng() - 0.45) * Math.min(4.2, len * 0.036 + st.spread * 0.5) : 0;
    const startJitter = (rng() - 0.5) * (roughness * 0.65 + st.spread * 0.25);
    const sx = x1 + nx * sideOffset * 0.7 + (rng() - 0.5) * roughness * 0.5;
    const sy = y1 + ny * sideOffset * 0.7 + startJitter * 0.5;
    const ex = x2 + dx * overshoot + nx * sideOffset * 0.7 + (rng() - 0.5) * roughness * 0.5;
    const ey = y2 + dy * overshoot + ny * sideOffset * 0.7 + (rng() - 0.5) * roughness * 0.5;
    const t = 0.38 + rng() * 0.24;
    const cx = sx + (ex - sx) * t + nx * jitter;
    const cy = sy + (ey - sy) * t + ny * jitter;

    ctx.lineWidth = st.lineWidth;
    ctx.globalAlpha = baseAlpha * st.alpha;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
  }
  ctx.globalAlpha = baseAlpha;
}

/** Draws a multi-strand quadratic Bezier arrow shaft so even thick curved arrows read as ink lines. */
export function sketchMultiQuadArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  rng: () => number,
  baseW: number,
  roughness = 1.5,
): void {
  const strands = resolveSketchStrands(baseW);
  const baseAlpha = ctx.globalAlpha;
  const chordLen = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = -(y2 - y1) / chordLen;
  const ny = (x2 - x1) / chordLen;

  for (let i = 0; i < strands.length; i += 1) {
    const st = strands[i]!;
    const sideOffset =
      strands.length === 1 ? 0 : ((i / (strands.length - 1)) * 2 - 1) * st.spread * 0.6;
    const j = roughness * (0.65 + i * 0.28);
    const sx = x1 + nx * sideOffset * 0.65 + (rng() - 0.5) * j;
    const sy = y1 + ny * sideOffset * 0.65 + (rng() - 0.5) * j;
    const mx = cx + nx * sideOffset * 1.15 + (rng() - 0.5) * j * 1.6;
    const my = cy + ny * sideOffset * 1.15 + (rng() - 0.5) * j * 1.6;
    const ex = x2 + nx * sideOffset * 0.65 + (rng() - 0.5) * j;
    const ey = y2 + ny * sideOffset * 0.65 + (rng() - 0.5) * j;

    ctx.lineWidth = st.lineWidth;
    ctx.globalAlpha = baseAlpha * st.alpha;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
  }
  ctx.globalAlpha = baseAlpha;
}

/** Draws a multi-strand hand-drawn ellipse with overlapping airy pen loops. */
export function sketchMultiEllipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rng: () => number,
  baseW: number,
): void {
  const strands = resolveSketchStrands(baseW);
  const baseAlpha = ctx.globalAlpha;
  const steps = 24;

  for (let pass = 0; pass < strands.length; pass += 1) {
    const st = strands[pass]!;
    const wobble = 0.026 + pass * 0.011;
    const radialOffset = (pass - (strands.length - 1) / 2) * st.spread * 0.42;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < steps; i += 1) {
      const ang = (i / steps) * Math.PI * 2 + pass * 0.11;
      const rScale = 1 + (rng() - 0.5) * 2 * wobble;
      pts.push([
        cx + Math.cos(ang) * Math.max(1, (rx + radialOffset) * rScale),
        cy + Math.sin(ang) * Math.max(1, (ry + radialOffset) * rScale),
      ]);
    }
    ctx.lineWidth = st.lineWidth;
    ctx.globalAlpha = baseAlpha * st.alpha;
    ctx.beginPath();
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    ctx.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);
    for (let i = 0; i < pts.length; i += 1) {
      const cur = pts[i]!;
      const nxt = pts[(i + 1) % pts.length]!;
      ctx.quadraticCurveTo(cur[0], cur[1], (cur[0] + nxt[0]) / 2, (cur[1] + nxt[1]) / 2);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.globalAlpha = baseAlpha;
}

/**
 * Die-cut numbered step counter sticker inspired by `snap` CLI's `builtin.counter`.
 * Crisp outer shadow + white sticker rim + vivid fill + centered tabular numeral.
 */
export function drawStepCounterSticker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  num: number,
  fill: string,
  radius: number,
  colorScheme: 'dark' | 'light',
  selected: boolean,
  hovered: boolean,
): void {
  const accent = colorScheme === 'light' ? '#2563eb' : '#6aa8f8';
  ctx.save();
  // Soft lifted ambient shadow
  ctx.save();
  ctx.shadowColor = colorScheme === 'light' ? 'rgba(15,23,42,0.22)' : 'rgba(0,0,0,0.48)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, radius + 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Colored badge disc
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();

  // Centered crisp numeral (auto-invert on bright ink swatch in dark mode)
  const isLightInk = fill.toLowerCase() === '#f0f1f3' || fill.toLowerCase() === '#ffffff';
  ctx.fillStyle = isLightInk ? '#16181c' : '#ffffff';
  ctx.font = `700 ${Math.round(radius * (num >= 100 ? 0.88 : num >= 10 ? 1.0 : 1.12))}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num), x, y + 0.5);

  if (selected || hovered) {
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = selected ? 1.4 : 1.0;
    ctx.strokeStyle = selected ? accent : colorScheme === 'light' ? 'rgba(37,99,235,0.5)' : 'rgba(106,168,248,0.5)';
    ctx.beginPath();
    ctx.arc(x, y, radius + 6.5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Die-cut readable text sticker inspired by `snap` CLI's `builtin.text`.
 * Subtle contrasting halo outline keeps text sharp over photos, grids, and strokes.
 */
export function drawTextAnnotationSticker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  color: string,
  fontSize: number,
  colorScheme: 'dark' | 'light',
  selected: boolean,
  hovered: boolean,
): { w: number; h: number } {
  const accent = colorScheme === 'light' ? '#2563eb' : '#6aa8f8';
  ctx.save();
  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const metrics = ctx.measureText(text || ' ');
  const w = Math.max(24, metrics.width);
  const h = fontSize * 1.28;

  // Contrasting halo rim for legibility across any image/grid
  ctx.lineWidth = Math.max(3, fontSize * 0.22);
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.strokeStyle = colorScheme === 'light' ? 'rgba(255,255,255,0.92)' : 'rgba(20,22,25,0.92)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);

  if (selected || hovered) {
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = selected ? 1.25 : 1.0;
    ctx.strokeStyle = selected ? accent : colorScheme === 'light' ? 'rgba(37,99,235,0.45)' : 'rgba(106,168,248,0.45)';
    ctx.strokeRect(x - 6, y - 4, w + 12, h + 6);
  }
  ctx.restore();
  return { w, h };
}

/**
 * Privacy pixelation block inspired by `snap` CLI's `builtin.mosaic`.
 * Downsamples the live painted canvas buffer in-place for zero extra network cost,
 * falling back gracefully to frosted mosaic checker tiles when blank or untaintable.
 */
export function drawMosaicOverlay(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  blockSize: number,
  vx: number,
  vy: number,
  dpr: number,
  colorScheme: 'dark' | 'light',
  selected: boolean,
  hovered: boolean,
): void {
  const accent = colorScheme === 'light' ? '#2563eb' : '#6aa8f8';
  const bs = Math.max(6, Math.min(36, Math.round(blockSize)));
  const sx = (x - vx) * dpr;
  const sy = (y - vy) * dpr;
  const sw = w * dpr;
  const sh = h * dpr;

  ctx.save();
  const r = Math.min(6, w / 6, h / 6);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.clip();

  let pixelated = false;
  if (typeof document !== 'undefined' && w > 4 && h > 4) {
    let off: HTMLCanvasElement | null = null;
    try {
      const MAX_MOSAIC_EDGE = 1024;
      const MAX_MOSAIC_PIXELS = 524_288;
      let tinyW = Math.max(1, Math.ceil(w / bs));
      let tinyH = Math.max(1, Math.ceil(h / bs));
      const edgeScale = Math.min(1, MAX_MOSAIC_EDGE / Math.max(tinyW, tinyH));
      const areaScale = Math.min(1, Math.sqrt(MAX_MOSAIC_PIXELS / Math.max(1, tinyW * tinyH)));
      const capScale = Math.min(edgeScale, areaScale);
      if (capScale < 1) {
        tinyW = Math.max(1, Math.floor(tinyW * capScale));
        tinyH = Math.max(1, Math.floor(tinyH * capScale));
      }
      off = document.createElement('canvas');
      off.width = tinyW;
      off.height = tinyH;
      const octx = off.getContext('2d');
      if (octx && sw > 0 && sh > 0) {
        octx.imageSmoothingEnabled = true;
        octx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, tinyW, tinyH);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(off, 0, 0, tinyW, tinyH, x, y, w, h);
        ctx.imageSmoothingEnabled = true;
        pixelated = true;
      }
    } catch {
      pixelated = false;
    } finally {
      if (off) {
        off.width = 0;
        off.height = 0;
      }
    }
  }

  // Subtle checkerboard privacy grid overlay guarantees unmistakable redaction look even over flat bg
  const cols = Math.ceil(w / bs);
  const rows = Math.ceil(h / bs);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const alt = (row + col) % 2 === 0;
      if (pixelated) {
        ctx.fillStyle = alt ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.04)';
      } else {
        ctx.fillStyle =
          colorScheme === 'light'
            ? alt ? 'rgba(15,23,42,0.12)' : 'rgba(15,23,42,0.06)'
            : alt ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.06)';
      }
      ctx.fillRect(x + col * bs, y + row * bs, bs, bs);
    }
  }
  ctx.restore();

  if (selected || hovered) {
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = selected ? 1.4 : 1.0;
    ctx.strokeStyle = selected ? accent : colorScheme === 'light' ? 'rgba(37,99,235,0.5)' : 'rgba(106,168,248,0.5)';
    ctx.strokeRect(x - 1, y - 1, w + 2, h + 2);
    ctx.restore();
  }
}
