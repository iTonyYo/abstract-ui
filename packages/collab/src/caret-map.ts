/**
 * Pure caret/selection relocation helpers when remote CRDT edits land while editing.
 * Operates in UTF-16 offsets (matching DOM/textarea/contenteditable) and keeps the caret
 * anchored to the exact surrounding character without jumping to block start/end.
 */

export interface SelectionRange {
  start: number;
  end: number;
}

/**
 * Compute minimal UTF-16 diff splice between `prev` and `next` and shift `[sel.start, sel.end]`
 * proportionally:
 * - Edits strictly after the selection leave it unchanged.
 * - Edits strictly before shift both start and end by `insertedLen - deletedLen`.
 * - Edits overlapping the caret clamp cleanly to the end of the replacement if collapsed,
 *   or expand/shrink conservatively if spanning a range.
 */
export function remapSelectionAcrossTextChange(
  prev: string,
  next: string,
  selection: SelectionRange,
): SelectionRange {
  if (prev === next) return selection;
  let prefix = 0;
  const minLen = Math.min(prev.length, next.length);
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prev.charCodeAt(prev.length - 1 - suffix) ===
      next.charCodeAt(next.length - 1 - suffix)
  ) {
    suffix += 1;
  }
  const delStart = prefix;
  const delEnd = prev.length - suffix;
  const insertedLen = next.length - suffix - prefix;
  const delta = insertedLen - (delEnd - delStart);

  const mapPoint = (pos: number, isEnd: boolean): number => {
    const clamped = Math.max(0, Math.min(pos, prev.length));
    if (clamped < delStart || (clamped === delStart && !isEnd)) {
      return clamped;
    }
    if (clamped >= delEnd) {
      return Math.max(0, Math.min(clamped + delta, next.length));
    }
    // Inside replaced region: anchor to start for selection start, end of inserted span for end.
    return isEnd ? Math.min(prefix + insertedLen, next.length) : prefix;
  };

  const nextStart = mapPoint(selection.start, false);
  const nextEnd =
    selection.start === selection.end
      ? nextStart
      : Math.max(nextStart, mapPoint(selection.end, true));
  return { start: nextStart, end: nextEnd };
}

/**
 * Re-align an active block index when a remote edit inserted or removed blocks earlier in the doc.
 * Matches by exact raw string first, then by longest prefix match around `prevIndex`.
 */
export function remapActiveBlockIndex(
  prevBlocks: ReadonlyArray<{ raw: string }>,
  nextBlocks: ReadonlyArray<{ raw: string }>,
  prevIndex: number | null,
): number | null {
  if (prevIndex === null || prevIndex < 0 || nextBlocks.length === 0) {
    return null;
  }
  const prevRaw = prevBlocks[prevIndex]?.raw;
  if (prevRaw === undefined) {
    return Math.min(prevIndex, nextBlocks.length - 1);
  }
  if (nextBlocks[prevIndex]?.raw === prevRaw) {
    return prevIndex;
  }
  // Search nearest exact match around prevIndex.
  for (let delta = 1; delta < nextBlocks.length; delta += 1) {
    const back = prevIndex - delta;
    if (back >= 0 && nextBlocks[back]?.raw === prevRaw) return back;
    const fwd = prevIndex + delta;
    if (fwd < nextBlocks.length && nextBlocks[fwd]?.raw === prevRaw) return fwd;
  }
  return Math.min(prevIndex, nextBlocks.length - 1);
}
