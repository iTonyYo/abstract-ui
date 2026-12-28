/**
 * Small stateless editor chrome subcomponents: drop/upload indicators, heading gutter,
 * and empty-document row. Extracted so `MarkdownEditor.tsx` stays a pure declarative shell `< 400` lines.
 */

import type { HeadingLevel } from '@qipao/markdown';
import { ActiveLiveBlock } from '../../ActiveLiveBlock.tsx';
import { HeadingLevelBadge } from '../../HeadingLevelBadge.tsx';
import type { EditorLabels } from '../../types.ts';
import type { TextDropHint } from '../hooks/useEditorDragAndDrop.ts';
import type { EditorSession } from '../model/session-store.ts';
import { blockCursor, IDLE_CURSOR } from '../model/cursor-types.ts';
import { txEmptyDocChange, txFenceInputRule } from '../model/block-transactions.ts';

export function EditorDropOverlays({
  dropTarget,
  textDropHint,
  uploadingCount,
}: {
  dropTarget: { insertAt: number; top: number } | null;
  textDropHint: TextDropHint | null;
  uploadingCount: number;
}) {
  return (
    <>
      {dropTarget !== null && (
        <div
          className="qe-drop-indicator"
          data-md-drop-indicator=""
          data-drop-insert-at={dropTarget.insertAt}
          style={{ top: `${dropTarget.top}px` }}
          aria-hidden="true"
        />
      )}
      {textDropHint?.kind === 'block' && (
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
      {textDropHint?.kind === 'inline' && (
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
    </>
  );
}

export function HeadingGutter({
  headingLv,
  readOnly,
  canFold,
  isFolded,
  menuOpen,
  labels,
  onToggleFold,
  onToggleMenu,
}: {
  headingLv: HeadingLevel | null;
  readOnly: boolean;
  canFold: boolean;
  isFolded: boolean;
  menuOpen: boolean;
  labels: EditorLabels;
  onToggleFold: () => void;
  onToggleMenu: (anchor: HTMLButtonElement) => void;
}) {
  if (!headingLv || (readOnly && !canFold)) return null;
  return (
    <span className="qe-heading-gutter">
      {canFold && (
        <button
          type="button"
          className="qe-fold-btn"
          aria-expanded={!isFolded}
          aria-label={isFolded ? labels.expandSection : labels.foldSection}
          onClick={(ev) => {
            ev.stopPropagation();
            onToggleFold();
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
          menuOpen={menuOpen}
          labels={labels}
          onToggleMenu={onToggleMenu}
        />
      )}
    </span>
  );
}

export function EmptyDocumentRow({
  session,
  readOnly,
  revealHighlightSyntax,
  labels,
  placeholder,
}: {
  session: EditorSession;
  readOnly: boolean;
  revealHighlightSyntax: boolean;
  labels: EditorLabels;
  placeholder: string;
}) {
  const { activeIndex, activeSel, fenceDraft, syncRev } = session;
  const isDraft = Boolean(fenceDraft && !fenceDraft.isVirtual && fenceDraft.index === 0);
  return (
    <div
      className="qe-block-row"
      data-kind="paragraph"
      onClick={() => !readOnly && session.focusMode(blockCursor(0, ''), { start: 0, end: 0 })}
    >
      {activeIndex === 0 && !readOnly ? (
        <ActiveLiveBlock
          raw={isDraft ? fenceDraft!.raw : ''}
          initialSelStart={isDraft ? activeSel.start : 0}
          initialSelEnd={isDraft ? activeSel.end : 0}
          syncRev={syncRev}
          revealHighlightSyntax={revealHighlightSyntax}
          isFenceDraft={isDraft}
          labels={labels}
          placeholder={placeholder}
          onChange={(nextRaw, s, e, undoKind) =>
            session.applyTransaction(txEmptyDocChange(session.getSnapshot().fenceDraft, nextRaw, s, e, undoKind))
          }
          onFenceInputRule={(rule) =>
            session.applyTransaction(txFenceInputRule(session.getLatestValue(), session.getSnapshot().activeSel, 0, false, rule))
          }
          onUndo={session.undo}
          onRedo={session.redo}
          onExit={() => {
            session.flush({ fence: true, softNl: false, virtualBlank: false });
            session.focusMode(IDLE_CURSOR);
          }}
        />
      ) : (
        <div className="qe-block-rendered qe-syntax">{placeholder}</div>
      )}
    </div>
  );
}
