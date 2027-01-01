/**
 * CSS Custom Highlight API registration & jump-to-annotation 3-pulse flash hook.
 */

import { useEffect, useRef, useState } from 'react';
import type { AnnotationDraft, EditorAnnotation } from '../../types.ts';
import type { EditorSession } from '../model/session-store.ts';
import { IDLE_CURSOR } from '../model/cursor-types.ts';
import { locateAnnotationTargets } from '../dom/annotation-locator.ts';
import { setCustomHighlightRanges } from '../dom/dom-coordinates.ts';

export interface UseAnnotationHighlightsOptions {
  editorRef: React.RefObject<HTMLDivElement | null>;
  session: EditorSession;
  annotations?: ReadonlyArray<EditorAnnotation>;
  activeTagDraft?: AnnotationDraft | null;
  focusedAnnotation?: { annotation: EditorAnnotation; nonce: number } | null;
}

export function useAnnotationHighlights({
  editorRef,
  session,
  annotations,
  activeTagDraft,
  focusedAnnotation,
}: UseAnnotationHighlightsOptions): Set<number> {
  const { doc, blockOffsets, mode, getLatestValue, focusMode } = session;
  const [flashBlockIndices, setFlashBlockIndices] = useState<Set<number>>(() => new Set());
  const lastFlashNonceRef = useRef<number | null>(null);
  const hasAnnotatedHighlightRef = useRef(false);
  const hasPendingHighlightRef = useRef(false);

  useEffect(() => {
    if (mode !== 'live') return;
    const root = editorRef.current;
    if (!root || !annotations || annotations.length === 0) {
      if (!hasAnnotatedHighlightRef.current) return;
      hasAnnotatedHighlightRef.current = false;
      return setCustomHighlightRanges('qe-annotated', []);
    }
    const { ranges } = locateAnnotationTargets(root, getLatestValue(), doc.blocks, blockOffsets, annotations);
    hasAnnotatedHighlightRef.current = ranges.length > 0;
    return setCustomHighlightRanges('qe-annotated', ranges);
  }, [annotations, blockOffsets, doc.blocks, editorRef, getLatestValue, mode]);

  useEffect(() => {
    const root = editorRef.current;
    if (!root || !activeTagDraft || mode !== 'live') {
      if (!hasPendingHighlightRef.current) return;
      hasPendingHighlightRef.current = false;
      return setCustomHighlightRanges('qe-pending-selection', []);
    }
    const { ranges } = locateAnnotationTargets(root, getLatestValue(), doc.blocks, blockOffsets, [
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
    hasPendingHighlightRef.current = ranges.length > 0;
    return setCustomHighlightRanges('qe-pending-selection', ranges);
  }, [activeTagDraft, blockOffsets, doc.blocks, editorRef, getLatestValue, mode]);

  useEffect(() => {
    if (!focusedAnnotation || mode !== 'live') return;
    if (lastFlashNonceRef.current === focusedAnnotation.nonce) return;
    focusMode(IDLE_CURSOR);
    let clearTimer: number | null = null;
    let clearFlashHighlight: (() => void) | null = null;
    const raf = window.requestAnimationFrame(() => {
      const root = editorRef.current;
      if (!root) return;
      lastFlashNonceRef.current = focusedAnnotation.nonce;
      const { ranges, blockIndices } = locateAnnotationTargets(
        root,
        getLatestValue(),
        doc.blocks,
        blockOffsets,
        [focusedAnnotation.annotation],
      );
      const firstIdx = blockIndices[0];
      if (firstIdx !== undefined) {
        const targetRow = root.querySelector<HTMLElement>(`[data-block-index="${firstIdx}"]`);
        if (targetRow && typeof targetRow.scrollIntoView === 'function') {
          targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        setFlashBlockIndices(new Set(blockIndices));
      }
      clearFlashHighlight = setCustomHighlightRanges('qe-annotated-flash', ranges);
      clearTimer = window.setTimeout(() => {
        setFlashBlockIndices(new Set());
        clearFlashHighlight?.();
        clearFlashHighlight = null;
      }, 2150);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      if (clearFlashHighlight) {
        clearFlashHighlight();
        clearFlashHighlight = null;
      }
      setFlashBlockIndices((prev) => (prev.size === 0 ? prev : new Set()));
    };
  }, [blockOffsets, doc.blocks, editorRef, focusMode, focusedAnnotation, getLatestValue, mode]);

  return flashBlockIndices;
}
