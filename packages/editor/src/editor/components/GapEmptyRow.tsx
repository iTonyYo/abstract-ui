/**
 * Virtual empty gap row (`[data-md-virtual-empty]`) for top, inter-block, and trailing slots.
 * Returns a single direct `.qe-block-row` DOM element to preserve `.qe-editor` direct-child CSS contracts.
 */

import { serializeMarkdownDocument } from '@qipao/markdown';
import { ActiveLiveBlock } from '../../ActiveLiveBlock.tsx';
import type { EditorLabels } from '../../types.ts';
import { countBlankLinesFor, countExtraBlankLines, countLeadingBlankLines } from '../model/doc-blocks.ts';
import { gapCursor, IDLE_CURSOR } from '../model/cursor-types.ts';
import { txCommitVirtualBlock, txGapDeleteAtEnd, txGapMergeWithPrev, txGapSplitBlock } from '../model/gap-transactions.ts';
import { txFenceInputRule } from '../model/block-transactions.ts';
import type { EditorSession } from '../model/session-store.ts';
import { restoreDomSelectionInElement } from '../dom/selection-controller.ts';
import { ensureCaretVisibleInViewport } from '../dom/caret-viewport.ts';

export interface GapEmptyRowProps {
  insertAt: number;
  slotIndex?: number | null;
  session: EditorSession;
  revealHighlightSyntax: boolean;
  labels: EditorLabels;
  isWidgetAt: (bi: number) => boolean;
  onNavigateCrossBlock: (target: number, dir: -1 | 1, caretX?: number) => void;
  onWikiQuery: (q: string | null) => void;
}

export function GapEmptyRow({
  insertAt,
  slotIndex,
  session,
  revealHighlightSyntax,
  labels,
  isWidgetAt,
  onNavigateCrossBlock,
  onWikiQuery,
}: GapEmptyRowProps) {
  const {
    doc,
    activeSel,
    syncRev,
    fenceDraft,
    cursor,
    getLatestValue,
    getSnapshot,
    applyTransaction,
    emitLocalChange,
    focusMode,
    flush,
    undo,
    redo,
  } = session;

  const isThisFenceDraft = Boolean(fenceDraft && fenceDraft.isVirtual && fenceDraft.index === insertAt);
  const vRaw = isThisFenceDraft ? fenceDraft!.raw : '';
  const canMergeWithPrev =
    insertAt > 0 ||
    (insertAt === 0 && doc.blocks.length > 0 && countLeadingBlankLines(doc.blocks[0]!.before) > 0);

  return (
    <div
      className="qe-block-row"
      data-kind="paragraph"
      data-md-virtual-empty=""
      data-blank-insert-at={insertAt}
      data-blank-slot={slotIndex ?? undefined}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) {
          const inp = ev.currentTarget.querySelector<HTMLElement>('[data-md-block-active-input]');
          if (inp) {
            restoreDomSelectionInElement(inp, vRaw.length, vRaw.length);
            ensureCaretVisibleInViewport(inp);
          }
        }
      }}
    >
      <ActiveLiveBlock
        raw={vRaw}
        initialSelStart={isThisFenceDraft ? activeSel.start : 0}
        initialSelEnd={isThisFenceDraft ? activeSel.end : 0}
        syncRev={syncRev}
        revealHighlightSyntax={revealHighlightSyntax}
        isFenceDraft={isThisFenceDraft}
        labels={labels}
        placeholder={doc.blocks.length === 0 ? labels.placeholder : ''}
        onChange={(nextRaw, s, e, undoKind) => {
          const rt = getSnapshot();
          applyTransaction(
            txCommitVirtualBlock(doc, rt.cursor, rt.fenceDraft, insertAt, nextRaw, s, e, undoKind),
          );
        }}
        onFenceInputRule={(rule) =>
          applyTransaction(txFenceInputRule(getLatestValue(), getSnapshot().activeSel, insertAt, true, rule))
        }
        onUndo={undo}
        onRedo={redo}
        onSplitBlock={(left, right) => {
          const rt = getSnapshot();
          applyTransaction(txGapSplitBlock(doc, rt.cursor, rt.fenceDraft, insertAt, left, right));
        }}
        onMergeWithPrev={
          canMergeWithPrev
            ? () => applyTransaction(txGapMergeWithPrev(doc, getSnapshot().cursor, insertAt))
            : undefined
        }
        onDeleteAtEnd={() =>
          applyTransaction(
            txGapDeleteAtEnd(doc, getSnapshot().cursor, insertAt, revealHighlightSyntax, isWidgetAt),
          )
        }
        onNavigateBlock={(dir, caretX) => {
          const isTail = insertAt === doc.blocks.length;
          const extraCount = isTail
            ? countExtraBlankLines(doc.tail)
            : countBlankLinesFor(doc.blocks[insertAt]!.before, insertAt);
          const vSlot = cursor.kind === 'gap' ? cursor.slot : null;
          if (vSlot !== null && extraCount > 0) {
            const nextSlot = vSlot + dir;
            if (nextSlot >= 0 && nextSlot < extraCount) {
              focusMode(gapCursor(insertAt, nextSlot, '\n\n', false), undefined, { bumpSyncRev: true });
              return;
            }
          }
          if (dir === -1 && insertAt > 0) {
            if (isTail && cursor.kind === 'gap' && cursor.join === '\n' && doc.tail === '\n') {
              const prevEnd = doc.blocks[insertAt - 1]?.raw.length ?? 0;
              emitLocalChange(
                serializeMarkdownDocument({ blocks: doc.blocks, tail: '' }),
                'boundary',
                { activeIndex: insertAt - 1, selStart: prevEnd, selEnd: prevEnd, virtualEmptyIndex: null },
                { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
              );
            }
            let target = Math.min(insertAt - 1, doc.blocks.length - 1);
            while (target >= 0 && isWidgetAt(target)) target -= 1;
            if (target < 0) return;
            onNavigateCrossBlock(target, -1, caretX);
          } else if (dir === 1 && insertAt < doc.blocks.length) {
            let target = insertAt;
            while (target < doc.blocks.length && isWidgetAt(target)) target += 1;
            if (target >= doc.blocks.length) return;
            onNavigateCrossBlock(target, 1, caretX);
          }
        }}
        onExit={() => {
          flush({ fence: true, softNl: false, virtualBlank: false });
          if (insertAt === doc.blocks.length && cursor.kind === 'gap' && cursor.join === '\n' && doc.tail === '\n') {
            emitLocalChange(
              serializeMarkdownDocument({ blocks: doc.blocks, tail: '' }),
              'boundary',
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
              { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: insertAt },
            );
          }
          focusMode(IDLE_CURSOR);
        }}
        onWikiQuery={onWikiQuery}
      />
    </div>
  );
}
