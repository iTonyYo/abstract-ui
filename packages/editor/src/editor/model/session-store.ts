/**
 * Single `useEditorSession` state store unifying:
 * - Discriminated union `EditorCursorMode` (`idle | block | gap`)
 * - Document undo/redo history with remote CRDT baseline anchoring & UTF-16 splice deltas
 * - Consolidated runtime snapshot ref (never read during render!)
 * - Uniform fence draft sealing, pending soft-newline cleanup, and virtual blank-line persistence
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parseMarkdownDocument, type ParsedDoc } from '@qipao/markdown';
import {
  assignStableBlockIds,
  computeBlockOffsets,
  computeUtf16Splice,
  createBlockIdTable,
  DOC_UNDO_COALESCE_MS,
  DOC_UNDO_MAX,
  mergeThreeWayText,
  type DocUndoCursor,
  type DocUndoFrame,
  type MarkdownChangeMeta,
} from './doc-blocks.ts';
import {
  alignActiveBlockIndex,
  alignFenceDraft,
  blockCursor,
  gapCursor,
  IDLE_CURSOR,
  txClearPendingSoftNl,
  txPersistPendingVirtualBlank,
  txSealFenceDraft,
  type ActiveSelection,
  type EditorCursorMode,
  type EditorTxResult,
  type FenceDraftState,
} from './cursor-types.ts';
import type { RestoreSelSpec } from './inline-ast-commands.ts';
import { registerElementSessionCacheClearer } from '../../elements/mermaid-cache.ts';
import type { EditorMode } from '../../types.ts';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const DOC_CACHE_MAX = 8;
const DOC_CACHE_MAX_CHARS = 4 * 1024 * 1024;
const parsedDocCache = new Map<string, ParsedDoc>();
let parsedDocCacheChars = 0;
registerElementSessionCacheClearer(() => {
  parsedDocCache.clear();
  parsedDocCacheChars = 0;
});

function parseDocCached(markdown: string): ParsedDoc {
  const key = markdown ?? '';
  const hit = parsedDocCache.get(key);
  if (hit !== undefined) return hit;
  const parsed = parseMarkdownDocument(key);
  while (
    parsedDocCache.size > 0 &&
    (parsedDocCache.size >= DOC_CACHE_MAX || parsedDocCacheChars + key.length > DOC_CACHE_MAX_CHARS)
  ) {
    const oldest = parsedDocCache.keys().next().value;
    if (oldest === undefined) break;
    parsedDocCache.delete(oldest);
    parsedDocCacheChars = Math.max(0, parsedDocCacheChars - oldest.length);
  }
  if (key.length <= DOC_CACHE_MAX_CHARS) {
    parsedDocCache.set(key, parsed);
    parsedDocCacheChars += key.length;
  }
  return parsed;
}

export interface SessionRuntimeSnapshot {
  value: string;
  cursor: EditorCursorMode;
  activeSel: ActiveSelection;
  pendingSoftNlIndex: number | null;
  pendingSoftNlRaw: string | null;
  fenceDraft: FenceDraftState | null;
}

export interface EditorSession {
  value: string;
  doc: ParsedDoc;
  stableBlockIds: string[];
  blockOffsets: number[];
  cursor: EditorCursorMode;
  activeIndex: number | null;
  activeSel: ActiveSelection;
  pendingSoftNlIndex: number | null;
  fenceDraft: FenceDraftState | null;
  syncRev: number;
  readOnly: boolean;
  mode: EditorMode;
  sourceTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  getLatestValue: () => string;
  getSnapshot: () => SessionRuntimeSnapshot;
  emitLocalChange: (
    nextValue: string,
    kind: 'typing' | 'boundary',
    afterCursor: DocUndoCursor,
    beforeCursor?: Partial<DocUndoCursor>,
  ) => void;
  applyTransaction: (tx: EditorTxResult) => boolean;
  focusMode: (
    nextMode: EditorCursorMode,
    nextSel?: ActiveSelection,
    opts?: { bumpSyncRev?: boolean; skipFlushFence?: boolean },
  ) => void;
  setSelection: (sel: ActiveSelection) => void;
  bumpSyncRev: () => void;
  flush: (opts?: { fence?: boolean; softNl?: boolean; virtualBlank?: boolean; afterCursor?: DocUndoCursor }) => void;
  undo: () => boolean;
  redo: () => boolean;
  scheduleRestoreSelection: (spec: RestoreSelSpec | null) => void;
  consumePendingRestore: (currentValue: string) => RestoreSelSpec | null;
}

export interface UseEditorSessionOptions {
  value: string;
  onChange: (nextValue: string, changeMeta?: MarkdownChangeMeta) => void;
  mode: EditorMode;
  readOnly: boolean;
}

export function useEditorSession({
  value,
  onChange,
  mode,
  readOnly,
}: UseEditorSessionOptions): EditorSession {
  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const doc = useMemo(() => parseDocCached(value), [value]);
  const [idState, setIdState] = useState<{
    nextId: number;
    blocks: ReadonlyArray<{ kind: string; raw: string }>;
    ids: string[];
  }>(() => {
    const initialBlocks = parseDocCached(value).blocks;
    const table = createBlockIdTable();
    const ids = assignStableBlockIds(table, initialBlocks);
    return { nextId: table.nextId, blocks: initialBlocks, ids };
  });
  let stableBlockIds = idState.ids;
  if (idState.blocks !== doc.blocks) {
    const table = { nextId: idState.nextId, prevBlocks: idState.blocks, prevIds: idState.ids };
    stableBlockIds = assignStableBlockIds(table, doc.blocks);
    setIdState({ nextId: table.nextId, blocks: doc.blocks, ids: stableBlockIds });
  }
  const blockOffsets = useMemo(() => computeBlockOffsets(doc.blocks), [doc.blocks]);

  const [cursor, setCursor] = useState<EditorCursorMode>(IDLE_CURSOR);
  const [activeSel, setActiveSel] = useState<ActiveSelection>({ start: 0, end: 0 });
  const [pendingSoftNlIndex, setPendingSoftNlIndex] = useState<number | null>(null);
  const [pendingSoftNlRaw, setPendingSoftNlRaw] = useState<string | null>(null);
  const [fenceDraft, setFenceDraft] = useState<FenceDraftState | null>(null);
  const [syncRev, setSyncRev] = useState(0);
  const [prevReadOnly, setPrevReadOnly] = useState(readOnly);
  if (prevReadOnly !== readOnly) {
    setPrevReadOnly(readOnly);
    if (readOnly) {
      setCursor(IDLE_CURSOR);
      setActiveSel({ start: 0, end: 0 });
      setPendingSoftNlIndex(null);
      setPendingSoftNlRaw(null);
      setFenceDraft(null);
    }
  }
  const effectiveCursor = readOnly ? IDLE_CURSOR : cursor;
  const alignedFenceDraft = useMemo(
    () => (readOnly ? null : alignFenceDraft(doc.blocks, fenceDraft)),
    [doc.blocks, fenceDraft, readOnly],
  );
  const effectivePendingSoftNl = useMemo(() => {
    if (readOnly || pendingSoftNlIndex === null) return null;
    if (pendingSoftNlRaw !== null && doc.blocks[pendingSoftNlIndex]?.raw !== pendingSoftNlRaw) {
      return alignActiveBlockIndex(doc.blocks, blockCursor(pendingSoftNlIndex, pendingSoftNlRaw));
    }
    return pendingSoftNlIndex;
  }, [doc.blocks, pendingSoftNlIndex, pendingSoftNlRaw, readOnly]);
  const effectiveFenceDraft = alignedFenceDraft;

  const pendingRestoreSelRef = useRef<RestoreSelSpec | null>(null);
  const sourceRestoreRafRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (sourceRestoreRafRef.current !== null) {
        window.cancelAnimationFrame(sourceRestoreRafRef.current);
        sourceRestoreRafRef.current = null;
      }
    };
  }, []);
  const undoStackRef = useRef<{ stack: DocUndoFrame[]; cursor: number }>({
    stack: [
      { value, activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null, ts: 0, kind: 'boundary' },
    ],
    cursor: 0,
  });

  const runtimeRef = useRef<SessionRuntimeSnapshot>({
    value,
    cursor: IDLE_CURSOR,
    activeSel: { start: 0, end: 0 },
    pendingSoftNlIndex: null,
    pendingSoftNlRaw: null,
    fenceDraft: null,
  });

  // Keep `value` and cursor-state mirror effects independent so a cursor/selection update
  // never clobbers a synchronously emitted `runtimeRef.current.value` before a deferred host prop arrives.
  useIsomorphicLayoutEffect(() => {
    runtimeRef.current.value = value;
  }, [value]);
  useIsomorphicLayoutEffect(() => {
    runtimeRef.current.cursor = effectiveCursor;
    runtimeRef.current.activeSel = activeSel;
    runtimeRef.current.pendingSoftNlIndex = effectivePendingSoftNl;
    runtimeRef.current.pendingSoftNlRaw = effectivePendingSoftNl === null ? null : pendingSoftNlRaw;
    runtimeRef.current.fenceDraft = effectiveFenceDraft;
  }, [effectiveCursor, activeSel, effectivePendingSoftNl, pendingSoftNlRaw, effectiveFenceDraft]);

  const activeIndex = useMemo(
    () => alignActiveBlockIndex(doc.blocks, effectiveCursor),
    [doc.blocks, effectiveCursor],
  );

  const emitLocalChange = useCallback(
    (
      nextValue: string,
      kind: 'typing' | 'boundary',
      afterCursor: DocUndoCursor,
      beforeCursor?: Partial<DocUndoCursor>,
    ) => {
      if (readOnly) return;
      const prevValue = runtimeRef.current.value;
      const now = Date.now();
      const hist = undoStackRef.current;
      if (nextValue !== prevValue) {
        const cur = hist.stack[hist.cursor];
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
            remoteAnchor: true,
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
        if (hist.cursor < hist.stack.length - 1) hist.stack = hist.stack.slice(0, hist.cursor + 1);
        const top = hist.stack[hist.cursor]!;
        const keyMatched =
          Boolean(afterCursor.coalesceKey) && top.coalesceKey === afterCursor.coalesceKey;
        const canCoalesce =
          kind === 'typing' &&
          top.kind === 'typing' &&
          hist.cursor > 0 &&
          now - top.ts <= DOC_UNDO_COALESCE_MS &&
          (keyMatched ||
            (top.activeIndex === afterCursor.activeIndex &&
              top.virtualEmptyIndex === afterCursor.virtualEmptyIndex &&
              afterCursor.selStart === afterCursor.selEnd &&
              top.selStart === top.selEnd &&
              ((nextValue.length > top.value.length &&
                afterCursor.selStart === top.selStart + (nextValue.length - top.value.length)) ||
                (nextValue.length < top.value.length &&
                  afterCursor.selStart === top.selStart - (top.value.length - nextValue.length)))));
        const frame: DocUndoFrame = { value: nextValue, ...afterCursor, ts: now, kind };
        if (canCoalesce) hist.stack[hist.cursor] = frame;
        else {
          hist.stack.push(frame);
          if (hist.stack.length > DOC_UNDO_MAX) hist.stack = hist.stack.slice(hist.stack.length - DOC_UNDO_MAX);
          hist.cursor = hist.stack.length - 1;
        }
        const DOC_UNDO_MAX_CHARS = 16 * 1024 * 1024;
        let totalChars = 0;
        for (let i = 0; i < hist.stack.length; i += 1) totalChars += hist.stack[i]!.value.length;
        if (totalChars > DOC_UNDO_MAX_CHARS && hist.stack.length > 1) {
          let cutIdx = 0;
          while (cutIdx < hist.stack.length - 1 && totalChars > DOC_UNDO_MAX_CHARS) {
            totalChars -= hist.stack[cutIdx]!.value.length;
            cutIdx += 1;
          }
          if (cutIdx > 0) {
            hist.stack = hist.stack.slice(cutIdx);
            hist.cursor = Math.max(0, Math.min(hist.stack.length - 1, hist.cursor - cutIdx));
          }
        }
      }
      runtimeRef.current.value = nextValue;
      const nextDoc = parseDocCached(nextValue);
      setIdState((prev) => {
        if (prev.blocks === nextDoc.blocks) return prev;
        const table = { nextId: prev.nextId, prevBlocks: prev.blocks, prevIds: prev.ids };
        const ids = assignStableBlockIds(table, nextDoc.blocks);
        return { nextId: table.nextId, blocks: nextDoc.blocks, ids };
      });
      const splice = computeUtf16Splice(prevValue, nextValue);
      onChange(nextValue, splice ? { splice, reason: kind } : undefined);
    },
    [onChange, readOnly],
  );

  const applyTransaction = useCallback(
    (tx: EditorTxResult): boolean => {
      if (tx.nextFenceDraft !== undefined) {
        runtimeRef.current.fenceDraft = tx.nextFenceDraft;
        setFenceDraft(tx.nextFenceDraft);
      }
      if (tx.nextPendingSoftNl !== undefined) {
        const nextRaw =
          tx.nextPendingSoftNl === null
            ? null
            : parseDocCached(tx.nextValue ?? runtimeRef.current.value).blocks[tx.nextPendingSoftNl]?.raw ?? null;
        runtimeRef.current.pendingSoftNlIndex = tx.nextPendingSoftNl;
        runtimeRef.current.pendingSoftNlRaw = nextRaw;
        setPendingSoftNlIndex(tx.nextPendingSoftNl);
        setPendingSoftNlRaw(nextRaw);
      }
      if (tx.pendingRestoreSel !== undefined) pendingRestoreSelRef.current = tx.pendingRestoreSel;
      if (tx.nextSel !== undefined) {
        runtimeRef.current.activeSel = tx.nextSel;
        setActiveSel(tx.nextSel);
      }
      if (tx.nextCursor !== undefined) {
        runtimeRef.current.cursor = tx.nextCursor;
        setCursor(tx.nextCursor);
      }
      if (tx.bumpSyncRev) setSyncRev((r) => r + 1);
      if (tx.nextValue !== undefined && !readOnly) {
        const after: DocUndoCursor = tx.afterCursor
          ? tx.coalesceKey && !tx.afterCursor.coalesceKey
            ? { ...tx.afterCursor, coalesceKey: tx.coalesceKey }
            : tx.afterCursor
          : {
              activeIndex: null,
              selStart: 0,
              selEnd: 0,
              virtualEmptyIndex: null,
              ...(tx.coalesceKey ? { coalesceKey: tx.coalesceKey } : {}),
            };
        emitLocalChange(tx.nextValue, tx.undoKind ?? 'boundary', after, tx.beforeCursor);
      }
      return tx.handled ?? true;
    },
    [emitLocalChange, readOnly],
  );

  const flush = useCallback(
    (opts?: { fence?: boolean; softNl?: boolean; virtualBlank?: boolean; afterCursor?: DocUndoCursor }) => {
      // Clear pending trailing soft newline before sealing a virtual fence shifts `blocks.length`.
      if (opts?.softNl ?? true) {
        const res = txClearPendingSoftNl(
          runtimeRef.current.value,
          runtimeRef.current.pendingSoftNlIndex,
          runtimeRef.current.pendingSoftNlRaw,
        );
        if (res) applyTransaction(res);
      }
      let sealedVirtualAt: number | null = null;
      if (opts?.fence ?? true) {
        const draft = runtimeRef.current.fenceDraft;
        const res = txSealFenceDraft(runtimeRef.current.value, draft, readOnly);
        if (res) {
          if (draft?.isVirtual && res.nextValue !== undefined) sealedVirtualAt = draft.index;
          applyTransaction(res);
        }
      }
      if ((opts?.virtualBlank ?? true) && !readOnly) {
        const cur = runtimeRef.current.cursor;
        if (sealedVirtualAt !== null && cur.kind === 'gap' && cur.insertAt === sealedVirtualAt) {
          applyTransaction({ nextCursor: gapCursor(cur.insertAt, cur.slot, cur.join, false) });
        } else {
          const res = txPersistPendingVirtualBlank(runtimeRef.current.value, cur, opts?.afterCursor);
          if (res) applyTransaction(res);
        }
      }
    },
    [applyTransaction, readOnly],
  );

  const focusMode = useCallback(
    (
      nextMode: EditorCursorMode,
      nextSel?: ActiveSelection,
      opts?: { bumpSyncRev?: boolean; skipFlushFence?: boolean },
    ) => {
      const rt = runtimeRef.current;
      if (rt.pendingSoftNlIndex !== null && (nextMode.kind !== 'block' || rt.pendingSoftNlIndex !== nextMode.index)) {
        const res = txClearPendingSoftNl(rt.value, rt.pendingSoftNlIndex, rt.pendingSoftNlRaw);
        if (res) applyTransaction(res);
      }
      const staySameBlock =
        nextMode.kind === 'block' && rt.fenceDraft && !rt.fenceDraft.isVirtual && rt.fenceDraft.index === nextMode.index;
      let sealedVirtualAt: number | null = null;
      if (!opts?.skipFlushFence && rt.fenceDraft && !staySameBlock) {
        const draft = rt.fenceDraft;
        const res = txSealFenceDraft(rt.value, draft, readOnly);
        if (res) {
          if (draft.isVirtual && res.nextValue !== undefined) sealedVirtualAt = draft.index;
          applyTransaction(res);
        }
      }
      if (rt.cursor.kind === 'gap' && rt.cursor.persistOnExit) {
        const sameGap = nextMode.kind === 'gap' && nextMode.insertAt === rt.cursor.insertAt;
        const consumedByFence = sealedVirtualAt !== null && rt.cursor.insertAt === sealedVirtualAt;
        if (!sameGap && !consumedByFence && !readOnly) {
          const after: DocUndoCursor =
            nextMode.kind === 'block'
              ? { activeIndex: nextMode.index, selStart: nextSel?.start ?? 0, selEnd: nextSel?.end ?? 0, virtualEmptyIndex: null }
              : nextMode.kind === 'gap'
                ? { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: nextMode.insertAt }
                : { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null };
          const res = txPersistPendingVirtualBlank(rt.value, rt.cursor, after);
          if (res) applyTransaction(res);
        }
      }
      if (nextSel) {
        runtimeRef.current.activeSel = nextSel;
        setActiveSel(nextSel);
      }
      runtimeRef.current.cursor = nextMode;
      setCursor(nextMode);
      if (opts?.bumpSyncRev) setSyncRev((r) => r + 1);
    },
    [applyTransaction, readOnly],
  );

  const restoreHistoryFrame = useCallback(
    (frame: DocUndoFrame, fromFrame?: DocUndoFrame) => {
      const prevValue = runtimeRef.current.value;
      const nextValue =
        fromFrame && prevValue !== fromFrame.value
          ? mergeThreeWayText(fromFrame.value, prevValue, frame.value)
          : frame.value;
      runtimeRef.current.value = nextValue;
      const splice = computeUtf16Splice(prevValue, nextValue);
      onChange(nextValue, splice ? { splice, reason: 'undo' } : { reason: 'undo' });
      runtimeRef.current.fenceDraft = null;
      runtimeRef.current.pendingSoftNlIndex = null;
      runtimeRef.current.pendingSoftNlRaw = null;
      setFenceDraft(null);
      setPendingSoftNlIndex(null);
      setPendingSoftNlRaw(null);
      if (mode === 'source') {
        if (sourceRestoreRafRef.current !== null) {
          window.cancelAnimationFrame(sourceRestoreRafRef.current);
        }
        sourceRestoreRafRef.current = window.requestAnimationFrame(() => {
          sourceRestoreRafRef.current = null;
          const ta = sourceTextareaRef.current;
          if (!ta) return;
          ta.focus({ preventScroll: true });
          const s = Math.max(0, Math.min(frame.selStart, nextValue.length));
          const e = Math.max(s, Math.min(frame.selEnd, nextValue.length));
          ta.setSelectionRange(s, e);
        });
        return;
      }
      const nextDoc = parseDocCached(nextValue);
      setIdState((prev) => {
        if (prev.blocks === nextDoc.blocks) return prev;
        const table = { nextId: prev.nextId, prevBlocks: prev.blocks, prevIds: prev.ids };
        const ids = assignStableBlockIds(table, nextDoc.blocks);
        return { nextId: table.nextId, blocks: nextDoc.blocks, ids };
      });
      if (frame.virtualEmptyIndex !== null) {
        const nextCursor = gapCursor(frame.virtualEmptyIndex, null, '\n\n', false);
        runtimeRef.current.cursor = nextCursor;
        runtimeRef.current.activeSel = { start: 0, end: 0 };
        setCursor(nextCursor);
        setActiveSel({ start: 0, end: 0 });
      } else if (frame.activeIndex !== null && nextDoc.blocks[frame.activeIndex]) {
        const targetRaw = nextDoc.blocks[frame.activeIndex]!.raw;
        const s = Math.max(0, Math.min(frame.selStart, targetRaw.length));
        const e = Math.max(s, Math.min(frame.selEnd, targetRaw.length));
        const nextCursor = blockCursor(frame.activeIndex, targetRaw);
        runtimeRef.current.cursor = nextCursor;
        runtimeRef.current.activeSel = { start: s, end: e };
        setCursor(nextCursor);
        setActiveSel({ start: s, end: e });
      } else if (frame.activeIndex === 0 && nextDoc.blocks.length === 0) {
        const nextCursor = blockCursor(0, '');
        runtimeRef.current.cursor = nextCursor;
        runtimeRef.current.activeSel = { start: 0, end: 0 };
        setCursor(nextCursor);
        setActiveSel({ start: 0, end: 0 });
      } else {
        runtimeRef.current.cursor = IDLE_CURSOR;
        setCursor(IDLE_CURSOR);
      }
      setSyncRev((r) => r + 1);
    },
    [mode, onChange],
  );

  const undo = useCallback((): boolean => {
    if (readOnly) return false;
    const hist = undoStackRef.current;
    if (hist.cursor <= 0) return false;
    let fromIdx = hist.cursor;
    while (fromIdx >= 0 && hist.stack[fromIdx]?.remoteAnchor) {
      fromIdx -= 1;
    }
    if (fromIdx < 1) return false;
    const targetIdx = fromIdx - 1;
    const fromFrame = hist.stack[fromIdx]!;
    const targetFrame = hist.stack[targetIdx]!;
    hist.cursor = targetIdx;
    restoreHistoryFrame(targetFrame, fromFrame);
    return true;
  }, [readOnly, restoreHistoryFrame]);

  const redo = useCallback((): boolean => {
    if (readOnly) return false;
    const hist = undoStackRef.current;
    if (hist.cursor >= hist.stack.length - 1) return false;
    let targetIdx = hist.cursor + 1;
    while (targetIdx < hist.stack.length && hist.stack[targetIdx]?.remoteAnchor) {
      targetIdx += 1;
    }
    if (targetIdx >= hist.stack.length) return false;
    const fromIdx = targetIdx - 1;
    const fromFrame = hist.stack[fromIdx]!;
    const targetFrame = hist.stack[targetIdx]!;
    hist.cursor = targetIdx;
    restoreHistoryFrame(targetFrame, fromFrame);
    return true;
  }, [readOnly, restoreHistoryFrame]);

  const setSelection = useCallback((sel: ActiveSelection) => {
    runtimeRef.current.activeSel = sel;
    setActiveSel(sel);
  }, []);
  const bumpSyncRev = useCallback(() => setSyncRev((r) => r + 1), []);
  const getLatestValue = useCallback(() => runtimeRef.current.value, []);
  const getSnapshot = useCallback(() => runtimeRef.current, []);
  const scheduleRestoreSelection = useCallback((spec: RestoreSelSpec | null) => {
    pendingRestoreSelRef.current = spec;
  }, []);
  const consumePendingRestore = useCallback((currentValue: string): RestoreSelSpec | null => {
    const pending = pendingRestoreSelRef.current;
    if (!pending) return null;
    if (pending.expectedValue !== undefined && currentValue !== pending.expectedValue) return null;
    pendingRestoreSelRef.current = null;
    return pending;
  }, []);

  return useMemo(
    () => ({
      value, doc, stableBlockIds, blockOffsets, cursor: effectiveCursor, activeIndex, activeSel,
      pendingSoftNlIndex: effectivePendingSoftNl, fenceDraft: effectiveFenceDraft, syncRev, readOnly, mode, sourceTextareaRef,
      getLatestValue, getSnapshot, emitLocalChange, applyTransaction, focusMode, setSelection,
      bumpSyncRev, flush, undo, redo, scheduleRestoreSelection, consumePendingRestore,
    }),
    [
      value, doc, stableBlockIds, blockOffsets, effectiveCursor, activeIndex, activeSel,
      effectivePendingSoftNl, effectiveFenceDraft, syncRev, readOnly, mode,
      getLatestValue, getSnapshot, emitLocalChange, applyTransaction, focusMode, setSelection,
      bumpSyncRev, flush, undo, redo, scheduleRestoreSelection, consumePendingRestore,
    ],
  );
}
