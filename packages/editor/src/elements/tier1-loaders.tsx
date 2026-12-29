/**
 * Cached lazy Tier-1 element loaders keeping heavy runtimes (`WhiteboardBlock`, `PdfReader`,
 * `katex` JS+CSS, `TableBlockEditor`+`uplot`, `VideoBlock`) out of the core `@qipao/editor` bundle.
 *
 * Opening a plain prose note triggers **0 bytes** of any Tier-1 JS/CSS/WASM chunk!
 * Once a module resolves, subsequent mounts render synchronously with zero Suspense flash.
 */

import { createElement, lazy, type ComponentType } from 'react';
import type { WhiteboardBlockProps } from '../WhiteboardBlock.tsx';
import type { PdfReaderProps } from '../PdfReader.tsx';
import type { TableBlockEditorProps } from '../TableBlockEditor.tsx';
import type { VideoBlockProps } from '../VideoBlock.tsx';
import type { MathBlockProps, MathFormulaProps } from '../MathFormula.tsx';

type WhiteboardMod = typeof import('../WhiteboardBlock.tsx');
type PdfMod = typeof import('../PdfReader.tsx');
type TableMod = typeof import('../TableBlockEditor.tsx');
type VideoMod = typeof import('../VideoBlock.tsx');
type MathMod = typeof import('../MathFormula.tsx');

let cachedWhiteboard: ComponentType<WhiteboardBlockProps> | null = null;
let cachedPdf: ComponentType<PdfReaderProps> | null = null;
let cachedTable: ComponentType<TableBlockEditorProps> | null = null;
let cachedVideo: ComponentType<VideoBlockProps> | null = null;
let cachedMathFormula: ComponentType<MathFormulaProps> | null = null;
let cachedMathBlock: ComponentType<MathBlockProps> | null = null;
let cachedRenderKatex: MathMod['renderKatexIntoElement'] | null = null;

let wbPromise: Promise<WhiteboardMod> | null = null;
let pdfPromise: Promise<PdfMod> | null = null;
let tablePromise: Promise<TableMod> | null = null;
let videoPromise: Promise<VideoMod> | null = null;
let mathPromise: Promise<MathMod> | null = null;

export function loadWhiteboardMod(): Promise<WhiteboardMod> {
  if (!wbPromise) {
    wbPromise = import('../WhiteboardBlock.tsx').then((m) => {
      cachedWhiteboard = m.WhiteboardBlock;
      return m;
    });
  }
  return wbPromise;
}

export function loadPdfMod(): Promise<PdfMod> {
  if (!pdfPromise) {
    pdfPromise = import('../PdfReader.tsx').then((m) => {
      cachedPdf = m.PdfReader;
      return m;
    });
  }
  return pdfPromise;
}

export function loadTableMod(): Promise<TableMod> {
  if (!tablePromise) {
    tablePromise = import('../TableBlockEditor.tsx').then((m) => {
      cachedTable = m.TableBlockEditor;
      return m;
    });
  }
  return tablePromise;
}

export function loadVideoMod(): Promise<VideoMod> {
  if (!videoPromise) {
    videoPromise = import('../VideoBlock.tsx').then((m) => {
      cachedVideo = m.VideoBlock;
      return m;
    });
  }
  return videoPromise;
}

export function loadMathMod(): Promise<MathMod> {
  if (!mathPromise) {
    mathPromise = import('../MathFormula.tsx').then((m) => {
      cachedMathFormula = m.MathFormula;
      cachedMathBlock = m.MathBlock;
      cachedRenderKatex = m.renderKatexIntoElement;
      return m;
    });
  }
  return mathPromise;
}

const LazyWhiteboardInner = lazy(() => loadWhiteboardMod().then((m) => ({ default: m.WhiteboardBlock })));
const LazyPdfInner = lazy(() => loadPdfMod().then((m) => ({ default: m.PdfReader })));
const LazyTableInner = lazy(() => loadTableMod().then((m) => ({ default: m.TableBlockEditor })));
const LazyVideoInner = lazy(() => loadVideoMod().then((m) => ({ default: m.VideoBlock })));
const LazyMathFormulaInner = lazy(() => loadMathMod().then((m) => ({ default: m.MathFormula })));
const LazyMathBlockInner = lazy(() => loadMathMod().then((m) => ({ default: m.MathBlock })));

export function Tier1Whiteboard(props: WhiteboardBlockProps) {
  return createElement(cachedWhiteboard ?? LazyWhiteboardInner, props);
}

export function Tier1PdfReader(props: PdfReaderProps) {
  return createElement(cachedPdf ?? LazyPdfInner, props);
}

export function Tier1TableEditor(props: TableBlockEditorProps) {
  return createElement(cachedTable ?? LazyTableInner, props);
}

export function Tier1VideoBlock(props: VideoBlockProps) {
  return createElement(cachedVideo ?? LazyVideoInner, props);
}

export function Tier1MathFormula(props: MathFormulaProps) {
  return createElement(cachedMathFormula ?? LazyMathFormulaInner, props);
}

export function Tier1MathBlock(props: MathBlockProps) {
  return createElement(cachedMathBlock ?? LazyMathBlockInner, props);
}

export function renderKatexLazy(el: HTMLElement, tex: string, displayMode: boolean): void {
  if (cachedRenderKatex) {
    cachedRenderKatex(el, tex, displayMode);
    return;
  }
  el.textContent = tex;
  void loadMathMod().then((m) => {
    if (el.isConnected) m.renderKatexIntoElement(el, tex, displayMode);
  });
}

export async function preloadAllTier1Elements(): Promise<void> {
  await Promise.all([
    loadWhiteboardMod(),
    loadPdfMod(),
    loadTableMod(),
    loadVideoMod(),
    loadMathMod(),
  ]);
}
