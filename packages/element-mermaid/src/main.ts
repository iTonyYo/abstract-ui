import { SandboxBridgeClient, type ThemeTokenSnapshot } from '@qipao/element-sdk';
import { captureWebpMirror, exportPngArrayBuffer, exportSvgArrayBuffer } from './exporter.ts';
import { MermaidRenderer } from './mermaid-renderer.ts';
import { resolveMermaidPalette, type MermaidLook } from './themes.ts';
import { MermaidViewportController } from './viewport.ts';

interface MermaidPayloadState {
  code?: string;
  look?: MermaidLook;
  seed?: number;
  fingerprint?: string;
  isProtected?: boolean;
}

const DEFAULT_THEME: ThemeTokenSnapshot = {
  colorScheme: 'dark',
  paletteId: 'dark-graphite',
  editorStyle: 'default',
  bg: '#1b1d1e',
  surface: '#232629',
  ink: '#f3f5f8',
  inkMuted: '#a8b0bc',
  accent: '#7ab3fa',
  border: 'rgba(255,255,255,0.14)',
};

function readState(raw: Record<string, unknown> | undefined): Required<Pick<MermaidPayloadState, 'code' | 'look' | 'seed'>> & {
  fingerprint?: string;
  isProtected: boolean;
} {
  const code = typeof raw?.code === 'string' ? raw.code : '';
  const look: MermaidLook = raw?.look === 'classic' ? 'classic' : 'handDrawn';
  const seed = typeof raw?.seed === 'number' && Number.isFinite(raw.seed) ? Math.floor(raw.seed) : 1337;
  const fingerprint = typeof raw?.fingerprint === 'string' ? raw.fingerprint : undefined;
  const isProtected = raw?.isProtected === true;
  return { code, look, seed, fingerprint, isProtected };
}

async function bootstrap(): Promise<void> {
  const viewportEl = document.getElementById('viewport');
  const stageEl = document.getElementById('stage');
  const zoomReadout = document.getElementById('hud-zoom');
  const emptyEl = document.getElementById('empty-hint');
  if (!viewportEl || !stageEl || !zoomReadout || !emptyEl) return;

  const client = new SandboxBridgeClient();
  const renderer = new MermaidRenderer(stageEl);
  const viewport = new MermaidViewportController(viewportEl, stageEl, zoomReadout);
  window.addEventListener('pagehide', (ev) => {
    if (ev.persisted) return;
    viewport.dispose();
    client.dispose();
  });

  document.getElementById('hud-out')?.addEventListener('click', () => viewport.zoomBy(0.84));
  document.getElementById('hud-in')?.addEventListener('click', () => viewport.zoomBy(1.2));
  document.getElementById('hud-fit')?.addEventListener('click', () => viewport.fit(true));
  document.getElementById('hud-one')?.addEventListener('click', () => viewport.resetOneToOne());

  let currentTheme: ThemeTokenSnapshot = DEFAULT_THEME;
  let currentState = readState(undefined);
  let sawPreInitTheme = false;
  let sawPreInitState = false;
  let lastReportedHeight = 0;
  let reportSeq = 0;

  const renderAndReport = async (autoFit: boolean) => {
    const seq = ++reportSeq;
    // Capture an immutable snapshot BEFORE any await so later edits never mis-tag an older mirror.
    const snap = { ...currentState };
    const themeSnap = { ...currentTheme };
    const trimmed = snap.code.trim();
    emptyEl.hidden = trimmed.length > 0;
    const result = await renderer.render({
      code: snap.code,
      look: snap.look,
      seed: snap.seed,
      theme: themeSnap,
      fingerprint: snap.fingerprint,
    });
    if (result.superseded || seq !== reportSeq) return;
    if (result.ok && result.svgEl) {
      viewport.setContentSize(result.naturalWidth, result.naturalHeight, autoFit);
      const preferred = Math.max(260, Math.min(720, Math.round(result.naturalHeight + 56)));
      if (Math.abs(preferred - lastReportedHeight) > 24 && lastReportedHeight === 0) {
        lastReportedHeight = preferred;
        client.reportPreferredHeight(preferred);
      }
      const mirrorDataUrl =
        snap.isProtected || currentState.isProtected
          ? null
          : await captureWebpMirror(result.svgEl, result.palette.bg);
      if (seq !== reportSeq) return;
      client.reportRenderStatus({
        ready: true,
        fingerprint: snap.fingerprint,
        mirrorDataUrl: snap.isProtected || currentState.isProtected ? null : mirrorDataUrl,
        naturalWidth: result.naturalWidth,
        naturalHeight: result.naturalHeight,
        error: null,
      });
    } else if (!result.ok) {
      client.reportRenderStatus({
        ready: Boolean(result.svgEl),
        fingerprint: snap.fingerprint,
        error: result.error ?? { message: 'Mermaid render failed' },
      });
    } else {
      client.reportRenderStatus({
        ready: true,
        fingerprint: snap.fingerprint,
        mirrorDataUrl: null,
        error: null,
      });
    }
  };

  const handleExport = async (kind: 'svg' | 'png', rawName?: string) => {
    const svg = renderer.getActiveSvg();
    if (!svg) {
      client.toast('当前没有可导出的图表');
      return;
    }
    const base = (rawName || 'mermaid-diagram').replace(/\.(?:svg|png)$/i, '');
    const palette = resolveMermaidPalette(currentTheme);
    try {
      if (kind === 'svg') {
        const buffer = exportSvgArrayBuffer(svg, palette.bg);
        await client.exportFile({
          buffer,
          mimeType: 'image/svg+xml',
          fileName: `${base}.svg`,
          optimizeLossless: false,
        });
      } else {
        const buffer = await exportPngArrayBuffer(svg, palette.bg, 2);
        await client.exportFile({
          buffer,
          mimeType: 'image/png',
          fileName: `${base}@2x.png`,
          optimizeLossless: true,
        });
      }
    } catch {
      client.toast('图表导出失败，请重试');
    }
  };

  client.onEvent((ev) => {
    if (ev.type === 'theme:changed') {
      sawPreInitTheme = true;
      currentTheme = ev.theme;
      void renderAndReport(false);
    } else if (ev.type === 'viewMode:changed') {
      viewport.setViewMode(ev.viewMode);
    } else if (ev.type === 'state:remoteUpdated') {
      sawPreInitState = true;
      const next = readState(ev.payload.state as Record<string, unknown> | undefined);
      const sizeChanged = next.code !== currentState.code || next.look !== currentState.look;
      currentState = { ...next, isProtected: next.isProtected || currentState.isProtected };
      void renderAndReport(sizeChanged);
    } else if (ev.type === 'command:action') {
      const action = ev.action;
      if (action === 'update') {
        sawPreInitState = true;
        const next = readState(ev.payload);
        const sizeChanged = next.code !== currentState.code || next.look !== currentState.look;
        currentState = { ...next, isProtected: ev.payload?.isProtected === true || currentState.isProtected };
        void renderAndReport(sizeChanged);
      } else if (action === 'set-look') {
        sawPreInitState = true;
        const nextLook: MermaidLook = ev.payload?.look === 'classic' ? 'classic' : 'handDrawn';
        if (nextLook !== currentState.look) {
          currentState = { ...currentState, look: nextLook };
          void renderAndReport(false);
        }
      } else if (action === 'export-svg') {
        void handleExport('svg', typeof ev.payload?.fileName === 'string' ? ev.payload.fileName : undefined);
      } else if (action === 'export-png') {
        void handleExport('png', typeof ev.payload?.fileName === 'string' ? ev.payload.fileName : undefined);
      } else if (action === 'fit') {
        viewport.fit(true);
      } else if (action === 'zoom-in') {
        viewport.zoomBy(1.2);
      } else if (action === 'zoom-out') {
        viewport.zoomBy(0.84);
      } else if (action === 'zoom-reset') {
        viewport.resetOneToOne();
      }
    }
  });

  let init;
  try {
    init = await client.initPromise;
  } catch {
    client.dispose();
    return;
  }
  if (!sawPreInitTheme) currentTheme = init.theme ?? DEFAULT_THEME;
  const st = readState(init.payload?.state as Record<string, unknown> | undefined);
  if (!sawPreInitState) {
    currentState = { ...st, isProtected: Boolean(init.isProtected) || st.isProtected };
  } else if (init.isProtected) {
    currentState = { ...currentState, isProtected: true };
  }
  viewport.setViewMode(init.viewMode);
  await renderAndReport(true);
}

void bootstrap();
