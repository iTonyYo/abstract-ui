import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  computeHeadingFoldRanges,
  isSafeLiveUrl,
  type HeadingLevel,
} from '@qipao/markdown';
import { AssetUrlResolverContext, type DownloadAssetFn, type ResolveAssetUrlFn } from './asset-url-resolver.ts';
import { extractClipboardImageFiles } from './ActiveLiveBlock.tsx';
import { HeadingLevelMenu } from './HeadingLevelBadge.tsx';
import { seedImageMetaCache, type ImageDimMap } from './ImageBlock.tsx';
import { SMART_LAZY_IMAGE_THRESHOLD, type ImageMediaMetaMap } from './image-prefetch.ts';
import { extractImagesFromBlocks } from './ImageGalleryCarousel.tsx';
import type { ElementHostController, ElementViewMode } from '@qipao/element-sdk';
import { ElementHostContext } from './elements/element-host-context.tsx';
import { isWhiteboardCodeBlock } from './elements/element-media-utils.ts';
import type { ImageExportMetadata } from './whiteboard-export.ts';
import {
  DEFAULT_EDITOR_LABELS,
  type AnnotationAnchorRect,
  type AnnotationDraft,
  type DbFloatingPanelParams,
  type EditorAnnotation,
  type EditorLabels,
  type EditorMode,
  type WikiLinkSuggestion,
} from './types.ts';
import { countExtraBlankLines, countLeadingBlankLines, type MarkdownChangeMeta, type MarkdownSpliceDelta } from './editor/model/doc-blocks.ts';
import { BEAR_HIGHLIGHT_SWATCHES, BEAR_TEXT_COLOR_SWATCHES, setHeadingLevel, type BearHighlightColor, type BearTextColor, type MarkdownFormatCommand } from './editor/model/format-commands.ts';
import { blockCursor, gapCursor } from './editor/model/cursor-types.ts';
import { txCommitBlock, txDeleteBlock } from './editor/model/block-transactions.ts';
import {
  buildBlockRenderMeta,
  getCachedBearAttachmentLine,
  getCachedBearImageLine,
  matchAnnotationsForImage,
} from './editor/model/render-meta.ts';
import { useEditorSession } from './editor/model/session-store.ts';
import { computeDropInsertTarget, hasActiveTextSelection, resolveBlockOffsetAtClientPoint } from './editor/dom/dom-coordinates.ts';
import { usePointerSelectionEngine } from './editor/hooks/usePointerSelectionEngine.ts';
import { useEditorDragAndDrop } from './editor/hooks/useEditorDragAndDrop.ts';
import { useAnnotationHighlights } from './editor/hooks/useAnnotationHighlights.ts';
import { useBackgroundImagePrefetch } from './editor/hooks/useBackgroundImagePrefetch.ts';
import { useGlobalEditorShortcuts } from './editor/hooks/useGlobalEditorShortcuts.ts';
import { useEditorFocus } from './editor/hooks/useEditorFocus.ts';
import { useEditorCommands, type EditorHandleBridge } from './editor/hooks/useEditorCommands.ts';
import { SourceModeEditor } from './editor/components/SourceModeEditor.tsx';
import { SelectionFloatingToolbar } from './editor/components/SelectionFloatingToolbar.tsx';
import { MarkHoverPalette } from './editor/components/MarkHoverPalette.tsx';
import { GapEmptyRow } from './editor/components/GapEmptyRow.tsx';
import { ActiveBlockContainer } from './editor/components/ActiveBlockContainer.tsx';
import { EditorBlockRow, type EditorRowCallbacks } from './editor/components/EditorBlockRow.tsx';
import { EditorDropOverlays, EmptyDocumentRow, HeadingGutter } from './editor/components/EditorChrome.tsx';

export { BEAR_HIGHLIGHT_SWATCHES, BEAR_TEXT_COLOR_SWATCHES };
export type { BearHighlightColor, BearTextColor, MarkdownChangeMeta, MarkdownFormatCommand, MarkdownSpliceDelta };
export type MarkdownEditorHandle = EditorHandleBridge;

export interface MarkdownEditorProps {
  value: string;
  onChange: (nextValue: string, changeMeta?: MarkdownChangeMeta) => void;
  mode?: EditorMode;
  readOnly?: boolean;
  colorScheme?: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
  hasLivePeers?: boolean;
  elementHost?: ElementHostController;
  renderFloatingPanel?: (params: DbFloatingPanelParams) => React.ReactNode;
  className?: string;
  placeholder?: string;
  labels?: EditorLabels;
  wikiSuggestions?: ReadonlyArray<WikiLinkSuggestion>;
  isWikiLinkResolved?: (target: string) => boolean;
  onWikiLinkClick?: (target: string, meta?: { inPopup?: boolean; anchor?: Element | null }) => void;
  onTagClick?: (tagPath: string) => void;
  onUploadImage?: (file: File) => Promise<{ url: string; alt?: string; fileName?: string; mimeType?: string } | null>;
  editorRef?: React.RefObject<MarkdownEditorHandle | null>;
  onFlush?: () => void;
  onDragOverExternal?: (ev: React.DragEvent<HTMLDivElement>) => boolean;
  onDropExternal?: (ev: React.DragEvent<HTMLDivElement>, insertAtBlockIndex: number | null) => boolean;
  onDragLeaveExternal?: () => void;
  annotations?: ReadonlyArray<EditorAnnotation>;
  onRequestTagSelection?: (draft: AnnotationDraft, anchorRect: AnnotationAnchorRect) => void;
  onAnnotationClick?: (annotation: EditorAnnotation, anchorRect: AnnotationAnchorRect) => void;
  focusedAnnotation?: { annotation: EditorAnnotation; nonce: number } | null;
  activeTagDraft?: AnnotationDraft | null;
  revealHighlightSyntax?: boolean;
  selectionToolbarEnabled?: boolean;
  measureWidth?: number | 'full' | null;
  exportMetaDefaults?: ImageExportMetadata;
  whiteboardDocId?: string;
  whiteboardModeMap?: Readonly<Record<string, ElementViewMode>>;
  onWhiteboardModeChange?: (wbKey: string, mode: ElementViewMode) => void;
  onOpenGallery?: (info: { src: string; alt: string; blockIndex: number; galleryIndex: number }) => void;
  imageDims?: ImageDimMap;
  imageMediaMeta?: ImageMediaMetaMap;
  resolveAssetUrl?: ResolveAssetUrlFn;
  onDownloadAsset?: DownloadAssetFn;
}

export function MarkdownEditor(props: MarkdownEditorProps) {
  const {
    value, onChange, mode = 'live', readOnly = false, colorScheme, themePalette, editorStyle,
    hasLivePeers, elementHost, renderFloatingPanel, className, placeholder,
    labels = DEFAULT_EDITOR_LABELS, wikiSuggestions = [], isWikiLinkResolved, onWikiLinkClick,
    onTagClick, onUploadImage, editorRef: hostEditorRef, onFlush, onDragOverExternal,
    onDropExternal, onDragLeaveExternal, annotations, onRequestTagSelection, onAnnotationClick,
    focusedAnnotation, activeTagDraft = null, revealHighlightSyntax = false,
    selectionToolbarEnabled = true, measureWidth = null, exportMetaDefaults, whiteboardDocId,
    whiteboardModeMap, onWhiteboardModeChange, onOpenGallery, imageDims, imageMediaMeta,
    resolveAssetUrl, onDownloadAsset,
  } = props;

  const editorRef = useRef<HTMLDivElement | null>(null);
  const dismissSelectionToolbarRef = useRef<(() => void) | null>(null);
  const resolverCtxValue = useMemo(() => ({ resolveAssetUrl, onDownloadAsset }), [resolveAssetUrl, onDownloadAsset]);
  const measureStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (measureWidth === 'full') return { '--qe-measure': '100%' } as React.CSSProperties;
    if (typeof measureWidth === 'number' && Number.isFinite(measureWidth)) {
      return { '--qe-measure': `${Math.max(480, Math.min(1600, Math.round(measureWidth)))}px` } as React.CSSProperties;
    }
    return undefined;
  }, [measureWidth]);

  useLayoutEffect(() => {
    if (imageDims && !elementHost?.isProtected) seedImageMetaCache(imageDims);
  }, [imageDims, elementHost?.isProtected]);

  const session = useEditorSession({ value, onChange, mode, readOnly });
  const { doc, stableBlockIds, blockOffsets, cursor, activeIndex } = session;
  const [foldedHeadings, setFoldedHeadings] = useState<Set<number>>(() => new Set());
  const [headingMenu, setHeadingMenu] = useState<{ index: number; anchor: HTMLButtonElement } | null>(null);
  const [wikiQueryState, setWikiQueryState] = useState<{ targetKey: string; query: string } | null>(null);

  const { isPointerDraggingRef } = usePointerSelectionEngine({ editorRef, session, revealHighlightSyntax });
  const dnd = useEditorDragAndDrop({
    editorRef, session, colorScheme, revealHighlightSyntax,
    enabledElements: elementHost?.enabledElements,
    onUploadImage,
    onDragOverExternal, onDragLeaveExternal, dismissSelectionToolbarRef,
  });
  const focus = useEditorFocus({ editorRef, session, revealHighlightSyntax });
  const commands = useEditorCommands({
    editorRef, session, revealHighlightSyntax, onFlush,
    handleInsertImageFiles: dnd.handleInsertImageFiles,
    focusHostBlock: focus.focusHostBlock,
    focusAtClientPoint: focus.focusAtClientPoint,
    hostEditorRef,
  });
  const flashBlockIndices = useAnnotationHighlights({ editorRef, session, annotations, activeTagDraft, focusedAnnotation });
  useGlobalEditorShortcuts({
    editorRef, session, annotations, onAnnotationClick, onRequestTagSelection,
    deleteRenderedSelection: commands.deleteRenderedSelection,
    applyInlineFormatToSelection: commands.applyInlineFormatToSelection,
    applyHostFormat: commands.applyHostFormat, dismissSelectionToolbarRef,
  });

  const galleryImages = useMemo(() => extractImagesFromBlocks(doc.blocks), [doc.blocks]);
  const smartLazyImages = galleryImages.length >= SMART_LAZY_IMAGE_THRESHOLD;
  useBackgroundImagePrefetch(editorRef, galleryImages, imageMediaMeta);

  const galleryIndexByKey = useMemo(() => new Map(galleryImages.map((item, idx) => [item.key, idx])), [galleryImages]);
  const foldRangeByHeading = useMemo(() => new Map(computeHeadingFoldRanges(doc.blocks).map((r) => [r.headingIndex, r.endIndex])), [doc.blocks]);
  const hiddenIndices = useMemo(() => {
    const hidden = new Set<number>();
    for (const hi of foldedHeadings) {
      const end = foldRangeByHeading.get(hi);
      if (end !== undefined) for (let idx = hi + 1; idx <= end; idx += 1) hidden.add(idx);
    }
    return hidden;
  }, [foldedHeadings, foldRangeByHeading]);
  const allImageWidthsKey = useMemo(() => {
    const widths: number[] = [];
    for (const b of doc.blocks) {
      if (b.kind === 'image') {
        const w = getCachedBearImageLine(b.raw)?.width;
        if (w) widths.push(w);
      }
    }
    return widths.join(',');
  }, [doc.blocks]);
  const allImageWidths = useMemo(
    () => (allImageWidthsKey ? allImageWidthsKey.split(',').map(Number) : []),
    [allImageWidthsKey],
  );
  const imageDimsSig = useMemo(
    () => (imageDims ? Object.entries(imageDims).map(([k, v]) => `${k}:${Array.isArray(v) ? `${v[0]}x${v[1]}` : `${(v as { w: number; h: number }).w}x${(v as { w: number; h: number }).h}`}`).join('|') : ''),
    [imageDims],
  );
  const activeWikiTargetKey =
    cursor.kind === 'gap'
      ? `g:${cursor.insertAt}:${cursor.slot ?? 'end'}`
      : activeIndex !== null
        ? `b:${activeIndex}`
        : null;
  const wikiQuery =
    wikiQueryState && activeWikiTargetKey && wikiQueryState.targetKey === activeWikiTargetKey
      ? wikiQueryState.query
      : null;
  const updateWikiQueryFor = useCallback((targetKey: string, q: string | null) => {
    setWikiQueryState((prev) => {
      if (q === null) return prev && prev.targetKey === targetKey ? null : prev;
      return { targetKey, query: q };
    });
  }, []);
  const filteredWiki = useMemo(() => {
    if (wikiQuery === null || wikiSuggestions.length === 0) return [];
    const q = wikiQuery.trim().toLowerCase();
    return wikiSuggestions.filter((s) => !q || s.title.toLowerCase().includes(q)).slice(0, 8);
  }, [wikiQuery, wikiSuggestions]);
  const blockRenderMeta = useMemo(
    () => buildBlockRenderMeta(doc.blocks, stableBlockIds, annotations, imageMediaMeta, galleryIndexByKey, whiteboardDocId, isWhiteboardCodeBlock),
    [annotations, doc.blocks, galleryIndexByKey, imageMediaMeta, stableBlockIds, whiteboardDocId],
  );

  const toggleFold = useCallback((hi: number) => {
    setFoldedHeadings((prev) => {
      const next = new Set(prev);
      if (next.has(hi)) next.delete(hi);
      else next.add(hi);
      return next;
    });
  }, []);
  const commitBlock = useCallback(
    (
      index: number,
      nextRaw: string,
      undoKind: 'typing' | 'boundary' = 'boundary',
      coalesceKey?: string,
    ) => {
      if (!readOnly) {
        session.applyTransaction(
          txCommitBlock(doc, index, nextRaw, session.getSnapshot().activeSel, undoKind, undefined, undefined, coalesceKey),
        );
      }
    },
    [doc, readOnly, session],
  );

  const latestCallbacksRef = useRef<EditorRowCallbacks>(null as unknown as EditorRowCallbacks);
  useLayoutEffect(() => {
    latestCallbacksRef.current = {
      commitBlock,
      deleteBlock: (idx, resetFocus = false) => session.applyTransaction(txDeleteBlock(doc, idx, resetFocus)),
      enterBlock: (idx, ev) => {
        const blk = doc.blocks[idx];
        if (!blk || readOnly || hasActiveTextSelection()) return;
        if (!ev) return session.focusMode(blockCursor(idx, blk.raw), { start: blk.raw.length, end: blk.raw.length });
        const row = ev.currentTarget.closest<HTMLElement>('[data-block-index]') ?? ev.currentTarget;
        const { offset, affinity } = resolveBlockOffsetAtClientPoint(editorRef.current, doc.blocks, revealHighlightSyntax, row, blk, idx, ev.clientX, ev.clientY);
        session.focusMode(blockCursor(idx, blk.raw), { start: offset, end: offset, affinity });
      },
      focusGapAfter: (idx) => {
        if (readOnly || hasActiveTextSelection()) return;
        const nextSep = idx + 1 < doc.blocks.length ? doc.blocks[idx + 1]!.before : doc.tail;
        if (countExtraBlankLines(nextSep) > 0) {
          session.focusMode(gapCursor(idx + 1, 0, '\n\n', false), { start: 0, end: 0 });
        }
      },
      openLineAbove: focus.openLineAboveBlock,
      openLineBelow: focus.openLineBelowBlock,
      toggleFold,
      toggleHeadingMenu: (idx, anchor) => setHeadingMenu((cur) => (cur?.index === idx ? null : { index: idx, anchor })),
      onWikiLinkClick: (t, m) => onWikiLinkClick?.(t, m),
      onTagClick: (t) => onTagClick?.(t),
      onFootnoteJump: (id) => document.querySelector(`[data-md-footnote-def="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      onImageOpenOrTag: (blockIdx, src, alt, rawSlice, localStart, localEnd, anchorEl) => {
        const r = anchorEl.getBoundingClientRect();
        const rect: AnnotationAnchorRect = { top: r.top, left: r.left, width: r.width, height: r.height };
        const baseOffset = blockOffsets[blockIdx] ?? 0;
        const startOffset = baseOffset + localStart;
        const endOffset = baseOffset + localEnd;
        const existing = matchAnnotationsForImage(annotations, src, rawSlice)[0];
        if (existing && onAnnotationClick) onAnnotationClick(existing, rect);
        else if (onRequestTagSelection) {
          const probe = `${alt} ${(src ?? '').split(/[?#]/)[0] ?? ''}`.toLowerCase();
          const mediaKind =
            /\.(?:mp4|mov|webm|m4v)\b/.test(probe)
              ? 'video'
              : /\.(?:mp3|m4a|wav|flac|aac|ogg)\b/.test(probe)
                ? 'audio'
                : /\.(?:pdf|zip|tar|gz|tgz|7z|rar|doc|docx|xls|xlsx|csv|tsv|ppt|pptx|txt|md|json|yaml|yml|toml|ini|conf|pem|key|crt|dng|raw|cr2|nef|arw)\b/.test(probe) ||
                    rawSlice.trim().startsWith('[')
                  ? 'file'
                  : 'image';
          onRequestTagSelection(
            {
              kind: 'image',
              excerpt: alt || (mediaKind === 'audio' ? '音频' : mediaKind === 'video' ? '视频' : mediaKind === 'file' ? '附件' : '图片'),
              selectors: [{ kind: 'image', startOffset, endOffset, resourceRef: src, exact: rawSlice, blockKind: mediaKind }],
            },
            rect,
          );
        }
      },
      onOpenGallery: (info) => onOpenGallery?.(info),
      onInlineImageClick: (src, alt) => {
        const hitIdx = galleryImages.findIndex((item) => item.src === src);
        onOpenGallery?.({ src, alt, blockIndex: hitIdx >= 0 ? galleryImages[hitIdx]!.blockIndex : 0, galleryIndex: Math.max(0, hitIdx) });
      },
      onUploadImage: onUploadImage ? (file) => onUploadImage(file) : undefined,
      onWhiteboardModeChange: (wbKey, m) => onWhiteboardModeChange?.(wbKey, m),
    };
  });

  const rowCallbacks = useMemo<EditorRowCallbacks>(() => ({
    commitBlock: (i, raw, k, ck) => latestCallbacksRef.current.commitBlock(i, raw, k, ck),
    deleteBlock: (i, r) => latestCallbacksRef.current.deleteBlock(i, r),
    enterBlock: (i, ev) => latestCallbacksRef.current.enterBlock(i, ev),
    focusGapAfter: (i) => latestCallbacksRef.current.focusGapAfter(i),
    openLineAbove: (i) => latestCallbacksRef.current.openLineAbove(i),
    openLineBelow: (i) => latestCallbacksRef.current.openLineBelow(i),
    toggleFold: (i) => latestCallbacksRef.current.toggleFold(i),
    toggleHeadingMenu: (i, a) => latestCallbacksRef.current.toggleHeadingMenu(i, a),
    onWikiLinkClick: (t, m) => latestCallbacksRef.current.onWikiLinkClick(t, m),
    onTagClick: (t) => latestCallbacksRef.current.onTagClick(t),
    onFootnoteJump: (id) => latestCallbacksRef.current.onFootnoteJump(id),
    onImageOpenOrTag: (bi, s, a, r, ls, le, el) => latestCallbacksRef.current.onImageOpenOrTag(bi, s, a, r, ls, le, el),
    onOpenGallery: (info) => latestCallbacksRef.current.onOpenGallery(info),
    onInlineImageClick: (s, a) => latestCallbacksRef.current.onInlineImageClick(s, a),
    onUploadImage: (f) =>
      latestCallbacksRef.current.onUploadImage
        ? latestCallbacksRef.current.onUploadImage(f)
        : Promise.resolve(null),
    onWhiteboardModeChange: (k, m) => latestCallbacksRef.current.onWhiteboardModeChange(k, m),
  }), []);

  if (mode === 'source') {
    return (
      <SourceModeEditor
        session={session} colorScheme={colorScheme} className={className} measureStyle={measureStyle}
        measureWidth={measureWidth} labels={labels} dragOverImage={dnd.dragOverImage}
        uploadingCount={dnd.uploadingCount} fileDragHandlers={dnd.fileDragHandlers}
        clearDragImage={dnd.clearDragImage} onDropExternal={onDropExternal}
        onUploadImage={onUploadImage} onInsertImageFiles={dnd.handleInsertImageFiles} onFlush={onFlush}
      />
    );
  }

  const virtualIdx = cursor.kind === 'gap' ? cursor.insertAt : null;
  const virtualSlot = cursor.kind === 'gap' ? cursor.slot : null;
  const renderBlankSlots = (insertAt: number, extraCount: number, keyPrefix: string): React.ReactNode[] => {
    const activeSlot = virtualIdx === insertAt && !readOnly && extraCount > 0 && virtualSlot !== null ? Math.min(virtualSlot, extraCount - 1) : null;
    const out: React.ReactNode[] = Array.from({ length: extraCount }, (_, slotIndex) =>
      activeSlot === slotIndex ? (
        <GapEmptyRow key={`b-${insertAt}-${slotIndex}`} insertAt={insertAt} slotIndex={slotIndex} session={session} revealHighlightSyntax={revealHighlightSyntax} labels={labels} isWidgetAt={commands.isWidgetAt} onNavigateCrossBlock={focus.navigateCrossBlock} onWikiQuery={(q) => updateWikiQueryFor(`g:${insertAt}:${slotIndex}`, q)} />
      ) : (
        <div key={`${keyPrefix}-${slotIndex}`} className="qe-block-row qe-blank-line" data-md-blank-line="" data-blank-insert-at={insertAt} data-blank-slot={slotIndex} onClick={() => !readOnly && !hasActiveTextSelection() && session.focusMode(gapCursor(insertAt, slotIndex, '\n\n', false), { start: 0, end: 0 }, { bumpSyncRev: true })}>
          <span className="qe-blank-line-marker" data-md-blank-marker="1" aria-hidden="true">{'\u00A0'}</span>
        </div>
      ),
    );
    if (virtualIdx === insertAt && !readOnly && activeSlot === null) {
      out.push(<GapEmptyRow key={`b-${insertAt}-end`} insertAt={insertAt} session={session} revealHighlightSyntax={revealHighlightSyntax} labels={labels} isWidgetAt={commands.isWidgetAt} onNavigateCrossBlock={focus.navigateCrossBlock} onWikiQuery={(q) => updateWikiQueryFor(`g:${insertAt}:end`, q)} />);
    }
    return out;
  };

  return (
    <ElementHostContext.Provider value={elementHost ?? null}>
      <AssetUrlResolverContext.Provider value={resolverCtxValue}>
      <div
        ref={editorRef}
        className={`qe-root qe-editor${dnd.dragOverImage ? ' is-drag-image' : ''}${dnd.isTextDragging ? ' is-text-dragging' : ''}${className ? ` ${className}` : ''}`}
        data-color-scheme={colorScheme} data-editor-mode="live" style={measureStyle}
        onDragStart={dnd.handleTextDragStart}
        onClick={(ev) => { if (ev.target === ev.currentTarget) focus.focusAtClientPoint(ev.clientX, ev.clientY); }}
        onBlur={(ev) => {
          const rel = ev.relatedTarget as HTMLElement | null;
          if (!ev.currentTarget.contains(rel)) {
            if (rel && !rel.closest('[data-qe-format-bar], [data-md-selection-toolbar], [data-md-mark-palette], [data-md-code-lang-menu], [data-db-ui], [data-db-inspector]')) session.flush();
            onFlush?.();
          }
        }}
        onPaste={(ev) => {
          if (readOnly || !onUploadImage) return;
          const imgs = extractClipboardImageFiles(ev.clipboardData);
          if (imgs.length > 0) {
            ev.preventDefault();
            void dnd.handleInsertImageFiles(imgs, activeIndex !== null ? { blockIndex: activeIndex } : undefined);
          }
        }}
        {...dnd.fileDragHandlers}
        onDrop={(ev) => {
          if (dnd.handleTextDrop(ev)) return;
          const dropInsert = dnd.dropTargetRef.current?.insertAt ?? computeDropInsertTarget(editorRef.current, ev.clientY)?.insertAt ?? null;
          dnd.clearDragImage();
          const dropEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-block-index]');
          const dropIdx = dropInsert ?? (dropEl ? Number(dropEl.getAttribute('data-block-index')) : null);
          if (onDropExternal?.(ev, Number.isInteger(dropIdx) ? dropIdx : null)) return;
          const imgs = extractClipboardImageFiles(ev.dataTransfer);
          if (imgs.length > 0 && onUploadImage && !readOnly) {
            ev.preventDefault();
            void dnd.handleInsertImageFiles(imgs, dropInsert !== null ? { insertAtBlockIndex: dropInsert } : activeIndex !== null ? { blockIndex: activeIndex } : undefined);
          }
        }}
      >
        <EditorDropOverlays dropTarget={dnd.dropTarget} textDropHint={dnd.textDropHint} uploadingCount={dnd.uploadingCount} colorScheme={colorScheme} />
        {doc.blocks.length === 0 && (
          <EmptyDocumentRow session={session} readOnly={readOnly} revealHighlightSyntax={revealHighlightSyntax} labels={labels} placeholder={placeholder ?? labels.placeholder} />
        )}
        {doc.blocks.flatMap((block, index) => {
          if (hiddenIndices.has(index)) return [];
          const blanks = index > 0 ? renderBlankSlots(index, countExtraBlankLines(block.before), `sp-${index}`) : renderBlankSlots(0, countLeadingBlankLines(block.before), 'sp-0');
          const meta = blockRenderMeta[index]!;
          const canFold = block.kind === 'heading' && foldRangeByHeading.has(index);
          const isFolded = foldedHeadings.has(index);
          const headingLv = block.kind === 'heading' && block.level && block.level >= 1 && block.level <= 6 ? (block.level as HeadingLevel) : null;
          const att = block.kind === 'paragraph' ? getCachedBearAttachmentLine(block.raw) : null;
          const keepWidget = block.kind === 'image' || Boolean(meta.wbKey) || (!revealHighlightSyntax && (block.kind === 'table' || block.kind === 'hr' || block.kind === 'comment' || Boolean(att && isSafeLiveUrl(att.href)) || Boolean(meta.imageRowMetas)));
          const isRowActive = activeIndex === index && !readOnly && !keepWidget;
          const activeContent = isRowActive ? (
            <ActiveBlockContainer
              block={block} index={index} session={session} colorScheme={colorScheme} revealHighlightSyntax={revealHighlightSyntax}
              labels={labels} headingLv={headingLv} filteredWiki={filteredWiki} isWidgetAt={commands.isWidgetAt}
              headingGutter={<HeadingGutter headingLv={headingLv} readOnly={readOnly} canFold={canFold} isFolded={isFolded} menuOpen={headingMenu?.index === index} labels={labels} onToggleFold={() => toggleFold(index)} onToggleMenu={(anchor) => setHeadingMenu((cur) => (cur?.index === index ? null : { index, anchor }))} />}
              onOpenLineAbove={focus.openLineAboveBlock} onOpenLineBelow={focus.openLineBelowBlock} onNavigateCrossBlock={focus.navigateCrossBlock}
              onWikiQuery={(q) => updateWikiQueryFor(`b:${index}`, q)} onUploadImage={onUploadImage} onInsertImageFiles={dnd.handleInsertImageFiles}
            />
          ) : undefined;
          return [...blanks, <EditorBlockRow key={meta.renderKey} block={block} index={index} readOnly={readOnly} revealHighlightSyntax={revealHighlightSyntax} colorScheme={colorScheme} themePalette={themePalette} editorStyle={editorStyle} hasLivePeers={hasLivePeers} renderFloatingPanel={renderFloatingPanel} isSoftNext={cursor.kind === 'gap' && cursor.join === '\n' && cursor.insertAt === index + 1 && block.kind === 'paragraph'} canFold={canFold} isFolded={isFolded} isFlash={flashBlockIndices.has(index)} headingMenuOpen={headingMenu?.index === index} wbKey={meta.wbKey} whiteboardViewMode={meta.wbKey ? whiteboardModeMap?.[meta.wbKey] : undefined} smartLazyImages={smartLazyImages} imageDims={imageDims} imageDimsSig={imageDimsSig} allImageWidths={allImageWidths} allImageWidthsKey={allImageWidthsKey} exportMetaDefaults={exportMetaDefaults} annotationSig={meta.annotationSig} standaloneImageMeta={meta.standaloneImageMeta} imageRowMetas={meta.imageRowMetas} hasWikiLinkClick={Boolean(onWikiLinkClick)} isWikiLinkResolved={isWikiLinkResolved} hasOpenGallery={Boolean(onOpenGallery)} hasRequestTag={Boolean(onRequestTagSelection)} hasAnnotationClick={Boolean(onAnnotationClick)} hasUploadImage={Boolean(onUploadImage)} isActive={isRowActive} activeContent={activeContent} labels={labels} callbacks={rowCallbacks} />];
        })}
        {doc.blocks.length > 0 && renderBlankSlots(doc.blocks.length, countExtraBlankLines(doc.tail), 'tail-sp')}
        {!readOnly && <div className="qe-bottom-hit-zone" data-md-bottom-hit-zone="" aria-hidden="true" onClick={focus.focusBottomCanvas} />}
        <SelectionFloatingToolbar enabled={selectionToolbarEnabled} editorRef={editorRef} session={session} isPointerDraggingRef={isPointerDraggingRef} dismissRef={dismissSelectionToolbarRef} onApplyInlineFormat={commands.applyInlineFormatToSelection} onRequestTagSelection={onRequestTagSelection} annotations={annotations} onAnnotationClick={onAnnotationClick} colorScheme={colorScheme} />
        <MarkHoverPalette editorRef={editorRef} session={session} colorScheme={colorScheme} />
        {!readOnly && headingMenu && doc.blocks[headingMenu.index] && (
          <HeadingLevelMenu
            anchorEl={headingMenu.anchor} currentLevel={(doc.blocks[headingMenu.index]!.level as HeadingLevel) ?? 1} labels={labels}
            onSelect={(level) => {
              const target = doc.blocks[headingMenu.index]!;
              const next = setHeadingLevel({ value: target.raw, selectionStart: 0, selectionEnd: 0 }, level);
              commitBlock(headingMenu.index, next.value);
              setHeadingMenu(null);
            }}
            onDismiss={(restoreFocus) => {
              const anchor = headingMenu.anchor;
              setHeadingMenu(null);
              if (restoreFocus) anchor?.focus({ preventScroll: true });
            }}
          />
        )}
      </div>
      </AssetUrlResolverContext.Provider>
    </ElementHostContext.Provider>
  );
}
