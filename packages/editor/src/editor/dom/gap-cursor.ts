/**
 * GapCursor hit-testing helpers (0 React):
 * - Focuses ALREADY-EXISTING blank lines (`.qe-blank-line`) or active virtual gaps (`[data-md-virtual-empty]`).
 * - Pure CSS margin gaps / canvas clicks NEVER invent new rows (only Enter / keyboard commands create new lines).
 * - Resolves bottom canvas clicks beneath the last block (preserving an existing trailing empty line caret,
 *   otherwise targeting the end of the last existing block).
 */

export type GapHitTarget =
  | { kind: 'gap'; insertAt: number; slot: number | null; side: 'before' | 'after' }
  | { kind: 'bottom' }
  | { kind: 'block'; index: number; row: HTMLElement };

export interface GapBlockLike {
  kind: string;
  raw: string;
  before: string;
}

export function resolveGapOrBlockAtClientPoint(
  root: HTMLElement,
  blocks: ReadonlyArray<GapBlockLike>,
  _clientX: number,
  clientY: number,
): GapHitTarget | null {
  if (blocks.length === 0) return { kind: 'bottom' };

  const rows = Array.from(
    root.querySelectorAll<HTMLElement>(
      '[data-block-index], [data-active-block-index], [data-md-blank-line], [data-md-virtual-empty]',
    ),
  )
    .map((el) => ({ el, rect: el.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0 || rect.height > 0)
    .sort((a, b) => a.rect.top - b.rect.top);

  if (rows.length === 0) return { kind: 'bottom' };

  const first = rows[0]!;
  const last = rows[rows.length - 1]!;

  if (clientY < first.rect.top - 2) {
    if (first.el.hasAttribute('data-md-blank-line') || first.el.hasAttribute('data-md-virtual-empty')) {
      const insertAt = Number(first.el.getAttribute('data-blank-insert-at') ?? 0);
      const slotRaw = first.el.getAttribute('data-blank-slot');
      return {
        kind: 'gap',
        insertAt: Number.isInteger(insertAt) ? insertAt : 0,
        slot: slotRaw !== null ? Number(slotRaw) : 0,
        side: 'before',
      };
    }
    const firstAttr =
      first.el.getAttribute('data-block-index') ?? first.el.getAttribute('data-active-block-index');
    const firstIdx = firstAttr !== null ? Number(firstAttr) : 0;
    return {
      kind: 'block',
      index: Number.isInteger(firstIdx) && firstIdx >= 0 ? firstIdx : 0,
      row: first.el,
    };
  }

  if (clientY > last.rect.bottom + 2) {
    return { kind: 'bottom' };
  }

  for (let i = 0; i < rows.length - 1; i += 1) {
    const cur = rows[i]!;
    const next = rows[i + 1]!;
    const gapHeight = next.rect.top - cur.rect.bottom;
    if (gapHeight >= 2 && clientY > cur.rect.bottom && clientY < next.rect.top) {
      if (next.el.hasAttribute('data-md-blank-line') || next.el.hasAttribute('data-md-virtual-empty')) {
        const slotRaw = next.el.getAttribute('data-blank-slot');
        return {
          kind: 'gap',
          insertAt: Number(next.el.getAttribute('data-blank-insert-at') ?? 0),
          slot: slotRaw !== null ? Number(slotRaw) : null,
          side: 'before',
        };
      }
      if (cur.el.hasAttribute('data-md-blank-line') || cur.el.hasAttribute('data-md-virtual-empty')) {
        const slotRaw = cur.el.getAttribute('data-blank-slot');
        return {
          kind: 'gap',
          insertAt: Number(cur.el.getAttribute('data-blank-insert-at') ?? 0),
          slot: slotRaw !== null ? Number(slotRaw) : null,
          side: 'after',
        };
      }
      // Pure CSS margin gap between existing blocks: snap to closer existing block (never invent a new row).
      const closer = clientY - cur.rect.bottom <= next.rect.top - clientY ? cur : next;
      const idxAttr =
        closer.el.getAttribute('data-block-index') ?? closer.el.getAttribute('data-active-block-index');
      const idx = idxAttr !== null ? Number(idxAttr) : -1;
      if (Number.isInteger(idx) && idx >= 0 && idx < blocks.length) {
        return { kind: 'block', index: idx, row: closer.el };
      }
    }
  }

  let best = rows[0]!;
  let bestDist = Infinity;
  for (const row of rows) {
    const dist =
      clientY >= row.rect.top && clientY <= row.rect.bottom
        ? 0
        : Math.min(Math.abs(clientY - row.rect.top), Math.abs(clientY - row.rect.bottom));
    if (dist < bestDist) {
      bestDist = dist;
      best = row;
    }
  }

  if (best.el.hasAttribute('data-md-virtual-empty')) {
    return { kind: 'block', index: -1, row: best.el };
  }
  if (best.el.hasAttribute('data-md-blank-line')) {
    const insertAt = Number(best.el.getAttribute('data-blank-insert-at'));
    const slot = Number(best.el.getAttribute('data-blank-slot'));
    if (Number.isInteger(insertAt) && Number.isInteger(slot)) {
      return { kind: 'gap', insertAt, slot, side: 'after' };
    }
  }

  const idxAttr =
    best.el.getAttribute('data-block-index') ?? best.el.getAttribute('data-active-block-index');
  const idx = idxAttr !== null ? Number(idxAttr) : -1;
  const blk = Number.isInteger(idx) ? blocks[idx] : undefined;
  if (!blk) return { kind: 'bottom' };

  return { kind: 'block', index: idx, row: best.el };
}
