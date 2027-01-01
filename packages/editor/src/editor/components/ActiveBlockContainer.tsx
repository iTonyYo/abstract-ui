/**
 * Active editable block container (Code/Math chrome, Heading gutter/badge, WikiLink menu).
 * Returns a single direct `.qe-block-row` DOM element to preserve `.qe-editor` direct-child CSS contracts.
 */

import { useId, useState } from 'react';
import {
  inspectActiveCodeFenceBounds,
  parseMathBlockContent,
  serializeMarkdownDocument,
  type DocBlock,
  type HeadingLevel,
} from '@qipao/markdown';
import { ActiveLiveBlock } from '../../ActiveLiveBlock.tsx';
import { SafeMathFormula } from '../../elements/tier1-loaders.tsx';
import type { EditorLabels, WikiLinkSuggestion } from '../../types.ts';
import { countBlankLinesFor, countExtraBlankLines, sealPrecedingFenceInBlocks } from '../model/doc-blocks.ts';
import { gapCursor, IDLE_CURSOR } from '../model/cursor-types.ts';
import { hasLeadingBlankLines, txCommitBlock, txDeleteBlock, txFenceInputRule } from '../model/block-transactions.ts';
import {
  txActiveChange,
  txActiveDeleteAtEnd,
  txActiveMergeWithPrev,
  txActiveSplitBlock,
  txActiveSplitWithEmptyGap,
} from '../model/active-edit-transactions.ts';
import type { EditorSession } from '../model/session-store.ts';
import { CodeLanguageSelect, updateFencedCodeLanguage } from './BlockSubViews.tsx';

export interface ActiveBlockContainerProps {
  block: DocBlock;
  index: number;
  session: EditorSession;
  colorScheme?: 'dark' | 'light';
  revealHighlightSyntax: boolean;
  labels: EditorLabels;
  headingLv: HeadingLevel | null;
  headingGutter: React.ReactNode;
  filteredWiki: ReadonlyArray<WikiLinkSuggestion>;
  isWidgetAt: (bi: number) => boolean;
  onOpenLineAbove: (index: number) => void;
  onOpenLineBelow: (index: number, updatedRaw?: string) => void;
  onNavigateCrossBlock: (target: number, dir: -1 | 1, caretX?: number) => void;
  onWikiQuery: (q: string | null) => void;
  onUploadImage?: (
    file: File,
  ) => Promise<{ url: string; alt?: string; fileName?: string; mimeType?: string } | null>;
  onInsertImageFiles: (
    files: File[],
    placement?: { blockIndex?: number; splitStart?: number; splitEnd?: number },
  ) => Promise<void>;
}

export function ActiveBlockContainer({
  block,
  index,
  session,
  colorScheme,
  revealHighlightSyntax,
  labels,
  headingLv,
  headingGutter,
  filteredWiki,
  isWidgetAt,
  onOpenLineAbove,
  onOpenLineBelow,
  onNavigateCrossBlock,
  onWikiQuery,
  onUploadImage,
  onInsertImageFiles,
}: ActiveBlockContainerProps) {
  const {
    doc,
    activeSel,
    syncRev,
    pendingSoftNlIndex,
    fenceDraft,
    getLatestValue,
    getSnapshot,
    applyTransaction,
    emitLocalChange,
    focusMode,
    flush,
    undo,
    redo,
  } = session;

  const isThisFenceDraft = Boolean(fenceDraft && !fenceDraft.isVirtual && fenceDraft.index === index);
  const hasPendingSoftNl = pendingSoftNlIndex === index && block.kind === 'paragraph' && !isThisFenceDraft;
  const activeRaw = isThisFenceDraft ? fenceDraft!.raw : hasPendingSoftNl ? `${block.raw}\n` : block.raw;

  const wikiListId = useId();
  const wikiCount = filteredWiki.length;
  const wikiKey = `${filteredWiki[0]?.id ?? ''}:${wikiCount}`;
  const [wikiSelection, setWikiSelection] = useState<{ key: string; idx: number }>({
    key: wikiKey,
    idx: 0,
  });
  const activeWikiIdx = wikiSelection.key === wikiKey ? wikiSelection.idx : 0;
  const safeWikiIdx = wikiCount > 0 ? Math.min(activeWikiIdx, wikiCount - 1) : 0;
  const setActiveWikiIdx = (updater: number | ((prev: number) => number)) => {
    setWikiSelection((prev) => {
      const base = prev.key === wikiKey ? prev.idx : 0;
      const next = typeof updater === 'function' ? updater(base) : updater;
      return { key: wikiKey, idx: next };
    });
  };

  const commitWikiSuggestion = (item: WikiLinkSuggestion) => {
    const rt = getSnapshot();
    const open = block.raw.lastIndexOf('[[', rt.activeSel.end);
    if (open >= 0) {
      const replaced =
        block.raw.slice(0, open) + `[[${item.title}]]` + block.raw.slice(rt.activeSel.end);
      const pos = open + item.title.length + 4;
      applyTransaction({
        ...txCommitBlock(doc, index, replaced, rt.activeSel, 'boundary', { start: pos, end: pos }, rt.activeSel),
        nextCursor: { kind: 'block', index, raw: replaced },
        nextSel: { start: pos, end: pos },
        bumpSyncRev: true,
      });
    }
    onWikiQuery(null);
  };

  const activeEl = (
    <ActiveLiveBlock
      raw={activeRaw}
      initialSelStart={activeSel.start}
      initialSelEnd={activeSel.end}
      syncRev={syncRev}
      initialCaretAffinity={activeSel.affinity}
      revealHighlightSyntax={revealHighlightSyntax}
      isFenceDraft={isThisFenceDraft}
      labels={labels}
      placeholder={
        block.kind === 'math' ? '输入 LaTeX 公式…' : block.kind === 'code' ? '输入代码…' : undefined
      }
      onFenceInputRule={(rule) =>
        applyTransaction(txFenceInputRule(getLatestValue(), getSnapshot().activeSel, index, false, rule))
      }
      onSplitWithEmptyGap={(beforeRaw, afterRaw) =>
        applyTransaction(txActiveSplitWithEmptyGap(doc, index, getSnapshot().activeSel, beforeRaw, afterRaw))
      }
      onChange={(nextRaw, s, e, undoKind) => {
        const rt = getSnapshot();
        applyTransaction(
          txActiveChange(doc, index, rt.activeSel, rt.pendingSoftNlIndex, rt.fenceDraft, nextRaw, s, e, undoKind),
        );
      }}
      onUndo={undo}
      onRedo={redo}
      onSplitBlock={(left, right, splitKind = 'block') =>
        applyTransaction(txActiveSplitBlock(doc, index, getSnapshot().activeSel, left, right, splitKind))
      }
      onMergeWithPrev={
        index > 0 || hasLeadingBlankLines(doc)
          ? (tail) => applyTransaction(txActiveMergeWithPrev(doc, index, tail, revealHighlightSyntax, isWidgetAt))
          : undefined
      }
      onDeleteAtEnd={(curRaw) => applyTransaction(txActiveDeleteAtEnd(doc, index, curRaw, isWidgetAt))}
      onNavigateBlock={(dir, caretX) => {
        if (dir === -1 && countBlankLinesFor(doc.blocks[index]!.before, index) > 0) {
          const extraCount = countBlankLinesFor(doc.blocks[index]!.before, index);
          focusMode(gapCursor(index, extraCount - 1, '\n\n', false), { start: 0, end: 0 });
          return;
        }
        if (dir === 1) {
          const nextIdx = index + 1;
          const sep = nextIdx < doc.blocks.length ? doc.blocks[nextIdx]!.before : doc.tail;
          if (countExtraBlankLines(sep) > 0) {
            if (block.kind === 'code' || block.kind === 'math') {
              onOpenLineBelow(index);
              return;
            }
            focusMode(gapCursor(nextIdx, 0, '\n\n', false), { start: 0, end: 0 });
            return;
          }
        }
        let target = index + dir;
        while (target >= 0 && target < doc.blocks.length && isWidgetAt(target)) {
          target += dir;
        }
        if (target >= 0 && target < doc.blocks.length) {
          onNavigateCrossBlock(target, dir, caretX);
        } else if (dir === -1 && target < 0 && (block.kind === 'code' || block.kind === 'math' || isWidgetAt(0))) {
          onOpenLineAbove(0);
        } else if (dir === 1 && target >= doc.blocks.length && (block.kind === 'code' || block.kind === 'math')) {
          const sealedBlocks = sealPrecedingFenceInBlocks(doc.blocks, index + 1);
          const didSeal = sealedBlocks[index]?.raw !== doc.blocks[index]?.raw;
          focusMode(gapCursor(doc.blocks.length, null, '\n\n', false), { start: 0, end: 0 });
          if (didSeal) {
            const rt = getSnapshot();
            emitLocalChange(
              serializeMarkdownDocument({ blocks: sealedBlocks, tail: doc.tail }),
              'boundary',
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: doc.blocks.length },
              { activeIndex: index, selStart: rt.activeSel.start, selEnd: rt.activeSel.end, virtualEmptyIndex: null },
            );
          }
        }
      }}
      onInsertLineBelow={
        block.kind === 'code' || block.kind === 'math'
          ? (trimmedRaw) => onOpenLineBelow(index, trimmedRaw)
          : undefined
      }
      onInsertLineAbove={() => onOpenLineAbove(index)}
      onExit={() => {
        flush({ fence: true, softNl: true, virtualBlank: false });
        focusMode(IDLE_CURSOR);
      }}
      onWikiQuery={onWikiQuery}
      onSelectionSync={(s, e) => session.setSelection({ start: s, end: e })}
      ariaControls={wikiCount > 0 ? wikiListId : undefined}
      ariaActiveDescendant={wikiCount > 0 ? `${wikiListId}-opt-${safeWikiIdx}` : undefined}
      onPreKeyDown={(ev) => {
        if (wikiCount === 0) return false;
        if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          setActiveWikiIdx((prev) => (prev + 1) % wikiCount);
          return true;
        }
        if (ev.key === 'ArrowUp') {
          ev.preventDefault();
          setActiveWikiIdx((prev) => (prev - 1 + wikiCount) % wikiCount);
          return true;
        }
        if (
          ev.key === 'Enter' &&
          !ev.shiftKey &&
          !ev.metaKey &&
          !ev.ctrlKey &&
          !ev.altKey
        ) {
          const picked = filteredWiki[safeWikiIdx];
          if (!picked) return false;
          ev.preventDefault();
          commitWikiSuggestion(picked);
          return true;
        }
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          onWikiQuery(null);
          return true;
        }
        return false;
      }}
      onPasteImages={
        onUploadImage
          ? (files, split) => {
              void onInsertImageFiles(files, {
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
    block.kind === 'code' && !revealHighlightSyntax ? inspectActiveCodeFenceBounds(block.raw) : null;
  const activeCodeCopyBody =
    block.kind === 'code'
      ? activeFence
        ? block.raw.slice(activeFence.bodyStart, activeFence.bodyEnd)
        : block.raw
            .split('\n')
            .map((l) => l.replace(/^(?: {4}|\t)/, ''))
            .join('\n')
      : '';

  return (
    <>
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
                  title="跳出并在下方插入新行 (⌘↩ / ⇧⌘↩ 在上方 / 末尾连按三次空回车)"
                  data-md-math-exit-btn=""
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onOpenLineBelow(index);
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
                    applyTransaction(txDeleteBlock(doc, index, true));
                  }}
                >
                  删除
                </button>
              </div>
            </div>
          )}
          {activeEl}
          <div className="qe-math-block-preview" aria-live="polite">
            <SafeMathFormula tex={parseMathBlockContent(block.raw)} displayMode />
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
                  const rt = getSnapshot();
                  const rawStart = Math.max(0, rt.activeSel.start + delta);
                  const rawEnd = Math.max(rawStart, rt.activeSel.end + delta);
                  const ns = nextFence ? Math.max(nextFence.bodyStart, Math.min(rawStart, nextFence.bodyEnd)) : rawStart;
                  const ne = nextFence ? Math.max(ns, Math.min(rawEnd, nextFence.bodyEnd)) : rawEnd;
                  applyTransaction({
                    ...txCommitBlock(doc, index, nextRaw, rt.activeSel, 'typing', { start: ns, end: ne }, rt.activeSel),
                    nextCursor: { kind: 'block', index, raw: nextRaw },
                    nextSel: { start: ns, end: ne },
                    bumpSyncRev: true,
                  });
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
                title="跳出并在下方插入新行 (⌘↩ / ⇧⌘↩ 在上方 / 末尾按 ↓ / 末尾连按三次空回车)"
                data-md-code-exit-btn=""
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onOpenLineBelow(index);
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
                  applyTransaction(txDeleteBlock(doc, index, true));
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
        <div id={wikiListId} className="qe-wiki-suggest" role="listbox" aria-label="笔记链接建议">
          {filteredWiki.map((item, idx) => (
            <button
              key={item.id}
              id={`${wikiListId}-opt-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === safeWikiIdx}
              className="qe-wiki-suggest-item"
              onMouseEnter={() => setActiveWikiIdx(idx)}
              onMouseDown={(ev) => {
                ev.preventDefault();
              }}
              onClick={() => commitWikiSuggestion(item)}
            >
              <span>{item.title}</span>
              {item.subtitle && <span className="qe-wiki-suggest-sub">{item.subtitle}</span>}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
