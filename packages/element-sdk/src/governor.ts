/**
 * LRU active WebGL/WASM resource governor (`ElementResourceGovernor`).
 * Caps live heavy element instances (desktop <= 3, mobile/Safari <= 2) and triggers
 * `capturePoster()` before evicting the least-recently-used offscreen instance to avoid
 * `webglcontextlost` and GPU OOM crashes.
 */

export interface GovernedInstance {
  instanceId: string;
  elementId: string;
  lastUsedSeq: number;
  pinned?: boolean;
  evict: () => void | Promise<void>;
}

export interface ElementResourceGovernorStats {
  activeCount: number;
  maxInstances: number;
  evictions: number;
  activeIds: string[];
}

export function detectDefaultMaxHeavyInstances(): number {
  if (typeof navigator === 'undefined') return 3;
  const ua = navigator.userAgent || '';
  const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua);
  return isMobile || isSafari ? 2 : 3;
}

export class ElementResourceGovernor {
  private readonly maxInstances: number;
  private readonly active = new Map<string, GovernedInstance>();
  private evictionCount = 0;
  private seq = 0;

  constructor(maxInstances?: number) {
    this.maxInstances = Math.max(1, maxInstances ?? detectDefaultMaxHeavyInstances());
  }

  getMaxInstances(): number {
    return this.maxInstances;
  }

  getActiveCount(): number {
    return this.active.size;
  }

  isActive(instanceId: string): boolean {
    return this.active.has(instanceId);
  }

  getStats(): ElementResourceGovernorStats {
    return {
      activeCount: this.active.size,
      maxInstances: this.maxInstances,
      evictions: this.evictionCount,
      activeIds: Array.from(this.active.keys()),
    };
  }

  touch(instanceId: string): void {
    const entry = this.active.get(instanceId);
    if (entry) entry.lastUsedSeq = ++this.seq;
  }

  setPinned(instanceId: string, pinned: boolean): void {
    const entry = this.active.get(instanceId);
    if (entry) entry.pinned = pinned;
  }

  /**
   * Register an active heavy instance, evicting LRU unpinned instances if over capacity.
   * Calls each evicted instance's async `evict()` (which should capture a poster before disposing WebGL).
   */
  async acquire(
    instanceId: string,
    elementId: string,
    evict: () => void | Promise<void>,
    opts?: { pinned?: boolean },
  ): Promise<void> {
    const existing = this.active.get(instanceId);
    if (existing) {
      existing.lastUsedSeq = ++this.seq;
      existing.evict = evict;
      if (opts?.pinned !== undefined) existing.pinned = opts.pinned;
      return;
    }

    const toEvict: GovernedInstance[] = [];
    while (this.active.size - toEvict.length >= this.maxInstances) {
      let oldest: GovernedInstance | null = null;
      for (const item of this.active.values()) {
        if (item.pinned || toEvict.includes(item)) continue;
        if (!oldest || item.lastUsedSeq < oldest.lastUsedSeq) oldest = item;
      }
      if (!oldest) break;
      toEvict.push(oldest);
    }

    for (const victim of toEvict) {
      this.active.delete(victim.instanceId);
      this.evictionCount += 1;
      try {
        await victim.evict();
      } catch {
        // Never allow eviction error to block new activation
      }
    }

    this.active.set(instanceId, {
      instanceId,
      elementId,
      lastUsedSeq: ++this.seq,
      pinned: Boolean(opts?.pinned),
      evict,
    });
  }

  release(instanceId: string): void {
    this.active.delete(instanceId);
  }

  async evictAll(): Promise<void> {
    const items = Array.from(this.active.values());
    this.active.clear();
    for (const item of items) {
      this.evictionCount += 1;
      try {
        await item.evict();
      } catch {
        // ignore
      }
    }
  }
}

let sharedGovernor: ElementResourceGovernor | null = null;

export function getSharedElementResourceGovernor(): ElementResourceGovernor {
  if (!sharedGovernor) {
    sharedGovernor = new ElementResourceGovernor();
  }
  return sharedGovernor;
}
