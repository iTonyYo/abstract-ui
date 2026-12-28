import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
import {
  applyLink,
  applyWikiLink,
  buildBearAttachmentLine,
  classifyBlock,
  computeHeadingFoldRanges,
  insertFootnote,
  insertHorizontalRule,
  inspectActiveCodeFenceBounds,
  inspectActiveMathFenceBounds,
  isRawPhotoUrl,
  isSafeLiveUrl,
  nextFootnoteLabel,
  parseBearAttachmentLine,
  parseBearImageLine,
  parseFootnoteDefLine,
  parseInlineLiveTokens,
  parseMarkdownDocument,
  parseMathBlockContent,
  parseTodoLine,
  removeBlock,
  replaceBlockRaw,
  serializeMarkdownDocument,
  setHeadingLevel,
  splitBlock,
  toggleBold,
  toggleBulletList,
  toggleHeading,
  toggleHighlight,
  toggleInlineCode,
  toggleInlineMath,
  toggleItalic,
  toggleOrderedList,
  toggleQuote,
  toggleStrikethrough,
  toggleTodoLineInBlock,
  toggleTodoList,
  toggleUnderline,
  tokenizeCodeLine,
  wrapCodeBlock,
  wrapMathBlock,
  type DocBlock,
  type HeadingLevel,
  type LiveInlineNode,
  type MarkdownEditState,
} from '@qipao/markdown';
import {
  AssetUrlResolverContext,
  useResolvedAssetUrl,
  type DownloadAssetFn,
  type ResolveAssetUrlFn,
} from './asset-url-resolver.ts';
import {
  ActiveLiveBlock,
  extractClipboardImageFiles,
  scrollToHeadingSlug,
} from './ActiveLiveBlock.tsx';
import { HeadingLevelBadge, HeadingLevelMenu } from './HeadingLevelBadge.tsx';
import { MathBlock, MathFormula } from './MathFormula.tsx';
import {
  ImageBlock,
  rememberImageMeta,
  resolveCachedImageMeta,
  seedImageMetaCache,
  type ImageDimMap,
} from './ImageBlock.tsx';
import {
  buildProgressiveImageUrls,
  buildSizedSvgPlaceholder,
  hasPrefetchedImage,
  markPrefetchedImage,
  SMART_LAZY_IMAGE_THRESHOLD,
  startBackgroundImagePrefetch,
  subscribeImagePrefetched,
  type ImageMediaMetaMap,
} from './image-prefetch.ts';
import { extractMarkdownImages } from './ImageGalleryCarousel.tsx';
import { AttachmentBlock } from './AttachmentBlock.tsx';
import { isVideoMediaUrl } from './VideoBlock.tsx';
import { TableBlockEditor } from './TableBlockEditor.tsx';
import { WhiteboardBlock, isWhiteboardCodeBlock, type WhiteboardViewMode } from './WhiteboardBlock.tsx';
import type { ImageExportMetadata } from './whiteboard-export.ts';
import {
  DEFAULT_EDITOR_LABELS,
  type AnnotationAnchorRect,
  type AnnotationDraft,
  type AnnotationSelector,
  type EditorAnnotation,
  type EditorLabels,
  type EditorMode,
  type WikiLinkSuggestion,
} from './types.ts';

export type MarkdownFormatCommand =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'highlight'
  | 'code'
  | 'inlineMath'
  | 'mathBlock'
  | 'link'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'quote'
  | 'list'
  | 'ol'
  | 'todo'
  | 'codeBlock'
  | 'hr'
  | 'wikilink'
  | 'footnote';

export interface MarkdownEditorHandle {
  insertSnippet: (snippet: string, kind?: 'block' | 'inline', atBlockIndex?: number | null) => void;
  insertImageFiles: (files: File[]) => Promise<void>;
  applyFormat: (cmd: MarkdownFormatCommand, highlightColor?: BearHighlightColor | null) => void;
  focusBlock: (target: 'start' | 'title' | 'end') => void;
  focusAtPoint?: (clientX: number, clientY: number) => void;
  commitActive: () => void;
  undo: () => boolean;
  redo: () => boolean;
  getTextarea: () => HTMLTextAreaElement | null;
}

export interface MarkdownEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  mode?: EditorMode;
  readOnly?: boolean;
  colorScheme?: 'dark' | 'light';
  className?: string;
  placeholder?: string;
  labels?: EditorLabels;
  wikiSuggestions?: ReadonlyArray<WikiLinkSuggestion>;
  /** Optional predicate to degrade unresolved out-of-scope [[wikilinks]] to soft plain text. */
  isWikiLinkResolved?: (target: string) => boolean;
  onWikiLinkClick?: (
    target: string,
    meta?: { inPopup?: boolean; anchor?: Element | null },
  ) => void;
  onTagClick?: (tagPath: string) => void;
  /** Called when user pastes, drops, or picks image/video/attachment files; returns uploaded URL to embed. */
  onUploadImage?: (
    file: File,
  ) => Promise<{ url: string; alt?: string; fileName?: string; mimeType?: string } | null>;
  /** Optional imperative handle for host toolbars, drag-and-drop cards, and focus control. */
  editorRef?: React.RefObject<MarkdownEditorHandle | null>;
  /** Called when the active editor block or source textarea finishes editing / blurs. */
  onFlush?: () => void;
  /** Optional external drag-over hook (return true when host handles the drag payload). */
  onDragOverExternal?: (ev: React.DragEvent<HTMLDivElement>) => boolean;
  /** Optional external drop hook (return true when host consumed the drop payload). */
  onDropExternal?: (ev: React.DragEvent<HTMLDivElement>, insertAtBlockIndex: number | null) => boolean;
  /** Optional external drag-leave hook. */
  onDragLeaveExternal?: () => void;
  /** Structured fragment/image/composite annotations associated with the current document. */
  annotations?: ReadonlyArray<EditorAnnotation>;
  /** Called when user triggers tagging on selected text, image, or composite multi-block range. */
  onRequestTagSelection?: (draft: AnnotationDraft, anchorRect: AnnotationAnchorRect) => void;
  /** Called when user clicks an existing annotation indicator (e.g. image tag badge). */
  onAnnotationClick?: (annotation: EditorAnnotation, anchorRect: AnnotationAnchorRect) => void;
  /** Scroll to and briefly flash the given annotation inside this document (change `nonce` to re-trigger). */
  focusedAnnotation?: { annotation: EditorAnnotation; nonce: number } | null;
  /** Keep the given draft's text range visibly highlighted (e.g. while tag-selection PieceWindow holds input focus). */
  activeTagDraft?: AnnotationDraft | null;
  /** Whether clicking inside inline style tokens reveals raw Markdown syntax markers (default: false). */
  revealHighlightSyntax?: boolean;
  /** Whether selecting body text shows the floating high-frequency action toolbar (default: true). */
  selectionToolbarEnabled?: boolean;
  /** Optional editor content width override in px (clamped 480..1600) or `'full'` for edge-to-edge measure. */
  measureWidth?: number | 'full' | null;
  /** Optional default metadata embedded when exporting whiteboard blocks as images. */
  exportMetaDefaults?: ImageExportMetadata;
  /** Optional stable document key for persisting per-user whiteboard view modes (`note` / `editor` / `fullscreen`). */
  whiteboardDocId?: string;
  /** Optional per-whiteboard persisted view modes keyed by `${whiteboardDocId}:wb:${ordinal}`. */
  whiteboardModeMap?: Readonly<Record<string, WhiteboardViewMode>>;
  /** Called whenever a whiteboard view mode changes so host can sync locally + remotely. */
  onWhiteboardModeChange?: (wbKey: string, mode: WhiteboardViewMode) => void;
  /** Called when the user clicks the gallery button on any image (receives its gallery index in reading order). */
  onOpenGallery?: (info: { src: string; alt: string; blockIndex: number; galleryIndex: number }) => void;
  /** Optional server-known natural image dimensions (`url -> [width, height]`) for zero-CLS SSR placeholders. */
  imageDims?: ImageDimMap;
  /** Optional server-supplied progressive derivative metadata (AVIF -> WebP -> JPG/PNG + lossless original). */
  imageMediaMeta?: ImageMediaMetaMap;
  /** Optional async asset URL resolver (e.g. `blob:` URL fallback when Service Worker is unavailable). */
  resolveAssetUrl?: ResolveAssetUrlFn;
  /** Optional handler to decrypt and download attachments when Service Worker is unavailable. */
  onDownloadAsset?: DownloadAssetFn;
}

type InlineFormatCommand = 'bold' | 'italic' | 'underline' | 'strike' | 'highlight';
export type BearHighlightColor = 'yellow' | 'green' | 'blue' | 'purple' | 'red';

export const BEAR_HIGHLIGHT_SWATCHES: ReadonlyArray<{
  color: BearHighlightColor;
  emoji: string;
  label: string;
  dot: string;
}> = [
  { color: 'yellow', emoji: '', label: '黄色高亮', dot: '#facc15' },
  { color: 'green', emoji: '🟢', label: '绿色高亮', dot: '#4ade80' },
  { color: 'blue', emoji: '🔵', label: '蓝色高亮', dot: '#60a5fa' },
  { color: 'purple', emoji: '🟣', label: '紫色高亮', dot: '#c084fc' },
  { color: 'red', emoji: '🔴', label: '红色高亮', dot: '#f87171' },
];

function rewriteMarkSpanColor(
  blockRaw: string,
  start: number,
  end: number,
  nextColor: BearHighlightColor | null,
): string | null {
  const slice = blockRaw.slice(start, end);
  if (!slice.startsWith('==') || !slice.endsWith('==') || slice.length < 4) return null;
  let inner = slice.slice(2, -2);
  for (const sw of BEAR_HIGHLIGHT_SWATCHES) {
    if (sw.emoji && inner.startsWith(sw.emoji)) {
      inner = inner.slice(sw.emoji.length);
      break;
    }
  }
  const replacement =
    nextColor === null
      ? inner
      : `==${BEAR_HIGHLIGHT_SWATCHES.find((s) => s.color === nextColor)?.emoji ?? ''}${inner}==`;
  return blockRaw.slice(0, start) + replacement + blockRaw.slice(end);
}

function setCustomHighlightRanges(name: string, ranges: Range[]): () => void {
  const g = typeof globalThis !== 'undefined'
    ? (globalThis as {
        CSS?: { highlights?: { set: (k: string, h: unknown) => void; delete: (k: string) => void } };
        Highlight?: new (...r: Range[]) => unknown;
      })
    : undefined;
  const highlights = g?.CSS?.highlights;
  const Ctor = g?.Highlight;
  if (!highlights || !Ctor) return () => {};
  if (ranges.length > 0) highlights.set(name, new Ctor(...ranges));
  else highlights.delete(name);
  return () => {
    highlights.delete(name);
  };
}

interface DocUndoCursor {
  activeIndex: number | null;
  selStart: number;
  selEnd: number;
  virtualEmptyIndex: number | null;
}

interface DocUndoFrame extends DocUndoCursor {
  value: string;
  ts: number;
  kind: 'typing' | 'boundary';
}

const DOC_UNDO_MAX = 200;
const DOC_UNDO_COALESCE_MS = 450;
const TEXT_DRAG_MIME = 'application/x-qipao-md-range';

interface TextDragPayload {
  startBlock: number;
  startOffset: number;
  endBlock: number;
  endOffset: number;
  globalStart: number;
  globalEnd: number;
  rawMarkdown: string;
  plainText: string;
  isFullBlocks: boolean;
}

type TextDropHint =
  | { kind: 'block'; insertAt: number; top: number; isCopy: boolean }
  | { kind: 'inline'; blockIndex: number; offset: number; left: number; top: number; height: number; isCopy: boolean };

function isPointInsideDomSelection(clientX: number, clientY: number): boolean {
  if (typeof window === 'undefined') return false;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  const rects = range.getClientRects();
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i]!;
    if (r.width <= 0 && r.height <= 0) continue;
    if (
      clientX >= r.left - 2 &&
      clientX <= r.right + 2 &&
      clientY >= r.top - 2 &&
      clientY <= r.bottom + 2
    ) {
      return true;
    }
  }
  return false;
}

function mapGlobalOffsetToBlock(
  blocks: ReadonlyArray<{ before: string; raw: string }>,
  globalOffset: number,
): { index: number; offset: number } {
  let cursor = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i]!;
    const start = cursor + b.before.length;
    const end = start + b.raw.length;
    if (globalOffset <= end || i === blocks.length - 1) {
      return {
        index: i,
        offset: Math.max(0, Math.min(b.raw.length, globalOffset - start)),
      };
    }
    cursor = end;
  }
  return { index: 0, offset: 0 };
}

function countExtraBlankLines(sep: string): number {
  const nlCount = sep.match(/\n/g)?.length ?? 0;
  return Math.max(0, nlCount - 2);
}

function countLeadingBlankLines(sep: string): number {
  return sep.match(/\n/g)?.length ?? 0;
}

function countBlankLinesFor(sep: string, insertAt: number): number {
  return insertAt === 0 ? countLeadingBlankLines(sep) : countExtraBlankLines(sep);
}

function formatBlankLinesFor(count: number, insertAt: number): string {
  const safe = Math.max(0, count);
  return insertAt === 0 ? '\n'.repeat(safe) : `\n\n${'\n'.repeat(safe)}`;
}

/** Seal an unclosed fenced code/math block before inserting content or blank lines below it. */
function closeUnclosedFenceBlock(block: DocBlock | undefined): DocBlock | null {
  if (!block) return null;
  if (block.kind === 'code') {
    const fence = inspectActiveCodeFenceBounds(block.raw);
    if (fence && !fence.hasClosingFence) {
      const nextRaw = `${block.raw}\n${fence.marker}`;
      return { ...classifyBlock(nextRaw), raw: nextRaw, before: block.before };
    }
  }
  if (block.kind === 'math') {
    const mathFence = inspectActiveMathFenceBounds(block.raw);
    if (mathFence && !mathFence.isSingleLine && !mathFence.hasClosingFence) {
      const nextRaw = `${block.raw}\n$$`;
      return { ...classifyBlock(nextRaw), raw: nextRaw, before: block.before };
    }
  }
  return null;
}

function sealPrecedingFenceInBlocks(
  blocks: ReadonlyArray<DocBlock>,
  insertAt: number,
): DocBlock[] {
  if (insertAt <= 0 || insertAt > blocks.length) return blocks.slice();
  const sealed = closeUnclosedFenceBlock(blocks[insertAt - 1]);
  if (!sealed) return blocks.slice();
  return blocks.map((b, i) => (i === insertAt - 1 ? sealed : b));
}

function resolveUndoRedoShortcut(ev: KeyboardEvent): 'undo' | 'redo' | null {
  if (ev.altKey) return null;
  const k = ev.key.toLowerCase();
  const code = ev.code;
  if ((ev.metaKey || ev.ctrlKey) && (k === 'z' || code === 'KeyZ')) {
    return ev.shiftKey ? 'redo' : 'undo';
  }
  if (!ev.metaKey && ev.ctrlKey && !ev.shiftKey && (k === 'y' || code === 'KeyY')) {
    return 'redo';
  }
  return null;
}

function applyFormatCommandToState(
  state: MarkdownEditState,
  cmd: MarkdownFormatCommand,
  docMarkdown?: string,
): MarkdownEditState {
  switch (cmd) {
    case 'bold':
      return toggleBold(state);
    case 'italic':
      return toggleItalic(state);
    case 'underline':
      return toggleUnderline(state);
    case 'strike':
      return toggleStrikethrough(state);
    case 'highlight':
      return toggleHighlight(state);
    case 'code':
      return toggleInlineCode(state);
    case 'inlineMath':
      return toggleInlineMath(state);
    case 'mathBlock':
      return wrapMathBlock(state);
    case 'link':
      return applyLink(state);
    case 'h1':
      return toggleHeading(state, 1);
    case 'h2':
      return toggleHeading(state, 2);
    case 'h3':
      return toggleHeading(state, 3);
    case 'quote':
      return toggleQuote(state);
    case 'list':
      return toggleBulletList(state);
    case 'ol':
      return toggleOrderedList(state);
    case 'todo':
      return toggleTodoList(state);
    case 'codeBlock':
      return wrapCodeBlock(state);
    case 'hr':
      return insertHorizontalRule(state);
    case 'wikilink':
      return applyWikiLink(state);
    case 'footnote':
      return insertFootnote(state, nextFootnoteLabel(docMarkdown ?? state.value));
  }
}

function resolveBlockFormatShortcut(ev: KeyboardEvent | React.KeyboardEvent): MarkdownFormatCommand | null {
  const k = ev.key.toLowerCase();
  const code = ev.code;
  if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey && (k === 't' || code === 'KeyT')) {
    return 'todo';
  }
  if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey && (k === 'l' || code === 'KeyL')) {
    return 'list';
  }
  if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && ev.shiftKey && (k === 'l' || code === 'KeyL')) {
    return 'ol';
  }
  if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && !ev.altKey && (k === 'e' || code === 'KeyE')) {
    return 'footnote';
  }
  if (ev.metaKey && ev.altKey && !ev.ctrlKey && !ev.shiftKey && (k === 'c' || code === 'KeyC')) {
    return 'code';
  }
  if (ev.metaKey && ev.ctrlKey && !ev.altKey && !ev.shiftKey && (k === 'c' || code === 'KeyC')) {
    return 'codeBlock';
  }
  if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey && (k === 'd' || code === 'KeyD')) {
    return 'wikilink';
  }
  return null;
}

function resolveInlineShortcut(ev: KeyboardEvent | React.KeyboardEvent): InlineFormatCommand | null {
  if (!(ev.metaKey || ev.ctrlKey) || ev.altKey) return null;
  const k = ev.key.toLowerCase();
  const code = ev.code;
  if ((k === 'm' || code === 'KeyM') && ev.shiftKey) return 'highlight';
  if ((k === 'u' || code === 'KeyU') && ev.shiftKey) return 'strike';
  if ((k === 'u' || code === 'KeyU') && !ev.shiftKey) return 'underline';
  if ((k === 'b' || code === 'KeyB') && !ev.shiftKey) return 'bold';
  if ((k === 'i' || code === 'KeyI') && !ev.shiftKey) return 'italic';
  return null;
}

function InlineSmartImage({
  src,
  alt,
  width,
  imageDims,
  deferOffscreen,
  rs,
  re,
  onClick,
}: {
  src: string;
  alt: string;
  width?: number;
  imageDims?: ImageDimMap;
  deferOffscreen: boolean;
  rs: number;
  re: number;
  onClick?: (ev: React.MouseEvent<HTMLImageElement>) => void;
}) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const resolvedMedia = useResolvedAssetUrl(src);
  const effectiveSrc = resolvedMedia.url;
  const [activatedSrc, setActivatedSrc] = useState<string | null>(() =>
    !deferOffscreen || hasPrefetchedImage(src) ? src : null,
  );
  const shouldLoadSrc = Boolean(
    effectiveSrc && (!deferOffscreen || activatedSrc === src || hasPrefetchedImage(src)),
  );

  useIsomorphicLayoutEffect(() => {
    if (!deferOffscreen || shouldLoadSrc) return;
    const unsub = subscribeImagePrefetched(src, () => setActivatedSrc(src));
    const el = imgRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setActivatedSrc(src);
      return unsub;
    }
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || 900;
    if (rect.bottom >= -900 && rect.top <= vh + 900) {
      setActivatedSrc(src);
      return unsub;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setActivatedSrc(src);
          io.disconnect();
        }
      },
      { rootMargin: '900px 0px', threshold: 0.01 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      unsub();
    };
  }, [deferOffscreen, shouldLoadSrc, src]);

  const inlineMeta = resolveCachedImageMeta(src, imageDims);
  const inlineStyle: React.CSSProperties | undefined =
    width || inlineMeta
      ? {
          ...(width
            ? { width: `${width}px`, maxWidth: '100%' }
            : inlineMeta
              ? { width: `${inlineMeta.w}px`, maxWidth: '100%' }
              : {}),
          ...(inlineMeta ? { aspectRatio: `${inlineMeta.w} / ${inlineMeta.h}`, height: 'auto' } : {}),
        }
      : undefined;

  return (
    <img
      ref={imgRef}
      src={shouldLoadSrc && effectiveSrc ? effectiveSrc : buildSizedSvgPlaceholder(inlineMeta?.w, inlineMeta?.h)}
      data-deferred-src={shouldLoadSrc ? undefined : src}
      alt={alt}
      width={inlineMeta?.w}
      height={inlineMeta?.h}
      className="qe-inline-image"
      data-rs={rs}
      data-re={re}
      style={inlineStyle}
      loading="lazy"
      decoding={deferOffscreen ? 'async' : 'sync'}
      onLoad={(ev) => {
        if (!shouldLoadSrc) return;
        const el = ev.currentTarget;
        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
          rememberImageMeta(src, el.naturalWidth, el.naturalHeight);
          markPrefetchedImage(src);
        }
      }}
      onClick={onClick}
    />
  );
}

function renderSafeInlineNodes(
  raw: string,
  nodes: LiveInlineNode[],
  handlers: {
    onWikiLinkClick?: (
      target: string,
      meta?: { inPopup?: boolean; anchor?: Element | null },
    ) => void;
    isWikiLinkResolved?: (target: string) => boolean;
    onTagClick?: (tagPath: string) => void;
    onFootnoteJump?: (id: string) => void;
    onInlineImageClick?: (src: string, alt: string) => void;
    imageDims?: ImageDimMap;
    deferOffscreen?: boolean;
  },
  keyPrefix = 'n',
  baseOffset = 0,
): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
      case 'unclosed':
        return (
          <span key={key} data-rs={baseOffset + node.start} data-re={baseOffset + node.end}>
            {raw.slice(node.start, node.end)}
          </span>
        );
      case 'escape':
        return (
          <span key={key} data-rs={baseOffset + node.charStart} data-re={baseOffset + node.charEnd}>
            {raw.slice(node.charStart, node.charEnd)}
          </span>
        );
      case 'comment':
        return null;
      case 'hashtag':
        return (
          <span
            key={key}
            className="qe-hashtag"
            data-rs={baseOffset + node.start}
            data-re={baseOffset + node.end}
            role="button"
            tabIndex={0}
            onClick={(ev) => {
              ev.stopPropagation();
              handlers.onTagClick?.(node.path);
            }}
          >
            {raw.slice(node.start, node.end)}
          </span>
        );
      case 'code':
        return (
          <code key={key} data-rs={baseOffset + node.innerStart} data-re={baseOffset + node.innerEnd}>
            {raw.slice(node.innerStart, node.innerEnd)}
          </code>
        );
      case 'math':
        return (
          <MathFormula
            key={key}
            tex={raw.slice(node.innerStart, node.innerEnd)}
            displayMode={false}
            rawStart={baseOffset + node.start}
            rawEnd={baseOffset + node.end}
          />
        );
      case 'strong':
      case 'em':
      case 'u':
      case 'del':
      case 'mark': {
        const Tag = node.type;
        return (
          <Tag
            key={key}
            {...(node.type === 'mark'
              ? {
                  'data-highlight-color': node.color,
                  'data-mark-rs': baseOffset + node.start,
                  'data-mark-re': baseOffset + node.end,
                }
              : {})}
          >
            {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
          </Tag>
        );
      }
      case 'link': {
        if (node.href.startsWith('#')) {
          return (
            <a
              key={key}
              href={node.href}
              className="qe-anchor-link"
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                scrollToHeadingSlug(ev.currentTarget, node.href);
              }}
            >
              {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
            </a>
          );
        }
        if (node.href.startsWith('/?doc=') && handlers.onWikiLinkClick) {
          const docId = node.href.slice('/?doc='.length).split('&')[0]?.trim();
          if (docId) {
            return (
              <a
                key={key}
                href={node.href}
                onClick={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  handlers.onWikiLinkClick?.(`id:${decodeURIComponent(docId)}`, {
                    inPopup: ev.metaKey || ev.ctrlKey,
                    anchor: ev.currentTarget,
                  });
                }}
              >
                {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
              </a>
            );
          }
        }
        return (
          <a
            key={key}
            href={node.href}
            rel="noopener noreferrer nofollow"
            target="_blank"
            onClick={(ev) => ev.stopPropagation()}
          >
            {renderSafeInlineNodes(raw, node.children, handlers, key, baseOffset)}
          </a>
        );
      }
      case 'wikilink': {
        const resolved = handlers.isWikiLinkResolved
          ? handlers.isWikiLinkResolved(node.target)
          : true;
        if (!resolved) {
          return (
            <span
              key={key}
              className="qe-wikilink-unresolved"
              data-rs={baseOffset + node.start}
              data-re={baseOffset + node.end}
            >
              {node.alias}
            </span>
          );
        }
        return (
          <span
            key={key}
            className="qe-wikilink"
            data-rs={baseOffset + node.start}
            data-re={baseOffset + node.end}
            role="link"
            tabIndex={0}
            onClick={(ev) => {
              ev.stopPropagation();
              handlers.onWikiLinkClick?.(node.target, {
                inPopup: ev.metaKey || ev.ctrlKey,
                anchor: ev.currentTarget,
              });
            }}
          >
            {node.alias}
          </span>
        );
      }
      case 'footnoteRef':
        return (
          <button
            key={key}
            type="button"
            className="qe-footnote-ref"
            data-rs={baseOffset + node.start}
            data-re={baseOffset + node.end}
            onClick={(ev) => {
              ev.stopPropagation();
              handlers.onFootnoteJump?.(node.id);
            }}
          >
            [{node.id}]
          </button>
        );
      case 'imageRef':
        if (isSafeLiveUrl(node.src)) {
          return (
            <InlineSmartImage
              key={key}
              src={node.src}
              alt={node.alt}
              width={node.width}
              imageDims={handlers.imageDims}
              deferOffscreen={Boolean(handlers.deferOffscreen)}
              rs={baseOffset + node.start}
              re={baseOffset + node.end}
              onClick={
                handlers.onInlineImageClick
                  ? (ev) => {
                      ev.stopPropagation();
                      handlers.onInlineImageClick?.(node.src, node.alt);
                    }
                  : undefined
              }
            />
          );
        }
        return (
          <span key={key} data-rs={baseOffset + node.start} data-re={baseOffset + node.end}>
            {node.alt || node.src}
          </span>
        );
    }
  });
}

function updateFencedCodeLanguage(raw: string, nextLang: string): string {
  const cleanLang = nextLang.replace(/[\s`~]/g, '');
  const nl = raw.indexOf('\n');
  const firstLine = nl < 0 ? raw : raw.slice(0, nl);
  const m = /^(\s{0,3}(?:`{3,}|~{3,}))(.*)$/.exec(firstLine);
  if (!m) return raw;
  const nextFirst = `${m[1]!}${cleanLang}`;
  return nl < 0 ? nextFirst : `${nextFirst}${raw.slice(nl)}`;
}

const CODE_LANGUAGE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'text' },
  { value: 'typescript', label: 'typescript' },
  { value: 'tsx', label: 'tsx' },
  { value: 'javascript', label: 'javascript' },
  { value: 'jsx', label: 'jsx' },
  { value: 'python', label: 'python' },
  { value: 'rust', label: 'rust' },
  { value: 'go', label: 'go' },
  { value: 'bash', label: 'bash' },
  { value: 'shell', label: 'shell' },
  { value: 'json', label: 'json' },
  { value: 'yaml', label: 'yaml' },
  { value: 'toml', label: 'toml' },
  { value: 'sql', label: 'sql' },
  { value: 'html', label: 'html' },
  { value: 'css', label: 'css' },
  { value: 'markdown', label: 'markdown' },
  { value: 'swift', label: 'swift' },
  { value: 'c', label: 'c' },
  { value: 'cpp', label: 'cpp' },
  { value: 'java', label: 'java' },
  { value: 'kotlin', label: 'kotlin' },
  { value: 'dockerfile', label: 'dockerfile' },
  { value: 'nginx', label: 'nginx' },
  { value: 'graphql', label: 'graphql' },
  { value: 'xml', label: 'xml' },
  { value: 'diff', label: 'diff' },
];

function CodeLanguageSelect({
  value,
  colorScheme = 'dark',
  onChange,
}: {
  value: string;
  colorScheme?: 'light' | 'dark';
  onChange: (nextLang: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const normalized = value.trim();

  const options = useMemo(() => {
    if (!normalized || CODE_LANGUAGE_OPTIONS.some((o) => o.value === normalized)) {
      return CODE_LANGUAGE_OPTIONS;
    }
    return [{ value: normalized, label: normalized }, ...CODE_LANGUAGE_OPTIONS];
  }, [normalized]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(false);
      }
    };
    const onScrollOrResize = () => setOpen(false);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  const toggleMenu = (ev: React.MouseEvent<HTMLButtonElement>) => {
    ev.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    const r = ev.currentTarget.getBoundingClientRect();
    const menuW = 160;
    const menuH = 280;
    const top = r.bottom + 4 + menuH > window.innerHeight && r.top > menuH + 8
      ? Math.max(8, r.top - menuH - 4)
      : r.bottom + 4;
    const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, r.left));
    setPos({ top, left });
    setOpen(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="qe-code-lang-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="代码语言"
        data-md-code-lang-btn=""
        onMouseDown={(ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        }}
        onClick={toggleMenu}
      >
        <span>{normalized || 'text'}</span>
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" />
        </svg>
      </button>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="qe-root qe-code-lang-menu"
          data-color-scheme={colorScheme}
          data-md-code-lang-menu=""
          role="listbox"
          aria-label="选择代码语言"
          style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
          onMouseDown={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          }}
        >
          {options.map((opt) => {
            const active = (normalized || '') === opt.value;
            return (
              <button
                key={opt.value || '__text__'}
                type="button"
                role="option"
                aria-selected={active}
                data-md-code-lang-option={opt.value || 'text'}
                className={`qe-code-lang-option${active ? ' is-active' : ''}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setOpen(false);
                  onChange(opt.value);
                }}
              >
                <span>{opt.label}</span>
                {active && (
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m3 8.5 3.2 3.2L13 4.8" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}

function CodeBlockView({
  raw,
  labels,
  onClick,
  onDelete,
}: {
  raw: string;
  labels: EditorLabels;
  onClick: (ev: React.MouseEvent<HTMLElement>) => void;
  onDelete?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const fence = inspectActiveCodeFenceBounds(raw);
  const lang = fence?.lang ?? '';

  const lineEntries: Array<{ text: string; rawStart: number }> = [];
  if (fence) {
    const bodyRaw = raw.slice(fence.bodyStart, fence.bodyEnd);
    let cursor = fence.bodyStart;
    for (const l of bodyRaw.split('\n')) {
      lineEntries.push({ text: l, rawStart: cursor });
      cursor += l.length + 1;
    }
  } else {
    let cursor = 0;
    for (const l of raw.split('\n')) {
      const m = /^(?: {4}|\t)/.exec(l);
      const stripLen = m ? m[0].length : 0;
      lineEntries.push({ text: l.slice(stripLen), rawStart: cursor + stripLen });
      cursor += l.length + 1;
    }
  }
  const codeText = lineEntries.map((e) => e.text).join('\n');

  const handleCopy = (ev: React.MouseEvent) => {
    ev.stopPropagation();
    void navigator.clipboard?.writeText(codeText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="qe-code-wrap" onClick={onClick}>
      <div className="qe-code-header">
        <span>{lang || 'text'}</span>
        <div className="qe-code-actions">
          <button type="button" className="qe-code-copy" onClick={handleCopy}>
            {copied ? labels.copiedCode : labels.copyCode}
          </button>
          {onDelete && (
            <button
              type="button"
              className="qe-code-copy qe-block-delete-btn"
              aria-label="删除代码块"
              title="删除代码块"
              data-md-code-delete=""
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={(ev) => {
                ev.stopPropagation();
                onDelete();
              }}
            >
              删除
            </button>
          )}
        </div>
      </div>
      <pre className="qe-code-pre">
        <code>
          {lineEntries.map((entry, li) => {
            let tokCursor = entry.rawStart;
            const toks = tokenizeCodeLine(entry.text, lang);
            return (
              <div key={li}>
                {toks.map((tok, ti) => {
                  const rs = tokCursor;
                  const re = rs + tok.text.length;
                  tokCursor = re;
                  return tok.kind === 'plain' ? (
                    <span key={ti} data-rs={rs} data-re={re}>
                      {tok.text}
                    </span>
                  ) : (
                    <span key={ti} className={`qe-tok-${tok.kind}`} data-rs={rs} data-re={re}>
                      {tok.text}
                    </span>
                  );
                })}
                {entry.text.length === 0 ? (
                  <span data-rs={entry.rawStart} data-re={entry.rawStart}>
                    {'\u00A0'}
                  </span>
                ) : null}
              </div>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

const INLINE_NODE_TO_CMD: Partial<Record<LiveInlineNode['type'], InlineFormatCommand>> = {
  strong: 'bold',
  em: 'italic',
  u: 'underline',
  del: 'strike',
  mark: 'highlight',
};

const INLINE_CMD_MARKER: Record<InlineFormatCommand, string> = {
  bold: '**',
  italic: '*',
  underline: '~',
  strike: '~~',
  highlight: '==',
};

export function MarkdownEditor({
  value,
  onChange,
  mode = 'live',
  readOnly = false,
  colorScheme,
  className,
  placeholder,
  labels = DEFAULT_EDITOR_LABELS,
  wikiSuggestions = [],
  isWikiLinkResolved,
  onWikiLinkClick,
  onTagClick,
  onUploadImage,
  editorRef: hostEditorRef,
  onFlush,
  onDragOverExternal,
  onDropExternal,
  onDragLeaveExternal,
  annotations,
  onRequestTagSelection,
  onAnnotationClick,
  focusedAnnotation,
  activeTagDraft = null,
  revealHighlightSyntax = false,
  selectionToolbarEnabled = true,
  measureWidth = null,
  exportMetaDefaults,
  whiteboardDocId,
  whiteboardModeMap,
  onWhiteboardModeChange,
  onOpenGallery,
  imageDims,
  imageMediaMeta,
  resolveAssetUrl,
  onDownloadAsset,
}: MarkdownEditorProps) {
  const resolverCtxValue = useMemo(
    () => ({ resolveAssetUrl, onDownloadAsset }),
    [resolveAssetUrl, onDownloadAsset],
  );
  useIsomorphicLayoutEffect(() => {
    if (imageDims) seedImageMetaCache(imageDims);
  }, [imageDims]);
  const measureStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (measureWidth === 'full') {
      return { '--qe-measure': '100%' } as React.CSSProperties;
    }
    if (typeof measureWidth === 'number' && Number.isFinite(measureWidth)) {
      const clamped = Math.max(480, Math.min(1600, Math.round(measureWidth)));
      return { '--qe-measure': `${clamped}px` } as React.CSSProperties;
    }
    return undefined;
  }, [measureWidth]);
  const effectivePlaceholder = placeholder ?? labels.placeholder;
  const editorRef = useRef<HTMLDivElement | null>(null);
  const doc = useMemo(() => parseMarkdownDocument(value), [value]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [dragOverImage, setDragOverImage] = useState(false);
  const [dropTarget, setDropTarget] = useState<{ insertAt: number; top: number } | null>(null);
  const dropTargetRef = useRef<{ insertAt: number; top: number } | null>(null);
  const dragDepthRef = useRef(0);
  const [isTextDragging, setIsTextDragging] = useState(false);
  const [textDropHint, setTextDropHint] = useState<TextDropHint | null>(null);
  const textDragRef = useRef<TextDragPayload | null>(null);
  const textDropHintRef = useRef<TextDropHint | null>(null);
  const dragSourceHighlightCleanupRef = useRef<(() => void) | null>(null);
  const clearTextDrag = useCallback(() => {
    textDragRef.current = null;
    textDropHintRef.current = null;
    setTextDropHint(null);
    setIsTextDragging(false);
    dragSourceHighlightCleanupRef.current?.();
    dragSourceHighlightCleanupRef.current = null;
  }, []);
  const clearDragImage = useCallback(() => {
    dragDepthRef.current = 0;
    dropTargetRef.current = null;
    setDropTarget(null);
    setDragOverImage(false);
    onDragLeaveExternal?.();
  }, [onDragLeaveExternal]);
  const isTextDragEvent = (ev: React.DragEvent<HTMLDivElement>) =>
    textDragRef.current !== null || Array.from(ev.dataTransfer?.types ?? []).includes(TEXT_DRAG_MIME);
  const computeDropInsertTarget = useCallback((clientY: number): { insertAt: number; top: number } | null => {
    const root = editorRef.current;
    if (!root) return null;
    const edRect = root.getBoundingClientRect();
    const rows = Array.from(
      root.querySelectorAll<HTMLElement>('.qe-block-row[data-block-index], .qe-block-row[data-active-block-index]'),
    )
      .map((el) => {
        const attr = el.getAttribute('data-block-index') ?? el.getAttribute('data-active-block-index');
        const idx = attr !== null ? Number(attr) : -1;
        return { idx, rect: el.getBoundingClientRect() };
      })
      .filter((item) => Number.isInteger(item.idx) && item.idx >= 0 && (item.rect.width > 0 || item.rect.height > 0))
      .sort((a, b) => a.idx - b.idx);
    if (rows.length === 0) {
      return { insertAt: 0, top: 12 };
    }
    for (let i = 0; i < rows.length; i += 1) {
      const cur = rows[i]!;
      if (clientY < cur.rect.top + cur.rect.height * 0.5) {
        const prev = i > 0 ? rows[i - 1]! : null;
        const y = prev ? (prev.rect.bottom + cur.rect.top) * 0.5 : Math.max(cur.rect.top - 6, edRect.top + 4);
        return { insertAt: cur.idx, top: Math.round(y - edRect.top) };
      }
    }
    const last = rows[rows.length - 1]!;
    return { insertAt: last.idx + 1, top: Math.round(last.rect.bottom - edRect.top + 6) };
  }, []);
  const isFileDragEvent = (ev: React.DragEvent<HTMLDivElement>) =>
    Array.from(ev.dataTransfer?.types ?? []).includes('Files');
  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const latestValueRef = useRef(value);
  useIsomorphicLayoutEffect(() => {
    latestValueRef.current = value;
  }, [value]);
  const [activeBlock, setActiveBlock] = useState<{ index: number; raw: string } | null>(null);
  const [virtualEmptyIndex, setVirtualEmptyIndex] = useState<number | null>(null);
  const [virtualEmptySlot, setVirtualEmptySlot] = useState<number | null>(null);
  const [virtualEmptyJoin, setVirtualEmptyJoin] = useState<'\n' | '\n\n'>('\n\n');
  const virtualEmptyPersistRef = useRef(false);
  const virtualEmptyStateRef = useRef<{
    index: number | null;
    slot: number | null;
    join: '\n' | '\n\n';
  }>({ index: null, slot: null, join: '\n\n' });
  useIsomorphicLayoutEffect(() => {
    virtualEmptyStateRef.current = {
      index: virtualEmptyIndex,
      slot: virtualEmptySlot,
      join: virtualEmptyJoin,
    };
  }, [virtualEmptyIndex, virtualEmptyJoin, virtualEmptySlot]);
  const [activeSel, setActiveSel] = useState<{
    start: number;
    end: number;
    affinity?: 'upstream' | 'downstream';
  }>({
    start: 0,
    end: 0,
  });
  const [syncRev, setSyncRev] = useState(0);
  const undoStackRef = useRef<{ stack: DocUndoFrame[]; cursor: number }>({
    stack: [
      {
        value,
        activeIndex: null,
        selStart: 0,
        selEnd: 0,
        virtualEmptyIndex: null,
        ts: 0,
        kind: 'boundary',
      },
    ],
    cursor: 0,
  });
  const [foldedHeadings, setFoldedHeadings] = useState<Set<number>>(() => new Set());
  const [headingMenu, setHeadingMenu] = useState<{
    index: number;
    anchor: HTMLButtonElement;
  } | null>(null);
  const [wikiQuery, setWikiQuery] = useState<string | null>(null);
  const [selectionFab, setSelectionFab] = useState<{
    top: number;
    left: number;
    below: boolean;
    rect: AnnotationAnchorRect;
    text: string;
    draft: AnnotationDraft | null;
    activeFormats: Record<InlineFormatCommand, boolean>;
    activeHighlightColor: BearHighlightColor | null;
  } | null>(null);
  const [highlightPaletteOpen, setHighlightPaletteOpen] = useState(false);
  const [hoveredMark, setHoveredMark] = useState<{
    blockIndex: number;
    start: number;
    end: number;
    color: BearHighlightColor;
    top: number;
    left: number;
  } | null>(null);
  const markHoverTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (markHoverTimerRef.current !== null) window.clearTimeout(markHoverTimerRef.current);
  }, []);
  const [selectionCopied, setSelectionCopied] = useState(false);
  const pendingRestoreSelRef = useRef<{
    anchorBlock: number;
    anchorOffset: number;
    focusBlock: number;
    focusOffset: number;
    expectedValue?: string;
  } | null>(null);
  const activeDragRef = useRef<{
    blockIndex: number;
    anchorOffset: number;
    crossed: boolean;
  } | null>(null);
  const marginDragRef = useRef<{
    anchor:
      | { kind: 'block'; blockIndex: number; anchorOffset: number }
      | { kind: 'blank'; insertAt: number; slot: number };
    startX: number;
    startY: number;
    started: boolean;
  } | null>(null);
  const isPointerDraggingRef = useRef(false);
  const [flashBlockIndices, setFlashBlockIndices] = useState<Set<number>>(() => new Set());
  const lastFlashNonceRef = useRef<number | null>(null);

  // Block-aware active index alignment across remote CRDT updates (zero ref reads during render).
  const activeIndex = useMemo(() => {
    if (virtualEmptyIndex !== null) return null;
    if (activeBlock === null) return null;
    if (doc.blocks.length === 0) return activeBlock.index === 0 ? 0 : null;
    if (doc.blocks[activeBlock.index]?.raw === activeBlock.raw) return activeBlock.index;
    for (let delta = 1; delta < doc.blocks.length; delta += 1) {
      const back = activeBlock.index - delta;
      if (back >= 0 && doc.blocks[back]?.raw === activeBlock.raw) return back;
      const fwd = activeBlock.index + delta;
      if (fwd < doc.blocks.length && doc.blocks[fwd]?.raw === activeBlock.raw) return fwd;
    }
    return Math.min(activeBlock.index, doc.blocks.length - 1);
  }, [doc.blocks, activeBlock, virtualEmptyIndex]);

  const foldRanges = useMemo(() => computeHeadingFoldRanges(doc.blocks), [doc.blocks]);
  const foldRangeByHeading = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of foldRanges) m.set(r.headingIndex, r.endIndex);
    return m;
  }, [foldRanges]);

  const hiddenIndices = useMemo(() => {
    const hidden = new Set<number>();
    for (const hi of foldedHeadings) {
      const end = foldRangeByHeading.get(hi);
      if (end === undefined) continue;
      for (let idx = hi + 1; idx <= end; idx += 1) hidden.add(idx);
    }
    return hidden;
  }, [foldedHeadings, foldRangeByHeading]);

  const allImageWidths = useMemo(() => {
    const widths: number[] = [];
    for (const b of doc.blocks) {
      if (b.kind === 'image') {
        const w = parseBearImageLine(b.raw)?.width;
        if (w) widths.push(w);
      }
    }
    return widths;
  }, [doc.blocks]);

  const emitLocalChange = useCallback(
    (
      nextValue: string,
      kind: 'typing' | 'boundary',
      afterCursor: DocUndoCursor,
      beforeCursor?: Partial<DocUndoCursor>,
    ) => {
      if (readOnly) return;
      const prevValue = latestValueRef.current;
      const now = Date.now();
      const hist = undoStackRef.current;
      if (nextValue !== prevValue) {
        const cur = hist.stack[hist.cursor];
        // If remote CRDT edits changed the doc since our last snapshot, anchor a fresh baseline first.
        if (!cur || cur.value !== prevValue) {
          hist.stack = hist.stack.slice(0, hist.cursor + 1);
          hist.stack.push({
            value: prevValue,
            activeIndex: beforeCursor?.activeIndex ?? null,
            selStart: beforeCursor?.selStart ?? 0,
            selEnd: beforeCursor?.selEnd ?? 0,
            virtualEmptyIndex: beforeCursor?.virtualEmptyIndex ?? null,
            ts: now,
            kind: 'boundary',
          });
          hist.cursor = hist.stack.length - 1;
        } else if (beforeCursor && cur.activeIndex === null && beforeCursor.activeIndex !== undefined) {
          hist.stack[hist.cursor] = {
            ...cur,
            activeIndex: beforeCursor.activeIndex,
            selStart: beforeCursor.selStart ?? cur.selStart,
            selEnd: beforeCursor.selEnd ?? cur.selEnd,
            virtualEmptyIndex: beforeCursor.virtualEmptyIndex ?? cur.virtualEmptyIndex,
          };
        }

        if (hist.cursor < hist.stack.length - 1) {
          hist.stack = hist.stack.slice(0, hist.cursor + 1);
        }
        const top = hist.stack[hist.cursor]!;
        const canCoalesce =
          kind === 'typing' &&
          top.kind === 'typing' &&
          hist.cursor > 0 &&
          now - top.ts <= DOC_UNDO_COALESCE_MS &&
          top.activeIndex === afterCursor.activeIndex &&
          top.virtualEmptyIndex === afterCursor.virtualEmptyIndex &&
          afterCursor.selStart === afterCursor.selEnd &&
          top.selStart === top.selEnd &&
          ((nextValue.length > top.value.length &&
            afterCursor.selStart === top.selStart + (nextValue.length - top.value.length)) ||
            (nextValue.length < top.value.length &&
              afterCursor.selStart === top.selStart - (top.value.length - nextValue.length)));

        const frame: DocUndoFrame = {
          value: nextValue,
          activeIndex: afterCursor.activeIndex,
          selStart: afterCursor.selStart,
          selEnd: afterCursor.selEnd,
          virtualEmptyIndex: afterCursor.virtualEmptyIndex,
          ts: now,
          kind,
        };
        if (canCoalesce) {
          hist.stack[hist.cursor] = frame;
        } else {
          hist.stack.push(frame);
          if (hist.stack.length > DOC_UNDO_MAX) {
            hist.stack = hist.stack.slice(hist.stack.length - DOC_UNDO_MAX);
          }
          hist.cursor = hist.stack.length - 1;
        }
      }
      latestValueRef.current = nextValue;
      onChange(nextValue);
    },
    [onChange, readOnly],
  );

  const persistPendingVirtualBlank = useCallback(
    (afterCursor?: DocUndoCursor) => {
      if (!virtualEmptyPersistRef.current || readOnly) return;
      virtualEmptyPersistRef.current = false;
      const { index: vIdx, slot: vSlot, join: vJoin } = virtualEmptyStateRef.current;
      if (vIdx === null || vSlot !== null || vIdx < 0) return;
      const curDoc = parseMarkdownDocument(latestValueRef.current);
      if (vIdx === 0 && curDoc.blocks.length === 0) return;
      const isTail = vIdx >= curDoc.blocks.length;
      const sep = isTail ? curDoc.tail : curDoc.blocks[vIdx]!.before;
      const nextExtra = (vIdx === 0 ? countLeadingBlankLines(sep) : sep.length >= 2 ? countExtraBlankLines(sep) : 0) + 1;
      const nextSep =
        isTail && vJoin === '\n' && sep === '\n'
          ? '\n\n\n'
          : formatBlankLinesFor(nextExtra, vIdx);
      const sealedBlocks = sealPrecedingFenceInBlocks(curDoc.blocks, vIdx);
      const nextMarkdown = isTail
        ? serializeMarkdownDocument({ blocks: sealedBlocks, tail: nextSep })
        : serializeMarkdownDocument({
            blocks: sealedBlocks.map((b, i) => (i === vIdx ? { ...b, before: nextSep } : b)),
            tail: curDoc.tail,
          });
      emitLocalChange(
        nextMarkdown,
        'boundary',
        afterCursor ?? { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: vIdx },
      );
    },
    [emitLocalChange, readOnly],
  );

  const setActiveIndexAt = useCallback(
    (index: number | null, raw = '') => {
      if (virtualEmptyStateRef.current.index !== null) {
        persistPendingVirtualBlank({
          activeIndex: index,
          selStart: 0,
          selEnd: 0,
          virtualEmptyIndex: null,
        });
      } else {
        virtualEmptyPersistRef.current = false;
      }
      virtualEmptyStateRef.current = { index: null, slot: null, join: '\n\n' };
      setVirtualEmptyIndex(null);
      setVirtualEmptySlot(null);
      setVirtualEmptyJoin('\n\n');
      setActiveBlock(index === null ? null : { index, raw });
    },
    [persistPendingVirtualBlank],
  );

  const restoreHistoryFrame = useCallback(
    (frame: DocUndoFrame) => {
      latestValueRef.current = frame.value;
      onChange(frame.value);
      if (mode === 'source') {
        window.requestAnimationFrame(() => {
          const ta = sourceTextareaRef.current;
          if (!ta) return;
          ta.focus({ preventScroll: true });
          const s = Math.max(0, Math.min(frame.selStart, frame.value.length));
          const e = Math.max(s, Math.min(frame.selEnd, frame.value.length));
          ta.setSelectionRange(s, e);
        });
        return;
      }
      const nextDoc = parseMarkdownDocument(frame.value);
      virtualEmptyPersistRef.current = false;
      virtualEmptyStateRef.current = { index: frame.virtualEmptyIndex, slot: null, join: '\n\n' };
      setVirtualEmptyIndex(frame.virtualEmptyIndex);
      setVirtualEmptySlot(null);
      if (frame.virtualEmptyIndex !== null) {
        setActiveSel({ start: 0, end: 0 });
        setActiveBlock({ index: frame.virtualEmptyIndex, raw: '' });
      } else if (frame.activeIndex !== null && nextDoc.blocks[frame.activeIndex]) {
        const targetRaw = nextDoc.blocks[frame.activeIndex]!.raw;
        const s = Math.max(0, Math.min(frame.selStart, targetRaw.length));
        const e = Math.max(s, Math.min(frame.selEnd, targetRaw.length));
        setActiveSel({ start: s, end: e });
        setActiveBlock({ index: frame.activeIndex, raw: targetRaw });
      } else if (frame.activeIndex === 0 && nextDoc.blocks.length === 0) {
        setActiveSel({ start: 0, end: 0 });
        setActiveBlock({ index: 0, raw: '' });
      } else {
        setActiveBlock(null);
      }
      setSyncRev((r) => r + 1);
    },
    [mode, onChange],
  );

  const handleUndo = useCallback((): boolean => {
    if (readOnly) return false;
    const hist = undoStackRef.current;
    if (hist.cursor <= 0) return false;
    hist.cursor -= 1;
    const frame = hist.stack[hist.cursor]!;
    restoreHistoryFrame(frame);
    return true;
  }, [readOnly, restoreHistoryFrame]);

  const handleRedo = useCallback((): boolean => {
    if (readOnly) return false;
    const hist = undoStackRef.current;
    if (hist.cursor >= hist.stack.length - 1) return false;
    hist.cursor += 1;
    const frame = hist.stack[hist.cursor]!;
    restoreHistoryFrame(frame);
    return true;
  }, [readOnly, restoreHistoryFrame]);

  const commitVirtualBlock = useCallback(
    (insertAt: number, nextRaw: string, selStart: number, selEnd: number, undoKind: 'typing' | 'boundary' = 'boundary') => {
      if (nextRaw.length === 0) return;
      const clampedAt = Math.max(0, Math.min(insertAt, doc.blocks.length));
      const isTail = clampedAt === doc.blocks.length;
      const canSoftJoinPrev =
        virtualEmptyJoin === '\n' &&
        clampedAt > 0 &&
        doc.blocks[clampedAt - 1]?.kind === 'paragraph' &&
        classifyBlock(nextRaw).kind === 'paragraph' &&
        !nextRaw.trimStart().startsWith('#');
      if (canSoftJoinPrev) {
        const prevIdx = clampedAt - 1;
        const prevRaw = doc.blocks[prevIdx]!.raw;
        const mergedRaw = `${prevRaw}\n${nextRaw}`;
        const nextSelStart = prevRaw.length + 1 + selStart;
        const nextSelEnd = prevRaw.length + 1 + selEnd;
        const nextBlocks = doc.blocks.map((b, i) =>
          i === prevIdx ? { ...classifyBlock(mergedRaw), raw: mergedRaw, before: b.before } : b,
        );
        const nextTail = isTail && doc.tail === '\n' ? '' : doc.tail;
        virtualEmptyPersistRef.current = false;
        virtualEmptyStateRef.current = { index: null, slot: null, join: '\n\n' };
        setVirtualEmptyIndex(null);
        setVirtualEmptySlot(null);
        setVirtualEmptyJoin('\n\n');
        setActiveSel({ start: nextSelStart, end: nextSelEnd });
        setActiveBlock({ index: prevIdx, raw: mergedRaw });
        emitLocalChange(
          serializeMarkdownDocument({ blocks: nextBlocks, tail: nextTail }),
          undoKind,
          { activeIndex: prevIdx, selStart: nextSelStart, selEnd: nextSelEnd, virtualEmptyIndex: null },
          { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
        );
        return;
      }
      const extraCount =
        clampedAt === 0
          ? doc.blocks.length > 0
            ? countLeadingBlankLines(doc.blocks[0]!.before)
            : 0
          : isTail
            ? countExtraBlankLines(doc.tail)
            : countExtraBlankLines(doc.blocks[clampedAt]!.before);
      const replacingSlot =
        extraCount > 0 && virtualEmptySlot !== null
          ? Math.max(0, Math.min(virtualEmptySlot, extraCount - 1))
          : null;
      const afterExtras = replacingSlot === null ? 0 : extraCount - 1 - replacingSlot;
      const newBefore =
        clampedAt === 0
          ? formatBlankLinesFor(replacingSlot ?? 0, 0)
          : replacingSlot !== null
            ? `\n\n${'\n'.repeat(replacingSlot)}`
            : isTail
              ? doc.tail.length >= 2
                ? doc.tail
                : '\n\n'
              : doc.blocks[clampedAt]!.before.length >= 2
                ? doc.blocks[clampedAt]!.before
                : '\n\n';
      const parsedNext = parseMarkdownDocument(nextRaw);
      const insertedBlocks =
        parsedNext.blocks.length > 1
          ? parsedNext.blocks.map((b, i) => (i === 0 ? { ...b, before: newBefore } : b))
          : [{ ...classifyBlock(nextRaw), raw: nextRaw, before: newBefore }];
      const tailExtras = parsedNext.blocks.length > 1 ? countExtraBlankLines(parsedNext.tail) : 0;
      const combinedAfterExtras = afterExtras + tailExtras;
      const nextBlocks = [
        ...sealPrecedingFenceInBlocks(doc.blocks.slice(0, clampedAt), clampedAt),
        ...insertedBlocks,
        ...doc.blocks.slice(clampedAt).map((b, i) =>
          i === 0 ? { ...b, before: `\n\n${'\n'.repeat(combinedAfterExtras)}` } : b,
        ),
      ];
      const nextTail = isTail
        ? combinedAfterExtras > 0
          ? `\n\n${'\n'.repeat(combinedAfterExtras)}`
          : parsedNext.blocks.length > 1 && parsedNext.tail.length > 0
            ? parsedNext.tail
            : ''
        : doc.tail;
      const mappedStart =
        parsedNext.blocks.length > 1
          ? mapGlobalOffsetToBlock(parsedNext.blocks, selStart)
          : { index: 0, offset: selStart };
      const mappedEnd =
        parsedNext.blocks.length > 1
          ? mapGlobalOffsetToBlock(parsedNext.blocks, selEnd)
          : { index: 0, offset: selEnd };
      const targetLocalIdx = mappedStart.index;
      const targetIdx = clampedAt + targetLocalIdx;
      const targetRaw = insertedBlocks[targetLocalIdx]!.raw;
      const ns = Math.max(0, Math.min(targetRaw.length, mappedStart.offset));
      const ne =
        mappedEnd.index === targetLocalIdx
          ? Math.max(ns, Math.min(targetRaw.length, mappedEnd.offset))
          : ns;
      virtualEmptyPersistRef.current = false;
      virtualEmptyStateRef.current = { index: null, slot: null, join: '\n\n' };
      setVirtualEmptyIndex(null);
      setVirtualEmptySlot(null);
      setVirtualEmptyJoin('\n\n');
      setActiveSel({ start: ns, end: ne });
      setActiveBlock({ index: targetIdx, raw: targetRaw });
      if (parsedNext.blocks.length > 1) setSyncRev((r) => r + 1);
      emitLocalChange(
        serializeMarkdownDocument({ blocks: nextBlocks, tail: nextTail }),
        undoKind,
        { activeIndex: targetIdx, selStart: ns, selEnd: ne, virtualEmptyIndex: null },
        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
      );
    },
    [doc, emitLocalChange, virtualEmptyJoin, virtualEmptySlot],
  );

  const isWidgetBlockAt = (bi: number): boolean => {
    const b = doc.blocks[bi];
    if (!b) return false;
    if (b.kind === 'image') return true;
    if (b.kind === 'code' && isWhiteboardCodeBlock(b.raw)) return true;
    if (!revealHighlightSyntax) {
      if (b.kind === 'table' || b.kind === 'hr' || b.kind === 'comment') return true;
      if (b.kind === 'paragraph') {
        const att = parseBearAttachmentLine(b.raw);
        if (att && isSafeLiveUrl(att.href)) return true;
        const pToks = parseInlineLiveTokens(b.raw);
        const imgs = pToks.filter((n) => n.type === 'imageRef');
        if (
          imgs.length > 0 &&
          pToks.every(
            (n) => n.type === 'imageRef' || (n.type === 'text' && b.raw.slice(n.start, n.end).trim().length === 0),
          )
        ) {
          return true;
        }
      }
    }
    return false;
  };

  const renderVirtualEmptyRow = (insertAt: number, slotIndex?: number | null) => (
    <div
      key={`b-${insertAt}-${slotIndex ?? 'end'}`}
      className="qe-block-row"
      data-kind="paragraph"
      data-md-virtual-empty=""
      data-blank-slot={slotIndex ?? undefined}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) {
          ev.currentTarget.querySelector<HTMLElement>('[data-md-block-active-input]')?.focus({ preventScroll: true });
        }
      }}
    >
      <ActiveLiveBlock
        raw=""
        initialSelStart={0}
        initialSelEnd={0}
        syncRev={syncRev}
        revealHighlightSyntax={revealHighlightSyntax}
        labels={labels}
        placeholder={doc.blocks.length === 0 ? labels.placeholder : ''}
        onChange={(nextRaw, s, e, undoKind) => commitVirtualBlock(insertAt, nextRaw, s, e, undoKind)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSplitBlock={(left, right) => {
          if (left.length > 0) {
            const isTail = insertAt === doc.blocks.length;
            const extraCount =
              insertAt === 0 && doc.blocks.length === 0
                ? 0
                : isTail
                  ? countExtraBlankLines(doc.tail)
                  : countBlankLinesFor(doc.blocks[insertAt]!.before, insertAt);
            const replacingSlot =
              extraCount > 0 && virtualEmptySlot !== null
                ? Math.max(0, Math.min(virtualEmptySlot, extraCount - 1))
                : null;
            const remainingAfter = replacingSlot === null ? 0 : extraCount - 1 - replacingSlot;
            commitVirtualBlock(insertAt, left, left.length, left.length, 'boundary');
            if (right.length === 0) {
              const nextSlot = remainingAfter > 0 ? 0 : null;
              virtualEmptyPersistRef.current = nextSlot === null;
              virtualEmptyStateRef.current = { index: insertAt + 1, slot: nextSlot, join: '\n\n' };
              setVirtualEmptyIndex(insertAt + 1);
              setVirtualEmptySlot(nextSlot);
              setVirtualEmptyJoin('\n\n');
              setActiveSel({ start: 0, end: 0 });
              setActiveBlock({ index: insertAt + 1, raw: '' });
            }
            return;
          }
          // Bear 2 mode: second Enter on a pending single-`\n` paragraph line upgrades it to a true paragraph break.
          // Between two blocks, immediately persist 2 real blank lines (`\n\n\n\n`, slot 1) so visible height grows monotonically
          // (1 -> 2 -> 3...) instead of shrinking when `data-soft-next` clears. At EOF, keep `\n` -> `\n\n` paragraph upgrade.
          if (virtualEmptyJoin === '\n') {
            if (insertAt < doc.blocks.length) {
              const curBefore = doc.blocks[insertAt]!.before;
              const curExtras = curBefore.length >= 2 ? countExtraBlankLines(curBefore) : 0;
              const nextExtras = curExtras + 2;
              const nextBefore = `\n\n${'\n'.repeat(nextExtras)}`;
              const nextSlot = curExtras + 1;
              const nextBlocks = doc.blocks.map((b, i) =>
                i === insertAt ? { ...b, before: nextBefore } : b,
              );
              virtualEmptyPersistRef.current = false;
              virtualEmptyStateRef.current = { index: insertAt, slot: nextSlot, join: '\n\n' };
              setVirtualEmptyJoin('\n\n');
              setVirtualEmptyIndex(insertAt);
              setVirtualEmptySlot(nextSlot);
              setActiveSel({ start: 0, end: 0 });
              setActiveBlock({ index: insertAt, raw: '' });
              setSyncRev((r) => r + 1);
              emitLocalChange(
                serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                'boundary',
                { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
              );
              return;
            }
            virtualEmptyPersistRef.current = true;
            virtualEmptyStateRef.current = { index: insertAt, slot: null, join: '\n\n' };
            setVirtualEmptyJoin('\n\n');
            setSyncRev((r) => r + 1);
            if (insertAt === doc.blocks.length && doc.tail === '\n') {
              emitLocalChange(
                serializeMarkdownDocument({ blocks: doc.blocks, tail: '\n\n' }),
                'boundary',
                { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
              );
            }
            return;
          }
          // Pressing Enter on a blank line appends another lossless blank line right here.
          // When entering from an Enter-created unpersisted blank row (persist flag set),
          // persist both that visible row and the newly added row so moving the caret never
          // collapses a line; bottom-canvas cursor rows keep adding 1 line above the caret.
          const curSep =
            insertAt === doc.blocks.length
              ? doc.tail
              : doc.blocks[insertAt]?.before ?? '';
          const curExtras =
            insertAt === 0
              ? countLeadingBlankLines(curSep)
              : curSep.length >= 2
                ? countExtraBlankLines(curSep)
                : 0;
          const shouldPromoteUnpersisted = virtualEmptySlot === null && virtualEmptyPersistRef.current;
          const nextExtras = shouldPromoteUnpersisted ? curExtras + 2 : curExtras + 1;
          const nextSep = formatBlankLinesFor(nextExtras, insertAt);
          const nextSlot = shouldPromoteUnpersisted
            ? curExtras + 1
            : virtualEmptySlot === null
              ? null
              : virtualEmptySlot + 1;
          virtualEmptyPersistRef.current = false;
          virtualEmptyStateRef.current = { index: insertAt, slot: nextSlot, join: '\n\n' };
          setVirtualEmptyIndex(insertAt);
          setVirtualEmptySlot(nextSlot);
          setActiveSel({ start: 0, end: 0 });
          setActiveBlock({ index: insertAt, raw: '' });
          setSyncRev((r) => r + 1);
          if (insertAt === doc.blocks.length) {
            emitLocalChange(
              serializeMarkdownDocument({
                blocks: sealPrecedingFenceInBlocks(doc.blocks, insertAt),
                tail: nextSep,
              }),
              'boundary',
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
            );
          } else {
            const nextBlocks = sealPrecedingFenceInBlocks(doc.blocks, insertAt).map((b, i) =>
              i === insertAt ? { ...b, before: nextSep } : b,
            );
            emitLocalChange(
              serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
              'boundary',
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
            );
          }
        }}
        onMergeWithPrev={
          insertAt > 0 || (insertAt === 0 && doc.blocks.length > 0 && countLeadingBlankLines(doc.blocks[0]!.before) > 0)
            ? () => {
                if (insertAt === 0 && doc.blocks.length > 0) {
                  const nextBefore = doc.blocks[0]!.before.slice(0, -1);
                  const extraAfter = countLeadingBlankLines(nextBefore);
                  const nextBlocks = doc.blocks.map((b, i) => (i === 0 ? { ...b, before: nextBefore } : b));
                  if (virtualEmptySlot === 0 || extraAfter === 0) {
                    virtualEmptyPersistRef.current = false;
                    setActiveSel({ start: 0, end: 0 });
                    setActiveIndexAt(0, doc.blocks[0]!.raw);
                    emitLocalChange(
                      serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                      'boundary',
                      { activeIndex: 0, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
                      { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: 0 },
                    );
                    return;
                  }
                  setVirtualEmptySlot((s) => (s === null ? null : Math.max(0, s - 1)));
                  setSyncRev((r) => r + 1);
                  emitLocalChange(
                    serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                    'boundary',
                    { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: 0 },
                    { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: 0 },
                  );
                  return;
                }
                // Step back one blank line at a time before jumping into the previous block.
                if (insertAt === doc.blocks.length && countExtraBlankLines(doc.tail) > 0) {
                  const nextTail = doc.tail.slice(0, -1);
                  const extraAfter = countExtraBlankLines(nextTail);
                  if (virtualEmptySlot === 0) {
                    const prevIdx = Math.min(insertAt - 1, doc.blocks.length - 1);
                    const prevRaw = doc.blocks[prevIdx]?.raw ?? '';
                    virtualEmptyPersistRef.current = false;
                    setActiveSel({ start: prevRaw.length, end: prevRaw.length });
                    setActiveIndexAt(prevIdx, prevRaw);
                    emitLocalChange(
                      serializeMarkdownDocument({ blocks: doc.blocks, tail: nextTail }),
                      'boundary',
                      { activeIndex: prevIdx, selStart: prevRaw.length, selEnd: prevRaw.length, virtualEmptyIndex: null },
                      { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                    );
                    return;
                  }
                  setVirtualEmptySlot((s) =>
                    s === null ? null : extraAfter > 0 ? Math.max(0, s - 1) : null,
                  );
                  setSyncRev((r) => r + 1);
                  emitLocalChange(
                    serializeMarkdownDocument({ blocks: doc.blocks, tail: nextTail }),
                    'boundary',
                    { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                    { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                  );
                  return;
                }
                if (insertAt < doc.blocks.length && countExtraBlankLines(doc.blocks[insertAt]!.before) > 0) {
                  const nextBefore = doc.blocks[insertAt]!.before.slice(0, -1);
                  const extraAfter = countExtraBlankLines(nextBefore);
                  const nextBlocks = doc.blocks.map((b, i) =>
                    i === insertAt ? { ...b, before: nextBefore } : b,
                  );
                  if (virtualEmptySlot === 0) {
                    const prevIdx = Math.min(insertAt - 1, doc.blocks.length - 1);
                    const prevRaw = doc.blocks[prevIdx]?.raw ?? '';
                    virtualEmptyPersistRef.current = false;
                    setActiveSel({ start: prevRaw.length, end: prevRaw.length });
                    setActiveIndexAt(prevIdx, prevRaw);
                    emitLocalChange(
                      serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                      'boundary',
                      { activeIndex: prevIdx, selStart: prevRaw.length, selEnd: prevRaw.length, virtualEmptyIndex: null },
                      { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                    );
                    return;
                  }
                  setVirtualEmptySlot((s) =>
                    s === null ? null : extraAfter > 0 ? Math.max(0, s - 1) : null,
                  );
                  setSyncRev((r) => r + 1);
                  emitLocalChange(
                    serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                    'boundary',
                    { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                    { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                  );
                  return;
                }
                const prevIdx = Math.min(insertAt - 1, doc.blocks.length - 1);
                const prevRaw = doc.blocks[prevIdx]?.raw ?? '';
                if (insertAt === doc.blocks.length && doc.tail.length > 0) {
                  emitLocalChange(
                    serializeMarkdownDocument({ blocks: doc.blocks, tail: '' }),
                    'boundary',
                    { activeIndex: prevIdx, selStart: prevRaw.length, selEnd: prevRaw.length, virtualEmptyIndex: null },
                    { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
                  );
                }
                virtualEmptyPersistRef.current = false;
                setActiveSel({ start: prevRaw.length, end: prevRaw.length });
                setActiveIndexAt(prevIdx, prevRaw);
              }
            : undefined
        }
        onDeleteAtEnd={() => {
          const isTail = insertAt >= doc.blocks.length;
          if (isTail) {
            if (countExtraBlankLines(doc.tail) <= 0) return false;
            const nextTail = doc.tail.slice(0, -1);
            const extraAfter = countExtraBlankLines(nextTail);
            if (extraAfter === 0) {
              virtualEmptyPersistRef.current = false;
              virtualEmptyStateRef.current = { index: insertAt, slot: null, join: '\n\n' };
              setVirtualEmptySlot(null);
            } else {
              setVirtualEmptySlot((s) => (s === null ? null : Math.min(s, extraAfter - 1)));
            }
            setSyncRev((r) => r + 1);
            emitLocalChange(
              serializeMarkdownDocument({ blocks: doc.blocks, tail: nextTail }),
              'boundary',
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
            );
            return true;
          }
          const curBefore = doc.blocks[insertAt]!.before;
          if (countBlankLinesFor(curBefore, insertAt) <= 0) return false;
          const nextBefore = curBefore.slice(0, -1);
          const extraAfter = countBlankLinesFor(nextBefore, insertAt);
          const nextBlocks = doc.blocks.map((b, i) =>
            i === insertAt ? { ...b, before: nextBefore } : b,
          );
          if (extraAfter === 0) {
            if (isWidgetBlockAt(insertAt)) {
              virtualEmptyPersistRef.current = false;
              setActiveIndexAt(null);
              emitLocalChange(
                serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                'boundary',
                { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
                { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
              );
              return true;
            }
            const nextRaw = doc.blocks[insertAt]!.raw;
            const nextFence = !revealHighlightSyntax
              ? inspectActiveCodeFenceBounds(nextRaw) ?? inspectActiveMathFenceBounds(nextRaw)
              : null;
            const pos = nextFence ? nextFence.bodyStart : 0;
            virtualEmptyPersistRef.current = false;
            setActiveSel({ start: pos, end: pos });
            setActiveIndexAt(insertAt, nextRaw);
            emitLocalChange(
              serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
              'boundary',
              { activeIndex: insertAt, selStart: pos, selEnd: pos, virtualEmptyIndex: null },
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
            );
            return true;
          }
          setVirtualEmptySlot((s) => (s === null ? null : Math.min(s, extraAfter - 1)));
          setSyncRev((r) => r + 1);
          emitLocalChange(
            serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
            'boundary',
            { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
            { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
          );
          return true;
        }}
        onNavigateBlock={(dir, caretX) => {
          const isTail = insertAt === doc.blocks.length;
          const extraCount = isTail
            ? countExtraBlankLines(doc.tail)
            : countBlankLinesFor(doc.blocks[insertAt]!.before, insertAt);
          if (virtualEmptySlot !== null && extraCount > 0) {
            const nextSlot = virtualEmptySlot + dir;
            if (nextSlot >= 0 && nextSlot < extraCount) {
              virtualEmptyPersistRef.current = false;
              virtualEmptyStateRef.current = { index: insertAt, slot: nextSlot, join: '\n\n' };
              setVirtualEmptySlot(nextSlot);
              setSyncRev((r) => r + 1);
              return;
            }
          }
          if (dir === -1 && insertAt > 0) {
            if (isTail && virtualEmptyJoin === '\n' && doc.tail === '\n') {
              virtualEmptyPersistRef.current = false;
              emitLocalChange(
                serializeMarkdownDocument({ blocks: doc.blocks, tail: '' }),
                'boundary',
                { activeIndex: insertAt - 1, selStart: doc.blocks[insertAt - 1]?.raw.length ?? 0, selEnd: doc.blocks[insertAt - 1]?.raw.length ?? 0, virtualEmptyIndex: null },
                { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
              );
            }
            let target = Math.min(insertAt - 1, doc.blocks.length - 1);
            while (target >= 0 && isWidgetBlockAt(target)) target -= 1;
            if (target < 0) return;
            const destBlock = doc.blocks[target]!;
            const destRaw = destBlock.raw;
            const destFence = !revealHighlightSyntax
              ? inspectActiveCodeFenceBounds(destRaw) ?? inspectActiveMathFenceBounds(destRaw)
              : null;
            let destPos = destFence ? destFence.bodyEnd : destRaw.length;
            let destAffinity: 'upstream' | 'downstream' | undefined;
            if (caretX !== undefined && !destFence && editorRef.current) {
              const destRow = editorRef.current.querySelector<HTMLElement>(
                `[data-block-index="${target}"], [data-active-block-index="${target}"]`,
              );
              const rr = destRow?.getBoundingClientRect();
              if (destRow && rr && (rr.width > 0 || rr.height > 0)) {
                const resolved = resolveBlockOffsetAtClientPoint(destRow, destBlock, target, caretX, rr.bottom - 4);
                destPos = resolved.offset;
                destAffinity = resolved.affinity;
              }
            }
            setActiveSel({ start: destPos, end: destPos, affinity: destAffinity });
            setActiveIndexAt(target, destRaw);
          } else if (dir === 1 && insertAt < doc.blocks.length) {
            let target = insertAt;
            while (target < doc.blocks.length && isWidgetBlockAt(target)) target += 1;
            if (target >= doc.blocks.length) return;
            const destBlock = doc.blocks[target]!;
            const destRaw = destBlock.raw;
            const destFence = !revealHighlightSyntax
              ? inspectActiveCodeFenceBounds(destRaw) ?? inspectActiveMathFenceBounds(destRaw)
              : null;
            let destPos = destFence ? destFence.bodyStart : 0;
            let destAffinity: 'upstream' | 'downstream' | undefined;
            if (caretX !== undefined && !destFence && editorRef.current) {
              const destRow = editorRef.current.querySelector<HTMLElement>(
                `[data-block-index="${target}"], [data-active-block-index="${target}"]`,
              );
              const rr = destRow?.getBoundingClientRect();
              if (destRow && rr && (rr.width > 0 || rr.height > 0)) {
                const resolved = resolveBlockOffsetAtClientPoint(destRow, destBlock, target, caretX, rr.top + 4);
                destPos = resolved.offset;
                destAffinity = resolved.affinity;
              }
            }
            setActiveSel({ start: destPos, end: destPos, affinity: destAffinity });
            setActiveIndexAt(target, destRaw);
          }
        }}
        onExit={() => {
          if (insertAt === doc.blocks.length && virtualEmptyJoin === '\n' && doc.tail === '\n') {
            virtualEmptyPersistRef.current = false;
            emitLocalChange(
              serializeMarkdownDocument({ blocks: doc.blocks, tail: '' }),
              'boundary',
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
            );
          }
          setActiveIndexAt(null);
        }}
        onWikiQuery={setWikiQuery}
      />
    </div>
  );

  const commitBlock = useCallback(
    (
      index: number,
      nextRaw: string,
      undoKind: 'typing' | 'boundary' = 'boundary',
      afterSel?: { start: number; end: number },
      beforeSel?: { start: number; end: number },
    ) => {
      if (readOnly) return;
      const nextDoc = replaceBlockRaw(doc, index, nextRaw);
      const s = afterSel?.start ?? activeSel.start;
      const e = afterSel?.end ?? activeSel.end;
      emitLocalChange(
        serializeMarkdownDocument(nextDoc),
        undoKind,
        { activeIndex: afterSel ? index : null, selStart: s, selEnd: e, virtualEmptyIndex: null },
        beforeSel ? { activeIndex: index, selStart: beforeSel.start, selEnd: beforeSel.end, virtualEmptyIndex: null } : undefined,
      );
    },
    [activeSel.end, activeSel.start, doc, emitLocalChange, readOnly],
  );

  // Immediately dismiss mutable edit state if permissions downgrade live (e.g. editor -> viewer).
  const [prevReadOnly, setPrevReadOnly] = useState(readOnly);
  if (prevReadOnly !== readOnly) {
    setPrevReadOnly(readOnly);
    if (readOnly) {
      virtualEmptyPersistRef.current = false;
      virtualEmptyStateRef.current = { index: null, slot: null, join: '\n\n' };
      setHeadingMenu(null);
      setActiveBlock(null);
      setVirtualEmptyIndex(null);
      setVirtualEmptySlot(null);
    }
  }

  const handleFootnoteJump = useCallback((id: string) => {
    const el = document.querySelector(`[data-md-footnote-def="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const toggleFold = (headingIdx: number) => {
    setFoldedHeadings((prev) => {
      const next = new Set(prev);
      if (next.has(headingIdx)) next.delete(headingIdx);
      else next.add(headingIdx);
      return next;
    });
  };

  const filteredWiki = useMemo(() => {
    if (wikiQuery === null || wikiSuggestions.length === 0) return [];
    const q = wikiQuery.trim().toLowerCase();
    return wikiSuggestions
      .filter((s) => !q || s.title.toLowerCase().includes(q))
      .slice(0, 8);
  }, [wikiQuery, wikiSuggestions]);

  const handleInsertImageFiles = useCallback(
    async (
      files: File[],
      placement?: { blockIndex?: number; splitStart?: number; splitEnd?: number; insertAtBlockIndex?: number },
    ) => {
      if (readOnly || !onUploadImage || files.length === 0) return;
      setUploadingCount((c) => c + files.length);
      const imageLines: string[] = [];
      try {
        for (const file of files) {
          try {
            const uploaded = await onUploadImage(file);
            if (uploaded?.url) {
              const displayFileName = uploaded.fileName || file.name || '附件';
              const mime = (uploaded.mimeType || file.type || '').toLowerCase();
              const isInlineVisual =
                (mime === 'image/png' ||
                  mime === 'image/jpeg' ||
                  mime === 'image/gif' ||
                  mime === 'image/webp' ||
                  /\.(?:png|jpe?g|gif|webp)$/i.test(uploaded.url)) &&
                !isRawPhotoUrl(uploaded.url);
              const isVideo = mime.startsWith('video/') || isVideoMediaUrl(uploaded.url);
              if (isInlineVisual || isVideo) {
                const safeAlt = (uploaded.alt ?? displayFileName.replace(/\.[^.]+$/, '') ?? '')
                  .replace(/[[\]\r\n]/g, '')
                  .slice(0, 80);
                imageLines.push(`![${safeAlt}](${uploaded.url})`);
              } else {
                const isPdf = mime === 'application/pdf' || /\.pdf(?:[?#]|$)/i.test(uploaded.url);
                imageLines.push(buildBearAttachmentLine(displayFileName, uploaded.url, isPdf ? { preview: true } : undefined));
              }
            }
          } catch {
            // Host handler surfaces error feedback
          } finally {
            setUploadingCount((c) => Math.max(0, c - 1));
          }
        }
      } catch {
        setUploadingCount(0);
      }
      if (imageLines.length === 0) return;

      const curValue = latestValueRef.current;
      if (mode === 'source') {
        const ta = sourceTextareaRef.current;
        const start = ta?.selectionStart ?? curValue.length;
        const end = ta?.selectionEnd ?? curValue.length;
        const snippet = `\n\n${imageLines.join('\n\n')}\n\n`;
        const nextVal = (curValue.slice(0, start) + snippet + curValue.slice(end)).replace(/\n{3,}/g, '\n\n');
        emitLocalChange(nextVal, 'boundary', { activeIndex: null, selStart: start + snippet.length, selEnd: start + snippet.length, virtualEmptyIndex: null });
        return;
      }

      const curDoc = parseMarkdownDocument(curValue);
      const imgBlocks = imageLines.map((line) => ({
        kind: 'image' as const,
        raw: line,
        before: '\n\n',
      }));
      if (
        placement &&
        placement.insertAtBlockIndex !== undefined &&
        placement.insertAtBlockIndex >= 0 &&
        placement.insertAtBlockIndex <= curDoc.blocks.length
      ) {
        const at = placement.insertAtBlockIndex;
        const beforeBlocks = curDoc.blocks.slice(0, at);
        const afterBlocks = curDoc.blocks.slice(at).map((b, i) =>
          i === 0 ? { ...b, before: '\n\n' } : b,
        );
        const inserted = imgBlocks.map((b, i) => ({
          ...b,
          before: beforeBlocks.length === 0 && i === 0 ? '' : '\n\n',
        }));
        const nextBlocks = [...beforeBlocks, ...inserted, ...afterBlocks];
        setVirtualEmptyIndex(null);
        setVirtualEmptySlot(null);
        setActiveIndexAt(null);
        emitLocalChange(
          serializeMarkdownDocument({ blocks: nextBlocks, tail: at === curDoc.blocks.length ? '' : curDoc.tail }),
          'boundary',
          { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
        );
        return;
      }
      if (
        placement &&
        placement.blockIndex !== undefined &&
        placement.blockIndex >= 0 &&
        placement.blockIndex < curDoc.blocks.length
      ) {
        const target = curDoc.blocks[placement.blockIndex]!;
        const s = placement.splitStart ?? target.raw.length;
        const e = placement.splitEnd ?? s;
        const left = target.raw.slice(0, s);
        const right = target.raw.slice(e);
        const beforeBlocks = curDoc.blocks.slice(0, placement.blockIndex);
        const afterBlocks = curDoc.blocks.slice(placement.blockIndex + 1);
        const middle = [
          ...(left.length > 0 ? [{ ...target, raw: left }] : []),
          ...imgBlocks.map((b, i) => ({
            ...b,
            before: beforeBlocks.length === 0 && left.length === 0 && i === 0 ? '' : '\n\n',
          })),
          ...(right.length > 0
            ? [{ kind: 'paragraph' as const, raw: right, before: '\n\n' }]
            : []),
        ];
        const nextBlocks = [...beforeBlocks, ...middle, ...afterBlocks];
        setVirtualEmptyIndex(null);
        setActiveIndexAt(null);
        emitLocalChange(
          serializeMarkdownDocument({ blocks: nextBlocks, tail: curDoc.tail }),
          'boundary',
          { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
        );
        return;
      }

      const nextBlocks = [
        ...curDoc.blocks,
        ...imgBlocks.map((b, i) => ({
          ...b,
          before: curDoc.blocks.length === 0 && i === 0 ? '' : '\n\n',
        })),
      ];
      setVirtualEmptyIndex(null);
      setVirtualEmptySlot(null);
      setActiveIndexAt(null);
      emitLocalChange(
        serializeMarkdownDocument({ blocks: nextBlocks, tail: '' }),
        'boundary',
        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      );
    },
    [emitLocalChange, mode, onUploadImage, readOnly, setActiveIndexAt],
  );

  const galleryImages = useMemo(() => extractMarkdownImages(value), [value]);
  const smartLazyImages = galleryImages.length >= SMART_LAZY_IMAGE_THRESHOLD;
  const prefetchUrlKey = useMemo(
    () => Array.from(new Set(galleryImages.map((g) => g.src))).join('\0'),
    [galleryImages],
  );
  const galleryIndexByKey = useMemo(() => {
    const map = new Map<string, number>();
    galleryImages.forEach((item, idx) => map.set(item.key, idx));
    return map;
  }, [galleryImages]);

  // Silently warm offscreen images in the background after window.load, closest to viewport first.
  useEffect(() => {
    if (!prefetchUrlKey) return;
    const baseUrls = prefetchUrlKey.split('\0').filter(Boolean);
    const displayToBase = new Map<string, string>();
    const targetUrls = baseUrls.map((u) => {
      const target = buildProgressiveImageUrls(u, imageMediaMeta?.[u], 1600).preferredPrefetchSrc;
      displayToBase.set(target, u);
      return target;
    });
    return startBackgroundImagePrefetch(targetUrls, {
      concurrency: 2,
      onDimensions: (targetUrl, w, h) => {
        const base = displayToBase.get(targetUrl) ?? targetUrl;
        rememberImageMeta(base, w, h);
        markPrefetchedImage(base);
      },
      orderUrls: (pending) => {
        const root = editorRef.current;
        if (!root) return pending;
        const centerY = (window.innerHeight || 900) * 0.5;
        const distMap = new Map<string, number>();
        const els = root.querySelectorAll<HTMLElement>(
          '[data-md-image] img, img[data-deferred-src]',
        );
        for (const el of els) {
          const u = el.getAttribute('data-deferred-src') || el.getAttribute('src') || '';
          if (!u) continue;
          const base = displayToBase.get(u) ?? u;
          if (distMap.has(base)) continue;
          const r = el.getBoundingClientRect();
          const midY = (r.top + r.bottom) * 0.5;
          distMap.set(base, Math.abs(midY - centerY));
        }
        return [...pending].sort((a, b) => {
          const ba = displayToBase.get(a) ?? a;
          const bb = displayToBase.get(b) ?? b;
          return (distMap.get(ba) ?? Infinity) - (distMap.get(bb) ?? Infinity);
        });
      },
    });
  }, [imageMediaMeta, prefetchUrlKey]);

  const inlineHandlers = {
    onWikiLinkClick,
    isWikiLinkResolved,
    onTagClick,
    onFootnoteJump: handleFootnoteJump,
    imageDims,
    deferOffscreen: smartLazyImages,
    onInlineImageClick: onOpenGallery
      ? (src: string, alt: string) => {
          const hitIdx = galleryImages.findIndex((item) => item.src === src);
          onOpenGallery({
            src,
            alt,
            blockIndex: hitIdx >= 0 ? galleryImages[hitIdx]!.blockIndex : 0,
            galleryIndex: Math.max(0, hitIdx),
          });
        }
      : undefined,
  };

  const hasActiveTextSelection = () => {
    if (typeof window === 'undefined') return false;
    const sel = window.getSelection();
    return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
  };

  // Resolve a DOM selection endpoint inside ANY rendered or active block back to `(blockIndex, rawOffset)`.
  const resolveBlockSelectionPoint = useCallback(
    (node: Node, offset: number): { index: number; offset: number } | null => {
      const root = editorRef.current;
      if (!root) return null;
      const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
      const row = el?.closest<HTMLElement>('[data-block-index], [data-active-block-index]');
      if (!row || !root.contains(row)) return null;
      const idxAttr =
        row.getAttribute('data-block-index') ?? row.getAttribute('data-active-block-index');
      if (idxAttr === null) return null;
      const index = Number(idxAttr);
      const block = doc.blocks[index];
      if (!Number.isInteger(index) || !block) return null;

      // Prefer exact raw UTF-16 offsets stamped onto rendered inline leaves (`data-rs` / `data-re`).
      const resolveLeafSpan = (leafEl: HTMLElement | null): { start: number; end: number } | null => {
        const rs = leafEl?.getAttribute('data-rs');
        const re = leafEl?.getAttribute('data-re');
        if (rs !== null && rs !== undefined && re !== null && re !== undefined) {
          return { start: Number(rs), end: Number(re) };
        }
        return null;
      };
      const parentEl =
        node.nodeType === Node.TEXT_NODE
          ? node.parentElement
          : (node as HTMLElement);
      const directSpan = resolveLeafSpan(parentEl?.closest<HTMLElement>('[data-rs][data-re]') ?? null);
      if (node.nodeType === Node.TEXT_NODE && directSpan) {
        const textLen = node.textContent?.length ?? 0;
        const clamped = Math.max(0, Math.min(offset, textLen));
        return {
          index,
          offset: Math.max(0, Math.min(block.raw.length, directSpan.start + clamped)),
        };
      }

      const contentEl =
        row.querySelector<HTMLElement>('.qe-block-rendered') ??
        row.querySelector<HTMLElement>('.qe-code-pre code') ??
        row;
      const leaves = contentEl.querySelectorAll<HTMLElement>('[data-rs][data-re]');
      if (leaves.length > 0) {
        const pt = document.createRange();
        try {
          pt.setStart(node, offset);
          pt.collapse(true);
          let lastRaw = 0;
          for (const leaf of leaves) {
            const textNode = leaf.firstChild;
            if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
            const span = resolveLeafSpan(leaf);
            if (!span) continue;
            const cmpStart = pt.comparePoint(textNode, 0);
            if (cmpStart === 1) {
              return { index, offset: Math.min(block.raw.length, lastRaw) };
            }
            const len = textNode.textContent?.length ?? 0;
            const cmpEnd = pt.comparePoint(textNode, len);
            if (cmpEnd === -1) {
              lastRaw = Math.max(lastRaw, span.end);
              continue;
            }
            return {
              index,
              offset: Math.min(block.raw.length, cmpStart === 0 ? span.start : span.end),
            };
          }
          return { index, offset: Math.min(block.raw.length, lastRaw) };
        } catch {
          // Fall through to plain offset measurement
        }
      }

      let visOffset = 0;
      try {
        const range = document.createRange();
        range.selectNodeContents(contentEl);
        range.setEnd(node, offset);
        visOffset = range.toString().length;
      } catch {
        visOffset = 0;
      }

      if (block.kind === 'heading') {
        const prefixLen = /^\s{0,3}#{1,6}[ \t]+/.exec(block.raw)?.[0].length ?? 0;
        return { index, offset: Math.min(block.raw.length, prefixLen + visOffset) };
      }
      if (block.kind === 'quote') {
        const prefixLen = /^\s{0,3}>\s?/.exec(block.raw)?.[0].length ?? 0;
        return { index, offset: Math.min(block.raw.length, prefixLen + visOffset) };
      }
      return { index, offset: Math.max(0, Math.min(block.raw.length, visOffset)) };
    },
    [doc.blocks],
  );

  // Resolve exact visual-line caret offset inside a block (handles left margin -> line start,
  // right margin -> line end even on multi-line lists/quotes/wrapped paragraphs, and middle click).
  const resolveBlockOffsetAtClientPoint = useCallback(
    (
      row: HTMLElement,
      block: { kind: string; raw: string },
      index: number,
      clientX: number,
      clientY: number,
    ): { offset: number; affinity?: 'upstream' | 'downstream' } => {
      const codeFence =
        !revealHighlightSyntax && (block.kind === 'code' || block.kind === 'math')
          ? inspectActiveCodeFenceBounds(block.raw) ?? inspectActiveMathFenceBounds(block.raw)
          : null;
      const minVisibleOffset =
        codeFence
          ? codeFence.bodyStart
          : block.kind === 'heading'
            ? /^\s{0,3}#{1,6}[ \t]+/.exec(block.raw)?.[0].length ?? 0
            : block.kind === 'quote'
              ? /^\s{0,3}>\s?/.exec(block.raw)?.[0].length ?? 0
              : 0;
      const maxVisibleOffset = codeFence ? codeFence.bodyEnd : block.raw.length;
      if (typeof document === 'undefined' || (clientX === 0 && clientY === 0)) {
        return { offset: maxVisibleOffset };
      }
      const contentEl = row.matches('.qe-block-rendered')
        ? row
        : row.querySelector<HTMLElement>('.qe-block-rendered') ?? row;
      const clampRaw = (v: number) => Math.max(minVisibleOffset, Math.min(maxVisibleOffset, v));

      const probeCaret = (x: number, y: number): { node: Node; offset: number } | null => {
        const docAny = document as Document & {
          caretPositionFromPoint?: (px: number, py: number) => { offsetNode: Node; offset: number } | null;
          caretRangeFromPoint?: (px: number, py: number) => Range | null;
        };
        if (typeof docAny.caretPositionFromPoint === 'function') {
          const pos = docAny.caretPositionFromPoint(x, y);
          if (pos?.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
        }
        if (typeof docAny.caretRangeFromPoint === 'function') {
          const r = docAny.caretRangeFromPoint(x, y);
          if (r?.startContainer) return { node: r.startContainer, offset: r.startOffset };
        }
        return null;
      };

      const leaves = Array.from(contentEl.querySelectorAll<HTMLElement>('[data-rs][data-re]'));
      interface VisualSeg {
        rs: number;
        re: number;
        left: number;
        right: number;
        top: number;
        bottom: number;
        dist: number;
        textNode: Node | null;
        wrapped: boolean;
      }
      const segs: VisualSeg[] = [];
      for (const leaf of leaves) {
        if (leaf.getAttribute('contenteditable') === 'false') continue;
        const rsAttr = leaf.getAttribute('data-rs');
        const reAttr = leaf.getAttribute('data-re');
        if (rsAttr === null || reAttr === null) continue;
        const rs = Number(rsAttr);
        const re = Number(reAttr);
        const textNode = leaf.firstChild;
        let lineRects: DOMRect[] = [];
        if (textNode && textNode.nodeType === Node.TEXT_NODE && (textNode.textContent?.length ?? 0) > 0) {
          try {
            const tr = document.createRange();
            tr.selectNodeContents(textNode);
            lineRects = Array.from(tr.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
          } catch {
            lineRects = [];
          }
        }
        if (lineRects.length === 0) {
          const lr = leaf.getBoundingClientRect();
          if (lr.width > 0 || lr.height > 0) lineRects = [lr];
        }
        const isWrapped = lineRects.length > 1;
        for (const lr of lineRects) {
          const inBand = clientY >= lr.top - 3 && clientY <= lr.bottom + 3;
          const dist = inBand ? 0 : Math.min(Math.abs(clientY - lr.top), Math.abs(clientY - lr.bottom));
          segs.push({
            rs,
            re,
            left: lr.left,
            right: lr.right,
            top: lr.top,
            bottom: lr.bottom,
            dist,
            textNode,
            wrapped: isWrapped,
          });
        }
      }

      if (segs.length > 0) {
        let minDist = Infinity;
        for (const s of segs) {
          if (s.dist < minDist) minDist = s.dist;
        }
        const band = segs.filter((s) => Math.abs(s.dist - minDist) <= 2);
        let leftmost = band[0]!;
        let rightmost = band[0]!;
        for (const s of band) {
          if (s.left < leftmost.left) leftmost = s;
          if (s.right > rightmost.right) rightmost = s;
        }

        const resolveWrappedEdge = (seg: VisualSeg, edge: 'start' | 'end'): number => {
          const tn = seg.textNode;
          if (!seg.wrapped || !tn || tn.nodeType !== Node.TEXT_NODE) {
            return edge === 'start' ? seg.rs : seg.re;
          }
          const len = tn.textContent?.length ?? 0;
          if (len === 0) return edge === 'start' ? seg.rs : seg.re;
          const charOnBand = (ci: number): boolean => {
            try {
              const cr = document.createRange();
              cr.setStart(tn, ci);
              cr.setEnd(tn, ci + 1);
              const r = cr.getBoundingClientRect();
              return r.bottom >= seg.top - 2 && r.top <= seg.bottom + 2 && (r.width > 0 || r.height > 0);
            } catch {
              return false;
            }
          };
          if (edge === 'start') {
            for (let i = 0; i < len; i += 1) {
              if (charOnBand(i)) return seg.rs + i;
            }
            return seg.rs;
          }
          for (let i = len - 1; i >= 0; i -= 1) {
            if (charOnBand(i)) return seg.rs + i + 1;
          }
          return seg.re;
        };

        // Far-left margin click: snap cleanly to the start of THIS visual line.
        if (clientX <= leftmost.left + 1) {
          return { offset: clampRaw(resolveWrappedEdge(leftmost, 'start')) };
        }
        // Far-right margin click (Bear-style): snap cleanly to the END of THIS visual line.
        if (clientX >= rightmost.right - 1) {
          const endOffset = clampRaw(resolveWrappedEdge(rightmost, 'end'));
          const hasLineBelow = segs.some((s) => s.top >= rightmost.bottom - 2);
          const isSoftWrapLineEnd =
            (rightmost.wrapped || hasLineBelow) &&
            endOffset > 0 &&
            endOffset < block.raw.length &&
            block.raw[endOffset] !== '\n';
          return {
            offset: endOffset,
            affinity: isSoftWrapLineEnd ? 'upstream' : undefined,
          };
        }
      }

      const rect = contentEl.getBoundingClientRect();
      const probeY =
        rect.height > 0 ? Math.max(rect.top + 1, Math.min(clientY, rect.bottom - 1)) : clientY;
      let caret = probeCaret(clientX, clientY);
      if (!caret || caret.node.nodeType !== Node.TEXT_NODE) {
        if (rect.width > 0) {
          const clampedX = Math.max(rect.left + 1, Math.min(clientX, rect.right - 1));
          caret = probeCaret(clampedX, probeY) ?? caret;
        }
      }
      if (caret) {
        const resolved = resolveBlockSelectionPoint(caret.node, caret.offset);
        if (resolved && resolved.index === index) {
          return { offset: clampRaw(resolved.offset) };
        }
      }
      if (rect.width > 0 && clientX <= rect.left + 4) return { offset: minVisibleOffset };
      return { offset: maxVisibleOffset };
    },
    [resolveBlockSelectionPoint],
  );

  // Support Backspace / Delete / Cut across multi-block rendered selections in one atomic edit.
  const deleteRenderedSelection = useCallback((): boolean => {
    if (readOnly || mode !== 'live') return false;
    const root = editorRef.current;
    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;

    const startEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const endEl =
      range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as HTMLElement)
        : range.endContainer.parentElement;
    // Single active contentEditable block already handles deletion natively.
    if (
      startEl?.closest('[data-md-block-active-input]') &&
      endEl?.closest('[data-md-block-active-input]') &&
      startEl.closest('[data-md-block-active-input]') === endEl.closest('[data-md-block-active-input]')
    ) {
      return false;
    }

    type SelEndpoint =
      | { kind: 'block'; index: number; offset: number }
      | { kind: 'blank'; insertAt: number; slot: number };
    const resolveEndpoint = (node: Node, offset: number): SelEndpoint | null => {
      const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
      const blankEl = el?.closest<HTMLElement>('[data-md-blank-line]');
      if (blankEl && root.contains(blankEl)) {
        const insertAt = Number(blankEl.getAttribute('data-blank-insert-at'));
        const slot = Number(blankEl.getAttribute('data-blank-slot'));
        if (Number.isInteger(insertAt) && Number.isInteger(slot)) {
          return { kind: 'blank', insertAt, slot };
        }
      }
      const pt = resolveBlockSelectionPoint(node, offset);
      return pt ? { kind: 'block', index: pt.index, offset: pt.offset } : null;
    };
    const ep1 = resolveEndpoint(range.startContainer, range.startOffset);
    const ep2 = resolveEndpoint(range.endContainer, range.endOffset);
    if (!ep1 || !ep2) return false;

    const epPos = (ep: SelEndpoint): [number, number, number] =>
      ep.kind === 'blank' ? [ep.insertAt, -1, ep.slot] : [ep.index, 0, ep.offset];
    const cmpEp = (a: SelEndpoint, b: SelEndpoint): number => {
      const pa = epPos(a);
      const pb = epPos(b);
      return pa[0]! - pb[0]! || pa[1]! - pb[1]! || pa[2]! - pb[2]!;
    };
    const [startEp, endEp] = cmpEp(ep1, ep2) <= 0 ? [ep1, ep2] : [ep2, ep1];

    if (startEp.kind === 'blank' || endEp.kind === 'blank') {
      const nextBlocks = doc.blocks.map((b) => ({ ...b }));
      let nextTail = doc.tail;
      const trimLeading = (insertAt: number, count: number) => {
        if (count <= 0) return;
        if (insertAt === nextBlocks.length) {
          const extras = countExtraBlankLines(nextTail);
          nextTail = `\n\n${'\n'.repeat(Math.max(0, extras - count))}`;
        } else if (nextBlocks[insertAt]) {
          const extras = countExtraBlankLines(nextBlocks[insertAt]!.before);
          nextBlocks[insertAt]!.before = `\n\n${'\n'.repeat(Math.max(0, extras - count))}`;
        }
      };
      const trimTrailing = (insertAt: number, fromSlot: number) => {
        if (insertAt === nextBlocks.length) {
          const extras = countExtraBlankLines(nextTail);
          nextTail = `\n\n${'\n'.repeat(Math.max(0, Math.min(extras, fromSlot)))}`;
        } else if (nextBlocks[insertAt]) {
          const extras = countExtraBlankLines(nextBlocks[insertAt]!.before);
          nextBlocks[insertAt]!.before = `\n\n${'\n'.repeat(Math.max(0, Math.min(extras, fromSlot)))}`;
        }
      };
      let finalBlocks = nextBlocks;
      let cursorIdx = 0;
      let cursorOff = 0;
      if (startEp.kind === 'blank' && endEp.kind === 'blank') {
        if (startEp.insertAt === endEp.insertAt) {
          trimLeading(startEp.insertAt, endEp.slot - startEp.slot + 1);
          cursorIdx = Math.max(0, Math.min(startEp.insertAt, nextBlocks.length - 1));
        } else {
          const keepBefore = startEp.insertAt === nextBlocks.length ? nextTail : nextBlocks[startEp.insertAt]!.before;
          const keepExtras = Math.min(countExtraBlankLines(keepBefore), startEp.slot);
          const before = nextBlocks.slice(0, startEp.insertAt);
          const after = nextBlocks.slice(endEp.insertAt).map((b, i) => {
            if (i !== 0) return b;
            const afterExtras = Math.max(0, countExtraBlankLines(b.before) - (endEp.slot + 1));
            return { ...b, before: before.length === 0 ? '' : `\n\n${'\n'.repeat(keepExtras + afterExtras)}` };
          });
          finalBlocks = [...before, ...after];
          cursorIdx = Math.max(0, Math.min(startEp.insertAt, finalBlocks.length - 1));
        }
      } else if (startEp.kind === 'blank' && endEp.kind === 'block') {
        const right = nextBlocks[endEp.index]!.raw.slice(endEp.offset);
        const before = nextBlocks.slice(0, startEp.insertAt);
        const keepExtras =
          startEp.insertAt < nextBlocks.length
            ? Math.min(countExtraBlankLines(nextBlocks[startEp.insertAt]!.before), startEp.slot)
            : 0;
        const after = nextBlocks.slice(endEp.index + 1);
        finalBlocks =
          right.length > 0
            ? [
                ...before,
                {
                  ...classifyBlock(right),
                  raw: right,
                  before: before.length === 0 ? '' : `\n\n${'\n'.repeat(keepExtras)}`,
                },
                ...after,
              ]
            : [
                ...before,
                ...after.map((b, i) => (i === 0 && before.length === 0 ? { ...b, before: '' } : b)),
              ];
        cursorIdx = Math.max(0, Math.min(before.length, finalBlocks.length - 1));
      } else if (startEp.kind === 'block' && endEp.kind === 'blank') {
        const left = nextBlocks[startEp.index]!.raw.slice(0, startEp.offset);
        const before = nextBlocks.slice(0, startEp.index);
        trimLeading(endEp.insertAt, endEp.slot + 1);
        trimTrailing(startEp.index + 1, 0);
        const after = nextBlocks.slice(endEp.insertAt);
        finalBlocks =
          left.length > 0
            ? [
                ...before,
                { ...classifyBlock(left), raw: left, before: nextBlocks[startEp.index]!.before },
                ...after.map((b, i) => (i === 0 ? { ...b, before: '\n\n' } : b)),
              ]
            : [
                ...before,
                ...after.map((b, i) => (i === 0 && before.length === 0 ? { ...b, before: '' } : b)),
              ];
        cursorIdx = Math.max(0, Math.min(startEp.index, finalBlocks.length - 1));
        cursorOff = left.length;
      }
      sel.removeAllRanges();
      setVirtualEmptyIndex(null);
      setVirtualEmptySlot(null);
      const nextMd = serializeMarkdownDocument({
        blocks: finalBlocks,
        tail: finalBlocks.length === 0 ? '' : nextTail,
      });
      if (finalBlocks.length > 0 && finalBlocks[cursorIdx]) {
        setActiveSel({ start: cursorOff, end: cursorOff });
        setActiveBlock({ index: cursorIdx, raw: finalBlocks[cursorIdx]!.raw });
        emitLocalChange(nextMd, 'boundary', {
          activeIndex: cursorIdx,
          selStart: cursorOff,
          selEnd: cursorOff,
          virtualEmptyIndex: null,
        });
      } else {
        setActiveSel({ start: 0, end: 0 });
        setActiveBlock({ index: 0, raw: '' });
        emitLocalChange(nextMd, 'boundary', {
          activeIndex: 0,
          selStart: 0,
          selEnd: 0,
          virtualEmptyIndex: null,
        });
      }
      return true;
    }

    const [start, end] = [startEp, endEp];

    const left = doc.blocks[start.index]!.raw.slice(0, start.offset);
    const right = doc.blocks[end.index]!.raw.slice(end.offset);
    const merged = left + right;
    const beforeBlocks = doc.blocks.slice(0, start.index);
    const afterBlocks = doc.blocks.slice(end.index + 1);
    const nextBlocks =
      merged.length > 0
        ? [
            ...beforeBlocks,
            { ...doc.blocks[start.index]!, raw: merged },
            ...afterBlocks,
          ]
        : [
            ...beforeBlocks,
            ...afterBlocks.map((b, i) => (i === 0 && beforeBlocks.length === 0 ? { ...b, before: '' } : b)),
          ];

    sel.removeAllRanges();
    setVirtualEmptyIndex(null);
    setVirtualEmptySlot(null);
    let nextCursor: DocUndoCursor = { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null };
    if (merged.length > 0) {
      setActiveSel({ start: left.length, end: left.length });
      setActiveBlock({ index: start.index, raw: merged });
      nextCursor = { activeIndex: start.index, selStart: left.length, selEnd: left.length, virtualEmptyIndex: null };
    } else if (nextBlocks.length > 0) {
      const targetIdx = Math.max(0, Math.min(start.index - 1, nextBlocks.length - 1));
      const targetRaw = nextBlocks[targetIdx]!.raw;
      setActiveSel({ start: targetRaw.length, end: targetRaw.length });
      setActiveBlock({ index: targetIdx, raw: targetRaw });
      nextCursor = { activeIndex: targetIdx, selStart: targetRaw.length, selEnd: targetRaw.length, virtualEmptyIndex: null };
    } else {
      setActiveSel({ start: 0, end: 0 });
      setActiveBlock({ index: 0, raw: '' });
      nextCursor = { activeIndex: 0, selStart: 0, selEnd: 0, virtualEmptyIndex: null };
    }
    emitLocalChange(
      serializeMarkdownDocument({ blocks: nextBlocks, tail: nextBlocks.length === 0 ? '' : doc.tail }),
      'boundary',
      nextCursor,
    );
    return true;
  }, [doc, emitLocalChange, mode, readOnly, resolveBlockSelectionPoint]);

  // Locate a raw `(blockIndex, localRawOffset)` point in the live DOM (rendered or active block).
  const locateDomPointInBlock = useCallback(
    (
      root: HTMLElement,
      blockIndex: number,
      localOffset: number,
      preferStart = false,
    ): { node: Node; offset: number } | null => {
      const row = root.querySelector<HTMLElement>(
        `[data-block-index="${blockIndex}"], [data-active-block-index="${blockIndex}"]`,
      );
      if (!row) return null;
      const leaves = Array.from(row.querySelectorAll<HTMLElement>('[data-rs][data-re]'));
      let best: { node: Node; offset: number; dist: number } | null = null;
      let boundaryHit: { node: Node; offset: number } | null = null;
      for (const leaf of leaves) {
        if (leaf.getAttribute('contenteditable') === 'false') continue;
        const rsAttr = leaf.getAttribute('data-rs');
        const reAttr = leaf.getAttribute('data-re');
        if (rsAttr === null || reAttr === null) continue;
        const rs = Number(rsAttr);
        const re = Number(reAttr);
        const textNode = leaf.firstChild;
        if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
        const len = textNode.textContent?.length ?? 0;
        if (localOffset >= rs && localOffset <= re) {
          const hit = {
            node: textNode,
            offset: rs === re ? 0 : Math.max(0, Math.min(len, localOffset - rs)),
          };
          if (preferStart && localOffset === re && rs < re) {
            boundaryHit = hit;
            continue;
          }
          return hit;
        }
        const dist = Math.min(Math.abs(localOffset - rs), Math.abs(localOffset - re));
        if (!best || dist < best.dist) {
          best = { node: textNode, offset: localOffset < rs ? 0 : len, dist };
        }
      }
      return boundaryHit ?? (best ? { node: best.node, offset: best.offset } : null);
    },
    [],
  );

  // Structural prefix length to keep outside inline wrapping (`## `, `> `, `- `, `- [ ] `, `1. `).
  const getBlockContentStart = (block: { kind: string; raw: string }): number => {
    if (block.kind === 'heading') return /^\s{0,3}#{1,6}[ \t]+/.exec(block.raw)?.[0].length ?? 0;
    if (block.kind === 'quote') return /^\s{0,3}>\s?/.exec(block.raw)?.[0].length ?? 0;
    if (block.kind === 'list') {
      return /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/.exec(block.raw)?.[0].length ?? 0;
    }
    return 0;
  };

  const inspectBlockSliceFormats = useCallback(
    (
      block: { kind: string; raw: string },
      rawS: number,
      rawE: number,
    ): {
      hasText: boolean;
      formats: Record<InlineFormatCommand, boolean>;
      highlightColor: BearHighlightColor | null;
      coveringSpans: Partial<Record<InlineFormatCommand, { start: number; end: number }>>;
    } => {
      const formats: Record<InlineFormatCommand, boolean> = {
        bold: true,
        italic: true,
        underline: true,
        strike: true,
        highlight: true,
      };
      let highlightColor: BearHighlightColor | null = null;
      let mixedHighlightColor = false;
      const coveringSpans: Partial<Record<InlineFormatCommand, { start: number; end: number }>> = {};
      const prefixLen = getBlockContentStart(block);
      const localS = Math.max(0, rawS - prefixLen);
      const localE = Math.max(0, rawE - prefixLen);
      if (localE <= localS) {
        return {
          hasText: false,
          formats: { bold: false, italic: false, underline: false, strike: false, highlight: false },
          highlightColor: null,
          coveringSpans,
        };
      }
      const body = block.raw.slice(prefixLen);
      const nodes = parseInlineLiveTokens(body);
      let hasText = false;
      const mixedNode = new Set<InlineFormatCommand>();

      const visit = (
        list: LiveInlineNode[],
        activeNodes: Partial<Record<InlineFormatCommand, { start: number; end: number; openLen: number; closeLen: number; color?: BearHighlightColor }>>,
      ) => {
        for (const node of list) {
          const cmd = INLINE_NODE_TO_CMD[node.type];
          if (cmd && 'children' in node && 'openLen' in node && 'closeLen' in node) {
            const hlColor: BearHighlightColor | undefined =
              node.type === 'mark' ? (node.color ?? 'yellow') : undefined;
            visit(node.children, {
              ...activeNodes,
              [cmd]: {
                start: node.start,
                end: node.end,
                openLen: node.openLen,
                closeLen: node.closeLen,
                ...(hlColor ? { color: hlColor } : {}),
              },
            });
            continue;
          }
          if (node.type === 'link') {
            visit(node.children, activeNodes);
            continue;
          }
          if (node.type === 'comment' || node.type === 'imageRef') continue;
          const spanStart = node.type === 'escape' ? node.charStart : node.type === 'code' ? node.innerStart : node.start;
          const spanEnd = node.type === 'escape' ? node.charEnd : node.type === 'code' ? node.innerEnd : node.end;
          if (spanEnd <= localS || spanStart >= localE) continue;
          hasText = true;
          for (const key of ['bold', 'italic', 'underline', 'strike', 'highlight'] as InlineFormatCommand[]) {
            const cov = activeNodes[key];
            if (!cov) {
              formats[key] = false;
              continue;
            }
            if (key === 'highlight' && cov.color) {
              if (highlightColor === null) highlightColor = cov.color;
              else if (highlightColor !== cov.color) mixedHighlightColor = true;
            }
            const covContentStart = cov.start + cov.openLen;
            const covContentEnd = cov.end - cov.closeLen;
            const fullyCovered = localS <= covContentStart && localE >= covContentEnd;
            const absSpan = { start: prefixLen + cov.start, end: prefixLen + cov.end };
            const existing = coveringSpans[key];
            if (!fullyCovered) {
              mixedNode.add(key);
            } else if (!existing) {
              coveringSpans[key] = absSpan;
            } else if (existing.start !== absSpan.start || existing.end !== absSpan.end) {
              mixedNode.add(key);
            }
          }
        }
      };

      visit(nodes, {});
      for (const key of mixedNode) delete coveringSpans[key];
      if (!hasText) {
        return {
          hasText: false,
          formats: { bold: false, italic: false, underline: false, strike: false, highlight: false },
          highlightColor: null,
          coveringSpans: {},
        };
      }
      return {
        hasText,
        formats,
        highlightColor: formats.highlight && !mixedHighlightColor ? highlightColor : null,
        coveringSpans,
      };
    },
    [],
  );

  const inspectSelectionFormats = useCallback(
    (
      start: { index: number; offset: number },
      end: { index: number; offset: number },
    ): {
      formats: Record<InlineFormatCommand, boolean>;
      highlightColor: BearHighlightColor | null;
    } => {
      const formats: Record<InlineFormatCommand, boolean> = {
        bold: true,
        italic: true,
        underline: true,
        strike: true,
        highlight: true,
      };
      let color: BearHighlightColor | null = null;
      let mixedColor = false;
      let anyText = false;
      for (let idx = start.index; idx <= end.index; idx += 1) {
        const b = doc.blocks[idx];
        if (!b || b.kind === 'code' || b.kind === 'image' || b.kind === 'hr' || b.kind === 'comment' || b.kind === 'table') {
          continue;
        }
        const prefixLen = getBlockContentStart(b);
        const rawS = idx === start.index ? Math.max(prefixLen, start.offset) : prefixLen;
        const rawE = idx === end.index ? Math.min(b.raw.length, end.offset) : b.raw.length;
        const info = inspectBlockSliceFormats(b, rawS, rawE);
        if (!info.hasText) continue;
        anyText = true;
        for (const cmd of ['bold', 'italic', 'underline', 'strike', 'highlight'] as InlineFormatCommand[]) {
          if (!info.formats[cmd]) formats[cmd] = false;
        }
        if (!info.formats.highlight || !info.highlightColor) mixedColor = true;
        else if (color === null) color = info.highlightColor;
        else if (color !== info.highlightColor) mixedColor = true;
      }
      if (!anyText) {
        return {
          formats: { bold: false, italic: false, underline: false, strike: false, highlight: false },
          highlightColor: null,
        };
      }
      return {
        formats,
        highlightColor: formats.highlight && !mixedColor ? color : null,
      };
    },
    [doc.blocks, inspectBlockSliceFormats],
  );

  // AST-exact inline wrap/unwrap that strips conflicting inner markers of the same command
  // so wrapping partially formatted text (e.g. `**气泡文床**是一个...`) never emits broken `****`.
  const applyAstInlineFormatToBlock = useCallback(
    (
      block: { kind: string; raw: string },
      rawS: number,
      rawE: number,
      cmd: InlineFormatCommand,
      intent: 'wrap' | 'unwrap',
      highlightColor?: BearHighlightColor,
    ): { value: string; selectionStart: number; selectionEnd: number } => {
      const marker = INLINE_CMD_MARKER[cmd];
      const replaceHighlightColor = cmd === 'highlight' && highlightColor !== undefined && intent === 'wrap';
      const prefixLen = getBlockContentStart(block);
      const localS = Math.max(0, Math.min(block.raw.length - prefixLen, rawS - prefixLen));
      const localE = Math.max(localS, Math.min(block.raw.length - prefixLen, rawE - prefixLen));
      if (localE <= localS) {
        return { value: block.raw, selectionStart: rawS, selectionEnd: rawE };
      }
      const body = block.raw.slice(prefixLen);
      const nodes = parseInlineLiveTokens(body);
      const removals: Array<[number, number]> = [];
      let openAlreadyActive = false;
      let closeAlreadyActive = false;

      const collect = (list: LiveInlineNode[]) => {
        for (const node of list) {
          const nodeCmd = INLINE_NODE_TO_CMD[node.type];
          if (nodeCmd && 'children' in node && 'openLen' in node && 'closeLen' in node) {
            if (nodeCmd === cmd) {
              const contentStart = node.start + node.openLen;
              const contentEnd = node.end - node.closeLen;
              if (intent === 'unwrap' || replaceHighlightColor) {
                if (node.end > localS && node.start < localE) {
                  removals.push([node.start, contentStart], [contentEnd, node.end]);
                }
              } else if (node.end > localS && node.start < localE) {
                if (node.start < localS && localS < contentEnd) {
                  openAlreadyActive = true;
                }
                if (contentStart < localE && localE < node.end) {
                  closeAlreadyActive = true;
                }
                if (node.start >= localS && node.start < localE) {
                  removals.push([node.start, contentStart]);
                }
                if (node.end > localS && node.end <= localE) {
                  removals.push([contentEnd, node.end]);
                }
              }
            }
            collect(node.children);
            continue;
          }
          if (node.type === 'link') {
            collect(node.children);
          }
        }
      };
      collect(nodes);

      // Sort & merge overlapping removal spans cleanly.
      removals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const merged: Array<[number, number]> = [];
      for (const span of removals) {
        if (span[1] <= span[0]) continue;
        const prev = merged[merged.length - 1];
        if (prev && span[0] <= prev[1]) {
          prev[1] = Math.max(prev[1], span[1]);
        } else {
          merged.push([span[0], span[1]]);
        }
      }

      const mapPos = (pos: number): number => {
        let shift = 0;
        for (const [rs, re] of merged) {
          if (pos <= rs) break;
          if (pos >= re) shift += re - rs;
          else {
            shift += pos - rs;
            break;
          }
        }
        return pos - shift;
      };

      let cleanBody = '';
      let cursor = 0;
      for (const [rs, re] of merged) {
        cleanBody += body.slice(cursor, rs);
        cursor = re;
      }
      cleanBody += body.slice(cursor);

      const mappedS = mapPos(localS);
      const mappedE = mapPos(localE);
      if (intent === 'unwrap') {
        const nextVal = block.raw.slice(0, prefixLen) + cleanBody;
        return {
          value: nextVal,
          selectionStart: prefixLen + mappedS,
          selectionEnd: prefixLen + mappedE,
        };
      }

      const openPrefix = openAlreadyActive
        ? ''
        : cmd === 'highlight' && highlightColor !== undefined
          ? `${marker}${BEAR_HIGHLIGHT_SWATCHES.find((s) => s.color === highlightColor)?.emoji ?? ''}`
          : marker;
      const closeSuffix = closeAlreadyActive ? '' : marker;
      const nextBody =
        cleanBody.slice(0, mappedS) +
        openPrefix +
        cleanBody.slice(mappedS, mappedE) +
        closeSuffix +
        cleanBody.slice(mappedE);
      return {
        value: block.raw.slice(0, prefixLen) + nextBody,
        selectionStart: prefixLen + mappedS + openPrefix.length,
        selectionEnd: prefixLen + mappedE + openPrefix.length,
      };
    },
    [],
  );

  // Support Bear 2 formatting (`⇧⌘M` highlight, 5-color Bear 2.3+ palette, `⌘B`, `⌘I`, `⌘U`, `⇧⌘U`)
  // across single, active, multi-block, and mixed rendered+active selections while preserving selection & toolbar.
  const applyInlineFormatToRenderedSelection = useCallback(
    (cmd: InlineFormatCommand, highlightColor?: BearHighlightColor | null): boolean => {
      if (readOnly || mode !== 'live') return false;
      const root = editorRef.current;
      const sel = typeof window !== 'undefined' ? window.getSelection() : null;
      if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return false;
      const range = sel.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;

      const p1 = resolveBlockSelectionPoint(range.startContainer, range.startOffset);
      const p2 = resolveBlockSelectionPoint(range.endContainer, range.endOffset);
      if (!p1 || !p2) return false;

      const [start, end] =
        p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset)
          ? [p1, p2]
          : [p2, p1];

      const isSingleActive =
        start.index === end.index &&
        activeIndex === start.index &&
        Boolean(
          (range.startContainer.nodeType === Node.ELEMENT_NODE
            ? (range.startContainer as HTMLElement)
            : range.startContainer.parentElement
          )?.closest('[data-md-block-active-input]'),
        );

      if (isSingleActive && doc.blocks[start.index]) {
        const curBlock = doc.blocks[start.index]!;
        const prefixLen = getBlockContentStart(curBlock);
        const s = Math.max(prefixLen, start.offset);
        const e = Math.min(curBlock.raw.length, end.offset);
        if (e <= s) return false;
        const info = inspectBlockSliceFormats(curBlock, s, e);
        const isExplicitHighlight = cmd === 'highlight' && highlightColor !== undefined;
        const intent: 'wrap' | 'unwrap' = isExplicitHighlight
          ? highlightColor === null || (info.formats.highlight && info.highlightColor === highlightColor)
            ? 'unwrap'
            : 'wrap'
          : info.formats[cmd]
            ? 'unwrap'
            : 'wrap';
        const next = applyAstInlineFormatToBlock(
          curBlock,
          s,
          e,
          cmd,
          intent,
          isExplicitHighlight && highlightColor !== null ? highlightColor : undefined,
        );
        pendingRestoreSelRef.current = {
          anchorBlock: start.index,
          anchorOffset: next.selectionStart,
          focusBlock: start.index,
          focusOffset: next.selectionEnd,
        };
        setActiveSel({ start: next.selectionStart, end: next.selectionEnd });
        setActiveIndexAt(start.index, next.value);
        setSyncRev((r) => r + 1);
        emitLocalChange(
          serializeMarkdownDocument(replaceBlockRaw(doc, start.index, next.value)),
          'boundary',
          { activeIndex: start.index, selStart: next.selectionStart, selEnd: next.selectionEnd, virtualEmptyIndex: null },
        );
        return true;
      }

      const isExplicitHighlight = cmd === 'highlight' && highlightColor !== undefined;
      const selInfo = inspectSelectionFormats(start, end);
      const shouldUnwrapAll = isExplicitHighlight
        ? highlightColor === null || selInfo.highlightColor === highlightColor
        : selInfo.formats[cmd];
      let nextStartOff = start.offset;
      let nextEndOff = end.offset;
      let changedAny = false;
      const nextBlocks = doc.blocks.map((block, idx) => {
        if (idx < start.index || idx > end.index) return block;
        if (
          block.kind === 'code' ||
          block.kind === 'math' ||
          block.kind === 'image' ||
          block.kind === 'hr' ||
          block.kind === 'comment' ||
          block.kind === 'table'
        ) {
          return block;
        }
        const prefixLen = getBlockContentStart(block);
        const s = idx === start.index ? Math.max(prefixLen, start.offset) : prefixLen;
        const e = idx === end.index ? Math.min(block.raw.length, end.offset) : block.raw.length;
        if (e <= s) return block;
        const info = inspectBlockSliceFormats(block, s, e);
        if (
          !shouldUnwrapAll &&
          !isExplicitHighlight &&
          info.hasText &&
          info.formats[cmd]
        ) {
          if (idx === start.index) nextStartOff = s;
          if (idx === end.index) nextEndOff = e;
          return block;
        }
        const next = applyAstInlineFormatToBlock(
          block,
          s,
          e,
          cmd,
          shouldUnwrapAll ? 'unwrap' : 'wrap',
          isExplicitHighlight && highlightColor !== null ? highlightColor : undefined,
        );
        if (next.value !== block.raw) changedAny = true;
        if (idx === start.index) nextStartOff = next.selectionStart;
        if (idx === end.index) nextEndOff = next.selectionEnd;
        return { ...block, raw: next.value };
      });

      if (!changedAny) return false;
      pendingRestoreSelRef.current = {
        anchorBlock: start.index,
        anchorOffset: nextStartOff,
        focusBlock: end.index,
        focusOffset: nextEndOff,
      };
      setActiveIndexAt(null);
      emitLocalChange(
        serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
        'boundary',
        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      );
      return true;
    },
    [
      activeIndex,
      applyAstInlineFormatToBlock,
      doc,
      emitLocalChange,
      inspectBlockSliceFormats,
      inspectSelectionFormats,
      mode,
      readOnly,
      resolveBlockSelectionPoint,
      setActiveIndexAt,
    ],
  );

  const blockOffsets = useMemo(() => {
    const offsets: number[] = [];
    let cursor = 0;
    for (const b of doc.blocks) {
      cursor += b.before.length;
      offsets.push(cursor);
      cursor += b.raw.length;
    }
    return offsets;
  }, [doc.blocks]);

  // Build a structured, AI/RAG-ready AnnotationDraft from the current DOM selection (text, image, or composite).
  const buildSelectionAnnotationDraft = useCallback((requireNonZeroRect = true): {
    draft: AnnotationDraft;
    rect: AnnotationAnchorRect;
  } | null => {
    if (typeof window === 'undefined' || readOnly || mode !== 'live') return null;
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;

    const fullMd = latestValueRef.current;
    const rawRect = range.getBoundingClientRect();
    const isZeroRect = rawRect.width === 0 && rawRect.height === 0;
    if (requireNonZeroRect && isZeroRect) return null;
    const fallbackEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const effRect = isZeroRect && fallbackEl ? fallbackEl.getBoundingClientRect() : rawRect;
    const rect: AnnotationAnchorRect = {
      top: effRect.top,
      left: effRect.left,
      width: effRect.width,
      height: effRect.height,
    };

    const p1 = resolveBlockSelectionPoint(range.startContainer, range.startOffset);
    const p2 = resolveBlockSelectionPoint(range.endContainer, range.endOffset);
    if (!p1 || !p2) return null;
    const [start, end] =
      p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset)
        ? [p1, p2]
        : [p2, p1];

    const startOffset = (blockOffsets[start.index] ?? 0) + start.offset;
    const endOffset = (blockOffsets[end.index] ?? 0) + end.offset;
    const isMultiBlock = start.index !== end.index;

    const selectors: AnnotationSelector[] = [];
    if (endOffset > startOffset) {
      const exact = fullMd.slice(startOffset, endOffset);
      const prefix = fullMd.slice(Math.max(0, startOffset - 32), startOffset);
      const suffix = fullMd.slice(endOffset, Math.min(fullMd.length, endOffset + 32));
      selectors.push({
        kind: isMultiBlock ? 'composite' : 'text',
        startOffset,
        endOffset,
        exact,
        prefix,
        suffix,
        blockKind: doc.blocks[start.index]?.kind,
      });
    }

    let hasImage = false;
    for (let idx = start.index; idx <= end.index; idx += 1) {
      const b = doc.blocks[idx];
      if (b?.kind === 'image') {
        const img = parseBearImageLine(b.raw);
        if (img) {
          hasImage = true;
          selectors.push({
            kind: 'image',
            startOffset: blockOffsets[idx] ?? 0,
            endOffset: (blockOffsets[idx] ?? 0) + b.raw.length,
            resourceRef: img.src,
            exact: b.raw,
            blockKind: 'image',
          });
        }
      }
    }

    const excerpt = (sel.toString().trim() || fullMd.slice(startOffset, endOffset).trim()).slice(0, 240);
    if (!excerpt && !hasImage) return null;
    const kind = isMultiBlock || hasImage ? (hasImage && start.index === end.index ? 'image' : 'composite') : 'text';
    return {
      draft: {
        kind,
        excerpt: excerpt || '图片',
        selectors,
      },
      rect,
    };
  }, [blockOffsets, doc.blocks, mode, readOnly, resolveBlockSelectionPoint]);

  // Restore DOM selection cleanly after toolbar formatting or cross-block drag handoff.
  useLayoutEffect(() => {
    const pending = pendingRestoreSelRef.current;
    if (!pending) return;
    if (pending.expectedValue !== undefined && value !== pending.expectedValue) return;
    const root = editorRef.current;
    if (!root || typeof window === 'undefined') return;
    const isForward =
      pending.anchorBlock < pending.focusBlock ||
      (pending.anchorBlock === pending.focusBlock && pending.anchorOffset <= pending.focusOffset);
    const ap = locateDomPointInBlock(root, pending.anchorBlock, pending.anchorOffset, isForward);
    const fp = locateDomPointInBlock(root, pending.focusBlock, pending.focusOffset, !isForward);
    pendingRestoreSelRef.current = null;
    if (!ap || !fp) return;
    const sel = window.getSelection();
    if (!sel) return;
    try {
      if (typeof sel.setBaseAndExtent === 'function') {
        sel.setBaseAndExtent(ap.node, ap.offset, fp.node, fp.offset);
      } else {
        const sp = isForward ? ap : fp;
        const ep = isForward ? fp : ap;
        const r = document.createRange();
        r.setStart(sp.node, sp.offset);
        r.setEnd(ep.node, ep.offset);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      document.dispatchEvent(new Event('selectionchange'));
    } catch {
      // ignore invalid range during rapid edits
    }
  }, [value, doc.blocks, activeIndex, locateDomPointInBlock]);

  const [prevMode, setPrevMode] = useState(mode);
  if (prevMode !== mode) {
    setPrevMode(mode);
    if (mode !== 'live') setSelectionFab(null);
  }

  // Decoupled live drag-selection engine (runs even when selectionToolbarEnabled=false / formatBarOpen=true):
  // - Supports free drag-selection starting anywhere in the outer `.ed-editor-scroll` margins, `.qe-editor`
  //   gutters, blank-line gaps, bottom hit zone, or empty right/left space of selectable blocks (incl. readOnly).
  // - Seamlessly promotes active-block drags across block boundaries (Bear-style).
  useEffect(() => {
    if (mode !== 'live') return;
    const isSelectableTextBlock = (block: (typeof doc.blocks)[number] | undefined): boolean => {
      if (!block) return false;
      if (block.kind === 'table' || block.kind === 'image' || block.kind === 'hr' || block.kind === 'comment') {
        return false;
      }
      if (block.kind === 'code' && isWhiteboardCodeBlock(block.raw)) return false;
      return true;
    };
    const isBlankMarginTarget = (
      root: HTMLElement,
      target: HTMLElement | null,
      clientX: number,
    ): boolean => {
      if (!target) return false;
      if (target.closest('[data-md-selection-toolbar], [data-qe-format-bar], [data-md-mark-palette], [data-md-code-lang-menu], [data-scroll-rail]')) return false;
      const scrollHost =
        root.parentElement && root.parentElement.classList.contains('ed-editor-scroll')
          ? root.parentElement
          : null;
      if (scrollHost && target === scrollHost) {
        const sr = scrollHost.getBoundingClientRect();
        if (scrollHost.clientWidth > 0 && clientX >= sr.left + scrollHost.clientWidth) return false;
        return true;
      }
      if (target === root) return true;
      if (target.hasAttribute('data-md-blank-line') || target.hasAttribute('data-md-bottom-hit-zone')) {
        return true;
      }
      if (target.matches('.qe-block-row[data-block-index], .qe-heading-wrap, ul.qe-list, ol.qe-list, li.qe-todo-item')) {
        const row = target.closest<HTMLElement>('[data-block-index]');
        const idx = row ? Number(row.getAttribute('data-block-index')) : -1;
        return Number.isInteger(idx) && isSelectableTextBlock(doc.blocks[idx]);
      }
      return false;
    };
    type DragEndpoint =
      | { kind: 'block'; index: number; offset: number; row: HTMLElement }
      | { kind: 'blank'; insertAt: number; slot: number; row: HTMLElement };
    const findDragHitAtY = (
      root: HTMLElement,
      clientY: number,
      textOnly = false,
      includeBlankLines = false,
    ): DragEndpoint | null => {
      const selector = includeBlankLines
        ? '[data-block-index], [data-active-block-index], [data-md-blank-line]'
        : '[data-block-index], [data-active-block-index]';
      const rows = Array.from(root.querySelectorAll<HTMLElement>(selector));
      let best: { ep: DragEndpoint; dist: number } | null = null;
      for (const row of rows) {
        const rr = row.getBoundingClientRect();
        if (rr.width === 0 && rr.height === 0) continue;
        const dist =
          clientY >= rr.top && clientY <= rr.bottom
            ? 0
            : Math.min(Math.abs(clientY - rr.top), Math.abs(clientY - rr.bottom));
        if (row.hasAttribute('data-md-blank-line')) {
          const insertAt = Number(row.getAttribute('data-blank-insert-at'));
          const slot = Number(row.getAttribute('data-blank-slot'));
          if (Number.isInteger(insertAt) && Number.isInteger(slot) && (!best || dist < best.dist)) {
            best = { ep: { kind: 'blank', insertAt, slot, row }, dist };
          }
          continue;
        }
        const idxAttr =
          row.getAttribute('data-block-index') ?? row.getAttribute('data-active-block-index');
        const idx = idxAttr !== null ? Number(idxAttr) : -1;
        const block = Number.isInteger(idx) ? doc.blocks[idx] : undefined;
        if (!block) continue;
        if (textOnly && !isSelectableTextBlock(block)) continue;
        if (!best || dist < best.dist) {
          best = { ep: { kind: 'block', index: idx, offset: 0, row }, dist };
        }
      }
      return best ? best.ep : null;
    };
    const findBlockHitAtY = (
      root: HTMLElement,
      clientY: number,
      textOnly = false,
    ): { row: HTMLElement; index: number; block: (typeof doc.blocks)[number] } | null => {
      const ep = findDragHitAtY(root, clientY, textOnly, false);
      if (!ep || ep.kind !== 'block') return null;
      const block = doc.blocks[ep.index];
      return block ? { row: ep.row, index: ep.index, block } : null;
    };
    const locateEndpointNode = (
      root: HTMLElement,
      ep:
        | { kind: 'block'; index: number; offset: number }
        | { kind: 'blank'; insertAt: number; slot: number },
      preferStart: boolean,
    ): { node: Node; offset: number } | null => {
      if (ep.kind === 'blank') {
        const marker = root.querySelector<HTMLElement>(
          `[data-md-blank-line][data-blank-insert-at="${ep.insertAt}"][data-blank-slot="${ep.slot}"] [data-md-blank-marker]`,
        );
        const txt = marker?.firstChild;
        if (txt && txt.nodeType === Node.TEXT_NODE) {
          return { node: txt, offset: preferStart ? 0 : (txt.textContent?.length ?? 0) };
        }
        return null;
      }
      return locateDomPointInBlock(root, ep.index, ep.offset, preferStart);
    };
    const cmpDragEp = (
      a: { kind: 'block'; index: number; offset: number } | { kind: 'blank'; insertAt: number; slot: number },
      b: { kind: 'block'; index: number; offset: number } | { kind: 'blank'; insertAt: number; slot: number },
    ): number => {
      const pa = a.kind === 'blank' ? [a.insertAt, -1, a.slot] : [a.index, 0, a.offset];
      const pb = b.kind === 'blank' ? [b.insertAt, -1, b.slot] : [b.index, 0, b.offset];
      return pa[0]! - pb[0]! || pa[1]! - pb[1]! || pa[2]! - pb[2]!;
    };
    const applyDomEndpoints = (
      root: HTMLElement,
      anchor: { kind: 'block'; index: number; offset: number } | { kind: 'blank'; insertAt: number; slot: number },
      focus: { kind: 'block'; index: number; offset: number } | { kind: 'blank'; insertAt: number; slot: number },
    ) => {
      const isForward = cmpDragEp(anchor, focus) <= 0;
      const ap = locateEndpointNode(root, anchor, isForward);
      const fp = locateEndpointNode(root, focus, !isForward);
      const sel = window.getSelection();
      if (!ap || !fp || !sel) return;
      try {
        if (typeof sel.setBaseAndExtent === 'function') {
          sel.setBaseAndExtent(ap.node, ap.offset, fp.node, fp.offset);
        } else {
          const sp = isForward ? ap : fp;
          const ep = isForward ? fp : ap;
          const r = document.createRange();
          r.setStart(sp.node, sp.offset);
          r.setEnd(ep.node, ep.offset);
          sel.removeAllRanges();
          sel.addRange(r);
        }
      } catch {
        // ignore transient DOM ranges
      }
    };
    const applyDomRange = (
      root: HTMLElement,
      anchorBlock: number,
      anchorOffset: number,
      focusBlock: number,
      focusOffset: number,
    ) => {
      applyDomEndpoints(
        root,
        { kind: 'block', index: anchorBlock, offset: anchorOffset },
        { kind: 'block', index: focusBlock, offset: focusOffset },
      );
    };
    const onMouseDown = (ev: MouseEvent) => {
      if (ev.button !== 0 || ev.shiftKey) return;
      const root = editorRef.current;
      const target = ev.target as HTMLElement | null;
      if (!root || !isBlankMarginTarget(root, target, ev.clientX)) return;
      if (isPointInsideDomSelection(ev.clientX, ev.clientY)) return;
      // Match native outside-selection click clearing since preventDefault suppresses browser collapse.
      if (ev.detail === 1) {
        window.getSelection()?.removeAllRanges();
      }
      ev.preventDefault();
    };
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-md-selection-toolbar], [data-qe-format-bar], [data-md-mark-palette]')) return;
      if (
        target?.closest(
          '[data-table-col-resizer], [data-table-col-resizer-cell], [data-table-col-grip], [data-table-row-grip]',
        )
      ) {
        activeDragRef.current = null;
        marginDragRef.current = null;
        return;
      }
      isPointerDraggingRef.current = true;
      activeDragRef.current = null;
      marginDragRef.current = null;
      if (ev.button !== 0 || ev.shiftKey) return;
      // Allow native HTML5 dragstart when pressing inside an existing non-collapsed text selection.
      if (isPointInsideDomSelection(ev.clientX, ev.clientY)) {
        isPointerDraggingRef.current = false;
        return;
      }
      const root = editorRef.current;
      if (!root) return;
      if (isBlankMarginTarget(root, target, ev.clientX)) {
        const blankRow = target?.closest<HTMLElement>('[data-md-blank-line]');
        if (blankRow && root.contains(blankRow)) {
          const insertAt = Number(blankRow.getAttribute('data-blank-insert-at'));
          const slot = Number(blankRow.getAttribute('data-blank-slot'));
          if (Number.isInteger(insertAt) && Number.isInteger(slot)) {
            marginDragRef.current = {
              anchor: { kind: 'blank', insertAt, slot },
              startX: ev.clientX,
              startY: ev.clientY,
              started: false,
            };
            return;
          }
        }
        const hit = findDragHitAtY(root, ev.clientY, true, true);
        if (hit?.kind === 'blank') {
          marginDragRef.current = {
            anchor: { kind: 'blank', insertAt: hit.insertAt, slot: hit.slot },
            startX: ev.clientX,
            startY: ev.clientY,
            started: false,
          };
          return;
        }
        if (hit?.kind === 'block') {
          const block = doc.blocks[hit.index];
          if (!block) return;
          // Never hijack clicks/micro-jitters in the empty canvas beneath or to the right of a code/math block into a selection drag.
          const rr = hit.row.getBoundingClientRect();
          const isOutsideCanvas =
            target === root ||
            Boolean(target?.hasAttribute('data-md-bottom-hit-zone')) ||
            Boolean(target?.classList.contains('ed-editor-scroll'));
          if (
            isOutsideCanvas &&
            (block.kind === 'code' || block.kind === 'math') &&
            (ev.clientY > rr.bottom + 2 || ev.clientX > rr.right + 4)
          ) {
            return;
          }
          const { offset } = resolveBlockOffsetAtClientPoint(
            hit.row,
            block,
            hit.index,
            ev.clientX,
            ev.clientY,
          );
          marginDragRef.current = {
            anchor: { kind: 'block', blockIndex: hit.index, anchorOffset: offset },
            startX: ev.clientX,
            startY: ev.clientY,
            started: false,
          };
        }
        return;
      }
      if (!readOnly) {
        const activeRow = target?.closest<HTMLElement>('[data-active-block-index]');
        if (activeRow && root.contains(activeRow)) {
          const idx = Number(activeRow.getAttribute('data-active-block-index'));
          const block = doc.blocks[idx];
          if (Number.isInteger(idx) && isSelectableTextBlock(block)) {
            const { offset } = resolveBlockOffsetAtClientPoint(
              activeRow,
              block!,
              idx,
              ev.clientX,
              ev.clientY,
            );
            activeDragRef.current = {
              blockIndex: idx,
              anchorOffset: offset,
              crossed: false,
            };
          }
        }
      }
    };
    const onPointerMove = (ev: PointerEvent) => {
      const root = editorRef.current;
      if (!root) return;
      const mDrag = marginDragRef.current;
      if (mDrag) {
        if ((ev.buttons & 1) === 0) {
          marginDragRef.current = null;
          return;
        }
        if (!mDrag.started && Math.hypot(ev.clientX - mDrag.startX, ev.clientY - mDrag.startY) < 4) {
          return;
        }
        const hit = findDragHitAtY(root, ev.clientY, true, true);
        if (!hit) return;
        const focusEp =
          hit.kind === 'blank'
            ? { kind: 'blank' as const, insertAt: hit.insertAt, slot: hit.slot }
            : (() => {
                const blk = doc.blocks[hit.index]!;
                return {
                  kind: 'block' as const,
                  index: hit.index,
                  offset: resolveBlockOffsetAtClientPoint(hit.row, blk, hit.index, ev.clientX, ev.clientY).offset,
                };
              })();
        const anchorEp =
          mDrag.anchor.kind === 'blank'
            ? mDrag.anchor
            : { kind: 'block' as const, index: mDrag.anchor.blockIndex, offset: mDrag.anchor.anchorOffset };
        mDrag.started = true;
        if (!readOnly) {
          const activeEl = root.querySelector<HTMLElement>('[data-active-block-index], [data-md-virtual-empty]');
          if (activeEl) {
            const activeAttr = activeEl.getAttribute('data-active-block-index');
            const activeIdx = activeAttr !== null ? Number(activeAttr) : -1;
            const spansActive =
              anchorEp.kind === 'blank' ||
              focusEp.kind === 'blank' ||
              anchorEp.index !== activeIdx ||
              focusEp.index !== activeIdx;
            if (spansActive) {
              if (anchorEp.kind === 'block' && focusEp.kind === 'block') {
                pendingRestoreSelRef.current = {
                  anchorBlock: anchorEp.index,
                  anchorOffset: anchorEp.offset,
                  focusBlock: focusEp.index,
                  focusOffset: focusEp.offset,
                };
                setActiveIndexAt(null);
              } else {
                setActiveIndexAt(null);
                window.requestAnimationFrame(() => {
                  const curRoot = editorRef.current;
                  if (curRoot) applyDomEndpoints(curRoot, anchorEp, focusEp);
                });
              }
              return;
            }
          }
        }
        applyDomEndpoints(root, anchorEp, focusEp);
        return;
      }
      const drag = activeDragRef.current;
      if (!drag) return;
      if ((ev.buttons & 1) === 0) {
        activeDragRef.current = null;
        return;
      }
      const hit = findBlockHitAtY(root, ev.clientY);
      if (!hit) return;
      if (!drag.crossed) {
        if (hit.index === drag.blockIndex) return;
        const activeRow = root.querySelector<HTMLElement>(
          `[data-active-block-index="${drag.blockIndex}"]`,
        );
        if (activeRow) {
          const ar = activeRow.getBoundingClientRect();
          if (ev.clientY >= ar.top - 2 && ev.clientY <= ar.bottom + 2) return;
        }
        const focusOff = resolveBlockOffsetAtClientPoint(
          hit.row,
          hit.block,
          hit.index,
          ev.clientX,
          ev.clientY,
        ).offset;
        drag.crossed = true;
        pendingRestoreSelRef.current = {
          anchorBlock: drag.blockIndex,
          anchorOffset: drag.anchorOffset,
          focusBlock: hit.index,
          focusOffset: focusOff,
        };
        setActiveIndexAt(null);
        return;
      }
      const focusOff = resolveBlockOffsetAtClientPoint(
        hit.row,
        hit.block,
        hit.index,
        ev.clientX,
        ev.clientY,
      ).offset;
      applyDomRange(root, drag.blockIndex, drag.anchorOffset, hit.index, focusOff);
    };
    const onPointerUp = () => {
      activeDragRef.current = null;
      marginDragRef.current = null;
      isPointerDraggingRef.current = false;
    };
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
    };
  }, [
    doc.blocks,
    locateDomPointInBlock,
    mode,
    readOnly,
    resolveBlockOffsetAtClientPoint,
    setActiveIndexAt,
  ]);

  // Show a zero-flicker frosted icon toolbar above settled non-collapsed selections (format + copy + tag).
  useEffect(() => {
    if (mode !== 'live' || !selectionToolbarEnabled) {
      setSelectionFab(null);
      return;
    }
    let raf = 0;
    const computeFab = () => {
      window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(() => {
        if (isPointerDraggingRef.current) return;
        const root = editorRef.current;
        const sel = window.getSelection();
        if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) {
          setSelectionFab(null);
          return;
        }
        const range = sel.getRangeAt(0);
        if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
          setSelectionFab(null);
          return;
        }
        const selectedText = sel.toString();
        const rawRects =
          typeof range.getClientRects === 'function'
            ? Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 0)
            : [];
        const lineRects = rawRects.filter((r) => r.height <= 64);
        const rects = lineRects.length > 0 ? lineRects : rawRects;
        const fallbackRect = range.getBoundingClientRect();
        let anchorRect = rects[0] ?? fallbackRect;
        let lastRect = rects[rects.length - 1] ?? fallbackRect;
        if (rects.length > 1) {
          for (const r of rects) {
            if (r.top < anchorRect.top - 2) anchorRect = r;
            if (r.bottom > lastRect.bottom + 2) lastRect = r;
          }
        }
        if (anchorRect.width === 0 && anchorRect.height === 0) {
          setSelectionFab(null);
          return;
        }
        const below = anchorRect.top < 64;
        const top = below ? lastRect.bottom + 10 : anchorRect.top - 10;
        const halfW = readOnly ? 24 : 138;
        const left = Math.max(
          halfW,
          Math.min(window.innerWidth - halfW, anchorRect.left + anchorRect.width / 2),
        );
        const p1 = resolveBlockSelectionPoint(range.startContainer, range.startOffset);
        const p2 = resolveBlockSelectionPoint(range.endContainer, range.endOffset);
        const orderedPts =
          p1 && p2
            ? p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset)
              ? ([p1, p2] as const)
              : ([p2, p1] as const)
            : null;
        const selInfo = orderedPts
          ? inspectSelectionFormats(orderedPts[0], orderedPts[1])
          : {
              formats: { bold: false, italic: false, underline: false, strike: false, highlight: false },
              highlightColor: null,
            };
        const activeFormats = selInfo.formats;
        const activeHighlightColor = selInfo.highlightColor;
        const built = !readOnly && onRequestTagSelection ? buildSelectionAnnotationDraft(true) : null;
        setSelectionFab((prev) => {
          if (!prev || prev.text !== selectedText) {
            setSelectionCopied(false);
            setHighlightPaletteOpen(false);
          }
          return {
            top,
            left,
            below,
            rect: built?.rect ?? {
              top: anchorRect.top,
              left: anchorRect.left,
              width: anchorRect.width,
              height: anchorRect.height,
            },
            text: selectedText,
            draft: built?.draft ?? null,
            activeFormats,
            activeHighlightColor,
          };
        });
      });
    };
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      // Never unmount the floating toolbar or kill selection before toolbar button clicks execute.
      if (target?.closest('[data-md-selection-toolbar], [data-qe-format-bar], [data-md-mark-palette]')) return;
      if (isPointInsideDomSelection(ev.clientX, ev.clientY)) return;
      setSelectionFab(null);
    };
    const onPointerUp = () => {
      computeFab();
    };
    const onScroll = () => computeFab();
    document.addEventListener('selectionchange', computeFab);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    const curSel = window.getSelection();
    if (!isPointerDraggingRef.current && curSel && !curSel.isCollapsed) {
      computeFab();
    }
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('selectionchange', computeFab);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [
    buildSelectionAnnotationDraft,
    inspectSelectionFormats,
    mode,
    onRequestTagSelection,
    readOnly,
    resolveBlockSelectionPoint,
    selectionToolbarEnabled,
  ]);

  const locateAnnotationTargets = useCallback(
    (root: HTMLElement, list: ReadonlyArray<EditorAnnotation>): { ranges: Range[]; blockIndices: number[] } => {
      const ranges: Range[] = [];
      const blockIndexSet = new Set<number>();
      const locatePoint = (absOffset: number): { node: Node; offset: number; blockIndex: number } | null => {
        const rows = root.querySelectorAll<HTMLElement>('[data-block-index], [data-active-block-index]');
        for (const row of rows) {
          const idxAttr =
            row.getAttribute('data-block-index') ?? row.getAttribute('data-active-block-index');
          if (idxAttr === null) continue;
          const idx = Number(idxAttr);
          const blockStart = blockOffsets[idx];
          const block = doc.blocks[idx];
          if (blockStart === undefined || !block) continue;
          const blockEnd = blockStart + block.raw.length;
          if (absOffset < blockStart || absOffset > blockEnd) continue;
          const local = absOffset - blockStart;
          const leaves = row.querySelectorAll<HTMLElement>('[data-rs][data-re]');
          for (const leaf of leaves) {
            const rs = Number(leaf.getAttribute('data-rs'));
            const re = Number(leaf.getAttribute('data-re'));
            const textNode = leaf.firstChild;
            if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
            if (local >= rs && local <= re) {
              return {
                node: textNode,
                offset: Math.max(0, Math.min(textNode.textContent?.length ?? 0, local - rs)),
                blockIndex: idx,
              };
            }
          }
        }
        return null;
      };
      const fullMd = latestValueRef.current;
      for (const ann of list) {
        for (const sel of ann.selectors) {
          if (sel.kind === 'image') {
            for (let i = 0; i < doc.blocks.length; i += 1) {
              const b = doc.blocks[i]!;
              if (b.kind === 'image') {
                const img = parseBearImageLine(b.raw);
                if ((sel.resourceRef && img?.src === sel.resourceRef) || (sel.exact && b.raw === sel.exact)) {
                  blockIndexSet.add(i);
                }
              } else if (sel.resourceRef && b.raw.includes(sel.resourceRef)) {
                const hasRef = parseInlineLiveTokens(b.raw).some(
                  (n) => n.type === 'imageRef' && n.src === sel.resourceRef,
                );
                if (hasRef) blockIndexSet.add(i);
              }
            }
            continue;
          }
          let s = sel.startOffset;
          let e = sel.endOffset;
          if (typeof sel.exact === 'string' && sel.exact.length > 0) {
            if (typeof s !== 'number' || typeof e !== 'number' || fullMd.slice(s, e) !== sel.exact) {
              const idx = fullMd.indexOf(sel.exact);
              if (idx >= 0) {
                s = idx;
                e = idx + sel.exact.length;
              }
            }
          }
          if (typeof s !== 'number' || typeof e !== 'number' || e <= s) continue;
          const sp = locatePoint(s);
          const ep = locatePoint(e);
          if (sp) blockIndexSet.add(sp.blockIndex);
          if (ep) blockIndexSet.add(ep.blockIndex);
          if (!sp || !ep) continue;
          try {
            const r = document.createRange();
            r.setStart(sp.node, sp.offset);
            r.setEnd(ep.node, ep.offset);
            if (!r.collapsed) ranges.push(r);
          } catch {
            // skip invalid range
          }
        }
      }
      return { ranges, blockIndices: Array.from(blockIndexSet).sort((a, b) => a - b) };
    },
    [blockOffsets, doc.blocks],
  );

  // Non-invasive visual underlines for annotated text spans via CSS Custom Highlight API (zero DOM mutation).
  useEffect(() => {
    if (mode !== 'live') return;
    const root = editorRef.current;
    if (!root || !annotations || annotations.length === 0) {
      return setCustomHighlightRanges('qe-annotated', []);
    }
    return setCustomHighlightRanges('qe-annotated', locateAnnotationTargets(root, annotations).ranges);
  }, [annotations, locateAnnotationTargets, mode]);

  // Preserve visual selection highlight while an external tagging PieceWindow steals input focus.
  useEffect(() => {
    const root = editorRef.current;
    if (!root || !activeTagDraft || mode !== 'live') {
      return setCustomHighlightRanges('qe-pending-selection', []);
    }
    const { ranges } = locateAnnotationTargets(root, [
      {
        id: '_pending',
        docId: '',
        tags: [],
        kind: activeTagDraft.kind,
        excerpt: activeTagDraft.excerpt,
        selectors: activeTagDraft.selectors,
        createdAt: '',
        updatedAt: '',
      },
    ]);
    return setCustomHighlightRanges('qe-pending-selection', ranges);
  }, [activeTagDraft, locateAnnotationTargets, mode]);

  // Jump-to-annotation: scroll the matched block into view and flash 3 gentle pulses.
  useEffect(() => {
    if (!focusedAnnotation || mode !== 'live') return;
    if (lastFlashNonceRef.current === focusedAnnotation.nonce) return;
    lastFlashNonceRef.current = focusedAnnotation.nonce;
    setActiveIndexAt(null);
    let clearTimer: number | null = null;
    const raf = window.requestAnimationFrame(() => {
      const root = editorRef.current;
      if (!root) return;
      const { ranges, blockIndices } = locateAnnotationTargets(root, [focusedAnnotation.annotation]);
      const firstIdx = blockIndices[0];
      if (firstIdx !== undefined) {
        const targetRow = root.querySelector<HTMLElement>(`[data-block-index="${firstIdx}"]`);
        if (targetRow && typeof targetRow.scrollIntoView === 'function') {
          targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        setFlashBlockIndices(new Set(blockIndices));
      }
      const clearFlashHighlight = setCustomHighlightRanges('qe-annotated-flash', ranges);
      clearTimer = window.setTimeout(() => {
        setFlashBlockIndices(new Set());
        clearFlashHighlight();
      }, 2150);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
    };
  }, [focusedAnnotation, locateAnnotationTargets, mode, setActiveIndexAt]);

  const insertSnippet = useCallback(
    (snippet: string, kind: 'block' | 'inline' = 'block', atBlockIndex?: number | null) => {
      if (readOnly || !snippet) return;
      const curValue = latestValueRef.current;
      if (mode === 'source') {
        const ta = sourceTextareaRef.current;
        const start = ta?.selectionStart ?? curValue.length;
        const end = ta?.selectionEnd ?? curValue.length;
        const prefix =
          kind === 'block' && start > 0 && !curValue.slice(0, start).endsWith('\n') ? '\n\n' : '';
        const suffix =
          kind === 'block' && end < curValue.length && !curValue.slice(end).startsWith('\n') ? '\n\n' : '';
        const insertion = `${prefix}${snippet}${suffix}`;
        const nextVal = curValue.slice(0, start) + insertion + curValue.slice(end);
        const caret = start + insertion.length;
        emitLocalChange(nextVal, 'boundary', { activeIndex: null, selStart: caret, selEnd: caret, virtualEmptyIndex: null });
        window.requestAnimationFrame(() => ta?.setSelectionRange(caret, caret));
        return;
      }

      const curDoc = parseMarkdownDocument(curValue);
      if (kind === 'inline' && activeIndex !== null && curDoc.blocks[activeIndex]) {
        const target = curDoc.blocks[activeIndex]!;
        const s = Math.max(0, Math.min(activeSel.start, target.raw.length));
        const e = Math.max(s, Math.min(activeSel.end, target.raw.length));
        const nextRaw = target.raw.slice(0, s) + snippet + target.raw.slice(e);
        const caret = s + snippet.length;
        setActiveSel({ start: caret, end: caret });
        setActiveIndexAt(activeIndex, nextRaw);
        emitLocalChange(
          serializeMarkdownDocument(replaceBlockRaw(curDoc, activeIndex, nextRaw)),
          'boundary',
          { activeIndex, selStart: caret, selEnd: caret, virtualEmptyIndex: null },
        );
        return;
      }

      const targetIdx =
        atBlockIndex !== undefined && atBlockIndex !== null
          ? Math.max(0, Math.min(atBlockIndex, curDoc.blocks.length))
          : activeIndex !== null
            ? Math.min(activeIndex + 1, curDoc.blocks.length)
            : curDoc.blocks.length;
      const newBlock = {
        kind: 'paragraph' as const,
        raw: snippet,
        before: targetIdx === 0 ? '' : '\n\n',
      };
      const beforeBlocks = curDoc.blocks.slice(0, targetIdx);
      const afterBlocks = curDoc.blocks.slice(targetIdx).map((b, i) =>
        i === 0 ? { ...b, before: '\n\n' } : b,
      );
      setVirtualEmptyIndex(null);
      setVirtualEmptySlot(null);
      setActiveIndexAt(null);
      emitLocalChange(
        serializeMarkdownDocument({
          blocks: [...beforeBlocks, newBlock, ...afterBlocks],
          tail: curDoc.tail,
        }),
        'boundary',
        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
      );
    },
    [activeIndex, activeSel.end, activeSel.start, emitLocalChange, mode, readOnly, setActiveIndexAt],
  );

  const applyHostFormat = useCallback(
    (cmd: MarkdownFormatCommand, highlightColor?: BearHighlightColor | null) => {
      if (readOnly) return;
      if (mode === 'source') {
        const ta = sourceTextareaRef.current;
        if (!ta) return;
        const next =
          cmd === 'highlight' && highlightColor
            ? (() => {
                const emoji = BEAR_HIGHLIGHT_SWATCHES.find((sw) => sw.color === highlightColor)?.emoji ?? '';
                const s = ta.selectionStart;
                const e = ta.selectionEnd;
                const inner = ta.value.slice(s, e);
                const open = `==${emoji}`;
                return {
                  value: ta.value.slice(0, s) + open + inner + '==' + ta.value.slice(e),
                  selectionStart: s + open.length,
                  selectionEnd: s + open.length + inner.length,
                };
              })()
            : applyFormatCommandToState(
                {
                  value: ta.value,
                  selectionStart: ta.selectionStart,
                  selectionEnd: ta.selectionEnd,
                },
                cmd,
                ta.value,
              );
        emitLocalChange(next.value, 'boundary', { activeIndex: null, selStart: next.selectionStart, selEnd: next.selectionEnd, virtualEmptyIndex: null });
        window.requestAnimationFrame(() => {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(next.selectionStart, next.selectionEnd);
        });
        return;
      }

      const curDoc = parseMarkdownDocument(latestValueRef.current);
      const root = editorRef.current;
      const domSel = typeof window !== 'undefined' ? window.getSelection() : null;
      const domRange =
        root && domSel && domSel.rangeCount > 0
          ? (() => {
              const r = domSel.getRangeAt(0);
              return root.contains(r.startContainer) && root.contains(r.endContainer) ? r : null;
            })()
          : null;
      const p1 = domRange ? resolveBlockSelectionPoint(domRange.startContainer, domRange.startOffset) : null;
      const p2 = domRange ? resolveBlockSelectionPoint(domRange.endContainer, domRange.endOffset) : null;
      const orderedSel =
        p1 && p2
          ? p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset)
            ? { start: p1, end: p2 }
            : { start: p2, end: p1 }
          : null;
      const hasNonCollapsedDomSel = Boolean(domSel && !domSel.isCollapsed && orderedSel);

      const isInlineCmd =
        cmd === 'bold' ||
        cmd === 'italic' ||
        cmd === 'underline' ||
        cmd === 'strike' ||
        cmd === 'highlight';

      // Always prefer live DOM selection over stale activeSel so EditorFormatBar and the
      // selection floating toolbar execute identically for active, rendered, and cross-block selections.
      if (isInlineCmd && hasNonCollapsedDomSel) {
        applyInlineFormatToRenderedSelection(cmd, highlightColor);
        return;
      }

      const isBlockToggleCmd =
        cmd === 'h1' ||
        cmd === 'h2' ||
        cmd === 'h3' ||
        cmd === 'quote' ||
        cmd === 'list' ||
        cmd === 'ol' ||
        cmd === 'todo';

      // Multi-block structural toggle (e.g. selecting 2 paragraphs and clicking H2 / list / todo / quote).
      if (orderedSel && orderedSel.start.index !== orderedSel.end.index && isBlockToggleCmd) {
        const skipKind = (k: string) =>
          k === 'code' || k === 'math' || k === 'image' || k === 'hr' || k === 'comment' || k === 'table';
        const listPrefixRe = /^(\s*)([-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s+/;
        const selectedLines = curDoc.blocks
          .slice(orderedSel.start.index, orderedSel.end.index + 1)
          .filter((b) => !skipKind(b.kind))
          .flatMap((b) => b.raw.split('\n'))
          .filter((l) => l.trim().length > 0);
        const allTodo =
          selectedLines.length > 0 && selectedLines.every((l) => /^\s*[-*+]\s+\[[ xX]\]\s+/.test(l));
        const allBullet =
          selectedLines.length > 0 &&
          selectedLines.every((l) => /^\s*[-*+]\s+/.test(l) && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(l));
        const allOrdered =
          selectedLines.length > 0 && selectedLines.every((l) => /^\s*\d+[.)]\s+/.test(l));
        const allQuote =
          selectedLines.length > 0 && selectedLines.every((l) => /^\s*>\s?/.test(l));
        let olCounter = 1;
        const transformGroupBlock = (raw: string, s: number, e: number): MarkdownEditState => {
          if (cmd !== 'todo' && cmd !== 'list' && cmd !== 'ol' && cmd !== 'quote') {
            return applyFormatCommandToState({ value: raw, selectionStart: s, selectionEnd: e }, cmd, latestValueRef.current);
          }
          const lines = raw.split('\n');
          const nextLines = lines.map((line) => {
            if (line.trim().length === 0) return line;
            if (cmd === 'quote') {
              return allQuote
                ? line.replace(/^(\s*)>\s?/, '$1')
                : line.replace(/^(\s*)>\s?/, '$1').replace(/^(\s*)/, '$1> ');
            }
            const stripped = line.replace(listPrefixRe, '$1');
            const indent = stripped.match(/^\s*/)?.[0] ?? '';
            const body = stripped.trimStart();
            if (cmd === 'todo') return allTodo ? stripped : `${indent}- [ ] ${body}`;
            if (cmd === 'list') return allBullet ? stripped : `${indent}- ${body}`;
            return allOrdered ? stripped : `${indent}${olCounter++}. ${body}`;
          });
          const value = nextLines.join('\n');
          const delta = value.length - raw.length;
          return {
            value,
            selectionStart: Math.max(0, Math.min(value.length, s === 0 ? 0 : s + delta)),
            selectionEnd: Math.max(0, Math.min(value.length, e + delta)),
          };
        };
        let changedAny = false;
        let nextStartOff = orderedSel.start.offset;
        let nextEndOff = orderedSel.end.offset;
        let absCursor = 0;
        let absStart = 0;
        let absEnd = 0;
        const nextBlocks = curDoc.blocks.map((block, idx) => {
          absCursor += block.before.length;
          const blockStart = absCursor;
          if (idx < orderedSel.start.index || idx > orderedSel.end.index) {
            absCursor += block.raw.length;
            return block;
          }
          if (skipKind(block.kind)) {
            if (idx === orderedSel.start.index) absStart = blockStart + nextStartOff;
            if (idx === orderedSel.end.index) absEnd = blockStart + nextEndOff;
            absCursor += block.raw.length;
            return block;
          }
          const s = idx === orderedSel.start.index ? orderedSel.start.offset : 0;
          const e = idx === orderedSel.end.index ? orderedSel.end.offset : block.raw.length;
          const next = transformGroupBlock(block.raw, s, e);
          if (next.value !== block.raw) changedAny = true;
          if (idx === orderedSel.start.index) {
            nextStartOff = Math.min(next.selectionStart, next.value.length);
            absStart = blockStart + nextStartOff;
          }
          if (idx === orderedSel.end.index) {
            nextEndOff = Math.min(next.selectionEnd, next.value.length);
            absEnd = blockStart + nextEndOff;
          }
          absCursor += next.value.length;
          return { ...classifyBlock(next.value), raw: next.value, before: block.before };
        });
        if (!changedAny) return;
        const nextMarkdown = serializeMarkdownDocument({ blocks: nextBlocks, tail: curDoc.tail });
        const reparsed = parseMarkdownDocument(nextMarkdown);
        const mappedStart = mapGlobalOffsetToBlock(reparsed.blocks, absStart);
        const mappedEnd = mapGlobalOffsetToBlock(reparsed.blocks, absEnd);
        pendingRestoreSelRef.current = {
          anchorBlock: mappedStart.index,
          anchorOffset: mappedStart.offset,
          focusBlock: mappedEnd.index,
          focusOffset: mappedEnd.offset,
          expectedValue: nextMarkdown,
        };
        setActiveIndexAt(null);
        emitLocalChange(
          nextMarkdown,
          'boundary',
          { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
        );
        return;
      }

      const targetIdx =
        orderedSel && curDoc.blocks[orderedSel.start.index]
          ? orderedSel.start.index
          : activeIndex !== null && curDoc.blocks[activeIndex]
            ? activeIndex
            : null;

      if (targetIdx !== null && curDoc.blocks[targetIdx]) {
        const target = curDoc.blocks[targetIdx]!;
        let curTargetStart = 0;
        for (let i = 0; i < targetIdx; i += 1) {
          curTargetStart += curDoc.blocks[i]!.before.length + curDoc.blocks[i]!.raw.length;
        }
        curTargetStart += target.before.length;
        const liveMatchesTarget =
          orderedSel &&
          orderedSel.start.index === targetIdx &&
          orderedSel.end.index === targetIdx;
        const s = liveMatchesTarget
          ? Math.max(0, Math.min(orderedSel.start.offset, target.raw.length))
          : Math.max(0, Math.min(activeSel.start, target.raw.length));
        const e = liveMatchesTarget
          ? Math.max(s, Math.min(orderedSel.end.offset, target.raw.length))
          : Math.max(s, Math.min(activeSel.end, target.raw.length));
        const next =
          cmd === 'highlight' && highlightColor
            ? (() => {
                const emoji = BEAR_HIGHLIGHT_SWATCHES.find((sw) => sw.color === highlightColor)?.emoji ?? '';
                const open = `==${emoji}`;
                const inner = target.raw.slice(s, e);
                return {
                  value: target.raw.slice(0, s) + open + inner + '==' + target.raw.slice(e),
                  selectionStart: s + open.length,
                  selectionEnd: s + open.length + inner.length,
                };
              })()
            : applyFormatCommandToState(
                { value: target.raw, selectionStart: s, selectionEnd: e },
                cmd,
                latestValueRef.current,
              );

        // Remap selection & active block against the reparsed document so splitting or merging
        // tight sibling blocks (e.g. toggling/untoggling todo or list on a `\n`-joined line)
        // never shifts pending selection onto the next paragraph.
        const parsedNext = parseMarkdownDocument(next.value);
        let nextMarkdown: string;
        let absStart = curTargetStart + next.selectionStart;
        let absEnd = curTargetStart + next.selectionEnd;
        if (parsedNext.blocks.length > 1) {
          const leadTrim = parsedNext.blocks[0]!.before.length;
          absStart = curTargetStart + Math.max(0, next.selectionStart - leadTrim);
          absEnd = curTargetStart + Math.max(0, next.selectionEnd - leadTrim);
          const spliced = parsedNext.blocks.map((b, i) =>
            i === 0 ? { ...b, before: target.before } : b,
          );
          const beforeBlocks = curDoc.blocks.slice(0, targetIdx);
          const afterBlocks = curDoc.blocks.slice(targetIdx + 1).map((b, i) =>
            i === 0 && !b.before ? { ...b, before: '\n\n' } : b,
          );
          nextMarkdown = serializeMarkdownDocument({
            blocks: [...beforeBlocks, ...spliced, ...afterBlocks],
            tail: curDoc.tail,
          });
        } else {
          nextMarkdown = serializeMarkdownDocument(replaceBlockRaw(curDoc, targetIdx, next.value));
        }
        const reparsed = parseMarkdownDocument(nextMarkdown);
        const mappedStart = mapGlobalOffsetToBlock(reparsed.blocks, absStart);
        const mappedEnd = mapGlobalOffsetToBlock(reparsed.blocks, absEnd);
        pendingRestoreSelRef.current = {
          anchorBlock: mappedStart.index,
          anchorOffset: mappedStart.offset,
          focusBlock: mappedEnd.index,
          focusOffset: mappedEnd.offset,
          expectedValue: nextMarkdown,
        };
        if (mappedStart.index === mappedEnd.index) {
          const destRaw = reparsed.blocks[mappedStart.index]?.raw ?? '';
          setActiveSel({ start: mappedStart.offset, end: mappedEnd.offset });
          setActiveIndexAt(mappedStart.index, destRaw);
          setSyncRev((r) => r + 1);
          emitLocalChange(
            nextMarkdown,
            'boundary',
            {
              activeIndex: mappedStart.index,
              selStart: mappedStart.offset,
              selEnd: mappedEnd.offset,
              virtualEmptyIndex: null,
            },
          );
        } else {
          setActiveIndexAt(null);
          emitLocalChange(
            nextMarkdown,
            'boundary',
            { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
          );
        }
        return;
      }

      const seed =
        cmd === 'highlight' && highlightColor
          ? (() => {
              const emoji = BEAR_HIGHLIGHT_SWATCHES.find((sw) => sw.color === highlightColor)?.emoji ?? '';
              const open = `==${emoji}`;
              return { value: `${open}==`, selectionStart: open.length, selectionEnd: open.length };
            })()
          : applyFormatCommandToState(
              { value: '', selectionStart: 0, selectionEnd: 0 },
              cmd,
              latestValueRef.current,
            );
      if (!seed.value) return;
      if (virtualEmptyIndex !== null) {
        commitVirtualBlock(virtualEmptyIndex, seed.value, seed.selectionStart, seed.selectionEnd, 'boundary');
        return;
      }
      const nextIdx = curDoc.blocks.length;
      const nextBlocks = [
        ...curDoc.blocks,
        {
          ...classifyBlock(seed.value),
          raw: seed.value,
          before: nextIdx === 0 ? '' : '\n\n',
        },
      ];
      virtualEmptyPersistRef.current = false;
      virtualEmptyStateRef.current = { index: null, slot: null, join: '\n\n' };
      setVirtualEmptyIndex(null);
      setVirtualEmptySlot(null);
      setActiveSel({ start: seed.selectionStart, end: seed.selectionEnd });
      setActiveBlock({ index: nextIdx, raw: seed.value });
      setSyncRev((r) => r + 1);
      emitLocalChange(
        serializeMarkdownDocument({ blocks: nextBlocks, tail: '' }),
        'boundary',
        { activeIndex: nextIdx, selStart: seed.selectionStart, selEnd: seed.selectionEnd, virtualEmptyIndex: null },
      );
    },
    [
      activeIndex,
      activeSel.end,
      activeSel.start,
      applyInlineFormatToRenderedSelection,
      commitVirtualBlock,
      emitLocalChange,
      mode,
      readOnly,
      resolveBlockSelectionPoint,
      setActiveIndexAt,
      virtualEmptyIndex,
    ],
  );

  useEffect(() => {
    if (readOnly) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing) return;
      const target = ev.target as HTMLElement | null;
      const isExternalField =
        Boolean(target) &&
        (target!.tagName === 'INPUT' || target!.tagName === 'TEXTAREA' || target!.tagName === 'SELECT') &&
        !editorRef.current?.contains(target);
      if (isExternalField) return;

      const histCmd = resolveUndoRedoShortcut(ev);
      if (histCmd) {
        const isSourceTa = mode === 'source' && target === sourceTextareaRef.current;
        if (mode === 'live' || isSourceTa) {
          ev.preventDefault();
          if (histCmd === 'undo') handleUndo();
          else handleRedo();
        }
        return;
      }

      if (mode !== 'live') return;
      if (
        onRequestTagSelection &&
        (ev.metaKey || ev.ctrlKey) &&
        ev.shiftKey &&
        !ev.altKey &&
        (ev.key.toLowerCase() === 't' || ev.code === 'KeyT')
      ) {
        const built = buildSelectionAnnotationDraft(false);
        if (built) {
          ev.preventDefault();
          setSelectionFab(null);
          onRequestTagSelection(built.draft, built.rect);
        }
        return;
      }
      if (ev.key === 'Backspace' || ev.key === 'Delete') {
        if (deleteRenderedSelection()) {
          ev.preventDefault();
        }
        return;
      }
      const cmd = resolveInlineShortcut(ev);
      if (cmd && applyInlineFormatToRenderedSelection(cmd)) {
        ev.preventDefault();
        return;
      }
      const blockFmtCmd = resolveBlockFormatShortcut(ev);
      if (blockFmtCmd) {
        ev.preventDefault();
        ev.stopPropagation();
        applyHostFormat(blockFmtCmd);
      }
    };
    const onCut = (ev: ClipboardEvent) => {
      if (mode !== 'live') return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString();
      if (deleteRenderedSelection()) {
        ev.preventDefault();
        ev.clipboardData?.setData('text/plain', text);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('cut', onCut, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('cut', onCut, true);
    };
  }, [applyHostFormat, applyInlineFormatToRenderedSelection, buildSelectionAnnotationDraft, deleteRenderedSelection, handleRedo, handleUndo, mode, onRequestTagSelection, readOnly]);

  const focusHostBlock = useCallback(
    (target: 'start' | 'title' | 'end') => {
      if (readOnly) return;
      if (mode === 'source') {
        const ta = sourceTextareaRef.current;
        if (!ta) return;
        ta.focus({ preventScroll: true });
        if (target === 'title') {
          const nl = ta.value.indexOf('\n');
          const firstEnd = nl < 0 ? ta.value.length : nl;
          const prefixLen = /^\s{0,3}#{1,6}[ \t]+/.exec(ta.value)?.[0].length ?? 0;
          ta.setSelectionRange(prefixLen, firstEnd);
        } else if (target === 'end') {
          ta.setSelectionRange(ta.value.length, ta.value.length);
        } else {
          ta.setSelectionRange(0, 0);
        }
        return;
      }
      const curDoc = parseMarkdownDocument(latestValueRef.current);
      if (curDoc.blocks.length === 0) {
        setVirtualEmptyIndex(null);
        setActiveSel({ start: 0, end: 0 });
        setActiveIndexAt(0, '');
        return;
      }
      if (target === 'title') {
        const first = curDoc.blocks[0]!;
        const prefixLen = /^\s{0,3}#{1,6}[ \t]+/.exec(first.raw)?.[0].length ?? 0;
        setVirtualEmptyIndex(null);
        setActiveSel({ start: prefixLen, end: first.raw.length });
        setActiveIndexAt(0, first.raw);
        return;
      }
      if (target === 'end') {
        const lastIdx = curDoc.blocks.length - 1;
        const last = curDoc.blocks[lastIdx]!;
        setVirtualEmptyIndex(null);
        setActiveSel({ start: last.raw.length, end: last.raw.length });
        setActiveIndexAt(lastIdx, last.raw);
        return;
      }
      setVirtualEmptyIndex(null);
      setActiveSel({ start: 0, end: 0 });
      setActiveIndexAt(0, curDoc.blocks[0]!.raw);
    },
    [mode, readOnly, setActiveIndexAt],
  );

  const openLineBelowBlock = useCallback(
    (blockIndex: number, updatedRaw?: string) => {
      const baseDoc =
        updatedRaw !== undefined ? replaceBlockRaw(doc, blockIndex, updatedRaw) : doc;
      const sealedBlocks = sealPrecedingFenceInBlocks(baseDoc.blocks, blockIndex + 1);
      const didSeal = sealedBlocks[blockIndex]?.raw !== baseDoc.blocks[blockIndex]?.raw;
      const nextDoc = didSeal ? { blocks: sealedBlocks, tail: baseDoc.tail } : baseDoc;
      const nextIdx = blockIndex + 1;
      const isTail = nextIdx === nextDoc.blocks.length;
      const sep = isTail ? nextDoc.tail : nextDoc.blocks[nextIdx]!.before;
      const existingExtras = !isTail || sep.length >= 2 ? countExtraBlankLines(sep) : 0;
      const nextSlot = existingExtras > 0 ? 0 : null;
      virtualEmptyPersistRef.current = nextSlot === null && (!isTail || sep.length >= 2);
      virtualEmptyStateRef.current = { index: nextIdx, slot: nextSlot, join: '\n\n' };
      setVirtualEmptyJoin('\n\n');
      setVirtualEmptyIndex(nextIdx);
      setVirtualEmptySlot(nextSlot);
      setActiveSel({ start: 0, end: 0 });
      setActiveBlock({ index: nextIdx, raw: '' });
      if (updatedRaw !== undefined || didSeal) {
        emitLocalChange(
          serializeMarkdownDocument(nextDoc),
          'boundary',
          { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx },
          {
            activeIndex: blockIndex,
            selStart: activeSel.start,
            selEnd: activeSel.end,
            virtualEmptyIndex: null,
          },
        );
      }
      setSyncRev((r) => r + 1);
    },
    [activeSel.end, activeSel.start, doc, emitLocalChange],
  );

  const focusBottomCanvas = useCallback(() => {
    if (readOnly || hasActiveTextSelection()) return;
    if (doc.blocks.length === 0) {
      setActiveSel({ start: 0, end: 0 });
      setActiveIndexAt(0, '');
      return;
    }
    const tailExtras = countExtraBlankLines(doc.tail);
    const targetSlot = tailExtras > 0 ? tailExtras - 1 : null;
    if (virtualEmptyIndex === doc.blocks.length) {
      if (targetSlot !== null && virtualEmptySlot !== targetSlot) {
        virtualEmptyPersistRef.current = false;
        virtualEmptyStateRef.current = { index: doc.blocks.length, slot: targetSlot, join: '\n\n' };
        setVirtualEmptyJoin('\n\n');
        setVirtualEmptySlot(targetSlot);
        setActiveSel({ start: 0, end: 0 });
        setSyncRev((r) => r + 1);
        return;
      }
      const el = editorRef.current?.querySelector<HTMLElement>(
        '[data-md-virtual-empty] [data-md-block-active-input]',
      );
      el?.focus({ preventScroll: true });
      return;
    }
    if (virtualEmptyStateRef.current.index !== null) {
      persistPendingVirtualBlank({
        activeIndex: null,
        selStart: 0,
        selEnd: 0,
        virtualEmptyIndex: doc.blocks.length,
      });
    }
    virtualEmptyPersistRef.current = false;
    virtualEmptyStateRef.current = { index: doc.blocks.length, slot: targetSlot, join: '\n\n' };
    setVirtualEmptyIndex(doc.blocks.length);
    setVirtualEmptySlot(targetSlot);
    setVirtualEmptyJoin('\n\n');
    setActiveSel({ start: 0, end: 0 });
    setActiveBlock({ index: doc.blocks.length, raw: '' });
    if (targetSlot !== null) setSyncRev((r) => r + 1);
  }, [doc.blocks.length, doc.tail, persistPendingVirtualBlank, readOnly, setActiveIndexAt, virtualEmptyIndex, virtualEmptySlot]);

  // Bear-style margin click handler: clicking anywhere in the left/right blank canvas locks the caret
  // to the start or end of the visually aligned line instead of jumping to the end of the document.
  const focusAtClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      if (readOnly || mode !== 'live' || hasActiveTextSelection()) return;
      const root = editorRef.current;
      if (!root || doc.blocks.length === 0) {
        focusBottomCanvas();
        return;
      }
      const rows = Array.from(
        root.querySelectorAll<HTMLElement>(
          '[data-block-index], [data-active-block-index], [data-md-blank-line], [data-md-virtual-empty]',
        ),
      );
      if (rows.length === 0) {
        focusBottomCanvas();
        return;
      }

      let bestRow: HTMLElement | null = null;
      let bestDist = Infinity;
      let maxBottom = -Infinity;
      for (const row of rows) {
        const rr = row.getBoundingClientRect();
        if (rr.width === 0 && rr.height === 0) continue;
        if (rr.bottom > maxBottom) maxBottom = rr.bottom;
        const dist =
          clientY >= rr.top && clientY <= rr.bottom
            ? 0
            : Math.min(Math.abs(clientY - rr.top), Math.abs(clientY - rr.bottom));
        if (dist < bestDist) {
          bestDist = dist;
          bestRow = row;
        }
      }
      if (!bestRow || (Number.isFinite(maxBottom) && clientY > maxBottom + 2)) {
        focusBottomCanvas();
        return;
      }

      if (bestRow.hasAttribute('data-md-virtual-empty')) {
        bestRow.querySelector<HTMLElement>('[data-md-block-active-input]')?.focus({ preventScroll: true });
        return;
      }
      if (bestRow.hasAttribute('data-md-blank-line')) {
        const insertAt = Number(bestRow.getAttribute('data-blank-insert-at'));
        const slotIndex = Number(bestRow.getAttribute('data-blank-slot'));
        if (Number.isInteger(insertAt) && Number.isInteger(slotIndex)) {
          if (virtualEmptyStateRef.current.index !== null) {
            persistPendingVirtualBlank({
              activeIndex: null,
              selStart: 0,
              selEnd: 0,
              virtualEmptyIndex: insertAt,
            });
          }
          virtualEmptyPersistRef.current = false;
          virtualEmptyStateRef.current = { index: insertAt, slot: slotIndex, join: '\n\n' };
          setVirtualEmptyJoin('\n\n');
          setVirtualEmptyIndex(insertAt);
          setVirtualEmptySlot(slotIndex);
          setActiveSel({ start: 0, end: 0 });
          setActiveBlock({ index: insertAt, raw: '' });
          setSyncRev((r) => r + 1);
        }
        return;
      }

      const idxAttr =
        bestRow.getAttribute('data-block-index') ?? bestRow.getAttribute('data-active-block-index');
      const idx = idxAttr !== null ? Number(idxAttr) : -1;
      const targetBlock = Number.isInteger(idx) ? doc.blocks[idx] : undefined;
      if (!targetBlock) {
        focusBottomCanvas();
        return;
      }
      if (targetBlock.kind === 'table' || (targetBlock.kind === 'code' && isWhiteboardCodeBlock(targetBlock.raw))) return;
      if (
        targetBlock.kind === 'image' ||
        bestRow.getAttribute('data-kind') === 'image-row' ||
        bestRow.getAttribute('data-kind') === 'attachment'
      ) {
        return;
      }
      if (!revealHighlightSyntax && (targetBlock.kind === 'hr' || targetBlock.kind === 'comment')) {
        return;
      }
      if (targetBlock.kind === 'hr' || targetBlock.kind === 'comment') {
        const rr = bestRow.getBoundingClientRect();
        const off = clientX <= rr.left ? 0 : targetBlock.raw.length;
        setActiveSel({ start: off, end: off });
        setActiveIndexAt(idx, targetBlock.raw);
        return;
      }
      if (targetBlock.kind === 'code' || targetBlock.kind === 'math') {
        const rr = bestRow.getBoundingClientRect();
        if (rr.width > 0 && (clientX > rr.right + 4 || clientY > rr.bottom + 2)) {
          openLineBelowBlock(idx);
          return;
        }
      }

      const { offset, affinity } = resolveBlockOffsetAtClientPoint(
        bestRow,
        targetBlock,
        idx,
        clientX,
        clientY,
      );
      setActiveSel({ start: offset, end: offset, affinity });
      if (idx === activeIndex) {
        setSyncRev((r) => r + 1);
      } else {
        setActiveIndexAt(idx, targetBlock.raw);
      }
    },
    [activeIndex, doc.blocks, focusBottomCanvas, mode, openLineBelowBlock, persistPendingVirtualBlank, readOnly, resolveBlockOffsetAtClientPoint, revealHighlightSyntax, setActiveIndexAt],
  );

  useEffect(() => {
    if (!hostEditorRef) return;
    hostEditorRef.current = {
      insertSnippet,
      insertImageFiles: (files) => handleInsertImageFiles(files),
      applyFormat: applyHostFormat,
      focusBlock: focusHostBlock,
      focusAtPoint: focusAtClientPoint,
      commitActive: () => {
        setVirtualEmptyIndex(null);
        setActiveIndexAt(null);
        onFlush?.();
      },
      undo: handleUndo,
      redo: handleRedo,
      getTextarea: () => sourceTextareaRef.current,
    };
    return () => {
      hostEditorRef.current = null;
    };
  }, [
    applyHostFormat,
    focusAtClientPoint,
    focusHostBlock,
    handleInsertImageFiles,
    handleRedo,
    handleUndo,
    hostEditorRef,
    insertSnippet,
    onFlush,
    setActiveIndexAt,
  ]);

  // Auto-grow source textarea to fit the entire document so switching to Source mode never clips lines.
  useLayoutEffect(() => {
    if (mode !== 'source') return;
    const el = sourceTextareaRef.current;
    if (!el) return;
    const syncHeight = () => {
      el.style.height = 'auto';
      el.style.height = `${Math.max(420, el.scrollHeight)}px`;
    };
    syncHeight();
    window.addEventListener('resize', syncHeight);
    return () => window.removeEventListener('resize', syncHeight);
  }, [mode, value, measureWidth]);

  // Safety net: clear drag-over visual on dragend, drop outside, window blur, Esc, or hidden tab.
  useEffect(() => {
    if (!dragOverImage) return;
    const reset = () => {
      dragDepthRef.current = 0;
      dropTargetRef.current = null;
      setDropTarget(null);
      setDragOverImage(false);
      onDragLeaveExternal?.();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') reset();
    };
    const onVis = () => {
      if (document.visibilityState !== 'visible') reset();
    };
    const onDropOutside = (ev: DragEvent) => {
      if (editorRef.current?.contains(ev.target as Node | null)) return;
      reset();
    };
    window.addEventListener('dragend', reset, true);
    window.addEventListener('drop', onDropOutside, true);
    window.addEventListener('drop', reset, false);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('dragend', reset, true);
      window.removeEventListener('drop', onDropOutside, true);
      window.removeEventListener('drop', reset, false);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [dragOverImage, onDragLeaveExternal]);

  // Safety net: clear text-selection drag visual on dragend, drop, window blur, Esc, or hidden tab.
  useEffect(() => {
    if (!isTextDragging) return;
    const reset = () => clearTextDrag();
    const onDropOutside = (ev: DragEvent) => {
      if (editorRef.current?.contains(ev.target as Node | null)) return;
      reset();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') reset();
    };
    const onVis = () => {
      if (document.visibilityState !== 'visible') reset();
    };
    window.addEventListener('dragend', reset, true);
    window.addEventListener('drop', onDropOutside, true);
    window.addEventListener('drop', reset, false);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('dragend', reset, true);
      window.removeEventListener('drop', onDropOutside, true);
      window.removeEventListener('drop', reset, false);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [clearTextDrag, isTextDragging]);

  const computeTextDropHint = useCallback(
    (clientX: number, clientY: number, isCopy: boolean): TextDropHint | null => {
      const payload = textDragRef.current;
      const root = editorRef.current;
      if (!payload || !root) return null;

      // Full-block drags always snap cleanly between blocks with the horizontal insertion line.
      if (payload.isFullBlocks) {
        const bt = computeDropInsertTarget(clientY);
        if (!bt) return null;
        if (!isCopy && bt.insertAt >= payload.startBlock && bt.insertAt <= payload.endBlock + 1) {
          return null;
        }
        return { kind: 'block', insertAt: bt.insertAt, top: bt.top, isCopy };
      }

      const edRect = root.getBoundingClientRect();
      const rows = Array.from(
        root.querySelectorAll<HTMLElement>('.qe-block-row[data-block-index], .qe-block-row[data-active-block-index]'),
      )
        .map((el) => {
          const attr = el.getAttribute('data-block-index') ?? el.getAttribute('data-active-block-index');
          const idx = attr !== null ? Number(attr) : -1;
          return { el, idx, rect: el.getBoundingClientRect() };
        })
        .filter((item) => Number.isInteger(item.idx) && item.idx >= 0 && (item.rect.width > 0 || item.rect.height > 0))
        .sort((a, b) => a.idx - b.idx);

      const hit = rows.find((item) => clientY >= item.rect.top && clientY <= item.rect.bottom);
      const hitBlock = hit ? doc.blocks[hit.idx] : undefined;
      const canInlineDrop =
        hit &&
        hitBlock &&
        !isWidgetBlockAt(hit.idx) &&
        (hitBlock.kind === 'paragraph' ||
          hitBlock.kind === 'heading' ||
          hitBlock.kind === 'quote' ||
          hitBlock.kind === 'list');

      if (!canInlineDrop || !hit || !hitBlock) {
        const bt = computeDropInsertTarget(clientY);
        if (!bt) return null;
        return { kind: 'block', insertAt: bt.insertAt, top: bt.top, isCopy };
      }

      const resolved = resolveBlockOffsetAtClientPoint(hit.el, hitBlock, hit.idx, clientX, clientY);
      const globalDest = (blockOffsets[hit.idx] ?? 0) + resolved.offset;
      if (!isCopy && globalDest >= payload.globalStart && globalDest <= payload.globalEnd) {
        return null;
      }

      // Measure exact visual caret position relative to editor container.
      let left = Math.max(8, Math.round(clientX - edRect.left));
      let top = Math.round(hit.rect.top - edRect.top);
      let height = Math.max(18, Math.min(30, Math.round(hit.rect.height)));
      const pt = locateDomPointInBlock(root, hit.idx, resolved.offset, true);
      if (pt) {
        try {
          const cr = document.createRange();
          cr.setStart(pt.node, pt.offset);
          cr.collapse(true);
          const rects = Array.from(cr.getClientRects()).filter((r) => r.height > 0);
          const rect = rects[0] ?? cr.getBoundingClientRect();
          if (rect && rect.height > 0) {
            left = Math.round(rect.left - edRect.left);
            top = Math.round(rect.top - edRect.top);
            height = Math.max(16, Math.round(rect.height));
          }
        } catch {
          // keep fallback coordinates
        }
      }
      return {
        kind: 'inline',
        blockIndex: hit.idx,
        offset: resolved.offset,
        left,
        top,
        height,
        isCopy,
      };
    },
    [blockOffsets, computeDropInsertTarget, doc.blocks, locateDomPointInBlock, resolveBlockOffsetAtClientPoint],
  );

  const handleTextDragStart = useCallback(
    (ev: React.DragEvent<HTMLDivElement>) => {
      if (readOnly || mode !== 'live') return;
      const target = ev.target as HTMLElement | null;
      if (
        target?.closest(
          '[data-md-image], [data-kind="whiteboard"], [data-table-col-grip], [data-table-row-grip], [data-table-col-resizer], [data-table-col-resizer-cell], [data-md-selection-toolbar], [data-qe-format-bar]',
        )
      ) {
        return;
      }
      const root = editorRef.current;
      const sel = typeof window !== 'undefined' ? window.getSelection() : null;
      if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;

      const p1 = resolveBlockSelectionPoint(range.startContainer, range.startOffset);
      const p2 = resolveBlockSelectionPoint(range.endContainer, range.endOffset);
      if (!p1 || !p2) return;
      const [start, end] =
        p1.index < p2.index || (p1.index === p2.index && p1.offset <= p2.offset)
          ? [p1, p2]
          : [p2, p1];
      const startBlock = doc.blocks[start.index];
      const endBlock = doc.blocks[end.index];
      if (!startBlock || !endBlock) return;

      const fullMd = latestValueRef.current;
      const isFullBlocks =
        start.offset <= getBlockContentStart(startBlock) &&
        end.offset >= endBlock.raw.length &&
        (start.index !== end.index ||
          startBlock.kind === 'paragraph' ||
          startBlock.kind === 'heading' ||
          startBlock.kind === 'quote' ||
          startBlock.kind === 'list');
      const adjStartOffset = isFullBlocks ? 0 : start.offset;
      const adjEndOffset = isFullBlocks ? endBlock.raw.length : end.offset;
      const globalStart = (blockOffsets[start.index] ?? 0) + adjStartOffset;
      const globalEnd = (blockOffsets[end.index] ?? 0) + adjEndOffset;
      if (globalEnd <= globalStart) return;

      const rawMarkdown = fullMd.slice(globalStart, globalEnd);
      const plainText = (sel.toString().trim() || rawMarkdown.trim()).replace(/\s+/g, ' ');
      textDragRef.current = {
        startBlock: start.index,
        startOffset: adjStartOffset,
        endBlock: end.index,
        endOffset: adjEndOffset,
        globalStart,
        globalEnd,
        rawMarkdown,
        plainText,
        isFullBlocks,
      };
      setSelectionFab(null);
      setIsTextDragging(true);
      dragSourceHighlightCleanupRef.current?.();
      dragSourceHighlightCleanupRef.current = setCustomHighlightRanges('qe-drag-source', [range.cloneRange()]);

      try {
        ev.dataTransfer.setData(TEXT_DRAG_MIME, '1');
        ev.dataTransfer.setData('text/plain', rawMarkdown);
        ev.dataTransfer.effectAllowed = 'copyMove';
      } catch {
        // ignore synthetic test events without full DataTransfer
      }

      if (typeof ev.dataTransfer?.setDragImage === 'function') {
        try {
          const ghost = document.createElement('div');
          ghost.className = `qe-drag-ghost qe-root`;
          ghost.setAttribute('data-color-scheme', colorScheme ?? 'dark');
          const snippet = Array.from(plainText).slice(0, 26).join('');
          const suffix = Array.from(plainText).length > 26 ? '…' : '';
          ghost.textContent = isFullBlocks && end.index > start.index
            ? `⋮⋮ ${end.index - start.index + 1} 段 · ${snippet}${suffix}`
            : `⋮⋮ ${snippet}${suffix}`;
          ghost.style.position = 'fixed';
          ghost.style.top = '-999px';
          ghost.style.left = '-999px';
          document.body.appendChild(ghost);
          ev.dataTransfer.setDragImage(ghost, 14, 14);
          window.requestAnimationFrame(() => ghost.remove());
        } catch {
          // ignore drag ghost errors on unsupported browsers
        }
      }
    },
    [blockOffsets, colorScheme, doc.blocks, mode, readOnly, resolveBlockSelectionPoint],
  );

  const handleTextDrop = useCallback(
    (ev: React.DragEvent<HTMLDivElement>): boolean => {
      const payload = textDragRef.current;
      if (!payload || readOnly || mode !== 'live') return false;
      ev.preventDefault();
      ev.stopPropagation();
      const isCopy = ev.altKey;
      const hint = textDropHintRef.current ?? computeTextDropHint(ev.clientX, ev.clientY, isCopy);
      clearTextDrag();
      if (!hint) return true;

      const fullMd = latestValueRef.current;
      const curDoc = parseMarkdownDocument(fullMd);

      if (hint.kind === 'block') {
        if (payload.isFullBlocks) {
          const movingBlocks = curDoc.blocks.slice(payload.startBlock, payload.endBlock + 1);
          if (movingBlocks.length === 0) return true;
          const kept = isCopy
            ? curDoc.blocks
            : [...curDoc.blocks.slice(0, payload.startBlock), ...curDoc.blocks.slice(payload.endBlock + 1)];
          const adjInsert =
            !isCopy && hint.insertAt > payload.endBlock
              ? hint.insertAt - movingBlocks.length
              : Math.min(hint.insertAt, kept.length);
          const nextBlocks = [
            ...kept.slice(0, Math.max(0, Math.min(adjInsert, kept.length))),
            ...movingBlocks,
            ...kept.slice(Math.max(0, Math.min(adjInsert, kept.length))),
          ].map((b, i) => ({ ...b, before: i === 0 ? '' : '\n\n' }));
          const destStart = Math.max(0, Math.min(adjInsert, kept.length));
          const destEnd = destStart + movingBlocks.length - 1;
          pendingRestoreSelRef.current = {
            anchorBlock: destStart,
            anchorOffset: 0,
            focusBlock: destEnd,
            focusOffset: nextBlocks[destEnd]!.raw.length,
          };
          setActiveIndexAt(null);
          setSyncRev((r) => r + 1);
          emitLocalChange(
            serializeMarkdownDocument({ blocks: nextBlocks, tail: curDoc.tail }),
            'boundary',
            { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
          );
          return true;
        }

        // Inline fragment dropped between blocks -> insert as a standalone paragraph at `hint.insertAt`.
        const beforeSlice = fullMd.slice(0, payload.globalStart);
        const afterSlice = fullMd.slice(payload.globalEnd);
        const baseMd = isCopy ? fullMd : beforeSlice + afterSlice;
        const baseDoc = parseMarkdownDocument(baseMd);
        const at = Math.max(0, Math.min(hint.insertAt, baseDoc.blocks.length));
        const newBlock = { ...classifyBlock(payload.rawMarkdown), raw: payload.rawMarkdown, before: at === 0 ? '' : '\n\n' };
        const nextBlocks = [
          ...baseDoc.blocks.slice(0, at),
          newBlock,
          ...baseDoc.blocks.slice(at).map((b, i) => (i === 0 ? { ...b, before: '\n\n' } : b)),
        ];
        pendingRestoreSelRef.current = {
          anchorBlock: at,
          anchorOffset: 0,
          focusBlock: at,
          focusOffset: newBlock.raw.length,
        };
        setActiveIndexAt(null);
        setSyncRev((r) => r + 1);
        emitLocalChange(
          serializeMarkdownDocument({ blocks: nextBlocks, tail: baseDoc.tail }),
          'boundary',
          { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
        );
        return true;
      }

      // Inline drop inside a text block using lossless global offsets.
      const globalDest = (blockOffsets[hint.blockIndex] ?? 0) + hint.offset;
      if (!isCopy && globalDest >= payload.globalStart && globalDest <= payload.globalEnd) {
        return true;
      }
      const slice = fullMd.slice(payload.globalStart, payload.globalEnd);
      let nextMd: string;
      let caretStart: number;
      let caretEnd: number;
      if (isCopy) {
        nextMd = fullMd.slice(0, globalDest) + slice + fullMd.slice(globalDest);
        caretStart = globalDest;
        caretEnd = globalDest + slice.length;
      } else if (globalDest < payload.globalStart) {
        nextMd =
          fullMd.slice(0, globalDest) +
          slice +
          fullMd.slice(globalDest, payload.globalStart) +
          fullMd.slice(payload.globalEnd);
        caretStart = globalDest;
        caretEnd = globalDest + slice.length;
      } else {
        nextMd =
          fullMd.slice(0, payload.globalStart) +
          fullMd.slice(payload.globalEnd, globalDest) +
          slice +
          fullMd.slice(globalDest);
        caretStart = globalDest - (payload.globalEnd - payload.globalStart);
        caretEnd = caretStart + slice.length;
      }
      const nextDoc = parseMarkdownDocument(nextMd);
      const sp = mapGlobalOffsetToBlock(nextDoc.blocks, caretStart);
      const ep = mapGlobalOffsetToBlock(nextDoc.blocks, caretEnd);
      pendingRestoreSelRef.current = {
        anchorBlock: sp.index,
        anchorOffset: sp.offset,
        focusBlock: ep.index,
        focusOffset: ep.offset,
      };
      setActiveIndexAt(null);
      setSyncRev((r) => r + 1);
      emitLocalChange(nextMd, 'boundary', { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null });
      return true;
    },
    [blockOffsets, clearTextDrag, computeTextDropHint, emitLocalChange, mode, readOnly, setActiveIndexAt],
  );

  const fileDragHandlers = {
    onDragEnter: (ev: React.DragEvent<HTMLDivElement>) => {
      if (isTextDragEvent(ev) && !readOnly && mode === 'live') {
        ev.preventDefault();
        const hint = computeTextDropHint(ev.clientX, ev.clientY, ev.altKey);
        textDropHintRef.current = hint;
        setTextDropHint(hint);
        try {
          ev.dataTransfer.dropEffect = hint ? (ev.altKey ? 'copy' : 'move') : 'none';
        } catch {
          // ignore
        }
        return;
      }
      if (onDragOverExternal?.(ev)) return;
      if (!readOnly && onUploadImage && isFileDragEvent(ev)) {
        ev.preventDefault();
        dragDepthRef.current += 1;
        setDragOverImage(true);
        if (mode === 'live') {
          const next = computeDropInsertTarget(ev.clientY);
          dropTargetRef.current = next;
          setDropTarget((prev) =>
            prev && next && prev.insertAt === next.insertAt && prev.top === next.top ? prev : next,
          );
        }
      }
    },
    onDragOver: (ev: React.DragEvent<HTMLDivElement>) => {
      if (isTextDragEvent(ev) && !readOnly && mode === 'live') {
        ev.preventDefault();
        const hint = computeTextDropHint(ev.clientX, ev.clientY, ev.altKey);
        textDropHintRef.current = hint;
        setTextDropHint((prev) => {
          if (!prev && !hint) return prev;
          if (
            prev &&
            hint &&
            prev.kind === hint.kind &&
            prev.isCopy === hint.isCopy &&
            (prev.kind === 'block' && hint.kind === 'block'
              ? prev.insertAt === hint.insertAt && prev.top === hint.top
              : prev.kind === 'inline' &&
                hint.kind === 'inline' &&
                prev.blockIndex === hint.blockIndex &&
                prev.offset === hint.offset &&
                prev.left === hint.left &&
                prev.top === hint.top)
          ) {
            return prev;
          }
          return hint;
        });
        try {
          ev.dataTransfer.dropEffect = hint ? (ev.altKey ? 'copy' : 'move') : 'none';
        } catch {
          // ignore
        }
        return;
      }
      if (onDragOverExternal?.(ev)) return;
      if (!readOnly && onUploadImage && isFileDragEvent(ev)) {
        ev.preventDefault();
        setDragOverImage(true);
        if (mode === 'live') {
          const next = computeDropInsertTarget(ev.clientY);
          dropTargetRef.current = next;
          setDropTarget((prev) =>
            prev && next && prev.insertAt === next.insertAt && prev.top === next.top ? prev : next,
          );
        }
      }
    },
    onDragLeave: (ev: React.DragEvent<HTMLDivElement>) => {
      if (!isFileDragEvent(ev) && dragDepthRef.current === 0) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      const rel = ev.relatedTarget as Node | null;
      if (dragDepthRef.current === 0 || !rel || !ev.currentTarget.contains(rel)) {
        clearDragImage();
      }
    },
  };

  if (mode === 'source') {
    return (
      <div
        className={`qe-root qe-editor${dragOverImage ? ' is-drag-image' : ''}${className ? ` ${className}` : ''}`}
        data-color-scheme={colorScheme}
        data-editor-mode="source"
        style={measureStyle}
        {...fileDragHandlers}
        onDrop={(ev) => {
          clearDragImage();
          if (onDropExternal?.(ev, null)) return;
          const imgs = extractClipboardImageFiles(ev.dataTransfer);
          if (imgs.length > 0 && onUploadImage && !readOnly) {
            ev.preventDefault();
            void handleInsertImageFiles(imgs);
          }
        }}
      >
        {uploadingCount > 0 && (
          <div className="qe-upload-banner" role="status">
            正在上传媒体…
          </div>
        )}
        <textarea
          ref={sourceTextareaRef}
          className="qe-source-textarea"
          value={value}
          readOnly={readOnly}
          placeholder={labels.sourcePlaceholder}
          aria-label="Markdown 源码编辑区"
          onChange={(ev) =>
            emitLocalChange(ev.target.value, 'typing', {
              activeIndex: null,
              selStart: ev.target.selectionStart,
              selEnd: ev.target.selectionEnd,
              virtualEmptyIndex: null,
            })
          }
          onBlur={() => onFlush?.()}
          onPaste={(ev) => {
            if (readOnly || !onUploadImage) return;
            const imgs = extractClipboardImageFiles(ev.clipboardData);
            if (imgs.length > 0) {
              ev.preventDefault();
              void handleInsertImageFiles(imgs);
            }
          }}
          onKeyDown={(ev) => {
            if (readOnly || ev.nativeEvent.isComposing) return;
            const cmd = resolveInlineShortcut(ev) ?? resolveBlockFormatShortcut(ev);
            if (!cmd) return;
            ev.preventDefault();
            const ta = ev.currentTarget;
            const next = applyFormatCommandToState(
              {
                value: ta.value,
                selectionStart: ta.selectionStart,
                selectionEnd: ta.selectionEnd,
              },
              cmd,
              ta.value,
            );
            emitLocalChange(next.value, 'boundary', {
              activeIndex: null,
              selStart: next.selectionStart,
              selEnd: next.selectionEnd,
              virtualEmptyIndex: null,
            });
            window.requestAnimationFrame(() => {
              ta.setSelectionRange(next.selectionStart, next.selectionEnd);
            });
          }}
        />
      </div>
    );
  }

  return (
    <AssetUrlResolverContext.Provider value={resolverCtxValue}>
    <div
      ref={editorRef}
      className={`qe-root qe-editor${dragOverImage ? ' is-drag-image' : ''}${isTextDragging ? ' is-text-dragging' : ''}${className ? ` ${className}` : ''}`}
      data-color-scheme={colorScheme}
      data-editor-mode="live"
      style={measureStyle}
      onDragStart={handleTextDragStart}
      onCopy={(ev) => {
        const sel = typeof window !== 'undefined' ? window.getSelection() : null;
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        const frag = range.cloneContents();
        const markers = frag.querySelectorAll('[data-md-blank-marker]');
        if (markers.length === 0) return;
        markers.forEach((m) => {
          m.textContent = '';
        });
        ev.preventDefault();
        ev.clipboardData?.setData('text/plain', frag.textContent ?? '');
      }}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) {
          focusAtClientPoint(ev.clientX, ev.clientY);
        }
      }}
      onMouseOver={(ev) => {
        if (readOnly || mode !== 'live') return;
        const markEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('mark[data-mark-rs][data-mark-re]');
        if (!markEl) return;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return;
        const row = markEl.closest<HTMLElement>('[data-block-index]');
        if (!row) return;
        const blockIndex = Number(row.getAttribute('data-block-index'));
        const start = Number(markEl.getAttribute('data-mark-rs'));
        const end = Number(markEl.getAttribute('data-mark-re'));
        if (!Number.isInteger(blockIndex) || !Number.isInteger(start) || !Number.isInteger(end)) return;
        const rawColor = markEl.getAttribute('data-highlight-color') ?? 'yellow';
        const color: BearHighlightColor =
          rawColor === 'green' || rawColor === 'red' || rawColor === 'blue' || rawColor === 'purple'
            ? rawColor
            : 'yellow';
        if (markHoverTimerRef.current !== null) {
          window.clearTimeout(markHoverTimerRef.current);
          markHoverTimerRef.current = null;
        }
        const rect = markEl.getBoundingClientRect();
        const top = Math.max(40, rect.top - 8);
        const left = Math.max(100, Math.min(window.innerWidth - 100, rect.left + rect.width / 2));
        setHoveredMark({ blockIndex, start, end, color, top, left });
      }}
      onMouseOut={(ev) => {
        if (!hoveredMark) return;
        const fromMark = (ev.target as HTMLElement | null)?.closest?.('mark[data-mark-rs][data-mark-re]');
        if (!fromMark) return;
        const rel = ev.relatedTarget as HTMLElement | null;
        if (rel?.closest?.('[data-md-mark-palette]') || rel?.closest?.('mark[data-mark-rs][data-mark-re]') === fromMark) {
          return;
        }
        if (markHoverTimerRef.current !== null) window.clearTimeout(markHoverTimerRef.current);
        markHoverTimerRef.current = window.setTimeout(() => {
          setHoveredMark(null);
          markHoverTimerRef.current = null;
        }, 180);
      }}
      onBlur={(ev) => {
        const rel = ev.relatedTarget as HTMLElement | null;
        if (!ev.currentTarget.contains(rel)) {
          // Persist pending blank lines only when focus moves to another real DOM target,
          // so OS Emoji Picker (relatedTarget === null) never collapses the line under the caret.
          if (rel && !rel.closest('[data-qe-format-bar], [data-md-selection-toolbar], [data-md-mark-palette], [data-md-code-lang-menu]')) {
            persistPendingVirtualBlank();
          }
          onFlush?.();
        }
      }}
      onPaste={(ev) => {
        if (readOnly || !onUploadImage) return;
        const imgs = extractClipboardImageFiles(ev.clipboardData);
        if (imgs.length > 0) {
          ev.preventDefault();
          void handleInsertImageFiles(
            imgs,
            activeIndex !== null ? { blockIndex: activeIndex } : undefined,
          );
        }
      }}
      {...fileDragHandlers}
      onDrop={(ev) => {
        if (handleTextDrop(ev)) return;
        const dropInsert =
          dropTargetRef.current?.insertAt ?? computeDropInsertTarget(ev.clientY)?.insertAt ?? null;
        clearDragImage();
        const dropTargetEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-block-index]');
        const dropIdx = dropInsert ?? (dropTargetEl ? Number(dropTargetEl.getAttribute('data-block-index')) : null);
        if (onDropExternal?.(ev, Number.isInteger(dropIdx) ? dropIdx : null)) return;
        const imgs = extractClipboardImageFiles(ev.dataTransfer);
        if (imgs.length > 0 && onUploadImage && !readOnly) {
          ev.preventDefault();
          void handleInsertImageFiles(
            imgs,
            dropInsert !== null
              ? { insertAtBlockIndex: dropInsert }
              : activeIndex !== null
                ? { blockIndex: activeIndex }
                : undefined,
          );
        }
      }}
    >
      {mode === 'live' && dropTarget !== null && (
        <div
          className="qe-drop-indicator"
          data-md-drop-indicator=""
          data-drop-insert-at={dropTarget.insertAt}
          style={{ top: `${dropTarget.top}px` }}
          aria-hidden="true"
        />
      )}
      {mode === 'live' && textDropHint?.kind === 'block' && (
        <div
          className="qe-drop-indicator"
          data-md-drop-indicator=""
          data-md-text-drop-line=""
          data-drop-insert-at={textDropHint.insertAt}
          style={{ top: `${textDropHint.top}px` }}
          aria-hidden="true"
        >
          <span className="qe-drop-badge">{textDropHint.isCopy ? '+ 复制到此处' : '移动到此处'}</span>
        </div>
      )}
      {mode === 'live' && textDropHint?.kind === 'inline' && (
        <div
          className="qe-text-drop-caret"
          data-md-text-drop-caret=""
          data-drop-block-index={textDropHint.blockIndex}
          data-drop-offset={textDropHint.offset}
          style={{
            left: `${textDropHint.left}px`,
            top: `${textDropHint.top}px`,
            height: `${textDropHint.height}px`,
          }}
          aria-hidden="true"
        >
          <span className="qe-text-drop-badge">{textDropHint.isCopy ? '+ 复制' : '移动'}</span>
        </div>
      )}
      {uploadingCount > 0 && (
        <div className="qe-upload-banner" role="status">
          正在上传媒体…
        </div>
      )}
      {doc.blocks.length === 0 && (
        <div
          className="qe-block-row"
          data-kind="paragraph"
          onClick={() => {
            if (!readOnly) {
              setActiveSel({ start: 0, end: 0 });
              setActiveIndexAt(0, '');
            }
          }}
        >
          {activeIndex === 0 && !readOnly ? (
            <ActiveLiveBlock
              raw=""
              initialSelStart={0}
              initialSelEnd={0}
              syncRev={syncRev}
              revealHighlightSyntax={revealHighlightSyntax}
              labels={labels}
              placeholder={effectivePlaceholder}
              onChange={(nextRaw, s, e, undoKind) =>
                emitLocalChange(
                  nextRaw,
                  undoKind ?? 'typing',
                  { activeIndex: 0, selStart: s, selEnd: e, virtualEmptyIndex: null },
                  { activeIndex: 0, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
                )
              }
              onUndo={handleUndo}
              onRedo={handleRedo}
              onExit={() => setActiveIndexAt(null)}
            />
          ) : (
            <div className="qe-block-rendered qe-syntax">{effectivePlaceholder}</div>
          )}
        </div>
      )}

      {(() => {
        const imgOccurrences = new Map<string, number>();
        const deleteBlockAndReset = (idx: number, resetFocus = false) => {
          const nextDoc = removeBlock(doc, idx);
          if (resetFocus) {
            setVirtualEmptyIndex(null);
            setActiveIndexAt(null);
          }
          emitLocalChange(
            serializeMarkdownDocument({
              blocks: nextDoc.blocks,
              tail: nextDoc.blocks.length === 0 ? '' : nextDoc.tail,
            }),
            'boundary',
            { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
            resetFocus ? { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null } : undefined,
          );
        };
        const buildImageBlockProps = (opts: {
          src: string | undefined;
          alt: string;
          rawSlice: string;
          startOffset: number;
          endOffset: number;
          blockIndex: number;
          occ: number;
        }) => {
          const matchedAnns =
            opts.src && annotations
              ? annotations.filter((a) =>
                  a.selectors.some((sel) => sel.resourceRef === opts.src || sel.exact === opts.rawSlice),
                )
              : [];
          const tagCount = new Set(matchedAnns.flatMap((a) => a.tags)).size;
          const buildDraft = (): AnnotationDraft => ({
            kind: 'image',
            excerpt: opts.alt || '图片',
            selectors: [
              {
                kind: 'image',
                startOffset: opts.startOffset,
                endOffset: opts.endOffset,
                resourceRef: opts.src,
                exact: opts.rawSlice,
                blockKind: 'image',
              },
            ],
          });
          const openOrTag = (anchorEl: HTMLElement) => {
            const r = anchorEl.getBoundingClientRect();
            const rect: AnnotationAnchorRect = { top: r.top, left: r.left, width: r.width, height: r.height };
            const existing = matchedAnns[0];
            if (existing && onAnnotationClick) onAnnotationClick(existing, rect);
            else if (onRequestTagSelection) onRequestTagSelection(buildDraft(), rect);
          };
          const gIdx = opts.src ? (galleryIndexByKey.get(`${opts.src}#${opts.occ}`) ?? 0) : 0;
          return {
            tagCount,
            mediaMeta: opts.src ? imageMediaMeta?.[opts.src] : undefined,
            onOpenGallery:
              onOpenGallery && opts.src && !isVideoMediaUrl(opts.src) && !isRawPhotoUrl(opts.src)
                ? () =>
                    onOpenGallery({
                      src: opts.src!,
                      alt: opts.alt,
                      blockIndex: opts.blockIndex,
                      galleryIndex: gIdx,
                    })
                : undefined,
            onTag: onRequestTagSelection ? openOrTag : undefined,
            onTagBadgeClick: onAnnotationClick || onRequestTagSelection ? openOrTag : undefined,
          };
        };
        const renderExtraBlankLines = (insertAt: number, extraCount: number, keyPrefix: string): React.ReactNode[] => {
          const activeSlot =
            virtualEmptyIndex === insertAt && !readOnly && extraCount > 0 && virtualEmptySlot !== null
              ? Math.min(virtualEmptySlot, extraCount - 1)
              : null;
          const out: React.ReactNode[] = Array.from({ length: extraCount }, (_, slotIndex) =>
            activeSlot === slotIndex ? (
              renderVirtualEmptyRow(insertAt, slotIndex)
            ) : (
              <div
                key={`${keyPrefix}-${slotIndex}`}
                className="qe-block-row qe-blank-line"
                data-md-blank-line=""
                data-blank-insert-at={insertAt}
                data-blank-slot={slotIndex}
                onClick={() => {
                  if (readOnly || hasActiveTextSelection()) return;
                  if (virtualEmptyStateRef.current.index !== null) {
                    persistPendingVirtualBlank({
                      activeIndex: null,
                      selStart: 0,
                      selEnd: 0,
                      virtualEmptyIndex: insertAt,
                    });
                  }
                  virtualEmptyPersistRef.current = false;
                  virtualEmptyStateRef.current = { index: insertAt, slot: slotIndex, join: '\n\n' };
                  setVirtualEmptyJoin('\n\n');
                  setVirtualEmptyIndex(insertAt);
                  setVirtualEmptySlot(slotIndex);
                  setActiveSel({ start: 0, end: 0 });
                  setActiveBlock({ index: insertAt, raw: '' });
                  setSyncRev((r) => r + 1);
                }}
              >
                <span className="qe-blank-line-marker" data-md-blank-marker="1" aria-hidden="true">
                  {'\u00A0'}
                </span>
              </div>
            ),
          );
          if (virtualEmptyIndex === insertAt && !readOnly && activeSlot === null) {
            out.push(renderVirtualEmptyRow(insertAt));
          }
          return out;
        };
        const blockNodes = doc.blocks.flatMap((block, index) => {
        if (hiddenIndices.has(index)) return [];
        const nodes: React.ReactNode[] = [];
        if (index > 0) {
          nodes.push(...renderExtraBlankLines(index, countExtraBlankLines(block.before), `sp-${index}`));
        } else {
          nodes.push(...renderExtraBlankLines(0, countLeadingBlankLines(block.before), 'sp-0'));
        }
        let renderKey: string;
        let standaloneImgOcc = 0;
        if (block.kind === 'image') {
          const parsedKey = parseBearImageLine(block.raw)?.src ?? block.raw;
          standaloneImgOcc = imgOccurrences.get(parsedKey) ?? 0;
          imgOccurrences.set(parsedKey, standaloneImgOcc + 1);
          renderKey = `img-${parsedKey}-${standaloneImgOcc}`;
        } else {
          renderKey =
            virtualEmptyIndex !== null && index >= virtualEmptyIndex
              ? `b-${index + 1}`
              : `b-${index}`;
        }
        const isActive = activeIndex === index && !readOnly;
        const canFold = block.kind === 'heading' && foldRangeByHeading.has(index);
        const isFolded = foldedHeadings.has(index);
        const headingLv =
          block.kind === 'heading' && block.level && block.level >= 1 && block.level <= 6
            ? (block.level as HeadingLevel)
            : null;

        // Interactive widget blocks render directly without collapsing to raw Markdown syntax
        const flashCls = flashBlockIndices.has(index) ? ' is-flash' : '';
        const flashAttr = flashBlockIndices.has(index) ? 'true' : undefined;

        if (block.kind === 'code' && isWhiteboardCodeBlock(block.raw)) {
          const wbOrdinal = doc.blocks
            .slice(0, index)
            .filter((b) => b.kind === 'code' && isWhiteboardCodeBlock(b.raw)).length;
          const wbKey = `${whiteboardDocId ?? 'local'}:wb:${wbOrdinal}`;
          nodes.push(
            <div key={renderKey} className={`qe-block-row${flashCls}`} data-kind="whiteboard" data-block-index={index}>
              <WhiteboardBlock
                raw={block.raw}
                readOnly={readOnly}
                colorScheme={colorScheme}
                storageKey={wbKey}
                initialViewMode={whiteboardModeMap?.[wbKey]}
                onViewModeChange={(mode) => onWhiteboardModeChange?.(wbKey, mode)}
                exportMetaDefaults={exportMetaDefaults}
                onUploadImage={onUploadImage}
                onChange={(nextRaw) => commitBlock(index, nextRaw, 'boundary')}
                onDelete={() => deleteBlockAndReset(index)}
              />
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'table' && (!isActive || !revealHighlightSyntax)) {
          nodes.push(
            <div key={renderKey} className={`qe-block-row${flashCls}`} data-kind="table" data-block-index={index} data-md-flash={flashAttr}>
              <TableBlockEditor
                raw={block.raw}
                readOnly={readOnly}
                revealHighlightSyntax={revealHighlightSyntax}
                labels={labels}
                onTagClick={onTagClick}
                onWikiLinkClick={onWikiLinkClick}
                onChange={(nextRaw) => commitBlock(index, nextRaw)}
              />
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'hr' && !revealHighlightSyntax) {
          nodes.push(
            <div
              key={renderKey}
              className="qe-block-row"
              data-kind="hr"
              data-block-index={index}
              onClick={() => {
                if (readOnly || hasActiveTextSelection()) return;
                if (virtualEmptyStateRef.current.index !== null) {
                  persistPendingVirtualBlank({
                    activeIndex: null,
                    selStart: 0,
                    selEnd: 0,
                    virtualEmptyIndex: index + 1,
                  });
                }
                virtualEmptyPersistRef.current = false;
                virtualEmptyStateRef.current = { index: index + 1, slot: null, join: '\n\n' };
                setVirtualEmptyJoin('\n\n');
                setVirtualEmptyIndex(index + 1);
                setVirtualEmptySlot(null);
                setActiveSel({ start: 0, end: 0 });
                setActiveBlock({ index: index + 1, raw: '' });
              }}
            >
              <hr className="qe-hr" />
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'comment' && !revealHighlightSyntax) {
          return nodes;
        }

        if (block.kind === 'paragraph' && (!isActive || !revealHighlightSyntax)) {
          const parsedAttachmentEarly = parseBearAttachmentLine(block.raw);
          if (parsedAttachmentEarly && isSafeLiveUrl(parsedAttachmentEarly.href)) {
            nodes.push(
              <div
                key={renderKey}
                className={`qe-block-row${flashCls}`}
                data-kind="attachment"
                data-block-index={index}
                data-md-flash={flashAttr}
              >
                <AttachmentBlock
                  name={parsedAttachmentEarly.name}
                  href={parsedAttachmentEarly.href}
                  raw={block.raw}
                  defaultPreview={parsedAttachmentEarly.preview}
                  readOnly={readOnly}
                  snapWidths={allImageWidths}
                  labels={labels}
                  onChange={(nextRaw) => commitBlock(index, nextRaw)}
                  onDelete={
                    !readOnly
                      ? () => {
                          const curDoc = parseMarkdownDocument(latestValueRef.current);
                          if (index < 0 || index >= curDoc.blocks.length) return;
                          const nextBlocks = curDoc.blocks.filter((_, bi) => bi !== index);
                          emitLocalChange(
                            serializeMarkdownDocument({ blocks: nextBlocks, tail: curDoc.tail }),
                            'boundary',
                            { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
                          );
                        }
                      : undefined
                  }
                />
              </div>,
            );
            return nodes;
          }

          const earlyParaTokens = parseInlineLiveTokens(block.raw);
          const earlyImageRefs = earlyParaTokens.filter(
            (n): n is Extract<LiveInlineNode, { type: 'imageRef' }> => n.type === 'imageRef',
          );
          const isEarlyPureImageRow =
            earlyImageRefs.length > 0 &&
            earlyParaTokens.every(
              (n) => n.type === 'imageRef' || (n.type === 'text' && block.raw.slice(n.start, n.end).trim().length === 0),
            );
          if (isEarlyPureImageRow) {
            nodes.push(
              <div
                key={renderKey}
                className={`qe-block-row qe-image-row${flashCls}`}
                data-kind="image-row"
                data-block-index={index}
                data-md-flash={flashAttr}
              >
                {earlyImageRefs.map((imgNode, ri) => {
                  const sliceRaw = block.raw.slice(imgNode.start, imgNode.end);
                  const occ = imgOccurrences.get(imgNode.src) ?? 0;
                  imgOccurrences.set(imgNode.src, occ + 1);
                  const imgProps = buildImageBlockProps({
                    src: imgNode.src,
                    alt: imgNode.alt,
                    rawSlice: sliceRaw,
                    startOffset: (blockOffsets[index] ?? 0) + imgNode.start,
                    endOffset: (blockOffsets[index] ?? 0) + imgNode.end,
                    blockIndex: index,
                    occ,
                  });
                  return (
                    <div key={`${imgNode.src}-${ri}`} className="qe-image-row-item">
                      <ImageBlock
                        raw={sliceRaw}
                        readOnly={readOnly}
                        snapWidths={allImageWidths}
                        imageDims={imageDims}
                        deferOffscreen={smartLazyImages}
                        labels={labels}
                        {...imgProps}
                        onChange={(nextSlice) => {
                          const nextRaw =
                            block.raw.slice(0, imgNode.start) + nextSlice + block.raw.slice(imgNode.end);
                          commitBlock(index, nextRaw);
                        }}
                        onDelete={() => {
                          const nextRaw = (
                            block.raw.slice(0, imgNode.start) + block.raw.slice(imgNode.end)
                          ).trim();
                          if (!nextRaw) deleteBlockAndReset(index);
                          else commitBlock(index, nextRaw);
                        }}
                      />
                    </div>
                  );
                })}
              </div>,
            );
            return nodes;
          }
        }

        if (block.kind === 'image') {
          const parsedImg = parseBearImageLine(block.raw);
          const imgProps = buildImageBlockProps({
            src: parsedImg?.src,
            alt: parsedImg?.alt ?? '',
            rawSlice: block.raw,
            startOffset: blockOffsets[index] ?? 0,
            endOffset: (blockOffsets[index] ?? 0) + block.raw.length,
            blockIndex: index,
            occ: standaloneImgOcc,
          });
          nodes.push(
            <div key={renderKey} className={`qe-block-row${flashCls}`} data-kind="image" data-block-index={index} data-md-flash={flashAttr}>
              <ImageBlock
                raw={block.raw}
                readOnly={readOnly}
                snapWidths={allImageWidths}
                imageDims={imageDims}
                deferOffscreen={smartLazyImages}
                labels={labels}
                {...imgProps}
                onChange={(nextRaw) => commitBlock(index, nextRaw)}
                onDelete={() => deleteBlockAndReset(index, true)}
              />
            </div>,
          );
          return nodes;
        }

        const headingGutter =
          headingLv && (!readOnly || canFold) ? (
            <span className="qe-heading-gutter">
              {canFold && (
                <button
                  type="button"
                  className="qe-fold-btn"
                  aria-expanded={!isFolded}
                  aria-label={isFolded ? labels.expandSection : labels.foldSection}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    toggleFold(index);
                  }}
                >
                  <svg
                    viewBox="0 0 12 12"
                    width="10"
                    height="10"
                    aria-hidden="true"
                    style={{
                      display: 'block',
                      transform: isFolded ? 'rotate(-90deg)' : undefined,
                      transition: 'transform 120ms ease',
                    }}
                  >
                    <path d="M2.6 4.2 6 8.1l3.4-3.9Z" fill="currentColor" />
                  </svg>
                </button>
              )}
              {!readOnly && (
                <HeadingLevelBadge
                  level={headingLv}
                  menuOpen={headingMenu?.index === index}
                  labels={labels}
                  onToggleMenu={(anchor) =>
                    setHeadingMenu((cur) =>
                      cur?.index === index ? null : { index, anchor },
                    )
                  }
                />
              )}
            </span>
          ) : null;

        if (isActive) {
          const activeEl = (
            <ActiveLiveBlock
              raw={block.raw}
              initialSelStart={activeSel.start}
              initialSelEnd={activeSel.end}
              syncRev={syncRev}
              initialCaretAffinity={activeSel.affinity}
              revealHighlightSyntax={revealHighlightSyntax}
              labels={labels}
              placeholder={
                block.kind === 'math'
                  ? '输入 LaTeX 公式…'
                  : block.kind === 'code'
                    ? '输入代码…'
                    : undefined
              }
              onChange={(nextRaw, s, e, undoKind) => {
                const prevSel = { start: activeSel.start, end: activeSel.end };
                if (nextRaw.length === 0) {
                  const remaining = removeBlock(doc, index).blocks;
                  const nextMarkdown = serializeMarkdownDocument({
                    blocks: remaining,
                    tail: remaining.length === 0 ? '' : doc.tail,
                  });
                  const safeIdx = Math.max(0, Math.min(index, remaining.length));
                  const isEmptyDoc = remaining.length === 0;
                  virtualEmptyPersistRef.current = false;
                  virtualEmptyStateRef.current = {
                    index: isEmptyDoc ? null : safeIdx,
                    slot: null,
                    join: '\n\n',
                  };
                  setVirtualEmptyIndex(isEmptyDoc ? null : safeIdx);
                  setVirtualEmptySlot(null);
                  setActiveSel({ start: 0, end: 0 });
                  setActiveBlock({ index: isEmptyDoc ? 0 : safeIdx, raw: '' });
                  setSyncRev((r) => r + 1);
                  emitLocalChange(
                    nextMarkdown,
                    'boundary',
                    isEmptyDoc
                      ? { activeIndex: 0, selStart: 0, selEnd: 0, virtualEmptyIndex: null }
                      : { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: safeIdx },
                    { activeIndex: index, selStart: prevSel.start, selEnd: prevSel.end, virtualEmptyIndex: null },
                  );
                  return;
                }
                const parsedNext = parseMarkdownDocument(nextRaw);
                if (parsedNext.blocks.length > 1) {
                  // Never leave split lines behind to duplicate on subsequent IME commits / edits.
                  const spliced = parsedNext.blocks.map((b, i) =>
                    i === 0 ? { ...b, before: doc.blocks[index]?.before ?? '' } : b,
                  );
                  const beforeBlocks = doc.blocks.slice(0, index);
                  const tailExtras = countExtraBlankLines(parsedNext.tail);
                  const afterBlocks = doc.blocks.slice(index + 1).map((b, i) => {
                    if (i !== 0) return b;
                    const baseBefore = b.before && b.before.length >= 2 ? b.before : '\n\n';
                    return {
                      ...b,
                      before:
                        tailExtras > 0
                          ? `\n\n${'\n'.repeat(countExtraBlankLines(baseBefore) + tailExtras)}`
                          : baseBefore,
                    };
                  });
                  const nextTail =
                    afterBlocks.length === 0 && parsedNext.tail.length > doc.tail.length
                      ? parsedNext.tail
                      : doc.tail;
                  const nextBlocks = [...beforeBlocks, ...spliced, ...afterBlocks];
                  const mappedStart = mapGlobalOffsetToBlock(parsedNext.blocks, s);
                  const mappedEnd = mapGlobalOffsetToBlock(parsedNext.blocks, e);
                  const targetIdx = index + mappedStart.index;
                  const targetRaw = spliced[mappedStart.index]!.raw;
                  const ns = Math.max(0, Math.min(targetRaw.length, mappedStart.offset));
                  const ne =
                    mappedEnd.index === mappedStart.index
                      ? Math.max(ns, Math.min(targetRaw.length, mappedEnd.offset))
                      : ns;
                  setActiveSel({ start: ns, end: ne });
                  setActiveIndexAt(targetIdx, targetRaw);
                  setSyncRev((r) => r + 1);
                  emitLocalChange(
                    serializeMarkdownDocument({ blocks: nextBlocks, tail: nextTail }),
                    'boundary',
                    { activeIndex: targetIdx, selStart: ns, selEnd: ne, virtualEmptyIndex: null },
                    { activeIndex: index, selStart: prevSel.start, selEnd: prevSel.end, virtualEmptyIndex: null },
                  );
                  return;
                }
                setActiveSel({ start: s, end: e });
                setActiveIndexAt(index, nextRaw);
                commitBlock(index, nextRaw, undoKind ?? 'typing', { start: s, end: e }, prevSel);
              }}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onSplitBlock={(left, right, splitKind = 'block') => {
                // Bear 2 paragraph mode: single Enter inside/at-end of a plain paragraph inserts a tight `\n`
                // line break instead of `\n\n`, while a second Enter on an empty break upgrades to `\n\n`.
                if (splitKind === 'paragraph' && block.kind === 'paragraph') {
                  if (left.length > 0 && right.length > 0) {
                    if (left.endsWith('\n') || right.startsWith('\n')) {
                      const cleanLeft = left.replace(/\n$/, '');
                      const cleanRight = right.replace(/^\n/, '');
                      const nextDoc = splitBlock(doc, index, cleanLeft, cleanRight);
                      setActiveSel({ start: 0, end: 0 });
                      virtualEmptyPersistRef.current = false;
                      virtualEmptyStateRef.current = { index: null, slot: null, join: '\n\n' };
                      setVirtualEmptyIndex(null);
                      setVirtualEmptySlot(null);
                      setVirtualEmptyJoin('\n\n');
                      setActiveBlock({ index: index + 1, raw: cleanRight });
                      emitLocalChange(
                        serializeMarkdownDocument(nextDoc),
                        'boundary',
                        { activeIndex: index + 1, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
                        {
                          activeIndex: index,
                          selStart: activeSel.start,
                          selEnd: activeSel.end,
                          virtualEmptyIndex: null,
                        },
                      );
                      return;
                    }
                    const merged = `${left}\n${right}`;
                    const nextPos = left.length + 1;
                    setActiveSel({ start: nextPos, end: nextPos });
                    setActiveIndexAt(index, merged);
                    commitBlock(
                      index,
                      merged,
                      'boundary',
                      { start: nextPos, end: nextPos },
                      { start: activeSel.start, end: activeSel.end },
                    );
                    return;
                  }
                  if (left.length > 0 && right.length === 0) {
                    const nextIdx = index + 1;
                    const isTailBlock = nextIdx === doc.blocks.length;
                    const sep = isTailBlock ? doc.tail : doc.blocks[nextIdx]!.before;
                    const existingExtras = sep.length >= 2 ? countExtraBlankLines(sep) : 0;
                    // Between two blocks that already have blank lines above `nextIdx`, pressing Enter
                    // at the end of `block` inserts a new blank line directly beneath `block` so every
                    // Enter press monotonically adds +1 visible blank line instead of jumping silently.
                    if (!isTailBlock && existingExtras > 0) {
                      const nextBefore = `\n\n${'\n'.repeat(existingExtras + 1)}`;
                      const updated = left !== block.raw ? replaceBlockRaw(doc, index, left) : doc;
                      const nextBlocks = updated.blocks.map((b, i) =>
                        i === nextIdx ? { ...b, before: nextBefore } : b,
                      );
                      virtualEmptyPersistRef.current = false;
                      virtualEmptyStateRef.current = { index: nextIdx, slot: 0, join: '\n\n' };
                      setActiveSel({ start: 0, end: 0 });
                      setVirtualEmptyIndex(nextIdx);
                      setVirtualEmptySlot(0);
                      setVirtualEmptyJoin('\n\n');
                      setActiveBlock({ index: nextIdx, raw: '' });
                      setSyncRev((r) => r + 1);
                      emitLocalChange(
                        serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                        'boundary',
                        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx },
                        {
                          activeIndex: index,
                          selStart: activeSel.start,
                          selEnd: activeSel.end,
                          virtualEmptyIndex: null,
                        },
                      );
                      return;
                    }
                    const useSoftJoin = sep.length === 0 || (sep.length >= 2 && existingExtras === 0);
                    const nextSlot = existingExtras > 0 ? 0 : null;
                    const nextJoin = useSoftJoin ? '\n' : '\n\n';
                    virtualEmptyPersistRef.current = existingExtras === 0;
                    virtualEmptyStateRef.current = { index: nextIdx, slot: nextSlot, join: nextJoin };
                    setActiveSel({ start: 0, end: 0 });
                    setVirtualEmptyIndex(nextIdx);
                    setVirtualEmptySlot(nextSlot);
                    setVirtualEmptyJoin(nextJoin);
                    setActiveBlock({ index: nextIdx, raw: '' });
                    if (isTailBlock && sep.length < 2) {
                      const updated = left !== block.raw ? replaceBlockRaw(doc, index, left) : doc;
                      emitLocalChange(
                        serializeMarkdownDocument({ blocks: updated.blocks, tail: '\n' }),
                        'boundary',
                        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx },
                        {
                          activeIndex: index,
                          selStart: activeSel.start,
                          selEnd: activeSel.end,
                          virtualEmptyIndex: null,
                        },
                      );
                    } else if (left !== block.raw || (!isTailBlock && sep.length < 2)) {
                      const safeSep = sep.length >= 2 ? sep : '\n\n';
                      const updated = replaceBlockRaw(doc, index, left);
                      const nextBlocks = isTailBlock
                        ? updated.blocks
                        : updated.blocks.map((b, i) =>
                            i === nextIdx ? { ...b, before: safeSep } : b,
                          );
                      emitLocalChange(
                        serializeMarkdownDocument({
                          blocks: nextBlocks,
                          tail: isTailBlock ? safeSep : doc.tail,
                        }),
                        'boundary',
                        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx },
                        {
                          activeIndex: index,
                          selStart: activeSel.start,
                          selEnd: activeSel.end,
                          virtualEmptyIndex: null,
                        },
                      );
                    }
                    return;
                  }
                }
                // Pressing Enter at the end of a block above an existing block (or above an existing
                // trailing blank gap) must NOT insert a second `\n\n` empty block that doubles into
                // `\n\n\n\n` and renders extra phantom rows.
                if (right.length === 0) {
                  const nextIdx = index + 1;
                  const isTailBlock = nextIdx === doc.blocks.length;
                  const sep = isTailBlock ? doc.tail : doc.blocks[nextIdx]!.before;
                  if (!isTailBlock || sep.length >= 2) {
                    const safeSep = sep.length >= 2 ? sep : '\n\n';
                    const existingExtras = countExtraBlankLines(safeSep);
                    const nextSlot = existingExtras > 0 ? 0 : null;
                    virtualEmptyPersistRef.current = existingExtras === 0;
                    virtualEmptyStateRef.current = { index: nextIdx, slot: nextSlot, join: '\n\n' };
                    setActiveSel({ start: 0, end: 0 });
                    setVirtualEmptyIndex(nextIdx);
                    setVirtualEmptySlot(nextSlot);
                    setVirtualEmptyJoin('\n\n');
                    setActiveBlock({ index: nextIdx, raw: '' });
                    if (left !== block.raw || sep.length < 2) {
                      const updated = replaceBlockRaw(doc, index, left);
                      const nextBlocks = isTailBlock
                        ? updated.blocks
                        : updated.blocks.map((b, i) =>
                            i === nextIdx ? { ...b, before: safeSep } : b,
                          );
                      emitLocalChange(
                        serializeMarkdownDocument({
                          blocks: nextBlocks,
                          tail: isTailBlock ? safeSep : doc.tail,
                        }),
                        'boundary',
                        { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextIdx },
                        {
                          activeIndex: index,
                          selStart: activeSel.start,
                          selEnd: activeSel.end,
                          virtualEmptyIndex: null,
                        },
                      );
                    }
                    return;
                  }
                }
                // Symmetric guard: Enter at offset 0 of any block inserts a single blank line
                // rather than an empty `\n\n` block that serializes as `\n\n\n\n` (or loses index 0).
                if (left.length === 0 && right.length > 0) {
                  const curBefore = doc.blocks[index]!.before;
                  const nextBefore =
                    index === 0
                      ? `${curBefore}\n`
                      : curBefore.length >= 2
                        ? `${curBefore}\n`
                        : '\n\n\n';
                  const updated = replaceBlockRaw(doc, index, right);
                  const nextBlocks = updated.blocks.map((b, i) =>
                    i === index ? { ...b, before: nextBefore } : b,
                  );
                  setActiveSel({ start: 0, end: 0 });
                  virtualEmptyPersistRef.current = false;
                  virtualEmptyStateRef.current = { index: null, slot: null, join: '\n\n' };
                  setVirtualEmptyIndex(null);
                  setVirtualEmptySlot(null);
                  setActiveBlock({ index, raw: right });
                  emitLocalChange(
                    serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                    'boundary',
                    { activeIndex: index, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
                    {
                      activeIndex: index,
                      selStart: activeSel.start,
                      selEnd: activeSel.end,
                      virtualEmptyIndex: null,
                    },
                  );
                  return;
                }
                const nextDoc = splitBlock(doc, index, left, right);
                const nextVirtual = right.length === 0 ? index + 1 : null;
                virtualEmptyPersistRef.current = nextVirtual !== null;
                virtualEmptyStateRef.current = { index: nextVirtual, slot: null, join: '\n\n' };
                setActiveSel({ start: 0, end: 0 });
                setVirtualEmptyIndex(nextVirtual);
                setVirtualEmptySlot(null);
                setActiveBlock({ index: index + 1, raw: right });
                emitLocalChange(
                  serializeMarkdownDocument(nextDoc),
                  'boundary',
                  {
                    activeIndex: nextVirtual === null ? index + 1 : null,
                    selStart: 0,
                    selEnd: 0,
                    virtualEmptyIndex: nextVirtual,
                  },
                  {
                    activeIndex: index,
                    selStart: activeSel.start,
                    selEnd: activeSel.end,
                    virtualEmptyIndex: null,
                  },
                );
              }}
              onMergeWithPrev={
                index > 0 || countLeadingBlankLines(doc.blocks[0]?.before ?? '') > 0
                  ? (tail) => {
                      const curBefore = doc.blocks[index]!.before;
                      if (countBlankLinesFor(curBefore, index) > 0) {
                        const nextBefore = curBefore.slice(0, -1);
                        const nextBlocks = doc.blocks.map((b, i) =>
                          i === index ? { ...b, before: nextBefore } : b,
                        );
                        setActiveSel({ start: 0, end: 0 });
                        setSyncRev((r) => r + 1);
                        emitLocalChange(
                          serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                          'boundary',
                          { activeIndex: index, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
                          { activeIndex: index, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
                        );
                        return;
                      }
                      if (index === 0) return;
                      const prevBlock = doc.blocks[index - 1]!;
                      // Never merge prose onto widget blocks or closing fences (` ``` ` / `$$`).
                      if (isWidgetBlockAt(index - 1)) return;
                      if (prevBlock.kind === 'code' || prevBlock.kind === 'math') {
                        const prevFence = !revealHighlightSyntax
                          ? inspectActiveCodeFenceBounds(prevBlock.raw) ??
                            inspectActiveMathFenceBounds(prevBlock.raw)
                          : null;
                        const destPos = prevFence ? prevFence.bodyEnd : prevBlock.raw.length;
                        setActiveSel({ start: destPos, end: destPos });
                        setActiveIndexAt(index - 1, prevBlock.raw);
                        return;
                      }
                      const prevRaw = prevBlock.raw;
                      const merged = prevRaw + tail;
                      const nextBlocks = doc.blocks
                        .filter((_, i) => i !== index)
                        .map((b, i) =>
                          i === index - 1
                            ? { ...classifyBlock(merged), raw: merged, before: b.before }
                            : b,
                        );
                      setActiveSel({ start: prevRaw.length, end: prevRaw.length });
                      setActiveIndexAt(index - 1, merged);
                      emitLocalChange(
                        serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                        'boundary',
                        {
                          activeIndex: index - 1,
                          selStart: prevRaw.length,
                          selEnd: prevRaw.length,
                          virtualEmptyIndex: null,
                        },
                        {
                          activeIndex: index,
                          selStart: 0,
                          selEnd: 0,
                          virtualEmptyIndex: null,
                        },
                      );
                    }
                  : undefined
              }
              onDeleteAtEnd={(curRaw) => {
                if (block.kind === 'code' || block.kind === 'math') return false;
                const nextIdx = index + 1;
                const isTailBlock = nextIdx >= doc.blocks.length;
                const sep = isTailBlock ? doc.tail : doc.blocks[nextIdx]!.before;
                if (countExtraBlankLines(sep) > 0) {
                  const nextSep = sep.slice(0, -1);
                  const nextBlocks = isTailBlock
                    ? doc.blocks
                    : doc.blocks.map((b, i) => (i === nextIdx ? { ...b, before: nextSep } : b));
                  setActiveSel({ start: curRaw.length, end: curRaw.length });
                  setSyncRev((r) => r + 1);
                  emitLocalChange(
                    serializeMarkdownDocument({
                      blocks: nextBlocks,
                      tail: isTailBlock ? nextSep : doc.tail,
                    }),
                    'boundary',
                    { activeIndex: index, selStart: curRaw.length, selEnd: curRaw.length, virtualEmptyIndex: null },
                    { activeIndex: index, selStart: curRaw.length, selEnd: curRaw.length, virtualEmptyIndex: null },
                  );
                  return true;
                }
                if (isTailBlock) return false;
                const nextBlock = doc.blocks[nextIdx]!;
                if (nextBlock.kind === 'code' || nextBlock.kind === 'math' || isWidgetBlockAt(nextIdx)) {
                  return false;
                }
                const merged = curRaw + nextBlock.raw;
                const nextBlocks = doc.blocks
                  .filter((_, i) => i !== nextIdx)
                  .map((b, i) =>
                    i === index ? { ...classifyBlock(merged), raw: merged, before: b.before } : b,
                  );
                setActiveSel({ start: curRaw.length, end: curRaw.length });
                setActiveIndexAt(index, merged);
                emitLocalChange(
                  serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
                  'boundary',
                  { activeIndex: index, selStart: curRaw.length, selEnd: curRaw.length, virtualEmptyIndex: null },
                  { activeIndex: index, selStart: curRaw.length, selEnd: curRaw.length, virtualEmptyIndex: null },
                );
                return true;
              }}
              onNavigateBlock={(dir, caretX) => {
                if (dir === -1 && countBlankLinesFor(doc.blocks[index]!.before, index) > 0) {
                  const extraCount = countBlankLinesFor(doc.blocks[index]!.before, index);
                  virtualEmptyPersistRef.current = false;
                  virtualEmptyStateRef.current = { index, slot: extraCount - 1, join: '\n\n' };
                  setVirtualEmptyJoin('\n\n');
                  setVirtualEmptyIndex(index);
                  setVirtualEmptySlot(extraCount - 1);
                  setActiveSel({ start: 0, end: 0 });
                  setActiveBlock({ index, raw: '' });
                  return;
                }
                if (dir === 1) {
                  const nextIdx = index + 1;
                  const sep = nextIdx < doc.blocks.length ? doc.blocks[nextIdx]!.before : doc.tail;
                  if (countExtraBlankLines(sep) > 0) {
                    virtualEmptyPersistRef.current = false;
                    virtualEmptyStateRef.current = { index: nextIdx, slot: 0, join: '\n\n' };
                    setVirtualEmptyJoin('\n\n');
                    setVirtualEmptyIndex(nextIdx);
                    setVirtualEmptySlot(0);
                    setActiveSel({ start: 0, end: 0 });
                    setActiveBlock({ index: nextIdx, raw: '' });
                    return;
                  }
                }
                let target = index + dir;
                while (target >= 0 && target < doc.blocks.length && isWidgetBlockAt(target)) {
                  target += dir;
                }
                if (target >= 0 && target < doc.blocks.length) {
                  const destBlock = doc.blocks[target]!;
                  const destRaw = destBlock.raw;
                  const destFence = !revealHighlightSyntax
                    ? inspectActiveCodeFenceBounds(destRaw) ?? inspectActiveMathFenceBounds(destRaw)
                    : null;
                  let destPos =
                    dir < 0
                      ? (destFence ? destFence.bodyEnd : destRaw.length)
                      : (destFence ? destFence.bodyStart : 0);
                  let destAffinity: 'upstream' | 'downstream' | undefined;
                  if (caretX !== undefined && !destFence && editorRef.current) {
                    const destRow = editorRef.current.querySelector<HTMLElement>(
                      `[data-block-index="${target}"], [data-active-block-index="${target}"]`,
                    );
                    const rr = destRow?.getBoundingClientRect();
                    if (destRow && rr && (rr.width > 0 || rr.height > 0)) {
                      const targetY = dir < 0 ? rr.bottom - 4 : rr.top + 4;
                      const resolved = resolveBlockOffsetAtClientPoint(
                        destRow,
                        destBlock,
                        target,
                        caretX,
                        targetY,
                      );
                      destPos = resolved.offset;
                      destAffinity = resolved.affinity;
                    }
                  }
                  setActiveSel({ start: destPos, end: destPos, affinity: destAffinity });
                  setActiveIndexAt(target, destRaw);
                } else if (
                  dir === 1 &&
                  target >= doc.blocks.length &&
                  (block.kind === 'code' || block.kind === 'math')
                ) {
                  virtualEmptyPersistRef.current = false;
                  virtualEmptyStateRef.current = { index: doc.blocks.length, slot: null, join: '\n\n' };
                  setVirtualEmptyIndex(doc.blocks.length);
                  setVirtualEmptySlot(null);
                  setActiveSel({ start: 0, end: 0 });
                  setActiveBlock({ index: doc.blocks.length, raw: '' });
                }
              }}
              onInsertLineBelow={
                block.kind === 'code' || block.kind === 'math'
                  ? (trimmedRaw) => openLineBelowBlock(index, trimmedRaw)
                  : undefined
              }
              onExit={() => setActiveIndexAt(null)}
              onWikiQuery={setWikiQuery}
              onPasteImages={
                onUploadImage
                  ? (files, split) => {
                      void handleInsertImageFiles(files, {
                        blockIndex: index,
                        splitStart: split.start,
                        splitEnd: split.end,
                      });
                    }
                  : undefined
              }
            />
          );
          const activeFence =
            block.kind === 'code' && !revealHighlightSyntax
              ? inspectActiveCodeFenceBounds(block.raw)
              : null;
          const activeCodeCopyBody =
            block.kind === 'code'
              ? activeFence
                ? block.raw.slice(activeFence.bodyStart, activeFence.bodyEnd)
                : block.raw
                    .split('\n')
                    .map((l) => l.replace(/^(?: {4}|\t)/, ''))
                    .join('\n')
              : '';
          nodes.push(
            <div
              key={renderKey}
              className={`qe-block-row${block.kind === 'footnote' && !revealHighlightSyntax ? ' qe-footnote-def' : ''}`}
              data-kind={block.kind}
              data-active-block-index={index}
            >
              {headingLv ? (
                <div className="qe-heading-wrap" data-heading-level={headingLv}>
                  {headingGutter}
                  {activeEl}
                </div>
              ) : block.kind === 'math' ? (
                <div className="qe-math-block is-active">
                  {!revealHighlightSyntax && (
                    <div className="qe-math-header">
                      <span>LaTeX</span>
                      <div className="qe-code-actions">
                        <button
                          type="button"
                          className="qe-code-copy"
                          aria-label="在公式块下方插入新行"
                          title="跳出并在下方插入新行 (⌘↩ / 末尾连按两次回车)"
                          data-md-math-exit-btn=""
                          onMouseDown={(ev) => ev.preventDefault()}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            openLineBelowBlock(index);
                          }}
                        >
                          新行 ↵
                        </button>
                        {parseMathBlockContent(block.raw) && (
                          <button
                            type="button"
                            className="qe-code-copy"
                            onMouseDown={(ev) => ev.preventDefault()}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              void navigator.clipboard?.writeText(parseMathBlockContent(block.raw));
                            }}
                          >
                            {labels.copyCode}
                          </button>
                        )}
                        <button
                          type="button"
                          className="qe-code-copy qe-block-delete-btn"
                          aria-label="删除公式块"
                          title="删除公式块"
                          data-md-math-delete=""
                          onMouseDown={(ev) => ev.preventDefault()}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            deleteBlockAndReset(index, true);
                          }}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  )}
                  {activeEl}
                  <div className="qe-math-block-preview" aria-live="polite">
                    <MathFormula tex={parseMathBlockContent(block.raw)} displayMode />
                  </div>
                </div>
              ) : block.kind === 'code' && !revealHighlightSyntax ? (
                <div className="qe-code-wrap is-active">
                  <div className="qe-code-header">
                    {activeFence ? (
                      <CodeLanguageSelect
                        value={activeFence.lang}
                        colorScheme={colorScheme}
                        onChange={(nextLang) => {
                          const nextRaw = updateFencedCodeLanguage(block.raw, nextLang);
                          const nextFence = inspectActiveCodeFenceBounds(nextRaw);
                          const delta = nextRaw.length - block.raw.length;
                          const rawStart = Math.max(0, activeSel.start + delta);
                          const rawEnd = Math.max(rawStart, activeSel.end + delta);
                          const ns = nextFence
                            ? Math.max(nextFence.bodyStart, Math.min(rawStart, nextFence.bodyEnd))
                            : rawStart;
                          const ne = nextFence
                            ? Math.max(ns, Math.min(rawEnd, nextFence.bodyEnd))
                            : rawEnd;
                          setActiveSel({ start: ns, end: ne });
                          setActiveIndexAt(index, nextRaw);
                          setSyncRev((r) => r + 1);
                          commitBlock(index, nextRaw, 'typing', { start: ns, end: ne });
                        }}
                      />
                    ) : (
                      <span>text</span>
                    )}
                    <div className="qe-code-actions">
                      <button
                        type="button"
                        className="qe-code-copy"
                        aria-label="在代码块下方插入新行"
                        title="跳出并在下方插入新行 (⌘↩ / 末尾按 ↓ / 末尾连按两次回车)"
                        data-md-code-exit-btn=""
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          openLineBelowBlock(index);
                        }}
                      >
                        新行 ↵
                      </button>
                      <button
                        type="button"
                        className="qe-code-copy"
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void navigator.clipboard?.writeText(activeCodeCopyBody);
                        }}
                      >
                        {labels.copyCode}
                      </button>
                      <button
                        type="button"
                        className="qe-code-copy qe-block-delete-btn"
                        aria-label="删除代码块"
                        title="删除代码块"
                        data-md-code-delete=""
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          deleteBlockAndReset(index, true);
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                  {activeEl}
                </div>
              ) : (
                activeEl
              )}
              {filteredWiki.length > 0 && (
                <div className="qe-wiki-suggest" role="listbox" aria-label="笔记链接建议">
                  {filteredWiki.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="qe-wiki-suggest-item"
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        const open = block.raw.lastIndexOf('[[', activeSel.end);
                        if (open >= 0) {
                          const replaced =
                            block.raw.slice(0, open) +
                            `[[${item.title}]]` +
                            block.raw.slice(activeSel.end);
                          commitBlock(index, replaced);
                          const pos = open + item.title.length + 4;
                          setActiveSel({ start: pos, end: pos });
                        }
                        setWikiQuery(null);
                      }}
                    >
                      <span>{item.title}</span>
                      {item.subtitle && (
                        <span className="qe-wiki-suggest-sub">{item.subtitle}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>,
          );
          return nodes;
        }

        const enterBlock = (ev?: React.MouseEvent<HTMLElement>) => {
          if (readOnly || hasActiveTextSelection()) return;
          if (!ev) {
            setActiveSel({ start: block.raw.length, end: block.raw.length });
            setActiveIndexAt(index, block.raw);
            return;
          }
          const targetRow =
            ev.currentTarget.closest<HTMLElement>('[data-block-index]') ?? ev.currentTarget;
          const { offset, affinity } = resolveBlockOffsetAtClientPoint(
            targetRow,
            block,
            index,
            ev.clientX,
            ev.clientY,
          );
          setActiveSel({ start: offset, end: offset, affinity });
          setActiveIndexAt(index, block.raw);
        };

        // Inactive rendered blocks
        if (block.kind === 'hr') {
          nodes.push(
            <div key={renderKey} className="qe-block-row" data-kind="hr" onClick={(ev) => enterBlock(ev)}>
              <hr className="qe-hr" />
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'code') {
          nodes.push(
            <div key={renderKey} className="qe-block-row" data-kind="code" data-block-index={index}>
              <CodeBlockView
                raw={block.raw}
                labels={labels}
                onClick={(ev) => enterBlock(ev)}
                onDelete={!readOnly ? () => deleteBlockAndReset(index, true) : undefined}
              />
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'math') {
          nodes.push(
            <div key={renderKey} className="qe-block-row" data-kind="math" data-block-index={index}>
              <MathBlock
                raw={block.raw}
                copyLabel={labels.copyCode}
                copiedLabel={labels.copiedCode}
                onClick={(ev) => enterBlock(ev)}
                onDelete={!readOnly ? () => deleteBlockAndReset(index, true) : undefined}
              />
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'comment') {
          nodes.push(
            <div
              key={renderKey}
              className="qe-block-row"
              data-kind="comment"
              onClick={(ev) => enterBlock(ev)}
            >
              <span className="qe-comment-hidden-chip">comment</span>
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'footnote') {
          const def = parseFootnoteDefLine(block.raw);
          nodes.push(
            <div
              key={renderKey}
              className="qe-block-row qe-footnote-def"
              data-kind="footnote"
              data-md-footnote-def={def?.id ?? ''}
              onClick={(ev) => enterBlock(ev)}
            >
              <strong>[^{def?.id}]</strong>
              <span>
                {renderSafeInlineNodes(
                  def?.body ?? block.raw,
                  parseInlineLiveTokens(def?.body ?? block.raw),
                  inlineHandlers,
                )}
              </span>
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'heading' && headingLv) {
          const match = /^(\s{0,3}#{1,6}[ \t]+)(.*)$/.exec(block.raw);
          const prefixLen = match?.[1]?.length ?? 0;
          const body = match?.[2] ?? block.raw;
          nodes.push(
            <div
              key={renderKey}
              className={`qe-block-row${flashCls}`}
              data-kind="heading"
              data-block-index={index}
              data-md-block-rendered=""
              data-md-flash={flashAttr}
              onClick={(ev) => enterBlock(ev)}
            >
              <div className="qe-heading-wrap" data-heading-level={headingLv}>
                {headingGutter}
                <div className={`qe-block-rendered qe-h${headingLv}`}>
                  {renderSafeInlineNodes(body, parseInlineLiveTokens(body), inlineHandlers, 'h', prefixLen)}
                </div>
              </div>
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'quote') {
          const quoteLines = block.raw.split('\n');
          let quoteCursor = 0;
          nodes.push(
            <div
              key={renderKey}
              className={`qe-block-row qe-quote qe-block-rendered${flashCls}`}
              data-kind="quote"
              data-block-index={index}
              data-md-block-rendered=""
              data-md-flash={flashAttr}
              onClick={(ev) => enterBlock(ev)}
            >
              {quoteLines.flatMap((line, li) => {
                const lineStart = quoteCursor;
                quoteCursor += line.length + 1;
                const prefixLen = /^\s{0,3}>\s?/.exec(line)?.[0].length ?? 0;
                const body = line.slice(prefixLen);
                const rendered = renderSafeInlineNodes(
                  body,
                  parseInlineLiveTokens(body),
                  inlineHandlers,
                  `q${li}`,
                  lineStart + prefixLen,
                );
                return li === 0 ? rendered : [<br key={`qbr-${li}`} />, ...rendered];
              })}
            </div>,
          );
          return nodes;
        }

        if (block.kind === 'list') {
          const lines = block.raw.split('\n');
          const hasTodo = lines.some((l) => Boolean(parseTodoLine(l)));
          if (hasTodo) {
            let todoCursor = 0;
            nodes.push(
              <div
                key={renderKey}
                className={`qe-block-row${flashCls}`}
                data-kind="list"
                data-block-index={index}
                data-md-block-rendered=""
                data-md-flash={flashAttr}
              >
                <ul className="qe-list is-todo">
                  {lines.map((line, li) => {
                    const lineStart = todoCursor;
                    todoCursor += line.length + 1;
                    const todo = parseTodoLine(line);
                    if (!todo) {
                      return (
                        <li key={li} onClick={(ev) => enterBlock(ev)}>
                          {renderSafeInlineNodes(line, parseInlineLiveTokens(line), inlineHandlers, `tl${li}`, lineStart)}
                        </li>
                      );
                    }
                    const body = todo.body.trimStart();
                    const prefixLen = line.length - body.length;
                    return (
                      <li
                        key={li}
                        className={`qe-todo-item${todo.checked ? ' is-checked' : ''}`}
                      >
                        <input
                          type="checkbox"
                          className="qe-todo-checkbox"
                          checked={todo.checked}
                          disabled={readOnly}
                          aria-label={labels.todoAria(todo.checked)}
                          onChange={() =>
                            commitBlock(index, toggleTodoLineInBlock(block.raw, li))
                          }
                        />
                        <span
                          className="qe-todo-text"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            enterBlock(ev);
                          }}
                        >
                          {renderSafeInlineNodes(
                            body,
                            parseInlineLiveTokens(body),
                            inlineHandlers,
                            `td${li}`,
                            lineStart + prefixLen,
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>,
            );
            return nodes;
          }
          const Tag = block.ordered ? 'ol' : 'ul';
          let listCursor = 0;
          nodes.push(
            <div
              key={renderKey}
              className={`qe-block-row${flashCls}`}
              data-kind="list"
              data-block-index={index}
              data-md-block-rendered=""
              data-md-flash={flashAttr}
              onClick={(ev) => enterBlock(ev)}
            >
              <Tag className="qe-list">
                {lines.map((line, li) => {
                  const lineStart = listCursor;
                  listCursor += line.length + 1;
                  const prefixLen = /^\s*(?:[-*+]|\d+[.)])\s+/.exec(line)?.[0].length ?? 0;
                  const body = line.slice(prefixLen);
                  return (
                    <li key={li}>
                      {renderSafeInlineNodes(body, parseInlineLiveTokens(body), inlineHandlers, `li${li}`, lineStart + prefixLen)}
                    </li>
                  );
                })}
              </Tag>
            </div>,
          );
          return nodes;
        }

        const paraTokens = parseInlineLiveTokens(block.raw);
        const isSoftNext =
          virtualEmptyJoin === '\n' &&
          virtualEmptyIndex === index + 1 &&
          block.kind === 'paragraph';
        const softNextAttr = isSoftNext ? 'true' : undefined;
        nodes.push(
          <div
            key={renderKey}
            className={`qe-block-row qe-block-rendered${flashCls}`}
            data-kind="paragraph"
            data-block-index={index}
            data-md-block-rendered=""
            data-md-flash={flashAttr}
            data-soft-next={softNextAttr}
            onClick={(ev) => enterBlock(ev)}
          >
            {renderSafeInlineNodes(block.raw, paraTokens, inlineHandlers, 'p', 0)}
          </div>,
        );
        return nodes;
      });
        return [
          ...blockNodes,
          ...(doc.blocks.length > 0
            ? renderExtraBlankLines(doc.blocks.length, countExtraBlankLines(doc.tail), 'tail-sp')
            : []),
        ];
      })()}
      {!readOnly && (
        <div
          className="qe-bottom-hit-zone"
          data-md-bottom-hit-zone=""
          aria-hidden="true"
          onClick={focusBottomCanvas}
        />
      )}

      {selectionToolbarEnabled && selectionFab && (
        <div
          role="toolbar"
          aria-label="选区操作工具栏"
          className={`qe-selection-toolbar${selectionFab.below ? ' is-below' : ''}`}
          data-md-selection-toolbar=""
          style={{ top: `${selectionFab.top}px`, left: `${selectionFab.left}px` }}
          onMouseDown={(ev) => ev.preventDefault()}
        >
          {!readOnly && (
            <>
              {(
                [
                  {
                    cmd: 'bold' as const,
                    label: '加粗',
                    title: '加粗 (⌘B)',
                    sw: 2.1,
                    icon: (<><path d="M4.5 2.5h4.2a2.6 2.6 0 0 1 0 5.2H4.5z" /><path d="M4.5 7.7h4.9a2.9 2.9 0 0 1 0 5.8H4.5z" /></>),
                  },
                  {
                    cmd: 'italic' as const,
                    label: '斜体',
                    title: '斜体 (⌘I)',
                    sw: 1.75,
                    icon: <path d="M10.5 2.5h-3M8.5 13.5h-3M9.5 2.5l-3 11" />,
                  },
                  {
                    cmd: 'underline' as const,
                    label: '下划线',
                    title: '下划线 (⌘U)',
                    sw: 1.75,
                    icon: <path d="M4.5 2.5v4.6a3.5 3.5 0 0 0 7 0V2.5M3.5 13.5h9" />,
                  },
                  {
                    cmd: 'strike' as const,
                    label: '删除线',
                    title: '删除线 (⇧⌘U)',
                    sw: 1.65,
                    icon: (
                      <>
                        <path d="M2.5 8h11" />
                        <path d="M10.8 5c-.3-1.2-1.4-2-2.9-2-1.7 0-2.9.9-2.9 2.2 0 1.4 1.1 2 2.9 2.5" />
                        <path d="M5.1 11.1c.4 1.2 1.5 1.9 3 1.9 1.7 0 2.9-.9 2.9-2.2 0-.6-.2-1.1-.6-1.5" />
                      </>
                    ),
                  },
                ] as const
              ).map((item) => {
                const active = selectionFab.activeFormats[item.cmd];
                return (
                  <button
                    key={item.cmd}
                    type="button"
                    className={`qe-sel-btn${active ? ' is-active' : ''}`}
                    data-md-sel-action={item.cmd}
                    aria-label={item.label}
                    aria-pressed={active}
                    title={item.title}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      applyInlineFormatToRenderedSelection(item.cmd);
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={item.sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      {item.icon}
                    </svg>
                  </button>
                );
              })}
              <div className="qe-sel-hl-wrap">
                <button
                  type="button"
                  className={`qe-sel-btn${selectionFab.activeFormats.highlight ? ' is-active' : ''}`}
                  data-md-sel-action="highlight"
                  aria-label="马克笔高亮（选择颜色）"
                  aria-haspopup="menu"
                  aria-expanded={highlightPaletteOpen}
                  aria-pressed={selectionFab.activeFormats.highlight}
                  title="马克笔高亮 (⇧⌘M，点击选 5 色)"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setHighlightPaletteOpen((open) => !open);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m9.5 2.5 4 4-6.5 6.5-3 .5.5-3L9.5 2.5Z" />
                    <path
                      d="M3 13.5h10"
                      stroke={
                        selectionFab.activeHighlightColor
                          ? (BEAR_HIGHLIGHT_SWATCHES.find((s) => s.color === selectionFab.activeHighlightColor)?.dot ?? 'currentColor')
                          : 'currentColor'
                      }
                      strokeWidth={selectionFab.activeHighlightColor ? 2.2 : 1.6}
                    />
                  </svg>
                </button>
                {highlightPaletteOpen && (
                  <div
                    className={`qe-sel-hl-palette${selectionFab.below ? ' is-below' : ''}`}
                    role="menu"
                    aria-label="选择马克笔颜色"
                    data-md-sel-highlight-palette=""
                    onMouseDown={(ev) => ev.preventDefault()}
                  >
                    {BEAR_HIGHLIGHT_SWATCHES.map((swatch) => {
                      const active = selectionFab.activeHighlightColor === swatch.color;
                      return (
                        <button
                          key={swatch.color}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          aria-label={swatch.label}
                          title={active ? `取消${swatch.label}` : swatch.label}
                          data-md-sel-highlight-color={swatch.color}
                          className={`qe-sel-hl-dot${active ? ' is-active' : ''}`}
                          style={{ ['--qe-hl-dot' as string]: swatch.dot }}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setHighlightPaletteOpen(false);
                            applyInlineFormatToRenderedSelection('highlight', swatch.color);
                          }}
                        />
                      );
                    })}
                    {selectionFab.activeFormats.highlight && (
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="清除高亮"
                        title="清除高亮"
                        data-md-sel-highlight-clear=""
                        className="qe-sel-hl-clear"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setHighlightPaletteOpen(false);
                          applyInlineFormatToRenderedSelection('highlight', null);
                        }}
                      >
                        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                          <path d="M4 4l8 8M12 4l-8 8" />
                        </svg>
                      </button>
                    )}
                  </div>
                )}
              </div>
              <span className="qe-sel-divider" aria-hidden="true" />
            </>
          )}
          <button
            type="button"
            className={`qe-sel-btn${selectionCopied ? ' is-copied' : ''}`}
            data-md-sel-action="copy"
            aria-label={selectionCopied ? '已复制' : '复制'}
            title={selectionCopied ? '已复制' : '复制 (⌘C)'}
            onClick={(ev) => {
              ev.stopPropagation();
              const text = selectionFab.text;
              if (!text) return;
              if (navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(text).catch(() => {});
              } else {
                try {
                  document.execCommand('copy');
                } catch {
                  // ignore
                }
              }
              setSelectionCopied(true);
              window.setTimeout(() => setSelectionCopied(false), 1200);
            }}
          >
            {selectionCopied ? (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m3 8.5 3.2 3.2L13 4.8" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.6" />
                <path d="M10.5 5.5V4.2A1.2 1.2 0 0 0 9.3 3H4.2A1.2 1.2 0 0 0 3 4.2v5.1a1.2 1.2 0 0 0 1.2 1.2h1.3" />
              </svg>
            )}
          </button>
          {!readOnly && onRequestTagSelection && selectionFab.draft && (
            <button
              type="button"
              className="qe-sel-btn is-accent"
              data-md-selection-tag-fab=""
              data-md-sel-action="tag"
              aria-label="给所选内容贴标签"
              title="贴标签 (⌘⇧T)"
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                const current = selectionFab;
                if (!current.draft) return;
                setSelectionFab(null);
                onRequestTagSelection(current.draft, current.rect);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2.5 8.5V3a.5.5 0 0 1 .5-.5h5.5L13.5 7.5a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 0 1-1.4 0L2.5 8.5Z" />
                <circle cx="5.75" cy="5.75" r="0.9" fill="currentColor" stroke="none" />
              </svg>
            </button>
          )}
        </div>
      )}
      {!readOnly && hoveredMark && typeof document !== 'undefined' && createPortal(
        <div
          className="qe-root qe-mark-hover-palette"
          data-color-scheme={colorScheme}
          data-md-mark-palette=""
          role="menu"
          aria-label="切换马克笔颜色"
          style={{ top: `${hoveredMark.top}px`, left: `${hoveredMark.left}px` }}
          onMouseEnter={() => {
            if (markHoverTimerRef.current !== null) {
              window.clearTimeout(markHoverTimerRef.current);
              markHoverTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            if (markHoverTimerRef.current !== null) window.clearTimeout(markHoverTimerRef.current);
            markHoverTimerRef.current = window.setTimeout(() => {
              setHoveredMark(null);
              markHoverTimerRef.current = null;
            }, 140);
          }}
          onMouseDown={(ev) => ev.preventDefault()}
        >
          {BEAR_HIGHLIGHT_SWATCHES.map((sw) => {
            const active = hoveredMark.color === sw.color;
            return (
              <button
                key={sw.color}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                aria-label={sw.label}
                title={sw.label}
                data-md-mark-color={sw.color}
                className={`qe-sel-hl-dot${active ? ' is-active' : ''}`}
                style={{ ['--qe-hl-dot' as string]: sw.dot }}
                onClick={(ev) => {
                  ev.stopPropagation();
                  const curDoc = parseMarkdownDocument(latestValueRef.current);
                  const blk = curDoc.blocks[hoveredMark.blockIndex];
                  if (blk) {
                    const nextRaw = rewriteMarkSpanColor(blk.raw, hoveredMark.start, hoveredMark.end, sw.color);
                    if (nextRaw && nextRaw !== blk.raw) {
                      commitBlock(hoveredMark.blockIndex, nextRaw, 'boundary');
                    }
                  }
                  setHoveredMark(null);
                }}
              />
            );
          })}
          <button
            type="button"
            role="menuitem"
            aria-label="清除马克笔"
            title="清除马克笔"
            data-md-mark-clear=""
            className="qe-sel-hl-clear"
            onClick={(ev) => {
              ev.stopPropagation();
              const curDoc = parseMarkdownDocument(latestValueRef.current);
              const blk = curDoc.blocks[hoveredMark.blockIndex];
              if (blk) {
                const nextRaw = rewriteMarkSpanColor(blk.raw, hoveredMark.start, hoveredMark.end, null);
                if (nextRaw && nextRaw !== blk.raw) {
                  commitBlock(hoveredMark.blockIndex, nextRaw, 'boundary');
                }
              }
              setHoveredMark(null);
            }}
          >
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>,
        document.body,
      )}
      {!readOnly && headingMenu && doc.blocks[headingMenu.index] && (
        <HeadingLevelMenu
          anchorEl={headingMenu.anchor}
          currentLevel={
            (doc.blocks[headingMenu.index]!.level as HeadingLevel) ?? 1
          }
          labels={labels}
          onSelect={(level) => {
            const target = doc.blocks[headingMenu.index]!;
            const next = setHeadingLevel(
              { value: target.raw, selectionStart: 0, selectionEnd: 0 },
              level,
            );
            commitBlock(headingMenu.index, next.value);
            setHeadingMenu(null);
          }}
          onDismiss={() => setHeadingMenu(null)}
        />
      )}
    </div>
    </AssetUrlResolverContext.Provider>
  );
}
