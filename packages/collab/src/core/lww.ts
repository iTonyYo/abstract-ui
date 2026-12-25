/**
 * Minimal deterministic LWW register/map + annotation add/remove set (ADR 0006 §2).
 * Phase 1 TS-only (not on the WASM hot path); structured guide fields and annotations
 * reuse these primitives later. Ordering is total: (timestamp, actor) ascending wins.
 */

export interface LwwStamp {
  /** Millisecond wall clock (hybrid logical clock upper bound). */
  ts: number;
  /** Actor id (u32, >= 1) used as deterministic tie-break. */
  actor: number;
}

export interface LwwEntry<T> {
  value: T;
  stamp: LwwStamp;
  /** Tombstone marker: keeps deletions convergent across merges. */
  deleted: boolean;
}

export function compareLwwStamp(a: LwwStamp, b: LwwStamp): number {
  if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
  if (a.actor !== b.actor) return a.actor < b.actor ? -1 : 1;
  return 0;
}

export function lwwWins(incoming: LwwStamp, current: LwwStamp | undefined): boolean {
  if (!current) return true;
  return compareLwwStamp(incoming, current) > 0;
}

/** Single LWW register (`value === undefined` when absent/deleted). */
export class LwwRegister<T> {
  private entry: LwwEntry<T> | undefined;

  constructor(initial?: LwwEntry<T>) {
    this.entry = initial ? { ...initial } : undefined;
  }

  get(): T | undefined {
    return this.entry && !this.entry.deleted ? this.entry.value : undefined;
  }

  stamp(): LwwStamp | undefined {
    return this.entry?.stamp;
  }

  set(value: T, stamp: LwwStamp): boolean {
    if (!lwwWins(stamp, this.entry?.stamp)) return false;
    this.entry = { value, stamp: { ...stamp }, deleted: false };
    return true;
  }

  delete(stamp: LwwStamp): boolean {
    if (!lwwWins(stamp, this.entry?.stamp)) return false;
    this.entry = {
      value: this.entry?.value as T,
      stamp: { ...stamp },
      deleted: true,
    };
    return true;
  }

  merge(other: LwwRegister<T>): boolean {
    if (!other.entry) return false;
    if (!lwwWins(other.entry.stamp, this.entry?.stamp)) return false;
    this.entry = { ...other.entry, stamp: { ...other.entry.stamp } };
    return true;
  }

  /** Sorted key/value snapshot for deterministic encoding/diffing. */
  snapshot(): { value: T; stamp: LwwStamp; deleted: boolean } | null {
    if (!this.entry) return null;
    return { value: this.entry.value, stamp: { ...this.entry.stamp }, deleted: this.entry.deleted };
  }
}

/** Map of independent LWW registers keyed by string field name. */
export class LwwMap<T> {
  private readonly entries = new Map<string, LwwRegister<T>>();

  get(key: string): T | undefined {
    return this.entries.get(key)?.get();
  }

  set(key: string, value: T, stamp: LwwStamp): boolean {
    let reg = this.entries.get(key);
    if (!reg) {
      reg = new LwwRegister<T>();
      this.entries.set(key, reg);
    }
    return reg.set(value, stamp);
  }

  delete(key: string, stamp: LwwStamp): boolean {
    let reg = this.entries.get(key);
    if (!reg) {
      reg = new LwwRegister<T>();
      this.entries.set(key, reg);
    }
    return reg.delete(stamp);
  }

  merge(other: LwwMap<T>): void {
    for (const [key, reg] of other.entries) {
      let own = this.entries.get(key);
      if (!own) {
        own = new LwwRegister<T>();
        this.entries.set(key, own);
      }
      own.merge(reg);
    }
  }

  /** Deterministic snapshot: keys sorted lexicographically; tombstones included. */
  snapshot(): Record<string, { value: T; stamp: LwwStamp; deleted: boolean }> {
    const out: Record<string, { value: T; stamp: LwwStamp; deleted: boolean }> = {};
    for (const key of Array.from(this.entries.keys()).sort()) {
      const snap = this.entries.get(key)!.snapshot();
      if (snap) out[key] = snap;
    }
    return out;
  }

  liveEntries(): Record<string, T> {
    const out: Record<string, T> = {};
    for (const key of Array.from(this.entries.keys()).sort()) {
      const value = this.entries.get(key)!.get();
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
}

/**
 * Last-Writer-Wins add/remove set (for annotation ids or tag tombstones):
 * `adds` and `removes` each map id → winning stamp; an id is present iff its add stamp
 * is strictly newer than its remove stamp.
 */
export class LwwSet {
  private readonly adds = new Map<string, LwwStamp>();
  private readonly removes = new Map<string, LwwStamp>();

  add(id: string, stamp: LwwStamp): boolean {
    if (!lwwWins(stamp, this.adds.get(id))) return false;
    this.adds.set(id, { ...stamp });
    return true;
  }

  remove(id: string, stamp: LwwStamp): boolean {
    if (!lwwWins(stamp, this.removes.get(id))) return false;
    this.removes.set(id, { ...stamp });
    return true;
  }

  has(id: string): boolean {
    const add = this.adds.get(id);
    const remove = this.removes.get(id);
    if (!add) return false;
    if (!remove) return true;
    return compareLwwStamp(add, remove) > 0;
  }

  values(): string[] {
    return Array.from(this.adds.keys())
      .filter((id) => this.has(id))
      .sort();
  }

  merge(other: LwwSet): void {
    for (const [id, stamp] of other.adds) this.add(id, stamp);
    for (const [id, stamp] of other.removes) this.remove(id, stamp);
  }
}
