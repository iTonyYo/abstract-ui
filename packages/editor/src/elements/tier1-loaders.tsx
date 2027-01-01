/**
 * Cached lazy Tier-1 element loaders keeping heavy runtimes (`WhiteboardBlock`, `PdfReader`,
 * `katex` JS+CSS, `TableBlockEditor`+`uplot`, `VideoBlock`) out of the core `@qipao/editor` bundle.
 *
 * Opening a plain prose note triggers **0 bytes** of any Tier-1 JS/CSS/WASM chunk!
 * Once a module resolves, subsequent mounts render synchronously with zero Suspense flash.
 */

import { Component, createElement, lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import type { WhiteboardBlockProps } from '../WhiteboardBlock.tsx';
import type { PdfReaderProps } from '../PdfReader.tsx';
import type { TableBlockEditorProps } from '../TableBlockEditor.tsx';
import type { VideoBlockProps } from '../VideoBlock.tsx';
import type { MathBlockProps, MathFormulaProps } from '../MathFormula.tsx';
import type { MermaidBlockProps } from '../MermaidBlock.tsx';

type WhiteboardMod = typeof import('../WhiteboardBlock.tsx');
type PdfMod = typeof import('../PdfReader.tsx');
type TableMod = typeof import('../TableBlockEditor.tsx');
type VideoMod = typeof import('../VideoBlock.tsx');
type MathMod = typeof import('../MathFormula.tsx');
type MermaidMod = typeof import('../MermaidBlock.tsx');

let cachedWhiteboard: ComponentType<WhiteboardBlockProps> | null = null;
let cachedPdf: ComponentType<PdfReaderProps> | null = null;
let cachedTable: ComponentType<TableBlockEditorProps> | null = null;
let cachedVideo: ComponentType<VideoBlockProps> | null = null;
let cachedMathFormula: ComponentType<MathFormulaProps> | null = null;
let cachedMathBlock: ComponentType<MathBlockProps> | null = null;
let cachedMermaid: ComponentType<MermaidBlockProps> | null = null;
let cachedRenderKatex: MathMod['renderKatexIntoElement'] | null = null;

let wbPromise: Promise<WhiteboardMod> | null = null;
let pdfPromise: Promise<PdfMod> | null = null;
let tablePromise: Promise<TableMod> | null = null;
let videoPromise: Promise<VideoMod> | null = null;
let mathPromise: Promise<MathMod> | null = null;
let mermaidPromise: Promise<MermaidMod> | null = null;

export function loadWhiteboardMod(): Promise<WhiteboardMod> {
  if (!wbPromise) {
    wbPromise = import('../WhiteboardBlock.tsx')
      .then((m) => {
        cachedWhiteboard = m.WhiteboardBlock;
        return m;
      })
      .catch((err) => {
        wbPromise = null;
        LazyWhiteboardInner = lazy(() => loadWhiteboardMod().then((m) => ({ default: m.WhiteboardBlock })));
        throw err;
      });
  }
  return wbPromise;
}

export function loadPdfMod(): Promise<PdfMod> {
  if (!pdfPromise) {
    pdfPromise = import('../PdfReader.tsx')
      .then((m) => {
        cachedPdf = m.PdfReader;
        return m;
      })
      .catch((err) => {
        pdfPromise = null;
        LazyPdfInner = lazy(() => loadPdfMod().then((m) => ({ default: m.PdfReader })));
        throw err;
      });
  }
  return pdfPromise;
}

export function loadTableMod(): Promise<TableMod> {
  if (!tablePromise) {
    tablePromise = import('../TableBlockEditor.tsx')
      .then((m) => {
        cachedTable = m.TableBlockEditor;
        return m;
      })
      .catch((err) => {
        tablePromise = null;
        LazyTableInner = lazy(() => loadTableMod().then((m) => ({ default: m.TableBlockEditor })));
        throw err;
      });
  }
  return tablePromise;
}

export function loadVideoMod(): Promise<VideoMod> {
  if (!videoPromise) {
    videoPromise = import('../VideoBlock.tsx')
      .then((m) => {
        cachedVideo = m.VideoBlock;
        return m;
      })
      .catch((err) => {
        videoPromise = null;
        LazyVideoInner = lazy(() => loadVideoMod().then((m) => ({ default: m.VideoBlock })));
        throw err;
      });
  }
  return videoPromise;
}

export function loadMathMod(): Promise<MathMod> {
  if (!mathPromise) {
    mathPromise = import('../MathFormula.tsx')
      .then((m) => {
        cachedMathFormula = m.MathFormula;
        cachedMathBlock = m.MathBlock;
        cachedRenderKatex = m.renderKatexIntoElement;
        return m;
      })
      .catch((err) => {
        mathPromise = null;
        LazyMathFormulaInner = lazy(() => loadMathMod().then((m) => ({ default: m.MathFormula })));
        LazyMathBlockInner = lazy(() => loadMathMod().then((m) => ({ default: m.MathBlock })));
        throw err;
      });
  }
  return mathPromise;
}

export function loadMermaidMod(): Promise<MermaidMod> {
  if (!mermaidPromise) {
    mermaidPromise = import('../MermaidBlock.tsx')
      .then((m) => {
        cachedMermaid = m.MermaidBlock;
        return m;
      })
      .catch((err) => {
        mermaidPromise = null;
        LazyMermaidInner = lazy(() => loadMermaidMod().then((m) => ({ default: m.MermaidBlock })));
        throw err;
      });
  }
  return mermaidPromise;
}

let LazyWhiteboardInner = lazy(() => loadWhiteboardMod().then((m) => ({ default: m.WhiteboardBlock })));
let LazyPdfInner = lazy(() => loadPdfMod().then((m) => ({ default: m.PdfReader })));
let LazyTableInner = lazy(() => loadTableMod().then((m) => ({ default: m.TableBlockEditor })));
let LazyVideoInner = lazy(() => loadVideoMod().then((m) => ({ default: m.VideoBlock })));
let LazyMathFormulaInner = lazy(() => loadMathMod().then((m) => ({ default: m.MathFormula })));
let LazyMathBlockInner = lazy(() => loadMathMod().then((m) => ({ default: m.MathBlock })));
let LazyMermaidInner = lazy(() => loadMermaidMod().then((m) => ({ default: m.MermaidBlock })));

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

class InlineMathBoundary extends Component<
  { fallbackText: string; onRetry: () => void; children?: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return createElement(
        'button',
        {
          type: 'button',
          className: 'qe-math-fallback',
          title: '公式渲染失败，点击重试',
          onClick: (ev: { stopPropagation: () => void }) => {
            ev.stopPropagation();
            this.setState({ hasError: false });
            this.props.onRetry();
          },
        },
        `${this.props.fallbackText} (重试)`,
      );
    }
    return this.props.children;
  }
}

export function SafeMathFormula(props: MathFormulaProps) {
  const [retryNonce, setRetryNonce] = useState(0);
  const fallbackText = props.displayMode ? props.tex : `$${props.tex}$`;
  const cls = props.displayMode ? 'qe-math-fallback' : 'qe-math-inline';
  const fallbackEl = createElement(
    'span',
    {
      className: cls,
      ...(props.rawStart !== undefined ? { 'data-rs': props.rawStart } : {}),
      ...(props.rawEnd !== undefined ? { 'data-re': props.rawEnd } : {}),
    },
    fallbackText,
  );
  return createElement(
    InlineMathBoundary,
    { fallbackText, onRetry: () => setRetryNonce((n) => n + 1) },
    createElement(
      Suspense,
      { key: retryNonce, fallback: fallbackEl },
      createElement(Tier1MathFormula, props),
    ),
  );
}

export function Tier1MathBlock(props: MathBlockProps) {
  return createElement(cachedMathBlock ?? LazyMathBlockInner, props);
}

export function Tier1Mermaid(props: MermaidBlockProps) {
  return createElement(cachedMermaid ?? LazyMermaidInner, props);
}

export function renderKatexLazy(el: HTMLElement, tex: string, displayMode: boolean): void {
  if (cachedRenderKatex) {
    cachedRenderKatex(el, tex, displayMode);
    return;
  }
  el.textContent = tex;
  void loadMathMod()
    .then((m) => {
      if (el.isConnected) m.renderKatexIntoElement(el, tex, displayMode);
    })
    .catch(() => {});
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
