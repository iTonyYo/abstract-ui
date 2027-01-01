import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  isAudioMediaUrl,
  isRawPhotoUrl,
  isSafeLiveUrl,
  parseBearAttachmentLine,
  setBearAttachmentPdfNotes,
  type PdfTextAnnotation,
} from '@qipao/markdown';
import { useAssetUrlResolver, useResolvedAssetUrl } from './asset-url-resolver.ts';
import { isVideoMediaUrl } from './elements/element-media-utils.ts';
import { useElementHost } from './elements/element-host-context.tsx';
import { ElementBlockSlot } from './elements/ElementBlockSlot.tsx';
import {
  getOverlayNodeTopStackZ,
  isSurfaceOverlayOccluded,
  useElementSurfacePortal,
} from './elements/useElementSurfacePortal.ts';
import { Tier1PdfReader, Tier1VideoBlock } from './elements/tier1-loaders.tsx';
import type { ElementViewMode } from '@qipao/element-sdk';
import type { EditorLabels } from './types.ts';

export type PdfViewMode = ElementViewMode;

export interface AttachmentBlockProps {
  name: string;
  href: string;
  raw: string;
  /** Whether Bear flagged this embed with `"preview": "true"` (e.g. PDF preview). */
  defaultPreview?: boolean;
  readOnly?: boolean;
  snapWidths?: ReadonlyArray<number>;
  labels?: EditorLabels;
  onChange: (nextRaw: string) => void;
  onDelete?: () => void;
  onTag?: (anchorEl: HTMLElement) => void;
  tagCount?: number;
  onTagBadgeClick?: (anchorEl: HTMLElement) => void;
}

function getFileExt(name: string, href: string): string {
  const cleanHref = (href || '').split(/[?#]/)[0] ?? '';
  const src = name.includes('.') ? name : cleanHref;
  const base = src.split('/').pop() ?? src;
  const idx = base.lastIndexOf('.');
  if (idx < 0 || idx === base.length - 1) return 'FILE';
  return base.slice(idx + 1).toUpperCase().slice(0, 8);
}

function parseTrailingMetaJson(raw: string): {
  base: string;
  meta: Record<string, unknown>;
  trailingWs: string;
} {
  const trailingMatch = /[ \t\r\n]+$/.exec(raw);
  const trailingWs = trailingMatch ? trailingMatch[0]! : '';
  const trimmed = trailingWs ? raw.slice(0, raw.length - trailingWs.length) : raw;
  if (!trimmed.endsWith('-->')) return { base: raw, meta: {}, trailingWs: '' };
  const openIdx = trimmed.lastIndexOf('<!--');
  if (openIdx < 0) return { base: raw, meta: {}, trailingWs: '' };
  if (trimmed.indexOf('-->', openIdx + 4) !== trimmed.length - 3) {
    return { base: raw, meta: {}, trailingWs: '' };
  }
  const inner = trimmed.slice(openIdx + 4, trimmed.length - 3).trim();
  if (!inner.startsWith('{') || !inner.endsWith('}')) {
    return { base: raw, meta: {}, trailingWs: '' };
  }
  try {
    const parsed = JSON.parse(inner) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { base: trimmed.slice(0, openIdx), meta: parsed as Record<string, unknown>, trailingWs };
    }
  } catch {
    // keep raw base if trailing comment isn't valid JSON
  }
  return { base: raw, meta: {}, trailingWs: '' };
}

function mergeVideoWidthIntoAttachmentRaw(origRaw: string, nextVideoRaw: string): string {
  const orig = parseTrailingMetaJson(origRaw);
  const next = parseTrailingMetaJson(nextVideoRaw);
  const merged: Record<string, unknown> = { ...orig.meta };
  const nextW = next.meta.width;
  if (typeof nextW === 'number' && Number.isFinite(nextW) && nextW > 0) {
    merged.width = Math.round(nextW);
  } else if (typeof nextW === 'string' && /^\d+$/.test(nextW) && Number(nextW) > 0) {
    merged.width = Number(nextW);
  } else {
    delete merged.width;
  }
  return Object.keys(merged).length > 0
    ? `${orig.base}<!-- ${JSON.stringify(merged)} -->${orig.trailingWs}`
    : `${orig.base}${orig.trailingWs}`;
}

function withDownloadParam(href: string): string {
  if (!href.startsWith('/api/')) return href;
  const hashIdx = href.indexOf('#');
  const base = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
  const frag = hashIdx >= 0 ? href.slice(hashIdx) : '';
  return `${base}${base.includes('?') ? '&' : '?'}download=1${frag}`;
}

function attachmentTone(ext: string): string {
  if (ext === 'PDF') return 'is-pdf';
  if (['ZIP', 'TAR', 'GZ', 'TGZ', '7Z', 'RAR'].includes(ext)) return 'is-archive';
  if (['XLS', 'XLSX', 'CSV', 'TSV', 'NUMBERS'].includes(ext)) return 'is-sheet';
  if (['DOC', 'DOCX', 'PAGES', 'RTF', 'MD', 'TXT'].includes(ext)) return 'is-doc';
  if (['DNG', 'HEIC', 'HEIF', 'RAW', 'CR2', 'NEF', 'ARW'].includes(ext)) return 'is-raw';
  if (['PEM', 'KEY', 'CRT', 'PUB', 'CONF', 'CONFIG', 'INI', 'TOML', 'YAML', 'YML', 'JSON'].includes(ext)) return 'is-config';
  if (['MP3', 'M4A', 'WAV', 'FLAC', 'AAC', 'OGG'].includes(ext)) return 'is-audio';
  return 'is-generic';
}

/**
 * Renders Bear-compatible embedded attachments:
 * - Videos (`.mp4`, `.mov`, `.webm`, `.m4v`) delegate cleanly to `VideoBlock`.
 * - Audio (`.mp3`, `.m4a`, `.wav`, `.flac`, `.aac`, `.ogg`) renders a compact inline audio card.
 * - PDFs render directly inside the whiteboard-style full-bleed `PdfReader` (zero stacked header bars,
 *   zero native browser Drive button, crisp CJK text annotations persisted in E2EE note metadata + baked export).
 * - Archives, Office docs, configs, and camera RAW files render frosted attachment cards.
 */
export function AttachmentBlock({
  name,
  href,
  raw,
  defaultPreview = false,
  readOnly = false,
  snapWidths = [],
  labels,
  onChange,
  onDelete,
  onTag,
  tagCount = 0,
  onTagBadgeClick,
}: AttachmentBlockProps) {
  const safeHref = isSafeLiveUrl(href) ? href : null;
  const ext = getFileExt(name, href);
  const isPdf = ext === 'PDF' || /\.pdf(?:[?#]|$)/i.test(href);
  const [previewOpen, setPreviewOpen] = useState(Boolean(defaultPreview && isPdf));
  const [viewMode, setViewMode] = useState<PdfViewMode>('note');
  const [retryNonce, setRetryNonce] = useState(0);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const elementHost = useElementHost();
  const isProtected = Boolean(elementHost?.isProtected);
  const { onDownloadAsset } = useAssetUrlResolver();
  const isAudioHref = safeHref ? (isAudioMediaUrl(safeHref) || isAudioMediaUrl(name)) : false;
  const needsResolved = Boolean(safeHref && ((isPdf && (previewOpen || viewMode !== 'note')) || isAudioHref));
  const resolvedMedia = useResolvedAssetUrl(needsResolved ? safeHref : null, undefined, retryNonce);
  const effectiveHref = needsResolved ? resolvedMedia.url : safeHref;
  const pdfNotes = useMemo(
    () => (isPdf ? (parseBearAttachmentLine(raw)?.pdfNotes ?? []) : []),
    [isPdf, raw],
  );

  const expanded = isPdf && viewMode !== 'note';
  const [pdfTextToolActive, setPdfTextToolActive] = useState(false);
  const [pdfColorScheme, setPdfColorScheme] = useState<string>('dark');
  const pdfOverlayRef = useRef<HTMLDivElement | null>(null);
  const pdfFocusRestoreRafRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!expanded) return;
    const qeRoot = cardRef.current?.closest('.qe-root') ?? null;
    const readScheme = () =>
      qeRoot?.getAttribute('data-color-scheme') ||
      (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light'
        ? 'light'
        : 'dark');
    setPdfColorScheme(readScheme());
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => {
      setPdfColorScheme(readScheme());
    });
    if (typeof document !== 'undefined') {
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }
    if (qeRoot) {
      mo.observe(qeRoot, { attributes: true, attributeFilter: ['data-color-scheme'] });
    }
    return () => mo.disconnect();
  }, [expanded]);
  const { overlayStyle, overlayScope, portalReady } = useElementSurfacePortal({
    anchorRef: cardRef,
    overlayRef: pdfOverlayRef,
    viewMode: expanded ? viewMode : 'note',
    escapeDisabled: pdfTextToolActive,
    onExit: () => setViewMode('note'),
  });
  const pdfOverlayZ =
    viewMode === 'fullscreen'
      ? 10080
      : typeof overlayStyle?.zIndex === 'number' && Number.isFinite(overlayStyle.zIndex)
        ? overlayStyle.zIndex
        : typeof overlayStyle?.zIndex === 'string'
          ? Number.parseInt(overlayStyle.zIndex, 10) || 65
          : 65;
  const pdfOverlayZRef = useRef(pdfOverlayZ);
  useLayoutEffect(() => {
    pdfOverlayZRef.current = pdfOverlayZ;
  }, [pdfOverlayZ]);
  useEffect(() => {
    if (expanded && pdfFocusRestoreRafRef.current !== null) {
      window.cancelAnimationFrame(pdfFocusRestoreRafRef.current);
      pdfFocusRestoreRafRef.current = null;
    }
  }, [expanded]);
  useEffect(() => {
    if (!expanded || !portalReady) return;
    if (pdfFocusRestoreRafRef.current !== null) {
      window.cancelAnimationFrame(pdfFocusRestoreRafRef.current);
      pdfFocusRestoreRafRef.current = null;
    }
    const dialogEl = pdfOverlayRef.current;
    if (!dialogEl) return;
    const cardEl = cardRef.current;
    const prevFocused =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const getFocusable = () =>
      Array.from(
        dialogEl.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (el) => el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== 'hidden',
      );
    let openFocusRaf: number | null = null;
    if (
      !dialogEl.contains(document.activeElement) &&
      !document.activeElement?.closest?.('.qe-pdf-dl-menu') &&
      !isSurfaceOverlayOccluded(dialogEl, pdfOverlayZRef.current, { ignoreTransientMenus: true })
    ) {
      const first = getFocusable()[0] ?? dialogEl;
      openFocusRaf = window.requestAnimationFrame(() => {
        openFocusRaf = null;
        if (
          dialogEl.isConnected &&
          !dialogEl.contains(document.activeElement) &&
          !document.activeElement?.closest?.('.qe-pdf-dl-menu') &&
          !isSurfaceOverlayOccluded(dialogEl, pdfOverlayZRef.current, { ignoreTransientMenus: true })
        ) {
          first.focus();
        }
      });
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Tab' || ev.isComposing || ev.keyCode === 229) return;
      if (
        document.activeElement?.closest?.('.qe-pdf-dl-menu') ||
        isSurfaceOverlayOccluded(dialogEl, pdfOverlayZRef.current, { ignoreTransientMenus: true })
      ) {
        return;
      }
      const focusable = getFocusable();
      if (focusable.length === 0) {
        ev.preventDefault();
        dialogEl.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (ev.shiftKey) {
        if (!active || !dialogEl.contains(active) || active === first) {
          ev.preventDefault();
          last.focus();
        }
      } else if (!active || !dialogEl.contains(active) || active === last) {
        ev.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      if (openFocusRaf !== null) {
        window.cancelAnimationFrame(openFocusRaf);
        openFocusRaf = null;
      }
      window.removeEventListener('keydown', onKey);
      if (pdfFocusRestoreRafRef.current !== null) {
        window.cancelAnimationFrame(pdfFocusRestoreRafRef.current);
        pdfFocusRestoreRafRef.current = null;
      }
      const rafId = window.requestAnimationFrame(() => {
        if (pdfFocusRestoreRafRef.current !== rafId) return;
        pdfFocusRestoreRafRef.current = null;
        if (
          prevFocused &&
          prevFocused !== document.body &&
          prevFocused.isConnected &&
          prevFocused.getClientRects().length > 0
        ) {
          if (
            !isSurfaceOverlayOccluded(prevFocused, getOverlayNodeTopStackZ(prevFocused), {
              ignoreTransientMenus: true,
              includeFloatingWindows: true,
            })
          ) {
            prevFocused.focus();
          }
        } else {
          const fallbackBtn = cardEl?.querySelector<HTMLElement>(
            '[data-pdf-mode="editor"], [data-pdf-mode="fullscreen"], [data-md-attachment-preview]',
          );
          if (
            fallbackBtn &&
            fallbackBtn.isConnected &&
            fallbackBtn.getClientRects().length > 0 &&
            !isSurfaceOverlayOccluded(fallbackBtn, getOverlayNodeTopStackZ(fallbackBtn), {
              ignoreTransientMenus: true,
              includeFloatingWindows: true,
            })
          ) {
            fallbackBtn.focus({ preventScroll: true });
          }
        }
      });
      pdfFocusRestoreRafRef.current = rafId;
    };
  }, [expanded, portalReady]);

  if (!safeHref) {
    return <span className="qe-syntax">{raw}</span>;
  }

  // Delegate Bear video link embeds `[clip.mp4](url)<!-- {"embed":"true"} -->` to VideoBlock (supports `.qpe` E2EE URLs via `name`).
  if (isVideoMediaUrl(safeHref) || isVideoMediaUrl(name)) {
    const videoRaw = `![${name.replace(/[[\]\r\n]/g, '')}](${safeHref})`;
    return (
      <ElementBlockSlot
        elementId="qipao.video"
        minHeight={120}
        readOnly={readOnly}
        downloadHref={withDownloadParam(safeHref)}
        downloadName={name}
        onDelete={onDelete}
      >
        <Tier1VideoBlock
          raw={videoRaw}
          readOnly={readOnly}
          snapWidths={snapWidths}
          labels={labels}
          onChange={(nextVideoRaw) => onChange(mergeVideoWidthIntoAttachmentRaw(raw, nextVideoRaw))}
          onDelete={onDelete}
          onTag={onTag}
          tagCount={tagCount}
          onTagBadgeClick={onTagBadgeClick}
        />
      </ElementBlockSlot>
    );
  }

  const displayName = name || safeHref.split('/').pop()?.split('?')[0] || '附件';
  const downloadHref = withDownloadParam(safeHref);
  const tone = attachmentTone(ext);
  const isAudio = isAudioMediaUrl(safeHref) || isAudioMediaUrl(name);
  const isRaw = isRawPhotoUrl(safeHref) || isRawPhotoUrl(name);
  const subtitle = isRaw
    ? `${ext} 原始照片 · 点击下载`
    : isPdf
      ? pdfNotes.length > 0
        ? `PDF 文档 · ${pdfNotes.length} 条标注`
        : 'PDF 文档'
      : isAudio
        ? '音频附件'
        : `${ext} 附件`;

  const applyPdfMode = (next: PdfViewMode) => {
    setViewMode(next);
    if (next !== 'note') setPreviewOpen(true);
  };

  const triggerOriginalDownload = () => {
    if (onDownloadAsset && safeHref.startsWith('/api/')) {
      void onDownloadAsset(safeHref, displayName);
      return;
    }
    const a = document.createElement('a');
    a.href = downloadHref;
    a.download = displayName;
    a.rel = 'noopener noreferrer nofollow';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleDownloadClick = (ev: React.MouseEvent<HTMLAnchorElement>) => {
    ev.stopPropagation();
    if (onDownloadAsset && safeHref.startsWith('/api/')) {
      ev.preventDefault();
      void onDownloadAsset(safeHref, displayName);
    }
  };

  const handlePdfNotesChange = (nextNotes: PdfTextAnnotation[]) => {
    if (readOnly) return;
    onChange(setBearAttachmentPdfNotes(raw, nextNotes));
  };

  // Never feed a raw `.qpe` ciphertext URL to PDF.js or trigger a stray browser download.
  const canRenderPdfReader = Boolean(
    effectiveHref && !/\.qpe(?:[?#]|$)/i.test(effectiveHref),
  );
  const pdfReaderSurface = canRenderPdfReader && effectiveHref ? (
    <ElementBlockSlot
      elementId="qipao.pdf"
      title={displayName}
      minHeight={360}
      readOnly={readOnly}
      onDownload={triggerOriginalDownload}
      onDelete={!readOnly && onDelete ? onDelete : undefined}
    >
      <Tier1PdfReader
        key={effectiveHref}
        src={effectiveHref}
        displayName={displayName}
        annotations={pdfNotes}
        readOnly={readOnly}
        viewMode={viewMode}
        onChangeViewMode={applyPdfMode}
        onCollapse={() => {
          setViewMode('note');
          setPreviewOpen(false);
        }}
        onDownloadOriginal={triggerOriginalDownload}
        onDelete={!readOnly && onDelete ? onDelete : undefined}
        onAnnotationsChange={handlePdfNotesChange}
        onTextToolActiveChange={setPdfTextToolActive}
      />
    </ElementBlockSlot>
  ) : (
    <div className="qe-attachment-pdf-frame">
      <div className="qe-attachment-pdf-empty">
        {resolvedMedia.resolving ? (
          '正在解密 PDF 预览…'
        ) : (
          <>
            <span>当前无法内嵌预览此 PDF</span>
            <div className="qe-attachment-pdf-empty-actions">
              <button
                type="button"
                className="qe-attachment-btn"
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  setRetryNonce((n) => n + 1);
                }}
              >
                重试
              </button>
              <button
                type="button"
                className="qe-attachment-btn is-primary"
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  triggerOriginalDownload();
                }}
              >
                下载
              </button>
              <button
                type="button"
                className="qe-attachment-btn"
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  setViewMode('note');
                  setPreviewOpen(false);
                }}
              >
                收起
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );

  // Full-bleed whiteboard-style inline PDF surface (0px stacked header bar).
  if (isPdf && previewOpen && !expanded) {
    return (
      <div ref={cardRef} className="qe-pdf-inline-shell" data-md-attachment="">
        {pdfReaderSurface}
      </div>
    );
  }

  const inlineCard = (
    <div ref={cardRef} className={`qe-attachment-card ${tone}`} data-md-attachment="">
      <div className="qe-attachment-head">
        <div className="qe-attachment-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
          </svg>
        </div>
        <div className="qe-attachment-meta">
          <div className="qe-attachment-name" title={displayName}>
            {displayName}
          </div>
          <div className="qe-attachment-sub">{subtitle}</div>
        </div>
        <div className="qe-attachment-actions">
          {tagCount > 0 ? (
            <button
              type="button"
              className="qe-attachment-btn"
              aria-label={`查看附件标签（${tagCount}）`}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                (onTagBadgeClick ?? onTag)?.(ev.currentTarget);
              }}
            >
              #{tagCount}
            </button>
          ) : (
            !readOnly &&
            onTag && (
              <button
                type="button"
                className="qe-attachment-btn"
                aria-label="添加标签"
                title="贴标签"
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  onTag(ev.currentTarget);
                }}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.65"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2.5 8.5V3a.5.5 0 0 1 .5-.5h5.5L13.5 7.5a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 0 1-1.4 0L2.5 8.5Z" />
                  <circle cx="5.75" cy="5.75" r="0.9" fill="currentColor" stroke="none" />
                </svg>
              </button>
            )
          )}
          {isPdf && (
            <button
              type="button"
              className="qe-attachment-btn"
              data-md-attachment-preview=""
              aria-expanded={previewOpen}
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                if (expanded) setViewMode('note');
                else setPreviewOpen((v) => !v);
              }}
            >
              {expanded ? '返回正文' : '预览'}
            </button>
          )}
          <a
            href={downloadHref}
            download={displayName}
            rel="noopener noreferrer nofollow"
            className="qe-attachment-btn is-primary"
            data-md-attachment-download=""
            onClick={handleDownloadClick}
          >
            下载
          </a>
          {!readOnly && onDelete && (
            <button
              type="button"
              className="qe-attachment-btn is-danger"
              data-md-attachment-delete=""
              aria-label="删除附件"
              title="删除附件"
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                onDelete();
              }}
            >
              ×
            </button>
          )}
        </div>
      </div>

      {isAudio && effectiveHref && !/\.qpe(?:[?#]|$)/i.test(effectiveHref) && (
        <audio
          className="qe-attachment-audio"
          src={effectiveHref}
          controls
          preload="metadata"
          onClick={(ev) => ev.stopPropagation()}
        />
      )}
    </div>
  );

  if (!expanded || typeof document === 'undefined') {
    return inlineCard;
  }

  const isFull = viewMode === 'fullscreen';

  return (
    <>
      {inlineCard}
      {portalReady &&
        createPortal(
          <div
            ref={pdfOverlayRef}
            tabIndex={-1}
            className={`${isFull ? 'qe-wb-fullscreen-backdrop' : 'qe-wb-editor-backdrop'} qe-root qe-pdf-portal`}
            data-color-scheme={pdfColorScheme}
            data-overlay-scope={overlayScope}
            data-protected={isProtected ? '1' : undefined}
            data-boot-safe-overlay={isProtected ? undefined : '1'}
            data-qpw-escape-guard=""
            data-pdf-editor-overlay={isFull ? undefined : ''}
            data-pdf-fullscreen-overlay={isFull ? '' : undefined}
            style={isFull ? undefined : (overlayStyle ?? { visibility: 'hidden' })}
            role="dialog"
            aria-modal="true"
            aria-label={`PDF 预览：${displayName}`}
          >
            <div className="qe-wb-backdrop-glass" aria-hidden="true" />
            <div className="qe-pdf-overlay-shell is-frameless">
              {pdfReaderSurface}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
