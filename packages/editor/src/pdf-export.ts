import type { PdfAnnotationBg, PdfTextAnnotation } from '@qipao/markdown';

const STICKER_BASE_WIDTH_PX = 700;
const STICKER_FONT_FAMILY =
  "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, -apple-system, sans-serif";

export const PDF_ANNOTATION_BG_STYLES: Record<
  PdfAnnotationBg,
  { fill: string; border: string; label: string }
> = {
  none: { fill: 'transparent', border: 'transparent', label: '无底' },
  paper: { fill: 'rgba(255, 255, 255, 0.92)', border: 'rgba(15, 23, 42, 0.14)', label: '白底' },
  amber: { fill: 'rgba(254, 243, 199, 0.94)', border: 'rgba(217, 119, 6, 0.28)', label: '淡黄' },
  dark: { fill: 'rgba(24, 26, 30, 0.88)', border: 'rgba(255, 255, 255, 0.16)', label: '深底' },
};

/**
 * Compute normalized annotation box placement in unrotated PDF user space (`pdf-lib` origin bottom-left)
 * from normalized displayed coordinates (`x`, `y` top-left in `0..1` on the rotated page).
 */
export function mapStickerRectToPdfSpace(params: {
  boxX: number;
  boxY: number;
  boxWidth: number;
  boxHeight: number;
  rotationDeg: number;
  xNorm: number;
  yNorm: number;
  stickerW: number;
  stickerH: number;
}): { x: number; y: number; rotateDeg: number } {
  const rot = ((Math.round(params.rotationDeg / 90) * 90) % 360 + 360) % 360;
  const dispW = rot === 90 || rot === 270 ? params.boxHeight : params.boxWidth;
  const dispH = rot === 90 || rot === 270 ? params.boxWidth : params.boxHeight;
  const dx = params.xNorm * dispW;
  const dy = params.yNorm * dispH;

  if (rot === 90) {
    return {
      x: params.boxX + dy + params.stickerH,
      y: params.boxY + dx,
      rotateDeg: 90,
    };
  }
  if (rot === 180) {
    return {
      x: params.boxX + params.boxWidth - dx,
      y: params.boxY + dy + params.stickerH,
      rotateDeg: 180,
    };
  }
  if (rot === 270) {
    return {
      x: params.boxX + params.boxWidth - dy - params.stickerH,
      y: params.boxY + params.boxHeight - dx,
      rotateDeg: 270,
    };
  }
  return {
    x: params.boxX + dx,
    y: params.boxY + params.boxHeight - dy - params.stickerH,
    rotateDeg: 0,
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

const MAX_STICKER_EDGE = 8192;
const MAX_STICKER_PIXELS = 16_777_216;

async function rasterizeStickerToPng(
  ann: PdfTextAnnotation,
  displayedPageWidthPt: number,
  sharedMeasureCtx?: CanvasRenderingContext2D | null,
): Promise<{ png: Uint8Array; widthPt: number; heightPt: number } | null> {
  const text = ann.text.replace(/\r\n/g, '\n');
  if (!text.trim()) return null;

  const fontPt = Math.max(6, (ann.fontSize / STICKER_BASE_WIDTH_PX) * displayedPageWidthPt);
  const lineHeightPt = fontPt * 1.38;
  const bgKind: PdfAnnotationBg = ann.bg ?? 'paper';
  const hasBg = bgKind !== 'none';
  const padXPt = hasBg ? fontPt * 0.45 : fontPt * 0.1;
  const padYPt = hasBg ? fontPt * 0.28 : fontPt * 0.1;
  const lines = text.split('\n');

  // Measure at a crisp raster scale capped to avoid oversized textures on huge scanned sheets.
  let ownMeasureCanvas: HTMLCanvasElement | null = null;
  let widthPt = 0;
  let heightPt = 0;
  try {
    let mctx = sharedMeasureCtx ?? null;
    if (!mctx) {
      ownMeasureCanvas = document.createElement('canvas');
      mctx = ownMeasureCanvas.getContext('2d');
      if (!mctx) return null;
    }
    mctx.font = `600 ${fontPt}px ${STICKER_FONT_FAMILY}`;
    let maxLineW = 0;
    for (const line of lines) {
      maxLineW = Math.max(maxLineW, mctx.measureText(line || ' ').width);
    }
    widthPt = Math.max(fontPt, maxLineW + padXPt * 2);
    heightPt = Math.max(lineHeightPt, lines.length * lineHeightPt + padYPt * 2);
  } finally {
    if (ownMeasureCanvas) {
      ownMeasureCanvas.width = 0;
      ownMeasureCanvas.height = 0;
    }
  }
  const maxDim = Math.max(widthPt, heightPt);
  const edgeCapScale = MAX_STICKER_EDGE / Math.max(1, maxDim);
  const areaCapScale = Math.sqrt(MAX_STICKER_PIXELS / Math.max(1, widthPt * heightPt));
  const hardCapScale = Math.min(edgeCapScale, areaCapScale);
  const rasterScale = Math.min(
    Math.max(0.05, Math.min(3, 1800 / Math.max(1, maxDim))),
    hardCapScale,
  );

  const canvas = document.createElement('canvas');
  try {
    canvas.width = Math.max(1, Math.min(MAX_STICKER_EDGE, Math.floor(widthPt * rasterScale)));
    canvas.height = Math.max(1, Math.min(MAX_STICKER_EDGE, Math.floor(heightPt * rasterScale)));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(rasterScale, rasterScale);

    if (hasBg) {
      const palette = PDF_ANNOTATION_BG_STYLES[bgKind];
      const radius = Math.min(fontPt * 0.36, Math.min(widthPt, heightPt) / 2);
      drawRoundedRectPath(ctx, 0.5, 0.5, widthPt - 1, heightPt - 1, radius);
      ctx.fillStyle = palette.fill;
      ctx.fill();
      ctx.lineWidth = Math.max(0.75, fontPt * 0.055);
      ctx.strokeStyle = palette.border;
      ctx.stroke();
    }

    ctx.font = `600 ${fontPt}px ${STICKER_FONT_FAMILY}`;
    ctx.fillStyle = ann.color;
    ctx.textBaseline = 'top';
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i]!, padXPt, padYPt + i * lineHeightPt + (lineHeightPt - fontPt) * 0.45);
    }

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return {
      png: new Uint8Array(await blob.arrayBuffer()),
      widthPt,
      heightPt,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Bake `PdfTextAnnotation[]` cleanly into a new PDF Blob without modifying the source file.
 * Uses high-DPI canvas PNG stickers so CJK, punctuation, emoji, pill backgrounds, and exact
 * reading-scale font sizes stay crisp in every PDF viewer without shipping a 15MB font bundle.
 */
export async function exportAnnotatedPdfBlob(
  sourceUrl: string,
  annotations: ReadonlyArray<PdfTextAnnotation>,
): Promise<Blob> {
  const [{ PDFDocument, degrees }, res] = await Promise.all([
    import('pdf-lib'),
    fetch(sourceUrl),
  ]);
  if (!res.ok) throw new Error(`读取原 PDF 失败 (${res.status})`);
  const bytes = await res.arrayBuffer();
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  try {
    for (const ann of annotations) {
      if (!ann.text.trim()) continue;
      const pageIdx = ann.page - 1;
      if (pageIdx < 0 || pageIdx >= pages.length) continue;
      const page = pages[pageIdx]!;
      const box = page.getCropBox() ?? page.getMediaBox();
      const rot = page.getRotation().angle ?? 0;
      const normRot = ((Math.round(rot / 90) * 90) % 360 + 360) % 360;
      const dispW = normRot === 90 || normRot === 270 ? box.height : box.width;

      const sticker = await rasterizeStickerToPng(ann, dispW, mctx);
      if (!sticker) continue;
      const embedded = await pdfDoc.embedPng(sticker.png);
      const placement = mapStickerRectToPdfSpace({
        boxX: box.x,
        boxY: box.y,
        boxWidth: box.width,
        boxHeight: box.height,
        rotationDeg: normRot,
        xNorm: ann.x,
        yNorm: ann.y,
        stickerW: sticker.widthPt,
        stickerH: sticker.heightPt,
      });
      page.drawImage(embedded, {
        x: placement.x,
        y: placement.y,
        width: sticker.widthPt,
        height: sticker.heightPt,
        ...(placement.rotateDeg ? { rotate: degrees(placement.rotateDeg) } : {}),
      });
    }
  } finally {
    measureCanvas.width = 0;
    measureCanvas.height = 0;
  }

  const outBytes = await pdfDoc.save();
  const copy = new Uint8Array(outBytes.byteLength);
  copy.set(outBytes);
  return new Blob([copy], { type: 'application/pdf' });
}

export function buildAnnotatedPdfFileName(displayName: string): string {
  const clean = (displayName || 'document.pdf').trim();
  if (/\.pdf$/i.test(clean)) return clean.replace(/\.pdf$/i, '-已标注.pdf');
  return `${clean}-已标注.pdf`;
}

export function triggerPdfBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
