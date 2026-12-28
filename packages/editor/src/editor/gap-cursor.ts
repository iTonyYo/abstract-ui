/**
 * GapCursor hit-testing helpers:
 * - Resolves top gap above block 0 (even when block 0 is a code/math/table/image/hr/whiteboard block).
 * - Expands inter-block margin gaps so adjacent blocks always have a reliable clickable insertion slot.
 * - Resolves bottom canvas clicks beneath the last block (preserving the last empty line caret!).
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

const INTER_BLOCK_GAP_MARGIN_PX = 8;

/**
 * Determine whether `(clientX, clientY)` hits:
 * - the empty zone above block 0 (`insertAt: 0`),
 * - an inter-block gap between two blocks (`insertAt: i + 1`),
 * - the flanks/bottom outside a code or math card (`insertAt: i + 1`),
 * - the bottom canvas below the last block (`bottom`), or
 * - a concrete block row.
 */
export function resolveGapOrBlockAtClientPoint(
  root: HTMLElement,
  blocks: ReadonlyArray<GapBlockLike>,
  clientX: number,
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

  // 1. Click strictly above block 0 (top padding / blank zone above first block, incl. code/table/image/hr/whiteboard).
  if (clientY < first.rect.top - 2) {
    const firstAttr =
      first.el.getAttribute('data-block-index') ??
      first.el.getAttribute('data-active-block-index');
    const firstIdx = firstAttr !== null ? Number(firstAttr) : 0;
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
    return { kind: 'gap', insertAt: Number.isInteger(firstIdx) && firstIdx >= 0 ? firstIdx : 0, slot: null, side: 'before' };
  }

  // 2. Click strictly below the last rendered/virtual row -> always target bottom canvas (last empty line!).
  if (clientY > last.rect.bottom + 2) {
    return { kind: 'bottom' };
  }

  // 3. Click strictly inside a gap between two adjacent rows.
  for (let i = 0; i < rows.length - 1; i += 1) {
    const cur = rows[i]!;
    const next = rows[i + 1]!;
    const gapHeight = next.rect.top - cur.rect.bottom;
    if (gapHeight >= 2 && clientY > cur.rect.bottom && clientY < next.rect.top) {
      // Prefer focusing an adjacent blank line or virtual empty slot directly.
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
      const curAttr =
        cur.el.getAttribute('data-block-index') ?? cur.el.getAttribute('data-active-block-index');
      const curIdx = curAttr !== null ? Number(curAttr) : -1;
      const nextAttr =
        next.el.getAttribute('data-block-index') ?? next.el.getAttribute('data-active-block-index');
      const nextIdx = nextAttr !== null ? Number(nextAttr) : -1;
      if (Number.isInteger(curIdx) && curIdx >= 0 && curIdx < blocks.length) {
        return {
          kind: 'gap',
          insertAt: Number.isInteger(nextIdx) && nextIdx > curIdx ? nextIdx : curIdx + 1,
          slot: null,
          side: 'after',
        };
      }
    }
  }

  // 4. Nearest row hit check (incl. flanks of code/math/widget blocks).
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

  // Expanded vertical gap hit zone around top/bottom edges of closed widget/code/math blocks.
  const isClosedBlock =
    blk.kind === 'code' ||
    blk.kind === 'math' ||
    blk.kind === 'table' ||
    blk.kind === 'image' ||
    blk.kind === 'hr';
  if (isClosedBlock) {
    if (idx === 0 && clientY <= best.rect.top + Math.min(INTER_BLOCK_GAP_MARGIN_PX, best.rect.height * 0.25) && clientX < best.rect.left - 4) {
      return { kind: 'gap', insertAt: 0, slot: null, side: 'before' };
    }
    if ((blk.kind === 'code' || blk.kind === 'math') && best.rect.width > 0) {
      if (
        idx === blocks.length - 1 &&
        (clientY > best.rect.bottom + 2 ||
          clientX > best.rect.right + 4 ||
          (clientX < best.rect.left - 4 && !(idx === 0 && clientY < best.rect.top + best.rect.height * 0.5)))
      ) {
        return { kind: 'bottom' };
      }
      if (clientX > best.rect.right + 4 || clientY > best.rect.bottom + 2) {
        return { kind: 'gap', insertAt: idx + 1, slot: null, side: 'after' };
      }
      if (clientX < best.rect.left - 4 && idx === 0 && clientY < best.rect.top + best.rect.height * 0.5) {
        return { kind: 'gap', insertAt: 0, slot: null, side: 'before' };
      }
      if (clientX < best.rect.left - 4) {
        return { kind: 'gap', insertAt: idx + 1, slot: null, side: 'after' };
      }
    }
  }

  return { kind: 'block', index: idx, row: best.el };
}
