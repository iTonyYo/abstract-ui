/**
 * Interactive Mermaid diagram element (`qipao.mermaid`) backed by Tier-2 isolated sandbox
 * (`@qipao/element-mermaid`), Rust WASM / TS fallback compute kernel (`MermaidCoreEngine`),
 * and unified three-state `ElementSurfaceFrame` (`note` / `editor` / `fullscreen`).
 *
 * Zero-flicker & zero-reload guarantees:
 * - UI prefs (`paneMode`, `splitOrder`, `splitRatio`, `look`, `noteHeight`) hydrate synchronously.
 * - `preview <-> split` and `code-left <-> preview-left` switch via pure CSS `flex-direction`
 *   with ZERO iframe reload and 100% preserved pan/zoom viewport.
 * - Protected docs (`isProtected === true`) never read/write mirror, prefs, or highlight caches.
 * - IME composition defers CRDT/Markdown emission and syntax error pills until composition commits.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ensureMermaidCoreEngine,
  getMermaidCoreEngine,
  MERMAID_TOK_COMMENT,
  MERMAID_TOK_DIRECTIVE,
  MERMAID_TOK_KEYWORD,
  MERMAID_TOK_NUMBER,
  MERMAID_TOK_OPERATOR,
  MERMAID_TOK_STRING,
  MERMAID_TOK_TYPE,
  setMermaidCoreWasmDisabled,
  type ElementBlockPayload,
  type ElementCommandAction,
  type ElementRenderStatus,
  type ElementViewMode,
  type MermaidCoreEngine,
} from '@qipao/element-sdk';
import {
  parseMermaidFence,
  serializeMermaidFence,
} from './elements/element-media-utils.ts';
import {
  captureThemeTokenSnapshot,
  useElementHost,
} from './elements/element-host-context.tsx';
import { ElementSurfaceFrame } from './elements/ElementSurfaceFrame.tsx';
import { isSurfaceOverlayOccluded } from './elements/useElementSurfacePortal.ts';
import { mergeThreeWayText } from './editor/model/doc-blocks.ts';
import {
  clampMermaidHeight,
  clampSplitRatio,
  readMermaidMirrorSync,
  readMermaidUiPrefs,
  registerMermaidHighlightClearer,
  writeMermaidMirror,
  writeMermaidUiPrefs,
  type MermaidLook,
  type MermaidUiPrefs,
} from './elements/mermaid-cache.ts';
import './elements/mermaid.css';

const PENDING_ECHO_TTL_MS = 2500;

export interface MermaidBlockProps {
  raw: string;
  blockIndex: number;
  blockKey: string;
  readOnly: boolean;
  colorScheme?: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
  tagCount?: number;
  onTag?: (anchorEl: HTMLElement) => void;
  onChange: (nextRaw: string, undoKind?: 'typing' | 'boundary', coalesceKey?: string) => void;
  onDelete?: () => void;
}

const TOK_CLASS_BY_KIND: Record<number, string | undefined> = {
  [MERMAID_TOK_KEYWORD]: 'qe-mermaid-tok-kw',
  [MERMAID_TOK_STRING]: 'qe-mermaid-tok-str',
  [MERMAID_TOK_COMMENT]: 'qe-mermaid-tok-cmt',
  [MERMAID_TOK_NUMBER]: 'qe-mermaid-tok-num',
  [MERMAID_TOK_TYPE]: 'qe-mermaid-tok-type',
  [MERMAID_TOK_OPERATOR]: 'qe-mermaid-tok-op',
  [MERMAID_TOK_DIRECTIVE]: 'qe-mermaid-tok-dir',
};

const SHARED_LINE_HIGHLIGHT_CACHE = new Map<string, React.ReactNode>();
const MAX_HIGHLIGHT_CACHE_ENTRIES = 512;
registerMermaidHighlightClearer(() => {
  SHARED_LINE_HIGHLIGHT_CACHE.clear();
});

function renderHighlightedLine(line: string, engine: MermaidCoreEngine): React.ReactNode {
  if (!line) return '\n';
  const triples = engine.tokenize(line);
  if (triples.length === 0) return `${line}\n`;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < triples.length; i += 3) {
    const start = triples[i]!;
    const len = triples[i + 1]!;
    const kind = triples[i + 2]!;
    if (start > cursor) {
      parts.push(line.slice(cursor, start));
    }
    const seg = line.slice(start, start + len);
    const cls = TOK_CLASS_BY_KIND[kind];
    if (cls) {
      parts.push(
        <span key={start} className={cls}>
          {seg}
        </span>,
      );
    } else {
      parts.push(seg);
    }
    cursor = start + len;
  }
  if (cursor < line.length) parts.push(line.slice(cursor));
  parts.push('\n');
  return parts;
}

function getCachedHighlightedLine(
  line: string,
  backend: string,
  engine: MermaidCoreEngine,
  isProtected: boolean,
): React.ReactNode {
  if (isProtected || line.length > 1000) {
    return renderHighlightedLine(line, engine);
  }
  // Exact key prevents 32-bit hash collisions from rendering wrong code lines.
  const key = `${backend}\0${line}`;
  const hit = SHARED_LINE_HIGHLIGHT_CACHE.get(key);
  if (hit !== undefined) {
    SHARED_LINE_HIGHLIGHT_CACHE.delete(key);
    SHARED_LINE_HIGHLIGHT_CACHE.set(key, hit);
    return hit;
  }
  const node = renderHighlightedLine(line, engine);
  SHARED_LINE_HIGHLIGHT_CACHE.set(key, node);
  while (SHARED_LINE_HIGHLIGHT_CACHE.size > MAX_HIGHLIGHT_CACHE_ENTRIES) {
    const oldest = SHARED_LINE_HIGHLIGHT_CACHE.keys().next().value;
    if (oldest === undefined) break;
    SHARED_LINE_HIGHLIGHT_CACHE.delete(oldest);
  }
  return node;
}

function jumpTextareaToLine(ta: HTMLTextAreaElement, line1Based: number): void {
  const lines = ta.value.split('\n');
  const clampedLine = Math.max(1, Math.min(lines.length, line1Based));
  let offset = 0;
  for (let i = 0; i < clampedLine - 1; i += 1) {
    offset += lines[i]!.length + 1;
  }
  const endOffset = offset + (lines[clampedLine - 1]?.length ?? 0);
  ta.focus();
  ta.setSelectionRange(offset, endOffset);
}

export function MermaidBlock({
  raw,
  blockIndex,
  blockKey,
  readOnly,
  colorScheme,
  themePalette,
  editorStyle,
  tagCount = 0,
  onTag,
  onChange,
  onDelete,
}: MermaidBlockProps) {
  const host = useElementHost();
  const isProtected = Boolean(host?.isProtected);
  const isGuest = Boolean(host?.isGuest);
  const skipDiskCache = isProtected || isGuest;
  const parsedFence = useMemo(() => parseMermaidFence(raw), [raw]);
  const externalBody = (parsedFence?.body ?? '').replace(/\r\n?/g, '\n');

  const [prefs, setPrefs] = useState<MermaidUiPrefs>(() =>
    readMermaidUiPrefs(blockKey, skipDiskCache),
  );
  const [prevBlockKey, setPrevBlockKey] = useState(blockKey);

  const [draftBody, setDraftBody] = useState(externalBody);
  const [prevExternalBody, setPrevExternalBody] = useState(externalBody);
  const [changeSource, setChangeSource] = useState<'init' | 'local' | 'remote'>('init');
  const [pendingEchoes, setPendingEchoes] = useState<Array<{ body: string; ts: number }>>([]);
  const [composing, setComposing] = useState(false);
  if (blockKey === prevBlockKey && externalBody !== prevExternalBody && !composing) {
    setPrevExternalBody(externalBody);
    const echoIdx = pendingEchoes.findIndex((item) => item.body === externalBody);
    if (echoIdx >= 0) {
      // Discard older delayed local echoes without reverting newer draftBody or breaking debounce.
      setPendingEchoes(pendingEchoes.slice(echoIdx + 1));
    } else {
      setDraftBody(externalBody);
      setChangeSource('remote');
      if (pendingEchoes.length > 0) setPendingEchoes([]);
    }
  }

  useEffect(() => {
    if (pendingEchoes.length === 0) return;
    const now = Date.now();
    const earliest = pendingEchoes.reduce((min, item) => (item.ts < min ? item.ts : min), pendingEchoes[0]!.ts);
    const delay = Math.max(0, PENDING_ECHO_TTL_MS - (now - earliest));
    const timer = window.setTimeout(() => {
      const cutoff = Date.now() - PENDING_ECHO_TTL_MS;
      setPendingEchoes((prev) => {
        const next = prev.filter((item) => item.ts > cutoff);
        return next.length === prev.length ? prev : next;
      });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [pendingEchoes]);

  const [engineBackend, setEngineBackend] = useState<'ts' | 'wasm'>(() => {
    if (
      typeof window !== 'undefined' &&
      (window as unknown as { __QIPAO_DISABLE_MERMAID_WASM__?: boolean })
        .__QIPAO_DISABLE_MERMAID_WASM__
    ) {
      setMermaidCoreWasmDisabled(true);
      return 'ts';
    }
    return getMermaidCoreEngine().backend;
  });
  const engine = getMermaidCoreEngine();
  const fpInfo = useMemo(() => {
    void engineBackend;
    return engine.fingerprint(draftBody);
  }, [draftBody, engine, engineBackend]);
  const preDiagnostics = useMemo(() => {
    void engineBackend;
    return engine.prevalidate(draftBody);
  }, [draftBody, engine, engineBackend]);

  const [ready, setReady] = useState(false);
  const [renderError, setRenderError] = useState<{ message: string; line?: number; col?: number } | null>(null);
  const [userResizedHeight, setUserResizedHeight] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportPos, setExportPos] = useState<{ top: number; left: number } | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [domThemeSig, setDomThemeSig] = useState<string>(() => {
    if (typeof document === 'undefined') return '';
    const d = document.documentElement.dataset;
    return `${d.theme ?? ''}|${d.palette ?? ''}|${d.style ?? ''}`;
  });
  const [commandAction, setCommandAction] = useState<ElementCommandAction | null>(null);
  const [mirrorUrl, setMirrorUrl] = useState<string | null>(() =>
    readMermaidMirrorSync(blockKey, fpInfo.fp, skipDiskCache),
  );
  const isEmpty = draftBody.trim().length === 0;
  const [syncedState, setSyncedState] = useState<{
    blockKey: string;
    code: string;
    look: MermaidLook;
    seed: number;
    fp: string;
    isProtected: boolean;
  }>(() => ({
    blockKey,
    code: draftBody,
    look: prefs.look,
    seed: fpInfo.seed,
    fp: fpInfo.fp,
    isProtected,
  }));
  const [mountedSandboxOnce, setMountedSandboxOnce] = useState(
    () => !isEmpty && prefs.paneMode !== 'code',
  );
  if (blockKey !== prevBlockKey) {
    setPrevBlockKey(blockKey);
    const nextPrefs = readMermaidUiPrefs(blockKey, skipDiskCache);
    setPrefs(nextPrefs);
    setDraftBody(externalBody);
    setPrevExternalBody(externalBody);
    setChangeSource('init');
    setPendingEchoes([]);
    setComposing(false);
    setSplitting(false);
    setExportOpen(false);
    setExportPos(null);
    setCommandAction(null);
    const nextFpInfo = engine.fingerprint(externalBody);
    setSyncedState({
      blockKey,
      code: externalBody,
      look: nextPrefs.look,
      seed: nextFpInfo.seed,
      fp: nextFpInfo.fp,
      isProtected,
    });
    setMirrorUrl(readMermaidMirrorSync(blockKey, nextFpInfo.fp, skipDiskCache));
    setReady(false);
    setRenderError(null);
    setUserResizedHeight(false);
    setMountedSandboxOnce(externalBody.trim().length > 0 && nextPrefs.paneMode !== 'code');
  }
  if (isProtected && !syncedState.isProtected) {
    setSyncedState((s) => (s.isProtected ? s : { ...s, isProtected: true }));
  }
  if ((isEmpty || skipDiskCache) && mirrorUrl !== null) {
    setMirrorUrl(null);
  }
  if (!isEmpty && prefs.paneMode !== 'code' && !mountedSandboxOnce) {
    setMountedSandboxOnce(true);
  }

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const exportWrapRef = useRef<HTMLDivElement | null>(null);
  const exportBtnRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const cmdNonceRef = useRef(0);
  const latestUpdateTimerRef = useRef<number | null>(null);
  const cleanupSplitDragRef = useRef<(() => void) | null>(null);
  const composingRef = useRef(false);
  const composeStartBodyRef = useRef('');
  const composeExternalAtStartRef = useRef(externalBody);
  const hostViewMode: ElementViewMode = host?.elementViewModes?.[blockKey] ?? 'note';
  const viewSyncKey = `${blockKey}:${hostViewMode}`;
  const [viewMode, setViewMode] = useState<ElementViewMode>(hostViewMode);
  const [prevViewSyncKey, setPrevViewSyncKey] = useState(viewSyncKey);
  if (viewSyncKey !== prevViewSyncKey) {
    setPrevViewSyncKey(viewSyncKey);
    setViewMode(hostViewMode);
  }

  useEffect(() => {
    cleanupSplitDragRef.current?.();
    cleanupSplitDragRef.current = null;
    composingRef.current = false;
    composeStartBodyRef.current = '';
    composeExternalAtStartRef.current = '';
    if (latestUpdateTimerRef.current !== null) {
      window.clearTimeout(latestUpdateTimerRef.current);
      latestUpdateTimerRef.current = null;
    }
  }, [blockKey]);

  useEffect(() => {
    return () => {
      cleanupSplitDragRef.current?.();
      cleanupSplitDragRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      (window as unknown as { __QIPAO_DISABLE_MERMAID_WASM__?: boolean })
        .__QIPAO_DISABLE_MERMAID_WASM__
    ) {
      return;
    }
    let alive = true;
    void ensureMermaidCoreEngine().then((eng) => {
      if (alive) {
        setEngineBackend((prev) => (prev === eng.backend ? prev : eng.backend));
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
    const d = document.documentElement;
    const mo = new MutationObserver(() => {
      const sig = `${d.dataset.theme ?? ''}|${d.dataset.palette ?? ''}|${d.dataset.style ?? ''}`;
      setDomThemeSig((prev) => (prev === sig ? prev : sig));
    });
    mo.observe(d, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'data-style'] });
    return () => mo.disconnect();
  }, []);

  const computeExportPos = useCallback(() => {
    const btn = exportBtnRef.current;
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    const vv = window.visualViewport;
    const vw = vv ? vv.width : window.innerWidth;
    const vh = vv ? vv.height : window.innerHeight;
    const vTop = vv ? vv.offsetTop : 0;
    const vLeft = vv ? vv.offsetLeft : 0;
    const menuW = 148;
    const menuH = 112;
    const top =
      r.bottom + 6 + menuH > vTop + vh && r.top - vTop > menuH + 8
        ? Math.max(vTop + 8, r.top - menuH - 6)
        : Math.max(vTop + 8, Math.min(vTop + vh - menuH - 8, r.bottom + 6));
    const left = Math.max(vLeft + 8, Math.min(vLeft + vw - menuW - 8, r.right - menuW));
    return { top, left };
  }, []);

  useEffect(() => {
    if (!exportOpen) return;
    const getItems = () =>
      Array.from(exportMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    getItems()[0]?.focus({ preventScroll: true });
    const onDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (exportWrapRef.current?.contains(target) || exportMenuRef.current?.contains(target)) {
        return;
      }
      setExportOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (isSurfaceOverlayOccluded(exportMenuRef.current, 10120, { ignoreTransientMenus: true })) {
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setExportOpen(false);
        exportBtnRef.current?.focus();
        return;
      }
      if (ev.key === 'Tab') {
        setExportOpen(false);
        exportBtnRef.current?.focus();
        return;
      }
      const items = getItems();
      if (items.length === 0) return;
      const curIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        ev.stopPropagation();
        items[(curIdx + 1) % items.length]?.focus({ preventScroll: true });
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        ev.stopPropagation();
        items[curIdx <= 0 ? items.length - 1 : curIdx - 1]?.focus({ preventScroll: true });
      } else if (ev.key === 'Home') {
        ev.preventDefault();
        ev.stopPropagation();
        items[0]?.focus({ preventScroll: true });
      } else if (ev.key === 'End') {
        ev.preventDefault();
        ev.stopPropagation();
        items[items.length - 1]?.focus({ preventScroll: true });
      }
    };
    const onReposition = () => {
      const btn = exportBtnRef.current;
      if (!btn) {
        setExportOpen(false);
        return;
      }
      const br = btn.getBoundingClientRect();
      if (br.bottom < -4 || br.top > window.innerHeight + 4) {
        setExportOpen(false);
        return;
      }
      const next = computeExportPos();
      if (next) setExportPos(next);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onReposition, true);
    window.addEventListener('resize', onReposition);
    window.visualViewport?.addEventListener('resize', onReposition);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition);
      window.visualViewport?.removeEventListener('resize', onReposition);
    };
  }, [exportOpen, computeExportPos]);

  const updatePrefs = useCallback(
    (patch: Partial<MermaidUiPrefs>) => {
      setPrefs((prev) => {
        const next: MermaidUiPrefs = {
          paneMode: patch.paneMode ?? prev.paneMode,
          splitOrder: patch.splitOrder ?? prev.splitOrder,
          splitRatio: patch.splitRatio !== undefined ? clampSplitRatio(patch.splitRatio) : prev.splitRatio,
          look: patch.look ?? prev.look,
          noteHeight: patch.noteHeight !== undefined ? clampMermaidHeight(patch.noteHeight) : prev.noteHeight,
        };
        writeMermaidUiPrefs(blockKey, next, skipDiskCache);
        return next;
      });
    },
    [blockKey, skipDiskCache],
  );

  const firstDiagnostic = useMemo(() => {
    if (composing) return null;
    if (preDiagnostics.length > 0) {
      const d = preDiagnostics[0]!;
      return { message: d.message, line: d.line, col: d.col };
    }
    return renderError;
  }, [composing, preDiagnostics, renderError]);

  const sendCommand = useCallback((action: string, payload?: Record<string, unknown>) => {
    cmdNonceRef.current += 1;
    setCommandAction({ action, payload, nonce: cmdNonceRef.current });
  }, []);

  useEffect(() => {
    if (composing) return;
    if (
      syncedState.blockKey === blockKey &&
      syncedState.code === draftBody &&
      syncedState.look === prefs.look &&
      syncedState.fp === fpInfo.fp &&
      syncedState.isProtected === isProtected
    ) {
      return;
    }
    const immediate =
      syncedState.blockKey !== blockKey ||
      syncedState.look !== prefs.look ||
      syncedState.isProtected !== isProtected ||
      changeSource === 'remote';
    const applySync = () => {
      setSyncedState({
        blockKey,
        code: draftBody,
        look: prefs.look,
        seed: fpInfo.seed,
        fp: fpInfo.fp,
        isProtected,
      });
    };
    if (immediate) {
      applySync();
      return;
    }
    if (latestUpdateTimerRef.current !== null) {
      window.clearTimeout(latestUpdateTimerRef.current);
    }
    latestUpdateTimerRef.current = window.setTimeout(() => {
      latestUpdateTimerRef.current = null;
      applySync();
    }, 120);
    return () => {
      if (latestUpdateTimerRef.current !== null) {
        window.clearTimeout(latestUpdateTimerRef.current);
        latestUpdateTimerRef.current = null;
      }
    };
  }, [
    blockKey,
    changeSource,
    composing,
    draftBody,
    fpInfo.fp,
    fpInfo.seed,
    isProtected,
    prefs.look,
    syncedState.blockKey,
    syncedState.code,
    syncedState.fp,
    syncedState.isProtected,
    syncedState.look,
  ]);

  // Live payload is debounced on typing and excludes UI-only `noteHeight` so
  // `SandboxElementHost`'s `state:remoteUpdated` never defeats debounce or double-renders.
  const livePayload = useMemo<ElementBlockPayload>(
    () => ({
      v: 1,
      state: {
        code: syncedState.code,
        look: syncedState.look,
        seed: syncedState.seed,
        fingerprint: syncedState.fp,
        isProtected: syncedState.isProtected,
      },
    }),
    [syncedState.code, syncedState.fp, syncedState.isProtected, syncedState.look, syncedState.seed],
  );

  const commitBody = (nextBody: string) => {
    if (readOnly) return;
    const normalized = nextBody.replace(/\r\n?/g, '\n');
    const now = Date.now();
    setPendingEchoes((prev) => [
      ...prev.filter((item) => now - item.ts < PENDING_ECHO_TTL_MS).slice(-15),
      { body: normalized, ts: now },
    ]);
    setChangeSource('local');
    const nextRaw = serializeMermaidFence(normalized, parsedFence ?? undefined);
    onChange(nextRaw, 'typing', `mermaid:${blockKey}`);
  };

  const handleCodeChange = (nextBody: string) => {
    setDraftBody(nextBody);
    if (composingRef.current) {
      return;
    }
    setChangeSource('local');
    commitBody(nextBody);
  };

  const handleRenderStatus = useCallback(
    (status: ElementRenderStatus) => {
      if (status.fingerprint && status.fingerprint !== fpInfo.fp) {
        return;
      }
      if (status.error) {
        setRenderError(status.error);
      } else {
        setRenderError(null);
      }
      if (!skipDiskCache && status.mirrorDataUrl) {
        setMirrorUrl(status.mirrorDataUrl);
        writeMermaidMirror(blockKey, status.fingerprint ?? fpInfo.fp, status.mirrorDataUrl, false);
      }
      if (status.ready) {
        setReady(true);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('qipao:visual-ready'));
        }
      }
    },
    [blockKey, fpInfo.fp, skipDiskCache],
  );

  const handleViewMode = useCallback(
    (next: ElementViewMode) => {
      setViewMode(next);
      if (!isProtected) host?.onElementViewModeChange?.(blockKey, next);
    },
    [blockKey, host, isProtected],
  );

  const handleToggleLook = () => {
    const nextLook: MermaidLook = prefs.look === 'handDrawn' ? 'classic' : 'handDrawn';
    updatePrefs({ look: nextLook });
  };

  const startSplitDrag = (ev: React.PointerEvent<HTMLDivElement>) => {
    const box = bodyRef.current;
    if (!box || prefs.paneMode !== 'split' || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    cleanupSplitDragRef.current?.();
    const pointerId = ev.pointerId;
    const handle = ev.currentTarget;
    const startRatio = prefs.splitRatio;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events
    }
    setSplitting(true);
    const rect = box.getBoundingClientRect();
    const isRtl =
      typeof window !== 'undefined' && window.getComputedStyle(box).direction === 'rtl';
    const codeOnRight = (prefs.splitOrder === 'preview-left') !== isRtl;
    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId || rect.width <= 0) return;
      const rel = codeOnRight
        ? (rect.right - moveEv.clientX) / rect.width
        : (moveEv.clientX - rect.left) / rect.width;
      updatePrefs({ splitRatio: rel });
    };
    const cleanup = () => {
      setSplitting(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      } catch {
        // ignore synthetic events
      }
      if (cleanupSplitDragRef.current === cleanup) cleanupSplitDragRef.current = null;
    };
    const onUp = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      cleanup();
    };
    const onCancel = (cancelEv: PointerEvent) => {
      if (cancelEv.pointerId !== pointerId) return;
      cleanup();
      updatePrefs({ splitRatio: startRatio });
    };
    cleanupSplitDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const lines = useMemo(() => draftBody.split('\n'), [draftBody]);
  const highlightedLines = useMemo(
    () =>
      lines.map((line, i) => (
        <span key={i}>{getCachedHighlightedLine(line, engineBackend, engine, skipDiskCache)}</span>
      )),
    [engine, engineBackend, skipDiskCache, lines],
  );

  const theme = useMemo(() => {
    const [domSchemeRaw, domPalette, domStyleRaw] = domThemeSig.split('|');
    const domScheme = domSchemeRaw === 'light' ? 'light' : domSchemeRaw === 'dark' ? 'dark' : undefined;
    const domStyle = domStyleRaw === 'sketch' ? 'sketch' : domStyleRaw === 'default' ? 'default' : undefined;
    return captureThemeTokenSnapshot({
      colorScheme: domScheme ?? colorScheme,
      themePalette: domPalette || themePalette,
      editorStyle: domStyle ?? editorStyle,
    });
  }, [colorScheme, domThemeSig, editorStyle, themePalette]);

  const handlePreferredHeight = useCallback(
    (nextH: number) => {
      if (!userResizedHeight && nextH > 260 && nextH <= 720) {
        updatePrefs({ noteHeight: nextH });
      }
    },
    [updatePrefs, userResizedHeight],
  );

  const shouldMountSandbox = !isEmpty && (prefs.paneMode !== 'code' || mountedSandboxOnce);

  const sandboxNode = useMemo(() => {
    if (!shouldMountSandbox || !host?.renderSandboxElement) return null;
    return host.renderSandboxElement({
      elementId: 'qipao.mermaid',
      slug: 'mermaid',
      blockIndex,
      blockKey,
      payload: livePayload,
      allowedAssetRefs: [],
      readOnly: true,
      isGuest: Boolean(host.isGuest),
      isProtected,
      viewMode,
      theme,
      sandboxOrigin: host.sandboxOrigin,
      mirrorPosterSrc: isProtected ? null : mirrorUrl,
      commandAction,
      onRenderStatus: handleRenderStatus,
      onPreferredHeight: handlePreferredHeight,
      onCommitPayload: () => {},
      onRequestViewMode: handleViewMode,
      onRequestDelete: !readOnly ? onDelete : undefined,
      onToast: host.onToast,
    }) as React.ReactNode;
  }, [
    blockIndex,
    blockKey,
    commandAction,
    handlePreferredHeight,
    handleRenderStatus,
    handleViewMode,
    host,
    isProtected,
    livePayload,
    mirrorUrl,
    onDelete,
    readOnly,
    shouldMountSandbox,
    theme,
    viewMode,
  ]);

  const extraChrome = (
    <>
      <div className="qe-mermaid-seg" role="group" aria-label="视图切换">
        {(['code', 'split', 'preview'] as const).map((m) => (
          <button
            key={m}
            type="button"
            className={`qe-el-chrome-btn${prefs.paneMode === m ? ' is-active' : ''}`}
            aria-pressed={prefs.paneMode === m}
            data-mermaid-pane-btn={m}
            onClick={(ev) => {
              ev.stopPropagation();
              updatePrefs({ paneMode: m });
            }}
          >
            {m === 'code' ? '声明' : m === 'split' ? '分栏' : '预览'}
          </button>
        ))}
      </div>
      {prefs.paneMode === 'split' && (
        <button
          type="button"
          className="qe-el-chrome-btn"
          aria-label="左右互换"
          title="左右互换声明与预览位置"
          data-mermaid-swap=""
          onClick={(ev) => {
            ev.stopPropagation();
            updatePrefs({
              splitOrder: prefs.splitOrder === 'code-left' ? 'preview-left' : 'code-left',
            });
          }}
        >
          ⇄
        </button>
      )}
      <button
        type="button"
        className="qe-el-chrome-btn"
        aria-label={prefs.look === 'handDrawn' ? '手绘风格（点击切换为经典）' : '经典风格（点击切换为手绘）'}
        title={prefs.look === 'handDrawn' ? '当前：手绘风格' : '当前：经典风格'}
        data-mermaid-look-btn=""
        onClick={(ev) => {
          ev.stopPropagation();
          handleToggleLook();
        }}
      >
        {prefs.look === 'handDrawn' ? '手绘' : '经典'}
      </button>
      <div ref={exportWrapRef} className="qe-mermaid-export-wrap">
        <button
          ref={exportBtnRef}
          type="button"
          className="qe-el-chrome-btn"
          aria-haspopup="menu"
          aria-expanded={exportOpen}
          data-mermaid-export-btn=""
          onClick={(ev) => {
            ev.stopPropagation();
            if (exportOpen) {
              setExportOpen(false);
              return;
            }
            const nextPos = computeExportPos();
            if (!nextPos) return;
            setExportPos(nextPos);
            setExportOpen(true);
          }}
        >
          导出
        </button>
        {exportOpen &&
          exportPos &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={exportMenuRef}
              className="qe-root qe-mermaid-export-menu"
              data-color-scheme={colorScheme}
              data-qpw-escape-guard=""
              role="menu"
              style={{ top: `${exportPos.top}px`, left: `${exportPos.left}px` }}
            >
              <button
                type="button"
                className="qe-mermaid-export-item"
                role="menuitem"
                onClick={() => {
                  setExportOpen(false);
                  exportBtnRef.current?.focus();
                  if (navigator.clipboard?.writeText) {
                    void navigator.clipboard
                      .writeText(draftBody)
                      .then(() => host?.onToast?.('已复制 Mermaid 声明'))
                      .catch(() => host?.onToast?.('复制失败，请手动复制'));
                  } else {
                    host?.onToast?.('当前环境不支持剪贴板写入');
                  }
                }}
              >
                复制声明
              </button>
              <button
                type="button"
                className="qe-mermaid-export-item"
                role="menuitem"
                data-mermaid-export="svg"
                onClick={() => {
                  setExportOpen(false);
                  exportBtnRef.current?.focus();
                  sendCommand('export-svg', { fileName: `mermaid-${blockIndex + 1}` });
                }}
              >
                导出 .svg
              </button>
              <button
                type="button"
                className="qe-mermaid-export-item"
                role="menuitem"
                data-mermaid-export="png"
                onClick={() => {
                  setExportOpen(false);
                  exportBtnRef.current?.focus();
                  sendCommand('export-png', { fileName: `mermaid-${blockIndex + 1}` });
                }}
              >
                导出 @2x .png
              </button>
            </div>,
            document.body,
          )}
      </div>
    </>
  );

  const stageReady = ready || isEmpty || prefs.paneMode === 'code' || Boolean(firstDiagnostic);

  return (
    <ElementSurfaceFrame
      title="Mermaid 图表"
      height={prefs.noteHeight}
      minHeight={260}
      maxHeight={960}
      isProtected={isProtected}
      onHeightChange={
        !readOnly
          ? (nextH) => {
              setUserResizedHeight(true);
              updatePrefs({ noteHeight: nextH });
            }
          : undefined
      }
      viewMode={viewMode}
      onChangeViewMode={handleViewMode}
      colorScheme={colorScheme}
      readOnly={readOnly}
      tagCount={tagCount}
      onTag={onTag}
      onDelete={onDelete}
      extraChrome={extraChrome}
      className="qe-mermaid-frame"
    >
      <div
        className={`qe-mermaid-box${splitting ? ' is-splitting' : ''}`}
        data-mermaid-pane={prefs.paneMode}
        data-mermaid-order={prefs.splitOrder}
        data-mermaid-look={prefs.look}
        data-mermaid-engine={engineBackend}
      >
        <div ref={bodyRef} className="qe-mermaid-body">
          <div
            className="qe-mermaid-pane-code"
            dir="ltr"
            style={
              prefs.paneMode === 'split'
                ? { width: `${Math.round(prefs.splitRatio * 1000) / 10}%` }
                : undefined
            }
          >
            <div ref={gutterRef} className="qe-mermaid-gutter" aria-hidden="true">
              {lines.map((_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
            <div
              className="qe-mermaid-code-scroll"
              onScroll={(ev) => {
                if (gutterRef.current) {
                  gutterRef.current.scrollTop = ev.currentTarget.scrollTop;
                }
              }}
            >
              <div className="qe-mermaid-code-stack">
                <pre
                  className="qe-mermaid-highlight"
                  style={composing ? { opacity: 0 } : undefined}
                  aria-hidden="true"
                >
                  {highlightedLines}
                </pre>
                <textarea
                  key={blockKey}
                  ref={textareaRef}
                  data-db-local-input=""
                  data-mermaid-textarea=""
                  className="qe-mermaid-textarea"
                  style={composing ? { color: 'var(--qe-ink)' } : undefined}
                  readOnly={readOnly}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  value={draftBody}
                  aria-label="Mermaid 图表声明源码"
                  onCompositionStart={(ev) => {
                    composingRef.current = true;
                    composeStartBodyRef.current = ev.currentTarget.value;
                    composeExternalAtStartRef.current = externalBody;
                    setComposing(true);
                  }}
                  onCompositionEnd={(ev) => {
                    if (!composingRef.current) return;
                    const nextVal = ev.currentTarget.value.replace(/\r\n?/g, '\n');
                    const changed = nextVal !== composeStartBodyRef.current;
                    composingRef.current = false;
                    setComposing(false);
                    if (readOnly) {
                      setDraftBody(externalBody);
                      setPrevExternalBody(externalBody);
                      return;
                    }
                    const now = Date.now();
                    const freshEchoes = pendingEchoes.filter((item) => now - item.ts < PENDING_ECHO_TTL_MS);
                    if (!changed) {
                      if (
                        externalBody !== prevExternalBody &&
                        !freshEchoes.some((item) => item.body === externalBody)
                      ) {
                        setPrevExternalBody(externalBody);
                        setDraftBody(externalBody);
                        setChangeSource('remote');
                        setPendingEchoes([]);
                      }
                      return;
                    }
                    const startBody = composeStartBodyRef.current;
                    const finalBody =
                      externalBody !== composeExternalAtStartRef.current &&
                      !freshEchoes.some((item) => item.body === externalBody)
                        ? mergeThreeWayText(startBody, externalBody, nextVal)
                        : nextVal;
                    setPrevExternalBody(externalBody);
                    setDraftBody(finalBody);
                    commitBody(finalBody);
                  }}
                  onChange={(ev) => handleCodeChange(ev.currentTarget.value)}
                />
              </div>
            </div>
          </div>

          <div
            className="qe-mermaid-splitter"
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-valuemin={20}
            aria-valuemax={75}
            aria-valuenow={Math.round(prefs.splitRatio * 100)}
            aria-label="拖动调整分栏比例"
            onPointerDown={startSplitDrag}
            onKeyDown={(ev) => {
              if (
                ev.metaKey ||
                ev.ctrlKey ||
                ev.altKey ||
                ev.nativeEvent.isComposing ||
                ev.keyCode === 229
              ) {
                return;
              }
              if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
              ev.preventDefault();
              const step = ev.shiftKey ? 0.08 : 0.03;
              const delta = ev.key === 'ArrowRight' ? step : -step;
              const isRtl =
                typeof window !== 'undefined' && bodyRef.current
                  ? window.getComputedStyle(bodyRef.current).direction === 'rtl'
                  : false;
              const codeOnRight = (prefs.splitOrder === 'preview-left') !== isRtl;
              const signed = codeOnRight ? -delta : delta;
              updatePrefs({ splitRatio: prefs.splitRatio + signed });
            }}
            onDoubleClick={(ev) => {
              ev.stopPropagation();
              updatePrefs({ splitRatio: 0.38 });
            }}
          />

          <div
            className="qe-mermaid-stage"
            data-mermaid-ready={stageReady ? '1' : '0'}
          >
            {isEmpty ? (
              <div className="qe-mermaid-empty">
                <div>输入 Mermaid 声明即可生成流程图、时序图或架构图</div>
                {!readOnly && prefs.paneMode === 'preview' && (
                  <button
                    type="button"
                    className="qe-mermaid-empty-btn"
                    onClick={() => updatePrefs({ paneMode: 'split' })}
                  >
                    打开分栏编辑
                  </button>
                )}
              </div>
            ) : (
              <div key={blockKey} style={{ display: 'contents' }}>
                {sandboxNode}
              </div>
            )}

            {firstDiagnostic && (
              <button
                type="button"
                className="qe-mermaid-error-pill"
                data-mermaid-error=""
                title={firstDiagnostic.message}
                onClick={(ev) => {
                  ev.stopPropagation();
                  if (prefs.paneMode === 'preview') {
                    updatePrefs({ paneMode: 'split' });
                  }
                  const line = firstDiagnostic.line ?? 1;
                  window.requestAnimationFrame(() => {
                    if (textareaRef.current) jumpTextareaToLine(textareaRef.current, line);
                  });
                }}
              >
                <span>
                  {firstDiagnostic.line ? `第 ${firstDiagnostic.line} 行：` : ''}
                  {firstDiagnostic.message.slice(0, 72)}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </ElementSurfaceFrame>
  );
}
