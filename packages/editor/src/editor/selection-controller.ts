/**
 * Directed real-time selection model & DOM <-> Raw boundary mapper.
 * - Replaces undirected `{ start, end }` with `DirectedSelection` (`anchor`, `focus`, `affinity`).
 * - Fixes the `\n` leaf `offset = 1` ambiguity so line-start positions always land on the
 *   current line's first editable text/ZWSP node at `offset = 0`.
 * - Respects macOS Cocoa Ctrl+ movement keys (`Ctrl+A/E/N/P/F/B/D/H/K`).
 * - Strictly guards vertical cross-block arrow jumps so `Shift+↑/↓` selection never jumps out.
 */

export type DirectedSelection =
  | {
      kind: 'text';
      blockId: string;
      anchor: number;
      focus: number;
      affinity?: 'upstream' | 'downstream';
    }
  | {
      kind: 'gap';
      blockId: string;
      side: 'before' | 'after';
      insertAt: number;
      slot?: number | null;
    };

export function normalizeTextSelection(anchor: number, focus: number): {
  start: number;
  end: number;
  isBackward: boolean;
} {
  return anchor <= focus
    ? { start: anchor, end: focus, isBackward: false }
    : { start: focus, end: anchor, isBackward: true };
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return true;
  const plat = (navigator.platform || navigator.userAgent || '').toLowerCase();
  return plat.includes('mac') || plat.includes('iphone') || plat.includes('ipad');
}

const MAC_COCOA_CONTROL_KEYS = new Set(['a', 'e', 'n', 'p', 'f', 'b', 'd', 'h', 'k']);

/**
 * On macOS, `Ctrl+A/E/N/P/F/B/D/H/K` (without Cmd/Alt) are native Cocoa caret movements,
 * not app shortcuts (`Cmd+A` is Select All; `Ctrl+A` moves to line start).
 */
export function isMacCocoaControlMovement(ev: KeyboardEvent | React.KeyboardEvent): boolean {
  if (!isMacPlatform()) return false;
  if (!ev.ctrlKey || ev.metaKey || ev.altKey) return false;
  return MAC_COCOA_CONTROL_KEYS.has(ev.key.toLowerCase());
}

/**
 * Detect whether a keydown should be treated as a platform primary modifier command
 * (avoiding treating macOS `Ctrl+A` as `Cmd+A`).
 */
export function hasPrimaryCommandModifier(ev: KeyboardEvent | React.KeyboardEvent): boolean {
  if (isMacPlatform()) {
    return ev.metaKey && !ev.ctrlKey;
  }
  return ev.ctrlKey || ev.metaKey;
}

function isNewlineLeafElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  const textNode = el.firstChild;
  return (
    el.childNodes.length === 1 &&
    Boolean(textNode) &&
    textNode!.nodeType === Node.TEXT_NODE &&
    textNode!.textContent === '\n'
  );
}

/**
 * Read a DOM endpoint back to an exact UTF-16 raw offset inside `root`.
 * Handles line-start positions cleanly when the browser places a caret right after a `\n` leaf.
 */
export function readDomTextOffset(root: HTMLElement, targetNode: Node, targetOffset: number): number {
  const resolveLeafSpan = (el: HTMLElement | null): { start: number; end: number } | null => {
    const startAttr = el?.getAttribute('data-rs');
    const endAttr = el?.getAttribute('data-re');
    if (startAttr !== null && startAttr !== undefined && endAttr !== null && endAttr !== undefined) {
      return { start: Number(startAttr), end: Number(endAttr) };
    }
    return null;
  };

  if (targetNode.nodeType === Node.TEXT_NODE) {
    const span = resolveLeafSpan(targetNode.parentElement);
    if (span) {
      if (span.start === span.end) return span.start;
      const textLen = targetNode.textContent?.length ?? 0;
      const clamped = Math.max(0, Math.min(targetOffset, textLen));
      return Math.min(span.end, span.start + clamped);
    }
  }

  // Element-node boundary (e.g., triple-click, Cmd+A, or dragging across spans)
  const pt = document.createRange();
  try {
    pt.setStart(targetNode, targetOffset);
    pt.collapse(true);
  } catch {
    return 0;
  }

  const leaves = root.querySelectorAll<HTMLElement>('[data-rs][data-re]');
  let lastRaw = 0;
  for (const el of leaves) {
    const textNode = el.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
    const span = resolveLeafSpan(el);
    if (!span) continue;
    const cmpStart = pt.comparePoint(textNode, 0);
    if (cmpStart === 1) {
      return lastRaw;
    }
    const len = textNode.textContent?.length ?? 0;
    const cmpEnd = pt.comparePoint(textNode, len);
    if (cmpEnd === -1) {
      lastRaw = Math.max(lastRaw, span.end);
      continue;
    }
    return cmpStart === 0 ? span.start : span.end;
  }
  return lastRaw;
}

/**
 * Map a raw UTF-16 offset to a concrete DOM text node & offset inside `root`.
 * CRITICAL newline-boundary invariant:
 * When `rawOffset` sits at the start of a line (equal to the previous `\n` leaf's `data-re`),
 * NEVER stop at the `\n` text node's `offset = 1`; prefer the next editable text/ZWSP leaf at `offset = 0`!
 */
export function findDomPosition(
  root: HTMLElement,
  rawOffset: number,
  opts?: { preferUpstreamNewline?: boolean },
): { node: Node; offset: number } | null {
  const leaves = Array.from(root.querySelectorAll<HTMLElement>('[data-rs][data-re]'));
  let best: { node: Node; offset: number; dist: number; isNlEnd: boolean } | null = null;
  let newlineEndFallback: { node: Node; offset: number } | null = null;

  for (const el of leaves) {
    if (el.getAttribute('contenteditable') === 'false') continue;
    const rsAttr = el.getAttribute('data-rs');
    const reAttr = el.getAttribute('data-re');
    if (rsAttr === null || reAttr === null) continue;
    const start = Number(rsAttr);
    const end = Number(reAttr);
    const textNode = el.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
    const textLen = textNode.textContent?.length ?? 0;
    const isNlLeaf = isNewlineLeafElement(el);

    if (rawOffset >= start && rawOffset <= end) {
      const off = start === end ? 0 : Math.min(textLen, rawOffset - start);
      // Skip landing at offset 1 of a `\n` leaf so the browser renders the caret on the NEW line, not glued to prev line end.
      if (!opts?.preferUpstreamNewline && isNlLeaf && off === 1 && rawOffset === end) {
        newlineEndFallback = { node: textNode, offset: 1 };
        continue;
      }
      // If landing at the exact end of a non-ZWSP span immediately before a ZWSP or next-line text node,
      // prefer the non-newline editable node.
      return { node: textNode, offset: off };
    }
    const dist = Math.min(Math.abs(rawOffset - start), Math.abs(rawOffset - end));
    const isNlEnd = isNlLeaf && rawOffset >= end;
    if (!best || dist < best.dist || (dist === best.dist && best.isNlEnd && !isNlEnd)) {
      const off = rawOffset < start ? 0 : textLen;
      best = { node: textNode, offset: off, dist, isNlEnd };
    }
  }
  return best ? { node: best.node, offset: best.offset } : newlineEndFallback;
}

/** Synchronously read directed `{ anchor, focus, start, end }` from the live DOM if selection is inside `el`. */
export function readDirectedSelectionFromDom(
  el: HTMLElement | null,
): { anchor: number; focus: number; start: number; end: number; isCollapsed: boolean } | null {
  if (!el || typeof window === 'undefined') return null;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) {
    return null;
  }
  const anchor =
    selection.anchorNode && el.contains(selection.anchorNode)
      ? readDomTextOffset(el, selection.anchorNode, selection.anchorOffset)
      : readDomTextOffset(el, range.startContainer, range.startOffset);
  const focus =
    selection.focusNode && el.contains(selection.focusNode)
      ? readDomTextOffset(el, selection.focusNode, selection.focusOffset)
      : readDomTextOffset(el, range.endContainer, range.endOffset);
  const { start, end } = normalizeTextSelection(anchor, focus);
  return { anchor, focus, start, end, isCollapsed: anchor === focus };
}

/** Measure whether the current DOM caret lies on the first or last visual line inside `el`. */
export function isCaretOnVisualLineEdge(
  el: HTMLElement | null,
  edge: 'first' | 'last',
): { measured: boolean; onEdge: boolean; caretX?: number } {
  if (!el || typeof window === 'undefined') return { measured: false, onEdge: false };
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return { measured: false, onEdge: false };
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) {
    return { measured: false, onEdge: false };
  }
  const caretRects = Array.from(range.getClientRects()).filter((r) => r.height > 0);
  const fallbackRect = range.getBoundingClientRect();
  const caretRect =
    caretRects.length > 0
      ? caretRects[0]!
      : fallbackRect && fallbackRect.height > 0
        ? fallbackRect
        : null;
  if (!caretRect) {
    return { measured: false, onEdge: false };
  }
  let minTop = Infinity;
  let maxBottom = -Infinity;
  const leaves = el.querySelectorAll<HTMLElement>('[data-rs][data-re]');
  for (const leaf of leaves) {
    if (leaf.hasAttribute('data-md-decor')) continue;
    const rects = leaf.getClientRects();
    for (let i = 0; i < rects.length; i += 1) {
      const r = rects[i]!;
      if (r.height <= 0) continue;
      if (r.top < minTop) minTop = r.top;
      if (r.bottom > maxBottom) maxBottom = r.bottom;
    }
  }
  if (!Number.isFinite(minTop) || !Number.isFinite(maxBottom)) {
    return { measured: false, onEdge: false };
  }
  const threshold = Math.max(4, caretRect.height * 0.45);
  const onEdge =
    edge === 'first'
      ? caretRect.top <= minTop + threshold
      : caretRect.bottom >= maxBottom - threshold;
  return { measured: true, onEdge, caretX: caretRect.left };
}

/** Strict guard: cross-block vertical arrow jumps only fire on unmodified collapsed carets. */
export function isPlainCollapsedVerticalArrow(
  ev: KeyboardEvent | React.KeyboardEvent,
  anchor: number,
  focus: number,
): boolean {
  return (
    !ev.shiftKey &&
    !ev.metaKey &&
    !ev.ctrlKey &&
    !ev.altKey &&
    anchor === focus
  );
}

/**
 * Restore the DOM caret/selection directly onto a mounted editable block element
 * (used when clicking bottom blank space below an already-mounted virtual empty row).
 */
export function restoreDomSelectionInElement(
  el: HTMLElement,
  anchorOffset: number,
  focusOffset: number,
  opts?: { preferUpstreamNewline?: boolean },
): boolean {
  if (typeof window === 'undefined') return false;
  if (document.activeElement !== el) {
    el.focus({ preventScroll: true });
  }
  const selection = window.getSelection();
  if (!selection) return false;
  const startPos = findDomPosition(el, anchorOffset, opts);
  const endPos = findDomPosition(el, focusOffset, opts);
  if (!startPos || !endPos) return false;
  try {
    if (typeof selection.setBaseAndExtent === 'function') {
      selection.setBaseAndExtent(startPos.node, startPos.offset, endPos.node, endPos.offset);
    } else {
      const range = document.createRange();
      range.setStart(startPos.node, startPos.offset);
      range.setEnd(endPos.node, endPos.offset);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return true;
  } catch {
    return false;
  }
}
