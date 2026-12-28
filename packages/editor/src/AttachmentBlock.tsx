import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isAudioMediaUrl, isRawPhotoUrl, isSafeLiveUrl } from '@qipao/markdown';
import { useAssetUrlResolver, useResolvedAssetUrl } from './asset-url-resolver.ts';
import { isVideoMediaUrl, VideoBlock } from './VideoBlock.tsx';
import type { EditorLabels } from './types.ts';

export type PdfViewMode = 'note' | 'editor' | 'fullscreen';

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

function withDownloadParam(href: string): string {
  if (!href.startsWith('/api/')) return href;
  return href.includes('?') ? `${href}&download=1` : `${href}?download=1`;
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

function PdfViewModeButtons({
  viewMode,
  onChangeMode,
}: {
  viewMode: PdfViewMode;
  onChangeMode: (next: PdfViewMode) => void;
}) {
  return (
    <div className="qe-pdf-mode-group" role="group" aria-label="PDF 预览缩放模式">
      <button
        type="button"
        className={`qe-wb-btn${viewMode === 'note' ? ' is-active' : ''}`}
        data-pdf-mode="note"
        aria-label="笔记宽度模式"
        aria-pressed={viewMode === 'note'}
        title="笔记宽度"
        onMouseDown={(ev) => ev.preventDefault()}
        onClick={(ev) => {
          ev.stopPropagation();
          onChangeMode('note');
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
        onClick={(ev) => {
          ev.stopPropagation();
          onChangeMode(viewMode === 'editor' ? 'note' : 'editor');
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
        onClick={(ev) => {
          ev.stopPropagation();
          onChangeMode(viewMode === 'fullscreen' ? 'note' : 'fullscreen');
        }}
      >
        {viewMode === 'fullscreen' ? (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
          </svg>
        )}
      </button>
    </div>
  );
}

/**
 * Renders Bear-compatible embedded attachments:
 * - Videos (`.mp4`, `.mov`, `.webm`, `.m4v`) delegate cleanly to `VideoBlock`.
 * - Audio (`.mp3`, `.m4a`, `.wav`, `.flac`, `.aac`, `.ogg`) renders a compact inline audio card.
 * - PDFs render inside a zero-seam clipped container supporting `note` / `editor` / `fullscreen`
 *   screen-area zoom modes matching `WhiteboardBlock`.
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
  const [editorRect, setEditorRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const { onDownloadAsset } = useAssetUrlResolver();
  const isAudioHref = safeHref ? (isAudioMediaUrl(safeHref) || isAudioMediaUrl(name)) : false;
  const needsResolved = Boolean(safeHref && ((isPdf && (previewOpen || viewMode !== 'note')) || isAudioHref));
  const resolvedMedia = useResolvedAssetUrl(needsResolved ? safeHref : null);
  const effectiveHref = needsResolved ? resolvedMedia.url : safeHref;

  const expanded = isPdf && viewMode !== 'note';

  useLayoutEffect(() => {
    if (viewMode !== 'editor') {
      setEditorRect(null);
      return;
    }
    const pane = cardRef.current?.closest<HTMLElement>('.ed-main-pane');
    if (!pane) return;
    const sync = () => {
      const r = pane.getBoundingClientRect();
      setEditorRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    sync();
    window.addEventListener('resize', sync);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(pane);
    return () => {
      window.removeEventListener('resize', sync);
      ro?.disconnect();
    };
  }, [viewMode]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setViewMode('note');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  if (!safeHref) {
    return <span className="qe-syntax">{raw}</span>;
  }

  // Delegate Bear video link embeds `[clip.mp4](url)<!-- {"embed":"true"} -->` to VideoBlock (supports `.qpe` E2EE URLs via `name`).
  if (isVideoMediaUrl(safeHref) || isVideoMediaUrl(name)) {
    const videoRaw = `![${name.replace(/[[\]\r\n]/g, '')}](${safeHref})`;
    return (
      <VideoBlock
        raw={videoRaw}
        readOnly={readOnly}
        snapWidths={snapWidths}
        labels={labels}
        onChange={onChange}
        onDelete={onDelete}
        onTag={onTag}
        tagCount={tagCount}
        onTagBadgeClick={onTagBadgeClick}
      />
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
      ? 'PDF 文档'
      : isAudio
        ? '音频附件'
        : `${ext} 附件`;

  const applyPdfMode = (next: PdfViewMode) => {
    setViewMode(next);
    if (next !== 'note') setPreviewOpen(true);
  };

  const handleDownloadClick = (ev: React.MouseEvent<HTMLAnchorElement>) => {
    ev.stopPropagation();
    if (onDownloadAsset && safeHref.startsWith('/api/')) {
      ev.preventDefault();
      void onDownloadAsset(safeHref, displayName);
    }
  };

  // Never mount `<object type="application/pdf">` with a raw `.qpe` ciphertext URL,
  // which causes browsers to immediately download the encrypted `.qpe` file on refresh.
  const canRenderPdfObject = Boolean(
    effectiveHref && !/\.qpe(?:[?#]|$)/i.test(effectiveHref),
  );
  const pdfViewer = canRenderPdfObject && effectiveHref ? (
    <div className="qe-attachment-pdf-frame">
      <object
        className="qe-attachment-pdf"
        data={effectiveHref}
        type="application/pdf"
        aria-label={displayName}
      >
        <div className="qe-attachment-pdf-empty">
          当前浏览器无法内嵌预览此 PDF，请点击右上角「下载」查看。
        </div>
      </object>
    </div>
  ) : (
    <div className="qe-attachment-pdf-frame">
      <div className="qe-attachment-pdf-empty">
        {resolvedMedia.resolving ? '正在解密 PDF 预览…' : '当前浏览器无法内嵌预览此 PDF，请点击右上角「下载」查看。'}
      </div>
    </div>
  );

  const inlineCard = (
    <div ref={cardRef} className={`qe-attachment-card ${tone}${isPdf && previewOpen ? ' is-pdf-open' : ''}`} data-md-attachment="">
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
          {tagCount > 0 && (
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
          )}
          {isPdf && (
            <>
              <PdfViewModeButtons viewMode={viewMode} onChangeMode={applyPdfMode} />
              <button
                type="button"
                className="qe-attachment-btn"
                data-md-attachment-preview=""
                aria-expanded={previewOpen}
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  setPreviewOpen((v) => !v);
                }}
              >
                {previewOpen ? '收起' : '预览'}
              </button>
            </>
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

      {isAudio && effectiveHref && (
        <audio
          className="qe-attachment-audio"
          src={effectiveHref}
          controls
          preload="metadata"
          onClick={(ev) => ev.stopPropagation()}
        />
      )}

      {isPdf && previewOpen && !expanded && pdfViewer}
      {isPdf && expanded && (
        <div className="qe-attachment-sub qe-pdf-expanded-placeholder">
          正在{viewMode === 'fullscreen' ? '全屏' : '编辑区'}预览 · 点击「返回正文」或按 Esc 收回
        </div>
      )}
    </div>
  );

  if (!expanded || typeof document === 'undefined') {
    return inlineCard;
  }

  const isFull = viewMode === 'fullscreen';
  const overlayStyle = !isFull && editorRect
    ? {
        top: `${editorRect.top}px`,
        left: `${editorRect.left}px`,
        width: `${editorRect.width}px`,
        height: `${editorRect.height}px`,
      }
    : undefined;

  return (
    <>
      {inlineCard}
      {createPortal(
        <div
          className={`${isFull ? 'qe-wb-fullscreen-backdrop' : 'qe-wb-editor-backdrop'} qe-root qe-pdf-portal`}
          data-pdf-editor-overlay={isFull ? undefined : ''}
          data-pdf-fullscreen-overlay={isFull ? '' : undefined}
          style={overlayStyle}
          role="dialog"
          aria-modal="true"
          aria-label={`PDF 预览：${displayName}`}
        >
          <div className="qe-wb-backdrop-glass" aria-hidden="true" />
          <div className="qe-pdf-overlay-shell">
            <div className="qe-pdf-overlay-head">
              <div className="qe-attachment-icon is-compact" aria-hidden="true">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
                  <path d="M14 2v6h6" />
                </svg>
              </div>
              <span className="qe-pdf-overlay-title" title={displayName}>{displayName}</span>
              <div className="qe-attachment-actions">
                <PdfViewModeButtons viewMode={viewMode} onChangeMode={applyPdfMode} />
                <a
                  href={downloadHref}
                  download={displayName}
                  rel="noopener noreferrer nofollow"
                  className="qe-attachment-btn is-primary"
                  onClick={handleDownloadClick}
                >
                  下载
                </a>
                <button
                  type="button"
                  className="qe-attachment-btn"
                  data-pdf-close-overlay=""
                  onClick={() => setViewMode('note')}
                >
                  返回正文
                </button>
              </div>
            </div>
            <div className="qe-pdf-overlay-body">{pdfViewer}</div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
