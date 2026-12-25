/**
 * Self-built RGA text CRDT reference implementation (Batch 7 Phase 1 / ADR 0006 §1).
 *
 * Model:
 * - The document is an ordered list of runs; each run holds contiguous code points with
 *   sequential IDs `(actor, startClock .. startClock + len - 1)`.
 * - An inserted run's `origin` is the ID of the code point immediately to its left at
 *   insertion time (or null at document start). Integration follows classic RGA:
 *   place the run right after origin and skip existing runs whose first ID is greater
 *   than the new run's first ID (total order by actor, then clock).
 * - Deletions are tombstones over ID ranges. Deletes/inserts whose causal predecessor has
 *   not arrived yet are buffered (pending deletes / pending inserts) and resolved when it does.
 * - Canonicalization merges adjacent compatible runs so state bytes depend only on the
 *   logical state, never on integration history.
 *
 * All text is indexed by Unicode scalar values (code points), matching Rust `char`.
 */

import {
  cpLength,
  type CollabId,
  type DeleteRange,
  type DeltaPayload,
  type StatePayload,
  type WireRun,
  decodeDeltaEnvelope,
  decodeStateLikeEnvelope,
  encodeCheckpointEnvelope,
  encodeDeltaEnvelope,
  encodeStateEnvelope,
} from "./codec.ts";
import { badInput, limitError } from "./errors.ts";
import { MAX_PENDING, MAX_RUNS, MAX_U32 } from "./varint.ts";

export interface RgaNode {
  actor: number;
  startClock: number;
  origin: CollabId | null;
  text: string;
  /** Number of Unicode code points in `text`. */
  len: number;
  deleted: boolean;
}

export interface LocalTextEdit {
  /** Live-text code point index where the edit starts. */
  index: number;
  /** Number of live code points to remove (before inserting `text`). */
  deleteCount: number;
  /** Text to insert at `index`. */
  text: string;
}

export interface LocalEditsResult {
  state: Uint8Array;
  delta: Uint8Array;
}

function makeNode(
  actor: number,
  startClock: number,
  origin: CollabId | null,
  text: string,
  deleted: boolean,
  len = cpLength(text),
): RgaNode {
  if (len < 1) throw badInput("run text must not be empty");
  return { actor, startClock, origin, text, len, deleted };
}

function cloneOrig(origin: CollabId | null): CollabId | null {
  return origin ? { actor: origin.actor, clock: origin.clock } : null;
}

function nodeEnd(node: RgaNode): number {
  return node.startClock + node.len - 1;
}

/** -1 when a < b, 0 equal, 1 when a > b (total order: actor then clock). */
export function compareIds(
  aActor: number,
  aClock: number,
  bActor: number,
  bClock: number,
): number {
  if (aActor !== bActor) return aActor < bActor ? -1 : 1;
  if (aClock !== bClock) return aClock < bClock ? -1 : 1;
  return 0;
}

export function sameId(a: CollabId | null, b: CollabId | null): boolean {
  if (!a || !b) return a === b;
  return a.actor === b.actor && a.clock === b.clock;
}

/** Split a string at a code point offset; returns both halves and their lengths. */
function splitAtCp(text: string, offset: number): { left: string; right: string; leftLen: number } {
  const chars = Array.from(text);
  const left = chars.slice(0, offset).join("");
  const right = chars.slice(offset).join("");
  return { left, right, leftLen: offset };
}

function sliceCp(text: string, from: number, to?: number): string {
  const chars = Array.from(text);
  return chars.slice(from, to).join("");
}

function normalizeRanges(ranges: DeleteRange[]): DeleteRange[] {
  if (ranges.length === 0) return [];
  const sorted = ranges
    .map((r) => ({ actor: r.actor, startClock: r.startClock, endClock: r.endClock }))
    .sort((a, b) =>
      a.actor !== b.actor ? a.actor - b.actor : a.startClock !== b.startClock ? a.startClock - b.startClock : a.endClock - b.endClock,
    );
  const out: DeleteRange[] = [];
  for (const r of sorted) {
    const prev = out[out.length - 1];
    if (prev && prev.actor === r.actor && r.startClock <= prev.endClock + 1) {
      if (r.endClock > prev.endClock) prev.endClock = r.endClock;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

function bumpMapMax(map: Map<number, number>, actor: number, clock: number): void {
  const cur = map.get(actor) ?? 0;
  if (clock > cur) map.set(actor, clock);
}

/**
 * Mutable RGA document. Merge/apply functions mutate in place for performance; use
 * `cloneDoc` or encode/decode round-trips for snapshots.
 */
export class RgaDoc {
  runs: RgaNode[] = [];
  pendingInserts: RgaNode[] = [];
  pendingDeletes: DeleteRange[] = [];
  /** Merged per-actor intervals of inserted clocks actually present in `runs`. */
  seen = new Map<number, Array<[number, number]>>();
  /** Contiguous seen frontier per actor (the GPCR state-vector clock). */
  sv = new Map<number, number>();
  liveLen = 0;

  static fromStatePayload(payload: StatePayload): RgaDoc {
    const doc = new RgaDoc();
    for (const run of payload.runs) {
      doc.applyInsertWire(run.actor, run.startClock, run.origin, run.text, run.deleted);
      if (run.deleted) {
        // Tombstones are a union: even clocks already seen must be marked deleted.
        doc.applyDeleteRange(run.actor, run.startClock, run.startClock + cpLength(run.text) - 1);
      }
    }
    for (const range of payload.pendingDeletes) {
      doc.addPendingDelete(range.actor, range.startClock, range.endClock);
    }
    for (const run of payload.pendingInserts) {
      doc.applyInsertWire(run.actor, run.startClock, run.origin, run.text, run.deleted);
      if (run.deleted) {
        doc.applyDeleteRange(run.actor, run.startClock, run.startClock + cpLength(run.text) - 1);
      }
    }
    // Preserve explicit state-vector clocks (checkpoints retain deleted clocks there).
    for (const [actor, clock] of payload.sv) {
      if (clock > 0) doc.addSeenRange(actor, 1, clock);
    }
    doc.finalize();
    return doc;
  }

  private normalizeSeen(actor: number): Array<[number, number]> {
    const list = this.seen.get(actor) ?? [];
    list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged: Array<[number, number]> = [];
    for (const [s, e] of list) {
      const prev = merged[merged.length - 1];
      if (prev && s <= prev[1] + 1) {
        if (e > prev[1]) prev[1] = e;
      } else {
        merged.push([s, e]);
      }
    }
    this.seen.set(actor, merged);
    return merged;
  }

  private addSeenRange(actor: number, start: number, end: number): void {
    if (start > end) return;
    const list = this.seen.get(actor) ?? [];
    list.push([start, end]);
    this.seen.set(actor, list);
    const merged = this.normalizeSeen(actor);
    const frontier = merged.length > 0 && merged[0]![0] === 1 ? merged[0]![1] : 0;
    if (frontier > 0) this.sv.set(actor, frontier);
    else this.sv.delete(actor);
  }

  private maxSeenClock(actor: number): number {
    const merged = this.seen.get(actor);
    let max = merged && merged.length > 0 ? merged[merged.length - 1]![1] : 0;
    // Buffered (pending-origin) inserts already consumed clocks for this actor; never reissue them.
    for (const p of this.pendingInserts) {
      if (p.actor === actor) {
        const end = nodeEnd(p);
        if (end > max) max = end;
      }
    }
    return max;
  }

  private isSeenClock(actor: number, clock: number): boolean {
    const merged = this.seen.get(actor);
    if (!merged) return false;
    for (const [s, e] of merged) {
      if (clock < s) return false;
      if (clock <= e) return true;
    }
    return false;
  }

  static fromStateBytes(bytes: Uint8Array): RgaDoc {
    const decoded = decodeStateLikeEnvelope(bytes);
    return RgaDoc.fromStatePayload(decoded.payload);
  }

  /** Canonical state envelope (kind `state`), including tombstones. */
  encodeState(): Uint8Array {
    this.finalize();
    return encodeStateEnvelope(this.toStatePayload(false));
  }

  /** GC checkpoint envelope (kind `checkpoint`): deleted runs encoded as compact zero-text tombstones. */
  encodeCheckpoint(): Uint8Array {
    this.finalize();
    return encodeCheckpointEnvelope(this.toCheckpointPayload());
  }

  private toStatePayload(canonical: boolean): StatePayload {
    if (canonical) this.canonicalize();
    return {
      sv: Array.from(this.sv.entries())
        .filter(([, clock]) => clock > 0)
        .sort((a, b) => a[0] - b[0]),
      runs: this.runs.map((n) => this.nodeToWire(n)),
      pendingDeletes: normalizeRanges(this.pendingDeletes),
      pendingInserts: this.pendingInserts
        .slice()
        .sort((a, b) => compareIds(a.actor, a.startClock, b.actor, b.startClock))
        .map((n) => this.nodeToWire(n)),
    };
  }

  private toCheckpointPayload(): StatePayload {
    this.finalize();
    this.canonicalize();
    return this.toStatePayload(false);
  }

  private nodeToWire(n: RgaNode): WireRun {
    return {
      actor: n.actor,
      startClock: n.startClock,
      origin: cloneOrig(n.origin),
      // Canonical placeholder for deleted runs: tombstone text is never projected, and using a
      // uniform 1-byte/code-point placeholder makes canonical state bytes independent of both
      // the original deleted content and GC history.
      text: n.deleted ? "x".repeat(n.len) : n.text,
      deleted: n.deleted,
    };
  }

  /** Merge a GPCR state / checkpoint / delta envelope into this document. */
  applyUpdate(bytes: Uint8Array): void {
    const kind = peekKind(bytes);
    if (kind === "delta") {
      this.applyDeltaPayload(decodeDeltaEnvelope(bytes));
    } else if (kind === "state" || kind === "checkpoint") {
      const decoded = decodeStateLikeEnvelope(bytes);
      const payload = decoded.payload;
      for (const run of payload.runs) {
        this.applyInsertWire(run.actor, run.startClock, run.origin, run.text, run.deleted);
        if (run.deleted) {
          this.applyDeleteRange(run.actor, run.startClock, run.startClock + cpLength(run.text) - 1);
        }
      }
      for (const range of payload.pendingDeletes) {
        this.applyDeleteRange(range.actor, range.startClock, range.endClock);
        if (decoded.kind === "checkpoint") {
          // Keep GC tombstone intervals so they propagate via deltaSince/state.
          this.addPendingDelete(range.actor, range.startClock, range.endClock);
        }
      }
      for (const run of payload.pendingInserts) {
        this.applyInsertWire(run.actor, run.startClock, run.origin, run.text, run.deleted);
        if (run.deleted) {
          this.applyDeleteRange(run.actor, run.startClock, run.startClock + cpLength(run.text) - 1);
        }
      }
      for (const [actor, clock] of payload.sv) {
        if (clock > 0) this.addSeenRange(actor, 1, clock);
      }
      this.finalize();
    } else {
      throw badInput(`cannot apply envelope kind: ${kind}`);
    }
  }

  applyDeltaPayload(payload: DeltaPayload): void {
    for (const run of payload.inserts) {
      this.applyInsertWire(run.actor, run.startClock, run.origin, run.text, false);
    }
    for (const range of payload.deletes) {
      this.applyDeleteRange(range.actor, range.startClock, range.endClock);
    }
    this.finalize();
  }

  /** Encode all inserts/deletes the peer at `remoteSv` is missing. */
  encodeDeltaSince(remoteSv: ReadonlyArray<readonly [number, number]>): Uint8Array {
    this.finalize();
    const remote = new Map<number, number>();
    for (const [actor, clock] of remoteSv) remote.set(actor, clock);
    const inserts: WireRun[] = [];
    const deletes: DeleteRange[] = [];
    for (const node of this.runs) {
      const r = remote.get(node.actor) ?? 0;
      const end = nodeEnd(node);
      // Delete sets are unioned: tombstones must be sent even for clocks the peer already
      // has in its state vector, otherwise remote deletions never propagate.
      if (node.deleted) {
        deletes.push({ actor: node.actor, startClock: node.startClock, endClock: end });
      }
      if (end <= r) continue;
      let startClock = node.startClock;
      let origin = cloneOrig(node.origin);
      let text = node.text;
      if (startClock <= r) {
        const trim = r - startClock + 1;
        text = sliceCp(text, trim);
        startClock = r + 1;
        origin = { actor: node.actor, clock: r };
      }
      inserts.push({ actor: node.actor, startClock, origin, text, deleted: false });
    }
    for (const node of this.pendingInserts) {
      const r = remote.get(node.actor) ?? 0;
      const end = nodeEnd(node);
      if (end <= r) continue;
      let startClock = node.startClock;
      let origin = cloneOrig(node.origin);
      let text = node.text;
      if (startClock <= r) {
        const trim = r - startClock + 1;
        text = sliceCp(text, trim);
        startClock = r + 1;
        origin = { actor: node.actor, clock: r };
      }
      inserts.push({ actor: node.actor, startClock, origin, text, deleted: false });
      if (node.deleted) {
        deletes.push({ actor: node.actor, startClock: node.startClock, endClock: end });
      }
    }
    for (const range of this.pendingDeletes) {
      deletes.push({ actor: range.actor, startClock: range.startClock, endClock: range.endClock });
    }
    inserts.sort((a, b) => compareIds(a.actor, a.startClock, b.actor, b.startClock));
    return encodeDeltaEnvelope({ inserts, deletes: normalizeRanges(deletes) });
  }

  projectText(): string {
    let out = "";
    for (const node of this.runs) {
      if (!node.deleted) out += node.text;
    }
    return out;
  }

  /** Apply a batch of local splice edits for one actor; returns new state + delta envelopes. */
  localEdits(actor: number, edits: ReadonlyArray<LocalTextEdit>): LocalEditsResult {
    if (!Number.isInteger(actor) || actor < 1 || actor > MAX_U32) {
      throw badInput("actor must be an integer in 1..2^32-1");
    }
    this.flushPending();
    const deltaInserts: WireRun[] = [];
    const deltaDeletes: DeleteRange[] = [];
    for (const edit of edits) {
      const { index, deleteCount, text } = edit;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        !Number.isInteger(deleteCount) ||
        deleteCount < 0
      ) {
        throw badInput("local edit index/deleteCount must be non-negative integers");
      }
      if (index + deleteCount > this.liveLen) {
        throw badInput(
          `local edit out of range: index=${index} deleteCount=${deleteCount} liveLen=${this.liveLen}`,
        );
      }
      if (typeof text !== "string") throw badInput("local edit text must be a string");

      const located = this.locateLiveRange(index, deleteCount);
      // Group deleted ids into contiguous per-actor clock ranges and tombstone them.
      if (located.ids.length > 0) {
        let rangeStart = located.ids[0]!;
        let prev = rangeStart;
        const flushRange = () => {
          const range: DeleteRange = {
            actor: rangeStart.actor,
            startClock: rangeStart.clock,
            endClock: prev.clock,
          };
          deltaDeletes.push(range);
          this.applyDeleteRange(range.actor, range.startClock, range.endClock);
        };
        for (let i = 1; i < located.ids.length; i += 1) {
          const id = located.ids[i]!;
          if (id.actor === prev.actor && id.clock === prev.clock + 1) {
            prev = id;
          } else {
            flushRange();
            rangeStart = id;
            prev = id;
          }
        }
        flushRange();
      }

      if (text.length > 0) {
        const len = cpLength(text);
        const startClock = this.maxSeenClock(actor) + 1;
        if (startClock + len - 1 > MAX_U32) throw limitError("actor clock space exhausted");
        if (this.runs.length + this.pendingInserts.length + 1 > MAX_RUNS) {
          throw limitError("run limit exceeded");
        }
        bumpMapMax(this.sv, actor, startClock + len - 1);
        const before = located.before;
        if (before) {
          const loc = this.findId(before);
          if (!loc) throw badInput("internal: live origin id missing");
          this.insertNodeAfter(before, loc.index, loc.offset, makeNode(actor, startClock, before, text, false, len));
        } else {
          this.insertNodeAtStart(makeNode(actor, startClock, null, text, false, len));
        }
        this.addSeenRange(actor, startClock, startClock + len - 1);
        this.liveLen += len;
        this.applyPendingDeletesToNewRange(actor, startClock, startClock + len - 1);
        deltaInserts.push({ actor, startClock, origin: cloneOrig(before), text, deleted: false });
      }
    }
    this.finalize();
    deltaInserts.sort((a, b) => compareIds(a.actor, a.startClock, b.actor, b.startClock));
    // Incremental delta only carries deletes produced by this edit batch (plus any
    // unresolved pendingDeletes). Historical tombstones propagate via encodeDeltaSince
    // / state / checkpoint sync so keystroke deltas stay O(edit size).
    const allDeletes = normalizeRanges([...deltaDeletes, ...this.pendingDeletes]);
    const delta = encodeDeltaEnvelope({
      inserts: deltaInserts,
      deletes: allDeletes,
    });
    const state = encodeStateEnvelope(this.toStatePayload(false));
    return { state, delta };
  }

  /* ----------------------------- internals ----------------------------- */

  private findId(id: CollabId): { index: number; offset: number } | null {
    const n = this.runs.length;
    if (n === 0) return null;
    // Fast path for sequential append typing: origin is the last char of the last run.
    const last = this.runs[n - 1]!;
    if (last.actor === id.actor && id.clock >= last.startClock && id.clock <= nodeEnd(last)) {
      return { index: n - 1, offset: id.clock - last.startClock };
    }
    const first = this.runs[0]!;
    if (first.actor === id.actor && id.clock >= first.startClock && id.clock <= nodeEnd(first)) {
      return { index: 0, offset: id.clock - first.startClock };
    }
    for (let i = 0; i < n; i += 1) {
      const node = this.runs[i]!;
      if (node.actor === id.actor && id.clock >= node.startClock && id.clock <= nodeEnd(node)) {
        return { index: i, offset: id.clock - node.startClock };
      }
    }
    return null;
  }

  /** Insert a wire run respecting causal delivery (buffers when origin is unknown). */
  private applyInsertWire(
    actor: number,
    startClock: number,
    origin: CollabId | null,
    text: string,
    deleted: boolean,
  ): void {
    if (actor < 1 || actor > MAX_U32) throw badInput("run actor must be >= 1");
    if (startClock < 1 || startClock > MAX_U32) throw badInput("run startClock must be >= 1");
    const fullLen = cpLength(text);
    if (fullLen < 1) return;
    if (startClock + fullLen - 1 > MAX_U32) throw limitError("run clock range overflows u32");

    // Build unseen chunks (honest updates are fully unseen or fully duplicate; this also
    // tolerates partially overlapping/duplicated deltas).
    const chunks: Array<{ start: number; text: string; origin: CollabId | null; len: number }> = [];
    if (!this.rangeAnySeen(actor, startClock, startClock + fullLen - 1)) {
      chunks.push({ start: startClock, text, origin: cloneOrig(origin), len: fullLen });
    } else {
      const chars = Array.from(text);
      let pos = 0;
      while (pos < fullLen) {
        const clock = startClock + pos;
        if (this.isSeenClock(actor, clock)) {
          pos += 1;
          continue;
        }
        let runEnd = pos;
        while (runEnd < fullLen && !this.isSeenClock(actor, startClock + runEnd)) runEnd += 1;
        const chunkStart = startClock + pos;
        const chunkOrigin: CollabId | null =
          pos === 0
            ? cloneOrig(origin)
            : { actor, clock: startClock + pos - 1 };
        chunks.push({
          start: chunkStart,
          text: chars.slice(pos, runEnd).join(""),
          origin: chunkOrigin,
          len: runEnd - pos,
        });
        pos = runEnd;
      }
    }

    for (const chunk of chunks) {
      const endClock = chunk.start + chunk.len - 1;
      if (chunk.origin) {
        const loc = this.findId(chunk.origin);
        if (!loc) {
          if (this.hasPendingInsertOverlap(actor, chunk.start, endClock)) continue;
          if (this.pendingInserts.length >= MAX_PENDING) {
            throw limitError("pending insert limit exceeded");
          }
          this.pendingInserts.push(
            makeNode(actor, chunk.start, chunk.origin, chunk.text, deleted, chunk.len),
          );
          continue;
        }
        const node = makeNode(actor, chunk.start, chunk.origin, chunk.text, deleted, chunk.len);
        this.insertNodeAfter(chunk.origin, loc.index, loc.offset, node);
      } else {
        const node = makeNode(actor, chunk.start, null, chunk.text, deleted, chunk.len);
        this.insertNodeAtStart(node);
      }
      this.addSeenRange(actor, chunk.start, endClock);
      if (!deleted) this.liveLen += chunk.len;
      this.applyPendingDeletesToNewRange(actor, chunk.start, endClock);
    }
  }

  private rangeAnySeen(actor: number, start: number, end: number): boolean {
    const merged = this.seen.get(actor);
    if (!merged) return false;
    for (const [s, e] of merged) {
      if (s > end) return false;
      if (e >= start) return true;
    }
    return false;
  }

  private hasPendingInsertOverlap(actor: number, start: number, end: number): boolean {
    for (const p of this.pendingInserts) {
      if (p.actor === actor && p.startClock <= end && nodeEnd(p) >= start) return true;
    }
    return false;
  }

  private insertNodeAtStart(node: RgaNode): void {
    let idx = 0;
    while (idx < this.runs.length) {
      const next = this.runs[idx]!;
      if (compareIds(next.actor, next.startClock, node.actor, node.startClock) > 0) idx += 1;
      else break;
    }
    this.runs.splice(idx, 0, node);
  }

  private insertNodeAfter(
    origin: CollabId,
    originIndex: number,
    originOffset: number,
    node: RgaNode,
  ): void {
    const originNode = this.runs[originIndex]!;
    let insertIndex: number;
    if (originOffset + 1 < originNode.len) {
      // Split the origin run so the origin char is the last code point of its left part.
      const rightStart = originNode.startClock + originOffset + 1;
      const { left, right, leftLen } = splitAtCp(originNode.text, originOffset + 1);
      const rightLen = originNode.len - leftLen;
      const rightNode: RgaNode = {
        actor: originNode.actor,
        startClock: rightStart,
        origin: { actor: originNode.actor, clock: originNode.startClock + originOffset },
        text: right,
        len: rightLen,
        deleted: originNode.deleted,
      };
      originNode.text = left;
      originNode.len = leftLen;
      this.runs.splice(originIndex + 1, 0, rightNode);
      insertIndex = originIndex + 1;
    } else {
      insertIndex = originIndex + 1;
    }
    while (insertIndex < this.runs.length) {
      const next = this.runs[insertIndex]!;
      if (compareIds(next.actor, next.startClock, node.actor, node.startClock) > 0) {
        insertIndex += 1;
      } else {
        break;
      }
    }
    this.runs.splice(insertIndex, 0, node);
    if (this.runs.length > MAX_RUNS) throw limitError("run limit exceeded");
  }

  private insertNodeResolved(node: RgaNode): void {
    if (node.origin) {
      const loc = this.findId(node.origin);
      if (!loc) throw badInput("internal: resolved pending origin missing");
      this.insertNodeAfter(node.origin, loc.index, loc.offset, node);
    } else {
      this.insertNodeAtStart(node);
    }
    this.addSeenRange(node.actor, node.startClock, nodeEnd(node));
    if (!node.deleted) this.liveLen += node.len;
    this.applyPendingDeletesToNewRange(node.actor, node.startClock, nodeEnd(node));
  }

  private addPendingDelete(actor: number, start: number, end: number): void {
    if (start > end) return;
    if (this.pendingDeletes.length >= MAX_PENDING) throw limitError("pending delete limit exceeded");
    this.pendingDeletes.push({ actor, startClock: start, endClock: end });
    this.pendingDeletes = normalizeRanges(this.pendingDeletes);
  }

  private applyDeleteRange(actor: number, start: number, end: number): void {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
      throw badInput("invalid delete range");
    }
    if (end > MAX_U32) throw limitError("delete range overflows u32");
    const covered = this.markClockRange(actor, start, end);
    covered.sort((a, b) => a[0] - b[0]);
    // Any uncovered part references a clock not present yet. Keep it pending when it is in the
    // future (clock > sv) or belongs to a buffered pending insert; otherwise it is a tombstone
    // already elided by a GC checkpoint and can be ignored.
    const seen = this.sv.get(actor) ?? 0;
    const uncovered: Array<[number, number]> = [];
    let cursor = start;
    for (const [lo, hi] of covered) {
      if (lo > cursor) uncovered.push([cursor, lo - 1]);
      if (hi + 1 > cursor) cursor = hi + 1;
    }
    if (cursor <= end) uncovered.push([cursor, end]);
    for (const [uStart, uEnd] of uncovered) {
      if (uEnd > seen || this.intersectsPendingInserts(actor, uStart, uEnd)) {
        this.addPendingDelete(actor, uStart, uEnd);
      }
    }
  }

  private intersectsPendingInserts(actor: number, start: number, end: number): boolean {
    for (const p of this.pendingInserts) {
      if (p.actor === actor && p.startClock <= end && nodeEnd(p) >= start) return true;
    }
    return false;
  }

  private markClockRange(actor: number, start: number, end: number): Array<[number, number]> {
    const covered: Array<[number, number]> = [];
    if (this.runs.length === 0) return covered;
    const out: RgaNode[] = [];
    let changed = false;
    for (const node of this.runs) {
      const nEnd = nodeEnd(node);
      if (node.actor !== actor || nEnd < start || node.startClock > end) {
        out.push(node);
        continue;
      }
      changed = true;
      const lo = Math.max(start, node.startClock);
      const hi = Math.min(end, nEnd);
      covered.push([lo, hi]);
      if (lo > node.startClock) {
        const leftLen = lo - node.startClock;
        const { left } = splitAtCp(node.text, leftLen);
        out.push({
          actor: node.actor,
          startClock: node.startClock,
          origin: cloneOrig(node.origin),
          text: left,
          len: leftLen,
          deleted: node.deleted,
        });
      }
      const midStart = lo;
      const midLen = hi - lo + 1;
      const { left: beforeMid, right: afterMid } = splitAtCp(node.text, lo - node.startClock);
      void beforeMid;
      const midText = sliceCp(afterMid, 0, midLen);
      out.push({
        actor: node.actor,
        startClock: midStart,
        origin:
          lo === node.startClock
            ? cloneOrig(node.origin)
            : { actor: node.actor, clock: lo - 1 },
        text: midText,
        len: midLen,
        deleted: true,
      });
      if (!node.deleted) this.liveLen -= midLen;
      if (hi < nEnd) {
        const rightLen = nEnd - hi;
        const rightText = sliceCp(node.text, hi - node.startClock + 1);
        out.push({
          actor: node.actor,
          startClock: hi + 1,
          origin: { actor: node.actor, clock: hi },
          text: rightText,
          len: rightLen,
          deleted: node.deleted,
        });
      }
    }
    if (changed) this.runs = out;
    return covered;
  }

  private hasPendingDeleteOverlap(actor: number, start: number, end: number): boolean {
    for (const r of this.pendingDeletes) {
      if (r.actor === actor && r.endClock >= start && r.startClock <= end) return true;
    }
    return false;
  }

  private applyPendingDeletesToNewRange(actor: number, start: number, end: number): void {
    if (this.pendingDeletes.length === 0) return;
    if (!this.hasPendingDeleteOverlap(actor, start, end)) return;
    // Only tombstone the portions that pending deletes actually cover.
    for (const r of this.pendingDeletes) {
      if (r.actor !== actor || r.endClock < start || r.startClock > end) continue;
      const lo = Math.max(r.startClock, start);
      const hi = Math.min(r.endClock, end);
      if (lo <= hi) this.markClockRange(actor, lo, hi);
    }
    const next: DeleteRange[] = [];
    for (const r of this.pendingDeletes) {
      if (r.actor !== actor || r.endClock < start || r.startClock > end) {
        next.push(r);
        continue;
      }
      if (r.startClock < start) next.push({ actor, startClock: r.startClock, endClock: start - 1 });
      if (r.endClock > end) next.push({ actor, startClock: end + 1, endClock: r.endClock });
    }
    this.pendingDeletes = normalizeRanges(next);
  }

  private locateLiveRange(
    index: number,
    deleteCount: number,
  ): { before: CollabId | null; ids: CollabId[] } {
    if (index === this.liveLen) {
      return { before: this.lastLiveId(), ids: [] };
    }
    const ids: CollabId[] = [];
    let before: CollabId | null = null;
    let pos = 0;
    const targetEnd = index + deleteCount;
    for (const node of this.runs) {
      if (node.deleted) continue;
      const nodeStartPos = pos;
      const nodeEndPos = pos + node.len;
      // Char immediately before `index`.
      if (index > 0 && index - 1 >= nodeStartPos && index - 1 < nodeEndPos) {
        const off = index - 1 - nodeStartPos;
        before = { actor: node.actor, clock: node.startClock + off };
      }
      if (deleteCount > 0 && nodeEndPos > index && nodeStartPos < targetEnd) {
        const fromPos = Math.max(index, nodeStartPos);
        const toPos = Math.min(targetEnd, nodeEndPos);
        for (let p = fromPos; p < toPos; p += 1) {
          ids.push({ actor: node.actor, clock: node.startClock + (p - nodeStartPos) });
        }
      }
      pos = nodeEndPos;
      if (deleteCount > 0 && pos >= targetEnd && before) break;
      if (deleteCount === 0 && before) break;
    }
    return { before, ids };
  }

  private lastLiveId(): CollabId | null {
    for (let i = this.runs.length - 1; i >= 0; i -= 1) {
      const node = this.runs[i]!;
      if (node.deleted) continue;
      return { actor: node.actor, clock: nodeEnd(node) };
    }
    return null;
  }

  /** Retry buffered inserts whose origins have arrived. */
  flushPending(): void {
    let progress = true;
    while (progress && this.pendingInserts.length > 0) {
      progress = false;
      this.pendingInserts.sort((a, b) => compareIds(a.actor, a.startClock, b.actor, b.startClock));
      const remaining: RgaNode[] = [];
      for (const node of this.pendingInserts) {
        if (!node.origin || this.findId(node.origin)) {
          this.insertNodeResolved(node);
          progress = true;
        } else {
          remaining.push(node);
        }
      }
      this.pendingInserts = remaining;
    }
  }

  /** Apply/strip pending deletes that now overlap existing runs; keep only uncovered future/pending ones. */
  private prunePendingDeletes(): void {
    if (this.pendingDeletes.length === 0) return;
    const next: DeleteRange[] = [];
    for (const range of this.pendingDeletes) {
      const covered = this.markClockRange(range.actor, range.startClock, range.endClock);
      covered.sort((a, b) => a[0] - b[0]);
      const seen = this.sv.get(range.actor) ?? 0;
      let cursor = range.startClock;
      const remainders: Array<[number, number]> = [];
      for (const [lo, hi] of covered) {
        if (lo > cursor) remainders.push([cursor, lo - 1]);
        if (hi + 1 > cursor) cursor = hi + 1;
      }
      if (cursor <= range.endClock) remainders.push([cursor, range.endClock]);
      for (const [uStart, uEnd] of remainders) {
        if (uEnd > seen || this.intersectsPendingInserts(range.actor, uStart, uEnd)) {
          next.push({ actor: range.actor, startClock: uStart, endClock: uEnd });
        }
      }
    }
    this.pendingDeletes = normalizeRanges(next);
  }

  finalize(): void {
    this.flushPending();
    this.prunePendingDeletes();
    this.pendingDeletes = normalizeRanges(this.pendingDeletes);
    this.canonicalize();
    // Recompute liveLen defensively so decode/skip edge paths stay exact.
    let total = 0;
    for (const node of this.runs) {
      if (!node.deleted) total += node.len;
    }
    this.liveLen = total;
  }

  /** Merge adjacent runs that are logically one run so serialization is history-independent. */
  canonicalize(): void {
    if (this.runs.length < 2) return;
    const out: RgaNode[] = [this.runs[0]!];
    for (let i = 1; i < this.runs.length; i += 1) {
      const cur = this.runs[i]!;
      const prev = out[out.length - 1]!;
      const prevEnd = nodeEnd(prev);
      if (
        prev.actor === cur.actor &&
        prev.deleted === cur.deleted &&
        prevEnd + 1 === cur.startClock &&
        cur.origin !== null &&
        cur.origin.actor === prev.actor &&
        cur.origin.clock === prevEnd
      ) {
        prev.text += cur.text;
        prev.len += cur.len;
      } else {
        out.push(cur);
      }
    }
    this.runs = out;
  }
}

function peekKind(bytes: Uint8Array): string {
  if (bytes.length < 6) throw badInput("payload missing GPCR envelope header");
  const code = bytes[5]!;
  if (code === 1) return "state";
  if (code === 2) return "delta";
  if (code === 3) return "state-vector";
  if (code === 4) return "checkpoint";
  throw badInput("unsupported GPCR envelope kind");
}

export function createEmptyDoc(): RgaDoc {
  return new RgaDoc();
}

export function stateVectorEntries(doc: RgaDoc): Array<[number, number]> {
  return Array.from(doc.sv.entries())
    .filter(([, clock]) => clock > 0)
    .sort((a, b) => a[0] - b[0]);
}
