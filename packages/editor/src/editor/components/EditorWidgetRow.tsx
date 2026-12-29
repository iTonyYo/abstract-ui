/**
 * Interactive non-editable widget block renderers (Whiteboard, Table, Tier-2 Sandbox Elements,
 * HR, Comment, Attachment, Image Row, Image) routed through lazy three-gate `ElementBlockSlot`.
 */

import {
  isRawPhotoUrl,
  isSafeLiveUrl,
  type DocBlock,
  type LiveInlineNode,
} from '@qipao/markdown';
import {
  parseElementAttachmentLine,
  parseElementFencedBlock,
  type ElementViewMode,
} from '@qipao/element-sdk';
import { ImageBlock, type ImageDimMap } from '../../ImageBlock.tsx';
import { AttachmentBlock } from '../../AttachmentBlock.tsx';
import { isVideoMediaUrl, isWhiteboardCodeBlock } from '../../elements/element-media-utils.ts';
import { ElementBlockSlot } from '../../elements/ElementBlockSlot.tsx';
import { Tier2SandboxWidget } from '../../elements/Tier2SandboxWidget.tsx';
import {
  Tier1TableEditor,
  Tier1Whiteboard,
} from '../../elements/tier1-loaders.tsx';
import type { ImageExportMetadata } from '../../whiteboard-export.ts';
import type { DbFloatingPanelParams, EditorLabels } from '../../types.ts';
import {
  getCachedBearAttachmentLine,
  getCachedBearImageLine,
  getCachedInlineLiveTokens,
  type BlockImageMeta,
} from '../model/render-meta.ts';

export interface EditorRowCallbacks {
  commitBlock: (
    index: number,
    nextRaw: string,
    undoKind?: 'typing' | 'boundary',
    coalesceKey?: string,
  ) => void;
  deleteBlock: (index: number, resetFocus?: boolean) => void;
  enterBlock: (index: number, ev?: React.MouseEvent<HTMLElement>) => void;
  focusGapAfter: (index: number) => void;
  openLineAbove: (index: number) => void;
  openLineBelow: (index: number) => void;
  toggleFold: (index: number) => void;
  toggleHeadingMenu: (index: number, anchor: HTMLButtonElement) => void;
  onWikiLinkClick: (target: string, meta?: { inPopup?: boolean; anchor?: Element | null }) => void;
  onTagClick: (tagPath: string) => void;
  onFootnoteJump: (id: string) => void;
  onImageOpenOrTag: (
    blockIndex: number,
    src: string | undefined,
    alt: string,
    rawSlice: string,
    localStart: number,
    localEnd: number,
    anchorEl: HTMLElement,
  ) => void;
  onOpenGallery: (info: { src: string; alt: string; blockIndex: number; galleryIndex: number }) => void;
  onInlineImageClick: (src: string, alt: string) => void;
  onUploadImage?: (
    file: File,
  ) => Promise<{ url: string; alt?: string; fileName?: string; mimeType?: string } | null>;
  onWhiteboardModeChange: (wbKey: string, mode: ElementViewMode) => void;
}

export interface TryRenderWidgetProps {
  block: DocBlock;
  index: number;
  readOnly: boolean;
  revealHighlightSyntax: boolean;
  colorScheme?: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
  hasLivePeers?: boolean;
  renderFloatingPanel?: (params: DbFloatingPanelParams) => React.ReactNode;
  flashCls: string;
  flashAttr?: string;
  wbKey: string;
  whiteboardViewMode?: ElementViewMode;
  smartLazyImages: boolean;
  imageDims?: ImageDimMap;
  allImageWidths: number[];
  exportMetaDefaults?: ImageExportMetadata;
  standaloneImageMeta?: BlockImageMeta;
  imageRowMetas?: ReadonlyArray<BlockImageMeta>;
  hasWikiLinkClick: boolean;
  hasOpenGallery: boolean;
  hasRequestTag: boolean;
  hasAnnotationClick: boolean;
  hasUploadImage: boolean;
  labels: EditorLabels;
  callbacks: EditorRowCallbacks;
}

function makeImageProps(
  p: TryRenderWidgetProps,
  src: string | undefined,
  alt: string,
  rawSlice: string,
  localStart: number,
  localEnd: number,
  meta: BlockImageMeta | undefined,
) {
  const openOrTag = (anchorEl: HTMLElement) =>
    p.callbacks.onImageOpenOrTag(p.index, src, alt, rawSlice, localStart, localEnd, anchorEl);
  return {
    tagCount: meta?.tagCount ?? 0,
    mediaMeta: meta?.mediaMeta,
    onOpenGallery:
      p.hasOpenGallery && src && !isVideoMediaUrl(src) && !isVideoMediaUrl(alt) && !isRawPhotoUrl(src)
        ? () => p.callbacks.onOpenGallery({ src, alt, blockIndex: p.index, galleryIndex: meta?.galleryIndex ?? 0 })
        : undefined,
    onTag: p.hasRequestTag ? openOrTag : undefined,
    onTagBadgeClick: p.hasAnnotationClick || p.hasRequestTag ? openOrTag : undefined,
  };
}

/**
 * Returns rendered JSX if `block` is a widget row (or `null` for hidden comments),
 * or `undefined` if `block` should fall through to prose/code/math/heading/list rendering.
 */
export function tryRenderWidgetRow(p: TryRenderWidgetProps): React.ReactNode | undefined {
  const { block, index, readOnly, revealHighlightSyntax, flashCls, flashAttr, labels, callbacks } = p;

  if (block.kind === 'code' && isWhiteboardCodeBlock(block.raw)) {
    return (
      <div className={`qe-block-row${flashCls}`} data-kind="whiteboard" data-block-index={index}>
        <ElementBlockSlot
          elementId="qipao.whiteboard"
          minHeight={240}
          readOnly={readOnly}
          onDelete={() => callbacks.deleteBlock(index)}
        >
          <Tier1Whiteboard
            raw={block.raw}
            readOnly={readOnly}
            colorScheme={p.colorScheme}
            storageKey={p.wbKey}
            initialViewMode={p.whiteboardViewMode}
            onViewModeChange={(mode) => callbacks.onWhiteboardModeChange(p.wbKey, mode)}
            exportMetaDefaults={p.exportMetaDefaults}
            onUploadImage={p.hasUploadImage ? callbacks.onUploadImage : undefined}
            onChange={(nextRaw) => callbacks.commitBlock(index, nextRaw, 'boundary')}
            onDelete={() => callbacks.deleteBlock(index)}
          />
        </ElementBlockSlot>
      </div>
    );
  }

  // Form A: Namespaced Tier-2 sandbox fenced elements (` ```qipao:<slug> `).
  if (block.kind === 'code' && block.raw.includes('qipao:')) {
    const parsedEl = parseElementFencedBlock(block.raw);
    if (parsedEl && parsedEl.elementId !== 'qipao.whiteboard') {
      return (
        <div
          className={`qe-block-row${flashCls}`}
          data-kind="element"
          data-element-kind={parsedEl.elementId}
          data-block-index={index}
          data-md-flash={flashAttr}
        >
          <Tier2SandboxWidget
            parsed={parsedEl}
            blockIndex={index}
            blockKey={p.wbKey || `el:${index}:${parsedEl.elementId}`}
            readOnly={readOnly}
            colorScheme={p.colorScheme}
            themePalette={p.themePalette}
            editorStyle={p.editorStyle}
            tagCount={p.standaloneImageMeta?.tagCount ?? 0}
            onTag={
              !readOnly && (p.hasRequestTag || p.hasAnnotationClick)
                ? (el) =>
                    callbacks.onImageOpenOrTag(
                      index,
                      parsedEl.payload.assets?.main,
                      parsedEl.payload.title ?? parsedEl.elementId,
                      block.raw,
                      0,
                      block.raw.length,
                      el,
                    )
                : undefined
            }
            onChange={(nextRaw, undoKind, coalesceKey) =>
              callbacks.commitBlock(index, nextRaw, undoKind, coalesceKey)
            }
            onDelete={!readOnly ? () => callbacks.deleteBlock(index) : undefined}
          />
        </div>
      );
    }
  }

  if (block.kind === 'table') {
    return (
      <div className={`qe-block-row${flashCls}`} data-kind="table" data-block-index={index} data-md-flash={flashAttr}>
        <ElementBlockSlot
          elementId="qipao.table"
          minHeight={96}
          readOnly={readOnly}
          onDelete={() => callbacks.deleteBlock(index)}
        >
          <Tier1TableEditor
            raw={block.raw}
            blockIndex={index}
            readOnly={readOnly}
            revealHighlightSyntax={revealHighlightSyntax}
            colorScheme={p.colorScheme}
            themePalette={p.themePalette}
            editorStyle={p.editorStyle}
            exportMetaDefaults={p.exportMetaDefaults}
            hasLivePeers={p.hasLivePeers}
            renderFloatingPanel={p.renderFloatingPanel}
            labels={labels}
            onTagClick={callbacks.onTagClick}
            onWikiLinkClick={p.hasWikiLinkClick ? callbacks.onWikiLinkClick : undefined}
            onExitBelow={() => callbacks.openLineBelow(index)}
            onExitAbove={() => callbacks.openLineAbove(index)}
            onChange={(nextRaw, meta) =>
              callbacks.commitBlock(index, nextRaw, meta?.undoKind, meta?.coalesceKey)
            }
          />
        </ElementBlockSlot>
      </div>
    );
  }

  if (block.kind === 'hr') {
    return !revealHighlightSyntax ? (
      <div className="qe-block-row" data-kind="hr" data-block-index={index} onClick={() => callbacks.focusGapAfter(index)}>
        <hr className="qe-hr" />
      </div>
    ) : (
      <div className="qe-block-row" data-kind="hr" onClick={(ev) => callbacks.enterBlock(index, ev)}>
        <hr className="qe-hr" />
      </div>
    );
  }

  if (block.kind === 'comment') {
    if (!revealHighlightSyntax) return null;
    return (
      <div className="qe-block-row" data-kind="comment" onClick={(ev) => callbacks.enterBlock(index, ev)}>
        <span className="qe-comment-hidden-chip">comment</span>
      </div>
    );
  }

  if (block.kind === 'paragraph') {
    // Form B: Bear attachment enhanced with `"element": "<vendor>.<name>"`.
    if (block.raw.includes('"element"')) {
      const parsedAttEl = parseElementAttachmentLine(block.raw);
      if (parsedAttEl && isSafeLiveUrl(parsedAttEl.href)) {
        return (
          <div
            className={`qe-block-row${flashCls}`}
            data-kind="element"
            data-element-kind={parsedAttEl.elementId}
            data-block-index={index}
            data-md-flash={flashAttr}
          >
            <Tier2SandboxWidget
              parsed={parsedAttEl}
              blockIndex={index}
              blockKey={p.wbKey || `att-el:${index}:${parsedAttEl.href}`}
              readOnly={readOnly}
              colorScheme={p.colorScheme}
              themePalette={p.themePalette}
              editorStyle={p.editorStyle}
              tagCount={p.standaloneImageMeta?.tagCount ?? 0}
              onTag={
                !readOnly && (p.hasRequestTag || p.hasAnnotationClick)
                  ? (el) =>
                      callbacks.onImageOpenOrTag(
                        index,
                        parsedAttEl.href,
                        parsedAttEl.name,
                        block.raw,
                        0,
                        block.raw.length,
                        el,
                      )
                  : undefined
              }
              onChange={(nextRaw, undoKind, coalesceKey) =>
                callbacks.commitBlock(index, nextRaw, undoKind, coalesceKey)
              }
              onDelete={!readOnly ? () => callbacks.deleteBlock(index) : undefined}
            />
          </div>
        );
      }
    }

    const parsedAttachment = getCachedBearAttachmentLine(block.raw);
    if (parsedAttachment && isSafeLiveUrl(parsedAttachment.href)) {
      return (
        <div className={`qe-block-row${flashCls}`} data-kind="attachment" data-block-index={index} data-md-flash={flashAttr}>
          <AttachmentBlock
            name={parsedAttachment.name}
            href={parsedAttachment.href}
            raw={block.raw}
            defaultPreview={parsedAttachment.preview}
            readOnly={readOnly}
            snapWidths={p.allImageWidths}
            labels={labels}
            onChange={(nextRaw) => callbacks.commitBlock(index, nextRaw)}
            onDelete={!readOnly ? () => callbacks.deleteBlock(index) : undefined}
            tagCount={p.standaloneImageMeta?.tagCount ?? 0}
            onTag={
              !readOnly && p.hasRequestTag
                ? (el) =>
                    callbacks.onImageOpenOrTag(
                      index,
                      parsedAttachment.href,
                      parsedAttachment.name,
                      block.raw,
                      0,
                      block.raw.length,
                      el,
                    )
                : undefined
            }
            onTagBadgeClick={
              p.hasAnnotationClick || p.hasRequestTag
                ? (el) =>
                    callbacks.onImageOpenOrTag(
                      index,
                      parsedAttachment.href,
                      parsedAttachment.name,
                      block.raw,
                      0,
                      block.raw.length,
                      el,
                    )
                : undefined
            }
          />
        </div>
      );
    }

    if (!block.raw.includes('![')) return undefined;
    const paraTokens = getCachedInlineLiveTokens(block.raw);
    const imageRefs = paraTokens.filter(
      (n): n is Extract<LiveInlineNode, { type: 'imageRef' }> => n.type === 'imageRef',
    );
    const isPureImageRow =
      imageRefs.length > 0 &&
      paraTokens.every(
        (n) => n.type === 'imageRef' || (n.type === 'text' && block.raw.slice(n.start, n.end).trim().length === 0),
      );
    if (isPureImageRow) {
      return (
        <div className={`qe-block-row qe-image-row${flashCls}`} data-kind="image-row" data-block-index={index} data-md-flash={flashAttr}>
          {imageRefs.map((imgNode, ri) => {
            const sliceRaw = block.raw.slice(imgNode.start, imgNode.end);
            const imgProps = makeImageProps(
              p,
              imgNode.src,
              imgNode.alt,
              sliceRaw,
              imgNode.start,
              imgNode.end,
              p.imageRowMetas?.[ri],
            );
            return (
              <div key={`${imgNode.src}-${ri}`} className="qe-image-row-item">
                <ImageBlock
                  raw={sliceRaw}
                  readOnly={readOnly}
                  snapWidths={p.allImageWidths}
                  imageDims={p.imageDims}
                  deferOffscreen={p.smartLazyImages}
                  labels={labels}
                  {...imgProps}
                  onChange={(nextSlice) => {
                    callbacks.commitBlock(index, block.raw.slice(0, imgNode.start) + nextSlice + block.raw.slice(imgNode.end));
                  }}
                  onDelete={() => {
                    const nextRaw = (block.raw.slice(0, imgNode.start) + block.raw.slice(imgNode.end)).trim();
                    if (!nextRaw) callbacks.deleteBlock(index);
                    else callbacks.commitBlock(index, nextRaw);
                  }}
                />
              </div>
            );
          })}
        </div>
      );
    }
  }

  if (block.kind === 'image') {
    const parsedImg = getCachedBearImageLine(block.raw);
    const imgProps = makeImageProps(
      p,
      parsedImg?.src,
      parsedImg?.alt ?? '',
      block.raw,
      0,
      block.raw.length,
      p.standaloneImageMeta,
    );
    return (
      <div className={`qe-block-row${flashCls}`} data-kind="image" data-block-index={index} data-md-flash={flashAttr}>
        <ImageBlock
          raw={block.raw}
          readOnly={readOnly}
          snapWidths={p.allImageWidths}
          imageDims={p.imageDims}
          deferOffscreen={p.smartLazyImages}
          labels={labels}
          {...imgProps}
          onChange={(nextRaw) => callbacks.commitBlock(index, nextRaw)}
          onDelete={() => callbacks.deleteBlock(index, true)}
        />
      </div>
    );
  }

  return undefined;
}
