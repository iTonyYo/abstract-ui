import mermaid from 'mermaid';
import type { ThemeTokenSnapshot } from '@qipao/element-sdk';
import { stripUnsafeAndExternalRefs } from './exporter.ts';
import {
  applyPaletteCssVars,
  buildMermaidThemeVariables,
  getMermaidFontFamily,
  hasUserStyleDirectives,
  resolveMermaidPalette,
  type MermaidLook,
  type MermaidPaletteSpec,
} from './themes.ts';

export interface MermaidRenderRequest {
  code: string;
  look: MermaidLook;
  seed: number;
  theme: ThemeTokenSnapshot;
  fingerprint?: string;
}

export interface MermaidRenderOutcome {
  ok: boolean;
  superseded?: boolean;
  svgEl: SVGSVGElement | null;
  naturalWidth: number;
  naturalHeight: number;
  palette: MermaidPaletteSpec;
  error?: { message: string; line?: number; col?: number };
}

function waitTwoRafs(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

async function waitForFonts(look: MermaidLook, sourceText: string): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  if (look !== 'handDrawn') return;
  const sample = sourceText.slice(0, 1200) || '气泡文床 Mermaid ABC 123';
  let timer = 0;
  const loadTasks = Promise.allSettled([
    document.fonts.load('400 15px "LXGW WenKai TC"', sample),
    document.fonts.load('400 15px "Shantell Sans"', sample),
  ]);
  const timeout = new Promise<void>((resolve) => {
    timer = window.setTimeout(resolve, 1200);
  });
  try {
    await Promise.race([loadTasks, timeout]);
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

function polishHandDrawnNodes(
  svg: SVGSVGElement,
  palette: MermaidPaletteSpec,
  preserveUserStyles: boolean,
): void {
  const edgeLabels = svg.querySelectorAll('.edgeLabel rect, .edgeLabel .labelBkg');
  for (const el of edgeLabels) {
    if (el.tagName.toLowerCase() === 'rect') {
      el.setAttribute('fill', palette.edgeLabelBg);
      el.setAttribute('rx', '6');
      el.setAttribute('ry', '6');
      el.setAttribute('opacity', '0.96');
    } else if (el instanceof HTMLElement) {
      el.style.backgroundColor = palette.edgeLabelBg;
    }
  }
  if (preserveUserStyles) return;
  const nodes = svg.querySelectorAll('.node .label-container, .node > rect, .node > polygon, .node > circle, .node > path');
  for (let i = 0; i < nodes.length; i += 1) {
    const shape = nodes[i]!;
    const fill = palette.morandiFills[i % palette.morandiFills.length]!;
    const stroke = palette.morandiStrokes[i % palette.morandiStrokes.length]!;
    if (shape.tagName.toLowerCase() === 'g') {
      const paths = shape.querySelectorAll('path');
      if (paths.length > 0) {
        paths[0]!.setAttribute('fill', fill);
        paths[0]!.setAttribute('stroke', stroke);
        for (let p = 1; p < paths.length; p += 1) {
          paths[p]!.setAttribute('stroke', stroke);
        }
      }
      continue;
    }
    const curStyle = (shape.getAttribute('style') || '').toLowerCase();
    if (curStyle.includes('fill:')) continue;
    shape.setAttribute('fill', fill);
    shape.setAttribute('stroke', stroke);
  }
}

function parseErrorLine(message: string): { line?: number; col?: number } {
  const lineMatch = /\bline\s+(\d+)/i.exec(message);
  const colMatch = /\bcol(?:umn)?\s+(\d+)/i.exec(message);
  return {
    ...(lineMatch ? { line: Number.parseInt(lineMatch[1]!, 10) } : {}),
    ...(colMatch ? { col: Number.parseInt(colMatch[1]!, 10) } : {}),
  };
}

const STRICT_PX_LEN_RE = /^\d+(?:\.\d+)?(?:px)?$/i;

function parseStrictPositivePx(raw: string): number {
  const trimmed = raw.trim();
  if (!STRICT_PX_LEN_RE.test(trimmed)) return Number.NaN;
  const val = Number.parseFloat(trimmed);
  return Number.isFinite(val) && val > 0 ? val : Number.NaN;
}

function readSvgNaturalSize(svg: SVGSVGElement, allowRectMeasure = false): { w: number; h: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    return { w: Math.ceil(vb.width), h: Math.ceil(vb.height) };
  }
  const attrW = parseStrictPositivePx(svg.getAttribute('width') || '');
  const attrH = parseStrictPositivePx(svg.getAttribute('height') || '');
  if (Number.isFinite(attrW) && Number.isFinite(attrH)) {
    return { w: Math.ceil(attrW), h: Math.ceil(attrH) };
  }
  const styleMaxW = parseStrictPositivePx(svg.style.maxWidth || '');
  const r = allowRectMeasure ? svg.getBoundingClientRect() : null;
  const measuredW = r && r.width > 0 ? r.width : 0;
  const measuredH = r && r.height > 0 ? r.height : 0;
  const fallbackW = Number.isFinite(attrW) ? attrW : Number.isFinite(styleMaxW) ? styleMaxW : 600;
  const fallbackH = Number.isFinite(attrH) ? attrH : 300;
  return {
    w: Math.max(120, Math.ceil(measuredW || fallbackW)),
    h: Math.max(80, Math.ceil(measuredH || fallbackH)),
  };
}

/**
 * Single-Flight latest-wins Mermaid v11 renderer with zero raw HTML injection.
 * Settles superseded pending jobs immediately so async callers never leak, and
 * retains the previous valid `<svg>` on syntax error so the viewport never flashes blank.
 */
export class MermaidRenderer {
  private readonly hostEl: HTMLElement;
  private renderSeq = 0;
  private running = false;
  private pending: {
    req: MermaidRenderRequest;
    resolve: (out: MermaidRenderOutcome) => void;
  } | null = null;
  private lastValidSvg: SVGSVGElement | null = null;
  private lastNaturalW = 0;
  private lastNaturalH = 0;

  constructor(hostEl: HTMLElement) {
    this.hostEl = hostEl;
  }

  getActiveSvg(): SVGSVGElement | null {
    return this.lastValidSvg;
  }

  render(req: MermaidRenderRequest): Promise<MermaidRenderOutcome> {
    return new Promise((resolve) => {
      if (this.running) {
        if (this.pending) {
          const displaced = this.pending;
          displaced.resolve({
            ok: false,
            superseded: true,
            svgEl: this.lastValidSvg,
            naturalWidth: this.lastNaturalW,
            naturalHeight: this.lastNaturalH,
            palette: resolveMermaidPalette(displaced.req.theme),
          });
        }
        this.pending = { req, resolve };
        return;
      }
      this.running = true;
      void this.runJob(req, resolve);
    });
  }

  private async runJob(
    req: MermaidRenderRequest,
    resolve: (out: MermaidRenderOutcome) => void,
  ): Promise<void> {
    let cur: { req: MermaidRenderRequest; resolve: (out: MermaidRenderOutcome) => void } | null = {
      req,
      resolve,
    };
    try {
      while (cur) {
        const job = cur;
        cur = null;
        let outcome: MermaidRenderOutcome;
        try {
          outcome = await this.execute(job.req);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          outcome = {
            ok: false,
            svgEl: this.lastValidSvg,
            naturalWidth: this.lastNaturalW,
            naturalHeight: this.lastNaturalH,
            palette: resolveMermaidPalette(job.req.theme),
            error: { message: msg.slice(0, 220) || 'Mermaid 渲染异常' },
          };
        }
        job.resolve(outcome);
        if (this.pending) {
          cur = this.pending;
          this.pending = null;
        }
      }
    } finally {
      this.running = false;
      if (this.pending) {
        const tail = this.pending;
        this.pending = null;
        this.running = true;
        void this.runJob(tail.req, tail.resolve);
      }
    }
  }

  private async execute(req: MermaidRenderRequest): Promise<MermaidRenderOutcome> {
    const palette = resolveMermaidPalette(req.theme);
    applyPaletteCssVars(palette, req.look);

    const trimmed = req.code.trim();
    if (!trimmed) {
      this.lastValidSvg = null;
      this.lastNaturalW = 0;
      this.lastNaturalH = 0;
      this.hostEl.replaceChildren();
      return { ok: true, svgEl: null, naturalWidth: 0, naturalHeight: 0, palette };
    }

    await waitForFonts(req.look, trimmed);

    const id = `qm-svg-${++this.renderSeq}`;
    const fontFamily = getMermaidFontFamily(req.look);
    const themeVariables = buildMermaidThemeVariables(palette, req.look);
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      look: req.look,
      handDrawnSeed: Number.isFinite(req.seed) && req.seed > 0 ? Math.floor(req.seed) : 1337,
      theme: 'base',
      themeVariables,
      fontFamily,
      htmlLabels: false,
      suppressErrorRendering: true,
      flowchart: {
        curve: 'basis',
        useMaxWidth: false,
      },
      sequence: {
        useMaxWidth: false,
        wrap: false,
        actorMargin: 48,
        messageMargin: 36,
      },
    });

    try {
      const { svg } = await mermaid.render(id, trimmed);
      if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(svg)) {
        throw new Error('MERMAID_UNSAFE_DTD');
      }
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const parserErr = doc.querySelector('parsererror');
      const parsedRoot = doc.documentElement;
      if (
        parserErr ||
        !parsedRoot ||
        parsedRoot.localName.toLowerCase() !== 'svg' ||
        (parsedRoot.namespaceURI && parsedRoot.namespaceURI !== 'http://www.w3.org/2000/svg')
      ) {
        throw new Error('MERMAID_INVALID_SVG');
      }
      const imported = document.importNode(parsedRoot, true) as unknown as SVGSVGElement;
      stripUnsafeAndExternalRefs(imported);
      if (req.look === 'handDrawn') {
        polishHandDrawnNodes(imported, palette, hasUserStyleDirectives(trimmed));
      }
      const preNatural = readSvgNaturalSize(imported, false);
      const needsDomMeasure =
        !(imported.viewBox?.baseVal && imported.viewBox.baseVal.width > 0 && imported.viewBox.baseVal.height > 0) &&
        (!Number.isFinite(parseStrictPositivePx(imported.getAttribute('width') || '')) ||
          !Number.isFinite(parseStrictPositivePx(imported.getAttribute('height') || '')));
      imported.style.maxWidth = 'none';
      imported.style.display = 'block';
      const prevSvg = this.lastValidSvg;
      try {
        this.hostEl.replaceChildren(imported);
        const natural = needsDomMeasure ? readSvgNaturalSize(imported, true) : preNatural;
        imported.setAttribute('width', String(natural.w));
        imported.setAttribute('height', String(natural.h));
        await waitTwoRafs();
        this.lastValidSvg = imported;
        this.lastNaturalW = natural.w;
        this.lastNaturalH = natural.h;
        return {
          ok: true,
          svgEl: imported,
          naturalWidth: natural.w,
          naturalHeight: natural.h,
          palette,
        };
      } catch (domErr) {
        try {
          if (prevSvg) {
            this.hostEl.replaceChildren(prevSvg);
          } else {
            this.hostEl.replaceChildren();
          }
        } catch {
          // keep original domErr
        }
        throw domErr;
      }
    } catch (err) {
      const orphan = document.getElementById(`d${id}`);
      orphan?.remove();
      const rawMsg = err instanceof Error ? err.message : String(err);
      const loc = parseErrorLine(rawMsg);
      return {
        ok: false,
        svgEl: this.lastValidSvg,
        naturalWidth: this.lastNaturalW,
        naturalHeight: this.lastNaturalH,
        palette,
        error: { message: rawMsg.slice(0, 400), ...loc },
      };
    }
  }
}
