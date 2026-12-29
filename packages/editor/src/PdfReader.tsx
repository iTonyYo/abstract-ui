import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './elements/pdf.css';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api.js';
import type { PdfAnnotationBg, PdfTextAnnotation } from '@qipao/markdown';
import {
  buildAnnotatedPdfFileName,
  exportAnnotatedPdfBlob,
  PDF_ANNOTATION_BG_STYLES,
  triggerPdfBlobDownload,
} from './pdf-export.ts';

export type PdfReaderViewMode = 'note' | 'editor' | 'fullscreen';

export interface PdfReaderProps {
  src: string;
  displayName: string;
  annotations: PdfTextAnnotation[];
  readOnly?: boolean;
  viewMode: PdfReaderViewMode;
  onChangeViewMode: (next: PdfReaderViewMode) => void;
  onCollapse?: () => void;
  onDownloadOriginal: () => void;
  onDelete?: () => void;
  onAnnotationsChange: (next: PdfTextAnnotation[]) => void;
}

const PDF_WORKER_SRC = '/pdf/pdf.worker.min.mjs';
const PDF_CMAP_URL = '/pdf/cmaps/';
const PDF_STANDARD_FONTS_URL = '/pdf/standard_fonts/';
const PDF_WASM_URL = '/pdf/wasm/';
const PDF_ICC_URL = '/pdf/iccs/';
const STICKER_BASE_WIDTH_PX = 700;
const MAX_CANVAS_SIDE = 4096;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.2;

const ANNOTATION_COLORS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#dc2626', label: '珊瑚红' },
  { hex: '#2563eb', label: '蓝色' },
  { hex: '#059669', label: '绿色' },
  { hex: '#d97706', label: '琥珀' },
  { hex: '#111827', label: '墨黑' },
  { hex: '#f8fafc', label: '纯白' },
];

const ANNOTATION_BG_OPTIONS: ReadonlyArray<PdfAnnotationBg> = ['paper', 'amber', 'dark', 'none'];

function makeNoteId(): string {
  return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z * 100) / 100));
}

function clampFontSize(size: number): number {
  return Math.max(10, Math.min(64, Math.round(size)));
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  targetWidth: number;
  defaultAspect: number;
  rotation: number;
  toolMode: 'browse' | 'text';
  annotations: PdfTextAnnotation[];
  showAnnotations: boolean;
  selectedId: string | null;
  editingId: string | null;
  readOnly: boolean;
  scrollRoot: HTMLDivElement | null;
  onMeasureAspect: (pageNumber: number, aspect: number) => void;
  onAddAnnotation: (pageNumber: number, xNorm: number, yNorm: number) => void;
  onSelectAnnotation: (id: string | null, startEdit?: boolean) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfTextAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
}

function PdfPageItem({
  pdfDoc,
  pageNumber,
  targetWidth,
  defaultAspect,
  rotation,
  toolMode,
  annotations,
  showAnnotations,
  selectedId,
  editingId,
  readOnly,
  scrollRoot,
  onMeasureAspect,
  onAddAnnotation,
  onSelectAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
}: PdfPageCanvasProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(pageNumber <= 2);
  const [aspectState, setAspectState] = useState<{ defaultAspect: number; rotation: number; value: number }>(() => ({
    defaultAspect,
    rotation,
    value: defaultAspect,
  }));
  const aspect =
    aspectState.defaultAspect === defaultAspect && aspectState.rotation === rotation
      ? aspectState.value
      : defaultAspect;
  const [renderError, setRenderError] = useState<string | null>(null);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    rectW: number;
    rectH: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setInView(true);
          else if (Math.abs(entry.boundingClientRect.top) > 2200) setInView(false);
        }
      },
      { root: scrollRoot, rootMargin: '640px 0px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [scrollRoot]);

  useEffect(() => {
    if (!inView || targetWidth < 40) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const baseRot = ((page.rotate ?? 0) + rotation) % 360;
        const baseVp = page.getViewport({ scale: 1, rotation: baseRot });
        const nextAspect = baseVp.width > 0 ? baseVp.height / baseVp.width : defaultAspect;
        setAspectState((prev) => {
          const cur = prev.defaultAspect === defaultAspect && prev.rotation === rotation ? prev.value : defaultAspect;
          return Math.abs(cur - nextAspect) > 0.005
            ? { defaultAspect, rotation, value: nextAspect }
            : prev;
        });
        onMeasureAspect(pageNumber, nextAspect);

        const canvas = canvasRef.current;
        if (!canvas) return;
        const cssScale = targetWidth / Math.max(1, baseVp.width);
        const rawDpr = Math.min(window.devicePixelRatio || 1, 2);
        const maxSideScale = MAX_CANVAS_SIDE / Math.max(1, baseVp.width * cssScale, baseVp.height * cssScale);
        const dpr = Math.max(0.5, Math.min(rawDpr, maxSideScale));
        const vp = page.getViewport({ scale: cssScale * dpr, rotation: baseRot });

        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        canvas.style.width = `${Math.round(targetWidth)}px`;
        canvas.style.height = `${Math.round(targetWidth * nextAspect)}px`;
        setRenderError(null);
        // PDF.js v6 contract: pass `canvas` without `canvasContext`.
        renderTask = page.render({ canvas, viewport: vp, background: '#ffffff' });
        await renderTask.promise;

        // Lightweight selectable text layer for digital PDFs (hidden during annotation placement).
        const layerEl = textLayerRef.current;
        if (!cancelled && layerEl) {
          layerEl.replaceChildren();
          const cssVp = page.getViewport({ scale: cssScale, rotation: baseRot });
          const textContent = await page.getTextContent();
          if (!cancelled && textContent.items.length > 0) {
            const pdfjs = await import('pdfjs-dist');
            if (!cancelled && typeof pdfjs.TextLayer === 'function') {
              const tl = new pdfjs.TextLayer({
                textContentSource: textContent,
                container: layerEl,
                viewport: cssVp,
              });
              await tl.render();
            }
          }
        }
      } catch (err) {
        if (!cancelled && err instanceof Error && err.name !== 'RenderingCancelledException') {
          setRenderError(err.message || '页面渲染失败');
        }
      }
    })();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore
      }
    };
  }, [defaultAspect, inView, onMeasureAspect, pageNumber, pdfDoc, rotation, targetWidth]);

  const pageHeight = Math.max(120, Math.round(targetWidth * aspect));
  const stickerScale = targetWidth / STICKER_BASE_WIDTH_PX;

  const handleSurfaceClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (ev.target !== ev.currentTarget && !(ev.target as HTMLElement).closest('.qe-pdf-canvas, .qe-pdf-text-layer')) {
      return;
    }
    if (toolMode === 'text' && !readOnly) {
      const rect = ev.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const xNorm = Math.max(0.01, Math.min(0.92, (ev.clientX - rect.left) / rect.width));
      const yNorm = Math.max(0.01, Math.min(0.94, (ev.clientY - rect.top) / rect.height));
      onAddAnnotation(pageNumber, xNorm, yNorm);
      return;
    }
    if (selectedId) onSelectAnnotation(null);
  };

  return (
    <div
      ref={wrapRef}
      className={`qe-pdf-page${toolMode === 'text' && !readOnly ? ' is-annotating' : ''}`}
      data-pdf-page={pageNumber}
      style={{ width: `${Math.round(targetWidth)}px`, height: `${pageHeight}px` }}
      onClick={handleSurfaceClick}
    >
      <canvas ref={canvasRef} className="qe-pdf-canvas" />
      {renderError && (
        <div className="qe-attachment-pdf-empty" role="alert" style={{ position: 'absolute', inset: 0 }}>
          第 {pageNumber} 页渲染失败：{renderError}
        </div>
      )}
      <div
        ref={textLayerRef}
        className={`qe-pdf-text-layer${toolMode === 'text' ? ' is-disabled' : ''}`}
        aria-hidden="true"
      />
      {showAnnotations &&
        annotations.map((ann) => {
          const isSelected = selectedId === ann.id;
          const isEditing = editingId === ann.id && !readOnly;
          const bgKind: PdfAnnotationBg = ann.bg ?? 'paper';
          const bgStyle = PDF_ANNOTATION_BG_STYLES[bgKind];
          const fontPx = Math.max(11, Math.round(ann.fontSize * stickerScale * 10) / 10);
          return (
            <div
              key={ann.id}
              className={`qe-pdf-sticker${isSelected ? ' is-selected' : ''}${isEditing ? ' is-editing' : ''}${bgKind === 'none' ? ' is-clear-bg' : ''}`}
              data-pdf-sticker={ann.id}
              style={{
                left: `${ann.x * 100}%`,
                top: `${ann.y * 100}%`,
                fontSize: `${fontPx}px`,
                color: ann.color,
                background: bgStyle.fill,
                borderColor: isSelected ? 'var(--qe-accent, #6aa8f8)' : bgStyle.border,
              }}
              onClick={(ev) => {
                ev.stopPropagation();
                if (!readOnly && !isEditing) onSelectAnnotation(ann.id, false);
              }}
              onDoubleClick={(ev) => {
                ev.stopPropagation();
                if (!readOnly) onSelectAnnotation(ann.id, true);
              }}
              onPointerDown={(ev) => {
                if (readOnly || isEditing || ev.button !== 0) return;
                ev.stopPropagation();
                const pageRect = wrapRef.current?.getBoundingClientRect();
                if (!pageRect || pageRect.width <= 0 || pageRect.height <= 0) return;
                onSelectAnnotation(ann.id, false);
                dragRef.current = {
                  id: ann.id,
                  startX: ev.clientX,
                  startY: ev.clientY,
                  origX: ann.x,
                  origY: ann.y,
                  rectW: pageRect.width,
                  rectH: pageRect.height,
                  moved: false,
                };
                const onMove = (me: PointerEvent) => {
                  const d = dragRef.current;
                  if (!d) return;
                  const dx = me.clientX - d.startX;
                  const dy = me.clientY - d.startY;
                  if (!d.moved && Math.hypot(dx, dy) < 2) return;
                  d.moved = true;
                  onUpdateAnnotation(d.id, {
                    x: Math.max(0, Math.min(0.96, d.origX + dx / d.rectW)),
                    y: Math.max(0, Math.min(0.96, d.origY + dy / d.rectH)),
                  });
                };
                const onUp = () => {
                  dragRef.current = null;
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onUp);
                  window.removeEventListener('pointercancel', onUp);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
                window.addEventListener('pointercancel', onUp);
              }}
            >
              {isEditing ? (
                <textarea
                  className="qe-pdf-sticker-input"
                  autoFocus
                  rows={Math.max(1, ann.text.split('\n').length)}
                  value={ann.text}
                  placeholder="输入标注…"
                  aria-label="编辑 PDF 标注"
                  style={{ color: ann.color, fontSize: `${fontPx}px` }}
                  onClick={(ev) => ev.stopPropagation()}
                  onKeyDown={(ev) => {
                    ev.stopPropagation();
                    if (ev.key === 'Escape') {
                      if (!ann.text.trim()) onDeleteAnnotation(ann.id);
                      onSelectAnnotation(null);
                    }
                  }}
                  onChange={(ev) => onUpdateAnnotation(ann.id, { text: ev.target.value.slice(0, 1000) })}
                  onBlur={() => {
                    if (!ann.text.trim()) onDeleteAnnotation(ann.id);
                  }}
                />
              ) : (
                <span className="qe-pdf-sticker-text">{ann.text || '点击输入标注'}</span>
              )}
            </div>
          );
        })}
    </div>
  );
}

/**
 * Self-hosted, whiteboard-style minimalist PDF reader built on `pdfjs-dist` + `pdf-lib`.
 * - Zero stacked browser PDF toolbar & zero Google Drive button.
 * - Floating frosted glass corner pills matching `WhiteboardBlock` (note / editor / fullscreen).
 * - Crisp, reading-scale-normalized CJK-ready text annotations stored in E2EE Markdown metadata,
 *   plus one-click "Export annotated PDF" baking stickers losslessly into a new downloaded file.
 */
export function PdfReader({
  src,
  displayName,
  annotations,
  readOnly = false,
  viewMode,
  onChangeViewMode,
  onCollapse,
  onDownloadOriginal,
  onDelete,
  onAnnotationsChange,
}: PdfReaderProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollRootEl, setScrollRootEl] = useState<HTMLDivElement | null>(null);
  const attachScrollRef = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    setScrollRootEl(el);
  }, []);
  const [pdfDocState, setPdfDocState] = useState<PDFDocumentProxy | null>(null);
  const [numPagesState, setNumPagesState] = useState(0);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [loadErrorState, setLoadErrorState] = useState<{ src: string; message: string } | null>(null);
  const pdfDoc = loadedSrc === src ? pdfDocState : null;
  const numPages = loadedSrc === src ? numPagesState : 0;
  const loadError = loadErrorState?.src === src ? loadErrorState.message : null;
  const loading = loadedSrc !== src && loadError === null;
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInputDraft, setPageInputDraft] = useState<string | null>(null);
  const pageInput = pageInputDraft ?? String(currentPage);
  const [zoom, setZoom] = useState(1);
  const [fitWidth, setFitWidth] = useState(true);
  const [rotation, setRotation] = useState(0);
  const [layoutMode, setLayoutMode] = useState<'single' | 'double'>('single');
  const [containerWidth, setContainerWidth] = useState(680);
  const [defaultAspect, setDefaultAspect] = useState(1.414);
  const [toolMode, setToolMode] = useState<'browse' | 'text'>('browse');
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [downloadMenuPos, setDownloadMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [exporting, setExporting] = useState(false);
  const downloadMenuRef = useRef<HTMLDivElement | null>(null);
  const downloadMenuPortalRef = useRef<HTMLDivElement | null>(null);
  const downloadBtnRef = useRef<HTMLButtonElement | null>(null);
  const [aspectMapState, setAspectMapState] = useState<{ src: string; map: Record<number, number> }>(() => ({
    src,
    map: {},
  }));
  const aspectMap = aspectMapState.src === src ? aspectMapState.map : {};
  const annotationsRef = useRef(annotations);
  useLayoutEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  useEffect(() => {
    if (toolMode !== 'text' && !editingId) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && toolMode === 'text') {
        ev.preventDefault();
        ev.stopPropagation();
        setToolMode('browse');
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editingId, toolMode]);

  useEffect(() => {
    if (!downloadMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (downloadMenuRef.current?.contains(target) || downloadMenuPortalRef.current?.contains(target)) {
        return;
      }
      setDownloadMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [downloadMenuOpen]);

  // Measure available scroll viewport width for fit-width mode (so huge scanned books open crisp & readable).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => {
      const w = el.clientWidth;
      if (w > 80) setContainerWidth(Math.max(220, w - 20));
    };
    sync();
    window.addEventListener('resize', sync);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    return () => {
      window.removeEventListener('resize', sync);
      ro?.disconnect();
    };
  }, [viewMode]);

  // Load PDF document via self-hosted pdfjs-dist worker (zero CDN, zero native plugin).
  useEffect(() => {
    let cancelled = false;
    let activeTask: { destroy: () => Promise<void> } | null = null;

    void (async () => {
      try {
        const [pdfjs, res] = await Promise.all([
          import('pdfjs-dist'),
          fetch(src),
        ]);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const pdfBytes = new Uint8Array(await res.arrayBuffer());
        if (cancelled) return;
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        pdfjs.GlobalWorkerOptions.workerSrc = `${origin}${PDF_WORKER_SRC}`;
        const task = pdfjs.getDocument({
          data: pdfBytes,
          cMapUrl: `${origin}${PDF_CMAP_URL}`,
          cMapPacked: true,
          standardFontDataUrl: `${origin}${PDF_STANDARD_FONTS_URL}`,
          wasmUrl: `${origin}${PDF_WASM_URL}`,
          iccUrl: `${origin}${PDF_ICC_URL}`,
        });
        activeTask = task;
        const doc = await task.promise;
        if (cancelled) {
          await task.destroy();
          return;
        }
        const firstPage = await doc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });
        if (!cancelled) {
          if (vp.width > 0) setDefaultAspect(vp.height / vp.width);
          setPdfDocState(doc);
          setNumPagesState(doc.numPages);
          setCurrentPage(1);
          setPageInputDraft(null);
          setAspectMapState({ src, map: {} });
          setLoadErrorState(null);
          setLoadedSrc(src);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadErrorState({ src, message: err instanceof Error ? err.message : 'PDF 加载失败' });
        }
      }
    })();

    return () => {
      cancelled = true;
      void activeTask?.destroy().catch(() => {});
    };
  }, [src]);

  // Adjust fallback aspect when rotated 90° / 270°.
  const effectiveDefaultAspect = useMemo(() => {
    const swapped = rotation % 180 !== 0;
    return swapped ? 1 / Math.max(0.2, defaultAspect) : defaultAspect;
  }, [defaultAspect, rotation]);

  const targetWidth = useMemo(() => {
    const base = fitWidth ? containerWidth : Math.min(Math.max(containerWidth, 680), 1400);
    if (layoutMode === 'double') {
      return Math.max(140, Math.round(((base - 1) / 2) * zoom));
    }
    return Math.max(200, Math.round(base * zoom));
  }, [containerWidth, fitWidth, layoutMode, zoom]);

  const spreads = useMemo(() => {
    const out: Array<[number, number | null]> = [];
    for (let i = 1; i <= numPages; i += 2) {
      out.push([i, i + 1 <= numPages ? i + 1 : null]);
    }
    return out;
  }, [numPages]);

  const pageStep = layoutMode === 'double' ? 2 : 1;
  const isAtLastView =
    numPages === 0 ||
    (layoutMode === 'double'
      ? currentPage >= (spreads[spreads.length - 1]?.[0] ?? 1)
      : currentPage >= numPages);

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, PdfTextAnnotation[]>();
    for (const ann of annotations) {
      const list = map.get(ann.page) ?? [];
      list.push(ann);
      map.set(ann.page, list);
    }
    return map;
  }, [annotations]);

  const selectedAnn = useMemo(
    () => (selectedId ? annotations.find((a) => a.id === selectedId) ?? null : null),
    [annotations, selectedId],
  );

  const handleMeasureAspect = useCallback((pageNum: number, nextAspect: number) => {
    setAspectMapState((prev) => {
      if (prev.src !== src) return { src, map: { [pageNum]: nextAspect } };
      const existing = prev.map[pageNum];
      if (existing !== undefined && Math.abs(existing - nextAspect) <= 0.005) return prev;
      return { src, map: { ...prev.map, [pageNum]: nextAspect } };
    });
  }, [src]);

  const jumpToPage = useCallback(
    (rawPage: number) => {
      const clamped = Math.max(1, Math.min(Math.max(1, numPages), Math.round(rawPage)));
      setCurrentPage(clamped);
      const target = scrollRef.current?.querySelector<HTMLElement>(`[data-pdf-page="${clamped}"]`);
      target?.scrollIntoView({ block: 'start' });
    },
    [numPages],
  );

  const handleScroll = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller || numPages <= 1) return;
    const midY = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.35;
    const pages = scroller.querySelectorAll<HTMLElement>('[data-pdf-page]');
    let best = currentPage;
    let bestDist = Infinity;
    for (const el of pages) {
      const r = el.getBoundingClientRect();
      const dist = midY >= r.top && midY <= r.bottom ? 0 : Math.min(Math.abs(midY - r.top), Math.abs(midY - r.bottom));
      if (dist < bestDist) {
        bestDist = dist;
        const p = Number(el.getAttribute('data-pdf-page'));
        if (Number.isInteger(p) && p >= 1) best = p;
      }
      if (dist === 0) break;
    }
    if (best !== currentPage) setCurrentPage(best);
  }, [currentPage, numPages]);

  const handleAddAnnotation = useCallback(
    (pageNumber: number, xNorm: number, yNorm: number) => {
      if (readOnly) return;
      const created: PdfTextAnnotation = {
        id: makeNoteId(),
        page: pageNumber,
        x: Math.round(xNorm * 10000) / 10000,
        y: Math.round(yNorm * 10000) / 10000,
        text: '',
        fontSize: 18,
        color: '#dc2626',
        bg: 'paper',
      };
      onAnnotationsChange([...annotationsRef.current, created]);
      setShowAnnotations(true);
      setSelectedId(created.id);
      setEditingId(created.id);
      setToolMode('browse');
    },
    [onAnnotationsChange, readOnly],
  );

  const handleUpdateAnnotation = useCallback(
    (id: string, patch: Partial<PdfTextAnnotation>) => {
      if (readOnly) return;
      onAnnotationsChange(
        annotationsRef.current.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      );
    },
    [onAnnotationsChange, readOnly],
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      if (readOnly) return;
      onAnnotationsChange(annotationsRef.current.filter((a) => a.id !== id));
      setSelectedId((cur) => (cur === id ? null : cur));
      setEditingId((cur) => (cur === id ? null : cur));
    },
    [onAnnotationsChange, readOnly],
  );

  const handleExportAnnotated = useCallback(async () => {
    setDownloadMenuOpen(false);
    if (annotations.length === 0) {
      onDownloadOriginal();
      return;
    }
    setExporting(true);
    try {
      const blob = await exportAnnotatedPdfBlob(src, annotations);
      triggerPdfBlobDownload(blob, buildAnnotatedPdfFileName(displayName));
    } finally {
      setExporting(false);
    }
  }, [annotations, displayName, onDownloadOriginal, src]);

  const handlePrint = useCallback(() => {
    if (typeof document === 'undefined') return;
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.src = src;
    document.body.appendChild(frame);
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } finally {
        window.setTimeout(() => frame.remove(), 120000);
      }
    };
  }, [src]);

  const pageNumbers = useMemo(
    () => Array.from({ length: numPages }, (_, i) => i + 1),
    [numPages],
  );

  return (
    <div
      className={`qe-pdf-reader${viewMode !== 'note' ? ' is-expanded' : ''}${toolMode === 'text' ? ' is-text-tool' : ''}`}
      data-pdf-reader=""
      data-pdf-src={src}
      data-pdf-view-mode={viewMode}
      onClick={(ev) => ev.stopPropagation()}
    >
      {/* Sleek floating top-left glass pill (whiteboard-style, zero stacked header bar, zero Drive button) */}
      <div className="qe-wb-toolbar qe-pdf-toolbar" role="toolbar" aria-label={`PDF 工具栏：${displayName}`}>
        {viewMode === 'note' && onCollapse && (
          <>
            <button
              type="button"
              className="qe-wb-btn"
              data-md-attachment-preview=""
              aria-expanded="true"
              aria-label="收起 PDF 预览"
              title={`收起 · ${displayName}`}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={onCollapse}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m18 15-6-6-6 6" />
              </svg>
            </button>
            <span className="qe-wb-sep" aria-hidden="true" />
          </>
        )}

        <span className="qe-pdf-title-chip" title={displayName}>{displayName}</span>
        <span className="qe-wb-sep" aria-hidden="true" />

        <button
          type="button"
          className="qe-wb-btn"
          aria-label="上一页"
          title={layoutMode === 'double' ? '上一组对开页' : '上一页'}
          disabled={currentPage <= 1}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => jumpToPage(currentPage - pageStep)}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <input
          type="text"
          inputMode="numeric"
          className="qe-pdf-page-input"
          value={pageInput}
          aria-label="当前页码"
          onChange={(ev) => setPageInputDraft(ev.target.value.replace(/[^\d]/g, ''))}
          onKeyDown={(ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter') {
              const n = Number(pageInput);
              setPageInputDraft(null);
              if (n >= 1) jumpToPage(n);
              ev.currentTarget.blur();
            }
          }}
          onBlur={() => {
            const n = Number(pageInput);
            setPageInputDraft(null);
            if (n >= 1) jumpToPage(n);
          }}
        />
        <span className="qe-pdf-page-total">/ {numPages || '–'}</span>
        <button
          type="button"
          className="qe-wb-btn"
          aria-label="下一页"
          title={layoutMode === 'double' ? '下一组对开页' : '下一页'}
          disabled={isAtLastView}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => jumpToPage(currentPage + pageStep)}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>

        <span className="qe-wb-sep" aria-hidden="true" />

        <button
          type="button"
          className="qe-wb-btn"
          aria-label="缩小"
          title="缩小"
          disabled={zoom <= MIN_ZOOM}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M5 12h14" />
          </svg>
        </button>
        <button
          type="button"
          className={`qe-pdf-zoom-chip${fitWidth ? ' is-active' : ''}`}
          aria-label={fitWidth ? '切换实际大小' : '适应窗口宽度'}
          title={fitWidth ? '当前适应宽度，点击重置 100%' : '适应宽度'}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => {
            setFitWidth((f) => !f);
            setZoom(1);
          }}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          className="qe-wb-btn"
          aria-label="放大"
          title="放大"
          disabled={zoom >= MAX_ZOOM}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button
          type="button"
          className="qe-wb-btn"
          aria-label="旋转 90°"
          title="旋转 90°"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => setRotation((r) => (r + 90) % 360)}
        >
          <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>
        <button
          type="button"
          className={`qe-wb-btn${layoutMode === 'double' ? ' is-active' : ''}`}
          data-pdf-layout={layoutMode}
          aria-label={layoutMode === 'double' ? '切换单页视图' : '切换双页对开视图'}
          aria-pressed={layoutMode === 'double'}
          title={layoutMode === 'double' ? '单页滚动视图' : '双页对开视图（自适应宽度，免横向滑动）'}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => setLayoutMode((m) => (m === 'double' ? 'single' : 'double'))}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="2.5" y="4.5" width="19" height="15" rx="2" />
            <path d="M12 4.5v15" />
          </svg>
        </button>

        <span className="qe-wb-sep" aria-hidden="true" />

        {!readOnly && (
          <button
            type="button"
            className={`qe-wb-btn${toolMode === 'text' ? ' is-active' : ''}`}
            data-pdf-tool="text"
            aria-label="添加文字标注"
            aria-pressed={toolMode === 'text'}
            title="点击页面放置文字标注（默认高清大字号）"
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => setToolMode((m) => (m === 'text' ? 'browse' : 'text'))}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 7V4h16v3M9 20h6M12 4v16" />
            </svg>
          </button>
        )}
        {annotations.length > 0 && (
          <button
            type="button"
            className={`qe-pdf-count-btn${showAnnotations ? ' is-active' : ''}`}
            aria-label={showAnnotations ? '隐藏标注' : '显示标注'}
            title={showAnnotations ? '隐藏标注' : '显示标注'}
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => setShowAnnotations((v) => !v)}
          >
            {annotations.length}
          </button>
        )}

        <div ref={downloadMenuRef} className="qe-pdf-dl-anchor">
          <button
            ref={downloadBtnRef}
            type="button"
            className="qe-wb-btn"
            data-md-attachment-download=""
            aria-label={annotations.length > 0 ? '下载或导出已标注 PDF' : '下载 PDF'}
            title={annotations.length > 0 ? '下载原文件或导出已标注 PDF' : '下载 PDF'}
            disabled={exporting}
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => {
              if (annotations.length > 0) {
                const rect = downloadBtnRef.current?.getBoundingClientRect();
                if (rect) {
                  setDownloadMenuPos({
                    top: Math.round(rect.bottom + 6),
                    left: Math.max(8, Math.min(window.innerWidth - 196, Math.round(rect.right - 176))),
                  });
                }
                setDownloadMenuOpen((v) => !v);
              } else {
                onDownloadOriginal();
              }
            }}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
            </svg>
          </button>
          {downloadMenuOpen && downloadMenuPos && typeof document !== 'undefined' && createPortal(
            <div
              ref={downloadMenuPortalRef}
              className="qe-pdf-dl-menu qe-root"
              role="menu"
              style={{ top: `${downloadMenuPos.top}px`, left: `${downloadMenuPos.left}px` }}
            >
              <button
                type="button"
                role="menuitem"
                className="qe-pdf-dl-item"
                onClick={() => {
                  setDownloadMenuOpen(false);
                  onDownloadOriginal();
                }}
              >
                下载原始 PDF
              </button>
              <button
                type="button"
                role="menuitem"
                className="qe-pdf-dl-item is-accent"
                data-pdf-export-annotated=""
                onClick={() => void handleExportAnnotated()}
              >
                导出已标注 PDF（{annotations.length} 条）
              </button>
            </div>,
            document.body,
          )}
        </div>

        <button
          type="button"
          className="qe-wb-btn"
          aria-label="打印 PDF"
          title="打印 PDF"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={handlePrint}
        >
          <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
            <rect x="6" y="14" width="12" height="8" rx="1" />
          </svg>
        </button>

        {!readOnly && onDelete && viewMode === 'note' && (
          <button
            type="button"
            className="qe-wb-btn is-danger"
            data-md-attachment-delete=""
            aria-label="删除附件"
            title="删除附件"
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={onDelete}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* Floating top-right screen-area zoom pill (matching WhiteboardBlock's 3 modes) */}
      <div className="qe-pdf-mode-float" role="group" aria-label="PDF 预览缩放模式">
        <button
          type="button"
          className={`qe-wb-btn${viewMode === 'note' ? ' is-active' : ''}`}
          data-pdf-mode="note"
          aria-label="笔记宽度模式"
          aria-pressed={viewMode === 'note'}
          title="笔记宽度"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => onChangeViewMode('note')}
        >
          <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="6" y="4" width="12" height="16" rx="2" />
            <path d="M2 8v8M22 8v8" />
          </svg>
        </button>
        <button
          type="button"
          className={`qe-wb-btn${viewMode === 'editor' ? ' is-active' : ''}`}
          data-pdf-mode="editor"
          aria-label="编辑器区域模式"
          aria-pressed={viewMode === 'editor'}
          title="铺满编辑器区域"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => onChangeViewMode(viewMode === 'editor' ? 'note' : 'editor')}
        >
          <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
            <rect x="11.5" y="7.5" width="7" height="9" rx="1" fill="currentColor" opacity="0.28" stroke="none" />
          </svg>
        </button>
        <button
          type="button"
          className={`qe-wb-btn${viewMode === 'fullscreen' ? ' is-active' : ''}`}
          data-pdf-mode="fullscreen"
          aria-label={viewMode === 'fullscreen' ? '退出全屏预览' : '全屏预览 PDF'}
          aria-pressed={viewMode === 'fullscreen'}
          title={viewMode === 'fullscreen' ? '退出全屏 (Esc)' : '全屏展开'}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => onChangeViewMode(viewMode === 'fullscreen' ? 'note' : 'fullscreen')}
        >
          {viewMode === 'fullscreen' ? (
            <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
            </svg>
          ) : (
            <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
            </svg>
          )}
        </button>
        {viewMode !== 'note' && (
          <button
            type="button"
            className="qe-wb-btn"
            data-pdf-close-overlay=""
            aria-label="返回正文"
            title="返回正文 (Esc)"
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => onChangeViewMode('note')}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* Floating bottom annotation inspector pill (font size / color / bg / delete) */}
      {!readOnly && selectedAnn && (
        <div className="qe-pdf-ann-bar" data-pdf-ann-bar="" role="toolbar" aria-label="标注样式">
          <button
            type="button"
            className="qe-wb-btn"
            aria-label="减小字号"
            title="减小字号"
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => handleUpdateAnnotation(selectedAnn.id, { fontSize: clampFontSize(selectedAnn.fontSize - 3) })}
          >
            <span className="qe-pdf-fs-btn">A-</span>
          </button>
          <span className="qe-pdf-fs-val">{selectedAnn.fontSize}</span>
          <button
            type="button"
            className="qe-wb-btn"
            aria-label="增大字号"
            title="增大字号"
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => handleUpdateAnnotation(selectedAnn.id, { fontSize: clampFontSize(selectedAnn.fontSize + 3) })}
          >
            <span className="qe-pdf-fs-btn is-lg">A+</span>
          </button>
          <span className="qe-wb-sep" aria-hidden="true" />
          {ANNOTATION_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              className={`qe-pdf-swatch${selectedAnn.color === c.hex ? ' is-active' : ''}`}
              aria-label={`标注颜色：${c.label}`}
              title={c.label}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={() => handleUpdateAnnotation(selectedAnn.id, { color: c.hex })}
            >
              <span style={{ background: c.hex }} />
            </button>
          ))}
          <span className="qe-wb-sep" aria-hidden="true" />
          {ANNOTATION_BG_OPTIONS.map((bg) => (
            <button
              key={bg}
              type="button"
              className={`qe-pdf-bg-btn${(selectedAnn.bg ?? 'paper') === bg ? ' is-active' : ''}`}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={() => handleUpdateAnnotation(selectedAnn.id, { bg })}
            >
              {PDF_ANNOTATION_BG_STYLES[bg].label}
            </button>
          ))}
          <span className="qe-wb-sep" aria-hidden="true" />
          <button
            type="button"
            className="qe-wb-btn is-danger"
            aria-label="删除标注"
            title="删除标注"
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => handleDeleteAnnotation(selectedAnn.id)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            </svg>
          </button>
        </div>
      )}

      {toolMode === 'text' && !readOnly && (
        <div className="qe-pdf-hint" role="status">
          点击页面任意位置添加文字标注（Esc 退出）
        </div>
      )}

      <div ref={attachScrollRef} className="qe-pdf-scroll" onScroll={handleScroll}>
        {loading && (
          <div className="qe-attachment-pdf-empty">正在加载 PDF 页面…</div>
        )}
        {!loading && loadError && (
          <div className="qe-attachment-pdf-empty">
            PDF 预览失败：{loadError} · 可点击上方下载按钮查看原文件。
          </div>
        )}
        {!loading && !loadError && pdfDoc && (
          <div className={`qe-pdf-pages${layoutMode === 'double' ? ' is-double' : ''}`}>
            {layoutMode === 'double'
              ? spreads.map(([leftPage, rightPage]) => (
                  <div
                    key={`sp-${leftPage}-${rotation}`}
                    className="qe-pdf-spread"
                    data-pdf-spread={`${leftPage}-${rightPage ?? 'blank'}`}
                  >
                    <PdfPageItem
                      key={`${leftPage}-${rotation}`}
                      pdfDoc={pdfDoc}
                      pageNumber={leftPage}
                      targetWidth={targetWidth}
                      defaultAspect={aspectMap[leftPage] ?? effectiveDefaultAspect}
                      rotation={rotation}
                      toolMode={toolMode}
                      annotations={annotationsByPage.get(leftPage) ?? []}
                      showAnnotations={showAnnotations}
                      selectedId={selectedId}
                      editingId={editingId}
                      readOnly={readOnly}
                      scrollRoot={scrollRootEl}
                      onMeasureAspect={handleMeasureAspect}
                      onAddAnnotation={handleAddAnnotation}
                      onSelectAnnotation={(id, startEdit) => {
                        setSelectedId(id);
                        setEditingId(startEdit && id ? id : null);
                      }}
                      onUpdateAnnotation={handleUpdateAnnotation}
                      onDeleteAnnotation={handleDeleteAnnotation}
                    />
                    {rightPage !== null ? (
                      <PdfPageItem
                        key={`${rightPage}-${rotation}`}
                        pdfDoc={pdfDoc}
                        pageNumber={rightPage}
                        targetWidth={targetWidth}
                        defaultAspect={aspectMap[rightPage] ?? effectiveDefaultAspect}
                        rotation={rotation}
                        toolMode={toolMode}
                        annotations={annotationsByPage.get(rightPage) ?? []}
                        showAnnotations={showAnnotations}
                        selectedId={selectedId}
                        editingId={editingId}
                        readOnly={readOnly}
                        scrollRoot={scrollRootEl}
                        onMeasureAspect={handleMeasureAspect}
                        onAddAnnotation={handleAddAnnotation}
                        onSelectAnnotation={(id, startEdit) => {
                          setSelectedId(id);
                          setEditingId(startEdit && id ? id : null);
                        }}
                        onUpdateAnnotation={handleUpdateAnnotation}
                        onDeleteAnnotation={handleDeleteAnnotation}
                      />
                    ) : (
                      <div
                        className="qe-pdf-page is-blank-sheet"
                        aria-hidden="true"
                        style={{
                          width: `${targetWidth}px`,
                          height: `${Math.max(120, Math.round(targetWidth * effectiveDefaultAspect))}px`,
                        }}
                      />
                    )}
                  </div>
                ))
              : pageNumbers.map((pageNum) => (
                  <PdfPageItem
                    key={`${pageNum}-${rotation}`}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    targetWidth={targetWidth}
                    defaultAspect={aspectMap[pageNum] ?? effectiveDefaultAspect}
                    rotation={rotation}
                    toolMode={toolMode}
                    annotations={annotationsByPage.get(pageNum) ?? []}
                    showAnnotations={showAnnotations}
                    selectedId={selectedId}
                    editingId={editingId}
                    readOnly={readOnly}
                    scrollRoot={scrollRootEl}
                    onMeasureAspect={handleMeasureAspect}
                    onAddAnnotation={handleAddAnnotation}
                    onSelectAnnotation={(id, startEdit) => {
                      setSelectedId(id);
                      setEditingId(startEdit && id ? id : null);
                    }}
                    onUpdateAnnotation={handleUpdateAnnotation}
                    onDeleteAnnotation={handleDeleteAnnotation}
                  />
                ))}
          </div>
        )}
      </div>
    </div>
  );
}
