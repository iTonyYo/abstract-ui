/**
 * `React.memo`-firewalled inactive block/widget row renderer.
 * - Explicit comparator checks content, fold, flash, annotation signature, image dimensions, and whiteboard mode.
 * - Receives stable `callbacks` (zero `ref` props or ref reads during render) so memoized rows never go stale.
 * - Returns a single direct `.qe-block-row` DOM element (or `null` for hidden comments) — zero wrapper `<div>`.
 */

import { memo } from 'react';
import {
  parseFootnoteDefLine,
  type DocBlock,
  type HeadingLevel,
} from '@qipao/markdown';
import { HeadingLevelBadge } from '../../HeadingLevelBadge.tsx';
import { ElementBlockSlot } from '../../elements/ElementBlockSlot.tsx';
import { Tier1MathBlock } from '../../elements/tier1-loaders.tsx';
import type { ImageDimMap } from '../../ImageBlock.tsx';
import type { ElementViewMode } from '@qipao/element-sdk';
import type { ImageExportMetadata } from '../../whiteboard-export.ts';
import type { DbFloatingPanelParams, EditorLabels } from '../../types.ts';
import { getCachedInlineLiveTokens, type BlockImageMeta } from '../model/render-meta.ts';
import { CodeBlockView, ListBlockView } from './BlockSubViews.tsx';
import { renderSafeInlineNodes, type InlineRenderHandlers } from './InlineNodeViews.tsx';
import { tryRenderWidgetRow, type EditorRowCallbacks } from './EditorWidgetRow.tsx';

export type { EditorRowCallbacks };

export interface EditorBlockRowProps {
  block: DocBlock;
  index: number;
  readOnly: boolean;
  revealHighlightSyntax: boolean;
  colorScheme?: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
  hasLivePeers?: boolean;
  renderFloatingPanel?: (params: DbFloatingPanelParams) => React.ReactNode;
  isSoftNext: boolean;
  canFold: boolean;
  isFolded: boolean;
  isFlash: boolean;
  headingMenuOpen: boolean;
  wbKey: string;
  whiteboardViewMode?: ElementViewMode;
  smartLazyImages: boolean;
  imageDims?: ImageDimMap;
  imageDimsSig: string;
  allImageWidths: number[];
  allImageWidthsKey: string;
  exportMetaDefaults?: ImageExportMetadata;
  annotationSig: string;
  standaloneImageMeta?: BlockImageMeta;
  imageRowMetas?: ReadonlyArray<BlockImageMeta>;
  hasWikiLinkClick: boolean;
  isWikiLinkResolved?: (target: string) => boolean;
  hasOpenGallery: boolean;
  hasRequestTag: boolean;
  hasAnnotationClick: boolean;
  hasUploadImage: boolean;
  isActive?: boolean;
  activeContent?: React.ReactNode;
  labels: EditorLabels;
  callbacks: EditorRowCallbacks;
}

function areImageMetasEqual(
  prev: BlockImageMeta | undefined,
  next: BlockImageMeta | undefined,
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;
  return (
    prev.tagCount === next.tagCount &&
    prev.mediaMetaSig === next.mediaMetaSig &&
    prev.galleryIndex === next.galleryIndex &&
    prev.occ === next.occ
  );
}

function arePropsEqual(prev: EditorBlockRowProps, next: EditorBlockRowProps): boolean {
  if (prev.isActive !== next.isActive) return false;
  if (next.isActive && prev.activeContent !== next.activeContent) return false;
  return (
    prev.block.raw === next.block.raw &&
    prev.block.kind === next.block.kind &&
    prev.block.level === next.block.level &&
    prev.block.ordered === next.block.ordered &&
    prev.block.todo === next.block.todo &&
    prev.index === next.index &&
    prev.readOnly === next.readOnly &&
    prev.revealHighlightSyntax === next.revealHighlightSyntax &&
    prev.colorScheme === next.colorScheme &&
    prev.themePalette === next.themePalette &&
    prev.editorStyle === next.editorStyle &&
    prev.hasLivePeers === next.hasLivePeers &&
    prev.renderFloatingPanel === next.renderFloatingPanel &&
    prev.isSoftNext === next.isSoftNext &&
    prev.canFold === next.canFold &&
    prev.isFolded === next.isFolded &&
    prev.isFlash === next.isFlash &&
    prev.headingMenuOpen === next.headingMenuOpen &&
    prev.wbKey === next.wbKey &&
    prev.whiteboardViewMode === next.whiteboardViewMode &&
    prev.smartLazyImages === next.smartLazyImages &&
    prev.imageDimsSig === next.imageDimsSig &&
    prev.allImageWidthsKey === next.allImageWidthsKey &&
    prev.exportMetaDefaults === next.exportMetaDefaults &&
    prev.annotationSig === next.annotationSig &&
    areImageMetasEqual(prev.standaloneImageMeta, next.standaloneImageMeta) &&
    prev.imageRowMetas?.length === next.imageRowMetas?.length &&
    (prev.imageRowMetas ?? []).every((pm, idx) => areImageMetasEqual(pm, next.imageRowMetas?.[idx])) &&
    prev.hasWikiLinkClick === next.hasWikiLinkClick &&
    prev.isWikiLinkResolved === next.isWikiLinkResolved &&
    prev.hasOpenGallery === next.hasOpenGallery &&
    prev.hasRequestTag === next.hasRequestTag &&
    prev.hasAnnotationClick === next.hasAnnotationClick &&
    prev.hasUploadImage === next.hasUploadImage &&
    prev.labels === next.labels
  );
}

export const EditorBlockRow = memo(function EditorBlockRow(props: EditorBlockRowProps) {
  const {
    block, index, readOnly, revealHighlightSyntax, colorScheme, isSoftNext, canFold, isFolded, isFlash,
    headingMenuOpen, smartLazyImages, imageDims, hasWikiLinkClick, isWikiLinkResolved,
    hasOpenGallery, isActive, activeContent, labels, callbacks,
  } = props;
  if (isActive) {
    return (
      <div
        className={`qe-block-row${block.kind === 'footnote' && !revealHighlightSyntax ? ' qe-footnote-def' : ''}`}
        data-kind={block.kind}
        data-active-block-index={index}
      >
        {activeContent}
      </div>
    );
  }
  const flashCls = isFlash ? ' is-flash' : '';
  const flashAttr = isFlash ? 'true' : undefined;

  const widget = tryRenderWidgetRow({ ...props, flashCls, flashAttr });
  if (widget !== undefined) return widget;

  const inlineHandlers: InlineRenderHandlers = {
    onWikiLinkClick: hasWikiLinkClick ? callbacks.onWikiLinkClick : undefined,
    isWikiLinkResolved,
    onTagClick: callbacks.onTagClick,
    onFootnoteJump: callbacks.onFootnoteJump,
    imageDims,
    deferOffscreen: smartLazyImages,
    onInlineImageClick: hasOpenGallery ? callbacks.onInlineImageClick : undefined,
  };

  if (block.kind === 'code') {
    return (
      <div className="qe-block-row" data-kind="code" data-block-index={index}>
        <CodeBlockView
          raw={block.raw}
          labels={labels}
          onClick={(ev) => callbacks.enterBlock(index, ev)}
          onDelete={!readOnly ? () => callbacks.deleteBlock(index, true) : undefined}
        />
      </div>
    );
  }

  if (block.kind === 'math') {
    return (
      <div className="qe-block-row" data-kind="math" data-block-index={index}>
        <ElementBlockSlot
          elementId="qipao.math"
          minHeight={64}
          readOnly={readOnly}
          onDelete={!readOnly ? () => callbacks.deleteBlock(index, true) : undefined}
        >
          <Tier1MathBlock
            raw={block.raw}
            copyLabel={labels.copyCode}
            copiedLabel={labels.copiedCode}
            onClick={(ev) => callbacks.enterBlock(index, ev)}
            onDelete={!readOnly ? () => callbacks.deleteBlock(index, true) : undefined}
          />
        </ElementBlockSlot>
      </div>
    );
  }

  if (block.kind === 'footnote') {
    const def = parseFootnoteDefLine(block.raw);
    return (
      <div
        className="qe-block-row qe-footnote-def"
        data-kind="footnote"
        data-md-footnote-def={def?.id ?? ''}
        onClick={(ev) => callbacks.enterBlock(index, ev)}
      >
        <strong>[^{def?.id}]</strong>
        <span>
          {renderSafeInlineNodes(def?.body ?? block.raw, getCachedInlineLiveTokens(def?.body ?? block.raw), inlineHandlers)}
        </span>
      </div>
    );
  }

  const headingLv =
    block.kind === 'heading' && block.level && block.level >= 1 && block.level <= 6
      ? (block.level as HeadingLevel)
      : null;

  if (block.kind === 'heading' && headingLv) {
    const match = /^(\s{0,3}#{1,6}[ \t]+)(.*)$/.exec(block.raw);
    const prefixLen = match?.[1]?.length ?? 0;
    const body = match?.[2] ?? block.raw;
    const gutter =
      !readOnly || canFold ? (
        <span className="qe-heading-gutter">
          {canFold && (
            <button
              type="button"
              className="qe-fold-btn"
              aria-expanded={!isFolded}
              aria-label={isFolded ? labels.expandSection : labels.foldSection}
              onClick={(ev) => {
                ev.stopPropagation();
                callbacks.toggleFold(index);
              }}
            >
              <svg
                viewBox="0 0 12 12"
                width="10"
                height="10"
                aria-hidden="true"
                style={{ display: 'block', transform: isFolded ? 'rotate(-90deg)' : undefined, transition: 'transform 120ms ease' }}
              >
                <path d="M2.6 4.2 6 8.1l3.4-3.9Z" fill="currentColor" />
              </svg>
            </button>
          )}
          {!readOnly && (
            <HeadingLevelBadge
              level={headingLv}
              menuOpen={headingMenuOpen}
              labels={labels}
              onToggleMenu={(anchor) => callbacks.toggleHeadingMenu(index, anchor)}
            />
          )}
        </span>
      ) : null;

    return (
      <div
        className={`qe-block-row${flashCls}`}
        data-kind="heading"
        data-block-index={index}
        data-md-block-rendered=""
        data-md-flash={flashAttr}
        onClick={(ev) => callbacks.enterBlock(index, ev)}
      >
        <div className="qe-heading-wrap" data-heading-level={headingLv}>
          {gutter}
          <div className={`qe-block-rendered qe-h${headingLv}`}>
            {renderSafeInlineNodes(body, getCachedInlineLiveTokens(body), inlineHandlers, 'h', prefixLen)}
          </div>
        </div>
      </div>
    );
  }

  if (block.kind === 'quote') {
    const quoteLines = block.raw.split('\n');
    const quoteStarts = quoteLines.reduce<number[]>((acc, line, i) => {
      acc.push(i === 0 ? 0 : acc[i - 1]! + quoteLines[i - 1]!.length + 1);
      return acc;
    }, []);
    return (
      <div
        className={`qe-block-row qe-quote qe-block-rendered${flashCls}`}
        data-kind="quote"
        data-block-index={index}
        data-md-block-rendered=""
        data-md-flash={flashAttr}
        onClick={(ev) => callbacks.enterBlock(index, ev)}
      >
        {quoteLines.flatMap((line, li) => {
          const lineStart = quoteStarts[li]!;
          const prefixLen = /^\s{0,3}>\s?/.exec(line)?.[0].length ?? 0;
          const body = line.slice(prefixLen);
          const rendered = renderSafeInlineNodes(body, getCachedInlineLiveTokens(body), inlineHandlers, `q${li}`, lineStart + prefixLen);
          return li === 0 ? rendered : [<br key={`qbr-${li}`} />, ...rendered];
        })}
      </div>
    );
  }

  if (block.kind === 'list') {
    return (
      <div
        className={`qe-block-row${flashCls}`}
        data-kind="list"
        data-block-index={index}
        data-md-block-rendered=""
        data-md-flash={flashAttr}
        onClick={block.todo ? undefined : (ev) => callbacks.enterBlock(index, ev)}
      >
        <ListBlockView
          raw={block.raw}
          ordered={block.ordered}
          readOnly={readOnly}
          labels={labels}
          inlineHandlers={inlineHandlers}
          onEnterBlock={(ev) => callbacks.enterBlock(index, ev)}
          onToggleTodo={(nextRaw) => callbacks.commitBlock(index, nextRaw)}
        />
      </div>
    );
  }

  void colorScheme;
  return (
    <div
      className={`qe-block-row qe-block-rendered${flashCls}`}
      data-kind="paragraph"
      data-block-index={index}
      data-md-block-rendered=""
      data-md-flash={flashAttr}
      data-soft-next={isSoftNext ? 'true' : undefined}
      onClick={(ev) => callbacks.enterBlock(index, ev)}
    >
      {renderSafeInlineNodes(block.raw, getCachedInlineLiveTokens(block.raw), inlineHandlers, 'p', 0)}
    </div>
  );
}, arePropsEqual);
