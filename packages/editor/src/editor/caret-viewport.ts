/**
 * CaretViewportCoordinator:
 * Keeps the active caret (including empty-line ZWSP nodes) visibly inside the scroll container
 * (`.ed-editor-scroll` or nearest scrollable ancestor), accounting for sticky headers and the
 * floating `EditorFormatBar`, and keeps `scrollLeft` synced inside horizontally scrollable code blocks.
 */

export interface CaretScrollOptions {
  /** Comfortable top/bottom viewport padding in px (defaults to 56px). */
  margin?: number;
}

const DEFAULT_CARET_MARGIN = 56;

function findVerticalScrollContainer(el: HTMLElement): HTMLElement | null {
  const direct = el.closest<HTMLElement>('.ed-editor-scroll');
  if (direct) return direct;
  let cur: HTMLElement | null = el.parentElement;
  while (cur) {
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(cur);
      const oy = style.overflowY;
      if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.scrollHeight > cur.clientHeight) {
        return cur;
      }
    }
    cur = cur.parentElement;
  }
  return null;
}

function measureCaretClientRect(activeEl: HTMLElement): DOMRect | null {
  if (typeof window === 'undefined') return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!activeEl.contains(range.startContainer) && !activeEl.contains(range.endContainer)) {
    return null;
  }

  const clientRects =
    typeof range.getClientRects === 'function'
      ? Array.from(range.getClientRects()).filter((r) => r.height > 0)
      : [];
  if (clientRects.length > 0) {
    return clientRects[clientRects.length - 1]!;
  }

  const bbox = range.getBoundingClientRect();
  if (bbox && bbox.height > 0) return bbox;

  // Fallback for empty / ZWSP lines where Range.getClientRects() may collapse in some browsers.
  const containerEl =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;
  const leaf = containerEl?.closest?.<HTMLElement>('[data-rs][data-re]');
  const leafRect = leaf?.getBoundingClientRect();
  if (leafRect && leafRect.height > 0) return leafRect;

  const hostRect = activeEl.getBoundingClientRect();
  return hostRect && hostRect.height > 0 ? hostRect : null;
}

function measureTopOverlayBottom(scrollRect: DOMRect): number {
  if (typeof document === 'undefined') return scrollRect.top;
  let topBound = scrollRect.top;
  const headers = document.querySelectorAll<HTMLElement>('.ed-topbar, header[data-sticky], [data-editor-topbar]');
  for (const h of headers) {
    const r = h.getBoundingClientRect();
    if (r.height > 0 && r.bottom > topBound && r.top <= scrollRect.top + 8 && r.bottom < scrollRect.bottom - 120) {
      topBound = Math.max(topBound, r.bottom);
    }
  }
  return topBound;
}

function measureBottomOverlayTop(scrollRect: DOMRect): number {
  if (typeof document === 'undefined') return scrollRect.bottom;
  let bottomBound = scrollRect.bottom;
  const fmtBar = document.querySelector<HTMLElement>('[data-qe-format-bar]');
  if (fmtBar) {
    const r = fmtBar.getBoundingClientRect();
    if (
      r.height > 0 &&
      r.right > scrollRect.left &&
      r.left < scrollRect.right &&
      r.top < bottomBound &&
      r.top > scrollRect.top + 120
    ) {
      bottomBound = Math.min(bottomBound, r.top);
    }
  }
  return bottomBound;
}

/** Ensure the active caret is visible both vertically (scroll container) and horizontally (code block). */
export function ensureCaretVisibleInViewport(
  activeEl: HTMLElement | null,
  opts?: CaretScrollOptions,
): boolean {
  if (!activeEl || typeof window === 'undefined') return false;
  const caretRect = measureCaretClientRect(activeEl);
  if (!caretRect) return false;

  let scrolled = false;

  // 1. Horizontal scroll inside `white-space: pre; overflow-x: auto` code/math blocks.
  const horizContainer =
    activeEl.matches('[data-block-cls="code"], [data-block-cls="math"]') &&
    activeEl.scrollWidth > activeEl.clientWidth + 1
      ? activeEl
      : activeEl.closest<HTMLElement>('.qe-code-wrap');
  if (horizContainer && horizContainer.scrollWidth > horizContainer.clientWidth + 1) {
    const hr = horizContainer.getBoundingClientRect();
    const hPad = 24;
    if (caretRect.right > hr.right - hPad) {
      horizContainer.scrollLeft += caretRect.right - (hr.right - hPad);
      scrolled = true;
    } else if (caretRect.left < hr.left + hPad) {
      horizContainer.scrollLeft = Math.max(
        0,
        horizContainer.scrollLeft - (hr.left + hPad - caretRect.left),
      );
      scrolled = true;
    }
  }

  // 2. Vertical scroll inside `.ed-editor-scroll` (or nearest scrollable ancestor).
  const scrollContainer = findVerticalScrollContainer(activeEl);
  if (!scrollContainer || scrollContainer.clientHeight <= 0) {
    return scrolled;
  }
  const scrollRect = scrollContainer.getBoundingClientRect();
  if (scrollRect.height <= 0) return scrolled;

  const visibleTop = measureTopOverlayBottom(scrollRect);
  const visibleBottom = measureBottomOverlayTop(scrollRect);
  const usableHeight = Math.max(0, visibleBottom - visibleTop);
  const rawMargin = opts?.margin ?? DEFAULT_CARET_MARGIN;
  const margin = Math.max(12, Math.min(rawMargin, Math.floor(usableHeight * 0.25)));

  const safeTop = visibleTop + margin;
  const safeBottom = visibleBottom - margin;

  if (caretRect.bottom > safeBottom) {
    const delta = caretRect.bottom - safeBottom;
    const maxScroll = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
    const nextTop = Math.min(maxScroll, scrollContainer.scrollTop + delta);
    if (nextTop > scrollContainer.scrollTop) {
      scrollContainer.scrollTop = nextTop;
      scrolled = true;
    }
  } else if (caretRect.top < safeTop) {
    const delta = safeTop - caretRect.top;
    const nextTop = Math.max(0, scrollContainer.scrollTop - delta);
    if (nextTop < scrollContainer.scrollTop) {
      scrollContainer.scrollTop = nextTop;
      scrolled = true;
    }
  }

  return scrolled;
}
