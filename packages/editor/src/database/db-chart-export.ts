/**
 * High-DPI `@2x Retina` chart card export & clipboard copy engine.
 * Reuses `finalizeWhiteboardExportBlob` so EXIF/XMP/iTXt metadata preferences apply identically
 * across whiteboards and embedded database charts.
 */

import {
  finalizeWhiteboardExportBlob,
  triggerBlobDownload,
  type ImageExportMetadata,
} from '../whiteboard-export.ts';
import type { DbResolvedPalette } from './db-palettes.ts';

export interface ChartCardExportInput {
  title?: string;
  subtitle?: string;
  canvas?: HTMLCanvasElement | null;
  svg?: SVGSVGElement | null;
  legend?: ReadonlyArray<{ label: string; color: string }>;
  palette: DbResolvedPalette;
  meta?: ImageExportMetadata;
}

async function svgElementToImage(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const rect = svg.getBoundingClientRect();
  const w = Math.max(100, Math.round(rect.width || Number(svg.getAttribute('width')) || 520));
  const h = Math.max(100, Math.round(rect.height || Number(svg.getAttribute('height')) || 280));
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  const serialized = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('无法渲染图表 SVG'));
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function composeChartCardCanvas(input: ChartCardExportInput): Promise<{
  canvas: HTMLCanvasElement;
  logicalW: number;
  logicalH: number;
}> {
  const { title, subtitle, canvas: srcCanvas, svg: srcSvg, legend = [], palette, meta } = input;
  const scale = meta?.scale === 1 ? 1 : 2;
  const bgChoice = meta?.background ?? 'theme';
  const isLightOut = bgChoice === 'light' || (bgChoice === 'theme' && !palette.isDark);
  const bgFill =
    bgChoice === 'transparent'
      ? null
      : bgChoice === 'light'
        ? '#ffffff'
        : bgChoice === 'dark'
          ? '#1b1d1e'
          : palette.bg;
  const fgInk = bgChoice === 'transparent' ? palette.ink : isLightOut ? '#1b1c1e' : '#f0f1f3';
  const fgMuted = bgChoice === 'transparent' ? palette.muted : isLightOut ? '#5f6368' : '#a1a6af';
  const cardBorder = isLightOut ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.12)';

  let chartW = 640;
  let chartH = 280;
  let sourceDrawable: CanvasImageSource | null = null;
  if (srcCanvas && srcCanvas.width > 0 && srcCanvas.height > 0) {
    const r = srcCanvas.getBoundingClientRect();
    chartW = Math.max(240, Math.round(r.width || srcCanvas.width / (window.devicePixelRatio || 1)));
    chartH = Math.max(140, Math.round(r.height || srcCanvas.height / (window.devicePixelRatio || 1)));
    sourceDrawable = srcCanvas;
  } else if (srcSvg) {
    const r = srcSvg.getBoundingClientRect();
    chartW = Math.max(240, Math.round(r.width || 560));
    chartH = Math.max(140, Math.round(r.height || 280));
    sourceDrawable = await svgElementToImage(srcSvg);
  }

  const padX = 28;
  const padTop = 24;
  const padBottom = 22;
  const headerH = (title ? 28 : 0) + (subtitle ? 20 : 0) + (title || subtitle ? 10 : 0);
  const legendH = legend.length > 0 ? 30 : 0;
  const logicalW = chartW + padX * 2;
  const logicalH = padTop + headerH + chartH + legendH + padBottom;

  const out = document.createElement('canvas');
  try {
    out.width = Math.round(logicalW * scale);
    out.height = Math.round(logicalH * scale);
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('无法创建离屏画布');
    ctx.scale(scale, scale);

    if (bgFill) {
      ctx.fillStyle = bgFill;
      ctx.beginPath();
      ctx.roundRect(0, 0, logicalW, logicalH, 14);
      ctx.fill();
      ctx.strokeStyle = cardBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    let cursorY = padTop;
    if (title) {
      ctx.fillStyle = fgInk;
      ctx.font = `650 18px ${palette.fontFamily}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(title, padX, cursorY);
      cursorY += 26;
    }
    if (subtitle) {
      ctx.fillStyle = fgMuted;
      ctx.font = `400 13px ${palette.fontFamily}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(subtitle, padX, cursorY);
      cursorY += 20;
    }
    if (title || subtitle) cursorY += 10;

    if (sourceDrawable) {
      ctx.drawImage(sourceDrawable, padX, cursorY, chartW, chartH);
    }
    cursorY += chartH;

    if (legend.length > 0) {
      cursorY += 12;
      let lx = padX;
      ctx.font = `500 12px ${palette.fontFamily}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      for (const item of legend) {
        const tw = ctx.measureText(item.label).width;
        if (lx + tw + 26 > logicalW - padX) break;
        ctx.fillStyle = item.color;
        ctx.beginPath();
        ctx.roundRect(lx, cursorY + 2, 10, 10, 3);
        ctx.fill();
        ctx.fillStyle = fgMuted;
        ctx.fillText(item.label, lx + 15, cursorY + 7);
        lx += tw + 30;
      }
    }

    return { canvas: out, logicalW, logicalH };
  } catch (err) {
    out.width = 0;
    out.height = 0;
    throw err;
  }
}

export async function exportChartCardImage(input: ChartCardExportInput): Promise<void> {
  const format = input.meta?.format ?? 'png';
  const mergedMeta: ImageExportMetadata = {
    ...input.meta,
    title: input.meta?.title || input.title || '数据图表',
    filenamePrefix: input.meta?.filenamePrefix || input.title || 'qipao-chart',
  };
  const { canvas } = await composeChartCardCanvas({
    ...input,
    meta: mergedMeta,
  });
  try {
    const result = await finalizeWhiteboardExportBlob(
      canvas,
      format,
      mergedMeta,
      canvas.width,
      canvas.height,
    );
    triggerBlobDownload(result.blob, result.filename);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function copyChartCardPngToClipboard(input: ChartCardExportInput): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
  const { canvas } = await composeChartCardCanvas({
    ...input,
    meta: { ...input.meta, format: 'png' },
  });
  try {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/png');
    });
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
