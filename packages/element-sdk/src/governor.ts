/**
 * Pooled O(1) Ordered-Map LRU resource governor (`ElementResourceGovernor`).
 * Caps live heavy/sandbox element instances by resource class pool (`webgl`, `heavy-wasm`, `light`)
 * using JS `Map` insertion order (`delete` + `set` = O(1) touch; oldest unpinned iteration = O(1) amortized).
 * Maintains 100% backward compatibility with `new ElementResourceGovernor(maxInstances)` single-pool mode.
 */

export type GovernorPoolKey = 'webgl' | 'heavy-wasm' | 'light';

export interface GovernedInstance {
  instanceId: string;
  elementId: string;
  pool: GovernorPoolKey;
  lastUsedSeq: number;
  pinned?: boolean;
  pinSeq?: number;
  evict: () => boolean | void | Promise<boolean | void>;
}

export interface ElementResourceGovernorStats {
  activeCount: number;
  maxInstances: number;
  evictions: number;
  activeIds: string[];
  pools?: Record<GovernorPoolKey, { active: number; max: number }>;
}

export interface GovernorPoolCaps {
  webgl?: number;
  'heavy-wasm'?: number;
  light?: number;
}

export function detectDefaultMaxHeavyInstances(): number {
  if (typeof navigator === 'undefined') return 3;
  const ua = navigator.userAgent || '';
  const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua);
  return isMobile || isSafari ? 2 : 3;
}

export function resolveGovernorPoolForElement(elementId: string): GovernorPoolKey {
  if (elementId === 'qipao.model3d') return 'webgl';
  if (elementId === 'qipao.pdf') return 'heavy-wasm';
  return 'light';
}

async function evictWithTimeout(
  evict: () => boolean | void | Promise<boolean | void>,
  ms = 2500,
): Promise<boolean | void> {
  let evictTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(evict()),
      new Promise<void>((res) => {
        evictTimer = setTimeout(res, ms);
      }),
    ]);
  } catch {
    // Never allow eviction error to block new activation or teardown
    return undefined;
  } finally {
    if (evictTimer !== undefined) clearTimeout(evictTimer);
  }
}

export class ElementResourceGovernor {
  private readonly singlePoolCap: number | null;
  private readonly poolCaps: Record<GovernorPoolKey, number>;
  private readonly pools: Record<GovernorPoolKey, Map<string, GovernedInstance>> = {
    webgl: new Map(),
    'heavy-wasm': new Map(),
    light: new Map(),
  };
  private readonly instanceToPool = new Map<string, GovernorPoolKey>();
  private readonly releaseGenById = new Map<string, number>();
  private readonly acquireSeqById = new Map<string, number>();
  private readonly inFlightEvictions = new Set<Promise<boolean | void>>();
  private readonly poolLocks: Record<GovernorPoolKey, Promise<void>> = {
    webgl: Promise.resolve(),
    'heavy-wasm': Promise.resolve(),
    light: Promise.resolve(),
  };
  private evictionCount = 0;
  private seq = 0;
  private pinSeq = 0;

  constructor(maxInstancesOrPools?: number | GovernorPoolCaps) {
    if (typeof maxInstancesOrPools === 'number') {
      const cap = Math.max(1, maxInstancesOrPools);
      this.singlePoolCap = cap;
      this.poolCaps = { webgl: cap, 'heavy-wasm': cap, light: cap };
    } else {
      const defaultHeavy = detectDefaultMaxHeavyInstances();
      this.singlePoolCap = null;
      this.poolCaps = {
        webgl: Math.max(1, maxInstancesOrPools?.webgl ?? defaultHeavy),
        'heavy-wasm': Math.max(1, maxInstancesOrPools?.['heavy-wasm'] ?? 3),
        light: Math.max(1, maxInstancesOrPools?.light ?? 8),
      };
    }
  }

  getMaxInstances(): number {
    return this.singlePoolCap ?? this.poolCaps.webgl;
  }

  getPoolMaxInstances(pool: GovernorPoolKey): number {
    return this.poolCaps[pool];
  }

  getActiveCount(): number {
    return this.instanceToPool.size;
  }

  isActive(instanceId: string): boolean {
    return this.instanceToPool.has(instanceId);
  }

  getStats(): ElementResourceGovernorStats {
    return {
      activeCount: this.instanceToPool.size,
      maxInstances: this.getMaxInstances(),
      evictions: this.evictionCount,
      activeIds: Array.from(this.instanceToPool.keys()),
      pools: {
        webgl: { active: this.pools.webgl.size, max: this.poolCaps.webgl },
        'heavy-wasm': { active: this.pools['heavy-wasm'].size, max: this.poolCaps['heavy-wasm'] },
        light: { active: this.pools.light.size, max: this.poolCaps.light },
      },
    };
  }

  touch(instanceId: string): void {
    const poolKey = this.instanceToPool.get(instanceId);
    if (!poolKey) return;
    const map = this.pools[poolKey];
    const entry = map.get(instanceId);
    if (!entry) return;
    entry.lastUsedSeq = ++this.seq;
    // O(1) LRU promotion in JS Ordered Map.
    map.delete(instanceId);
    map.set(instanceId, entry);
  }

  setPinned(instanceId: string, pinned: boolean): void {
    const poolKey = this.instanceToPool.get(instanceId);
    if (!poolKey) {
      const curGen = this.releaseGenById.get(instanceId) ?? 0;
      if (this.hasActiveAcquireForGen(instanceId, curGen)) {
        this.pendingPinOverrides.set(instanceId, {
          pinned,
          gen: curGen,
        });
      }
      return;
    }
    const entry = this.pools[poolKey].get(instanceId);
    if (entry) {
      entry.pinned = pinned;
      entry.pinSeq = ++this.pinSeq;
      this.pendingPinOverrides.delete(instanceId);
    }
  }

  /**
   * Register an active instance in its resource pool (or shared pool in single-pool mode),
   * evicting oldest unpinned LRU instances sequentially if over capacity.
   */
  private evictEpoch = 0;
  private readonly activeAcquires = new Map<string, Map<number, number>>();
  private readonly pendingPinOverrides = new Map<string, { pinned: boolean; gen: number }>();

  private consumePinOverride(instanceId: string, expectedGen: number): boolean | undefined {
    const ov = this.pendingPinOverrides.get(instanceId);
    if (!ov) return undefined;
    this.pendingPinOverrides.delete(instanceId);
    return ov.gen === expectedGen ? ov.pinned : undefined;
  }

  private hasActiveAcquireForGen(id: string, gen: number): boolean {
    return (this.activeAcquires.get(id)?.get(gen) ?? 0) > 0;
  }

  private incActiveAcquire(id: string, gen: number): void {
    let byGen = this.activeAcquires.get(id);
    if (!byGen) {
      byGen = new Map<number, number>();
      this.activeAcquires.set(id, byGen);
    }
    byGen.set(gen, (byGen.get(gen) ?? 0) + 1);
  }

  private decActiveAcquire(id: string, gen: number): void {
    const byGen = this.activeAcquires.get(id);
    if (!byGen) return;
    const next = (byGen.get(gen) ?? 1) - 1;
    if (next <= 0) {
      byGen.delete(gen);
      if (byGen.size === 0) this.activeAcquires.delete(id);
    } else {
      byGen.set(gen, next);
    }
  }

  async acquire(
    instanceId: string,
    elementId: string,
    evict: () => boolean | void | Promise<boolean | void>,
    opts?: { pinned?: boolean; pool?: GovernorPoolKey },
  ): Promise<void> {
    const poolKey: GovernorPoolKey =
      this.singlePoolCap !== null ? 'webgl' : (opts?.pool ?? resolveGovernorPoolForElement(elementId));
    const genAtStart = this.releaseGenById.get(instanceId) ?? 0;
    const myAcquireSeq = (this.acquireSeqById.get(instanceId) ?? 0) + 1;
    this.acquireSeqById.set(instanceId, myAcquireSeq);
    const epochAtStart = this.evictEpoch;
    const isStaleAcquire = () =>
      this.evictEpoch !== epochAtStart ||
      (this.releaseGenById.get(instanceId) ?? 0) !== genAtStart ||
      this.acquireSeqById.get(instanceId) !== myAcquireSeq;
    const maybeClearStalePinOverride = () => {
      const ov = this.pendingPinOverrides.get(instanceId);
      if (
        ov &&
        ov.gen === genAtStart &&
        !this.hasActiveAcquireForGen(instanceId, genAtStart)
      ) {
        this.pendingPinOverrides.delete(instanceId);
      }
    };
    this.incActiveAcquire(instanceId, genAtStart);
    const prevLock = this.poolLocks[poolKey];
    let releaseLock!: () => void;
    this.poolLocks[poolKey] = new Promise<void>((res) => {
      releaseLock = res;
    });
    await prevLock;
    try {
      if (isStaleAcquire()) {
        maybeClearStalePinOverride();
        return;
      }
      const map = this.pools[poolKey];
      const existingPool = this.instanceToPool.get(instanceId);
      let effectivePinned = Boolean(opts?.pinned);
      let migratingFromPool: GovernorPoolKey | null = null;
      let migratingOrig: GovernedInstance | null = null;
      let pinSeqAtStart = 0;
      if (existingPool) {
        const existing = this.pools[existingPool].get(instanceId);
        if (existing) {
          pinSeqAtStart = existing.pinSeq ?? 0;
          if (existingPool === poolKey) {
            // Replace with a fresh object instead of mutating in place so any in-flight
            // cross-pool migration holding `migratingOrig` detects this newer acquire.
            const pinOverride = this.consumePinOverride(instanceId, genAtStart);
            const updated: GovernedInstance = {
              instanceId,
              elementId,
              pool: poolKey,
              lastUsedSeq: ++this.seq,
              pinned: pinOverride ?? (opts?.pinned !== undefined ? opts.pinned : existing.pinned),
              pinSeq: existing.pinSeq ?? 0,
              evict,
            };
            this.pools[existingPool].delete(instanceId);
            map.set(instanceId, updated);
            this.instanceToPool.set(instanceId, poolKey);
            return;
          }
          // Do NOT mutate `existing` in-place while awaiting target-pool evictions:
          // source-pool eviction or `evictAll()` must still invoke the original callback.
          migratingFromPool = existingPool;
          migratingOrig = existing;
          effectivePinned = opts?.pinned !== undefined ? opts.pinned : Boolean(existing.pinned);
        }
      }

      const cap = this.poolCaps[poolKey];
      const skipped = new Set<string>();
      while (map.size >= cap) {
        let victim: GovernedInstance | null = null;
        for (const item of map.values()) {
          if (!item.pinned && !skipped.has(item.instanceId)) {
            victim = item;
            break;
          }
        }
        if (!victim) break;
        map.delete(victim.instanceId);
        this.instanceToPool.delete(victim.instanceId);
        const victimPrevGen = this.releaseGenById.get(victim.instanceId) ?? 0;
        const victimNextGen = victimPrevGen + 1;
        this.incActiveAcquire(victim.instanceId, victimNextGen);
        this.bumpReleaseGen(victim.instanceId);
        this.evictionCount += 1;
        const evictPromise = evictWithTimeout(victim.evict);
        this.inFlightEvictions.add(evictPromise);
        let evictRes: boolean | void;
        try {
          evictRes = await evictPromise;
        } finally {
          this.inFlightEvictions.delete(evictPromise);
          this.decActiveAcquire(victim.instanceId, victimNextGen);
        }
        if (evictRes === false && this.evictEpoch === epochAtStart) {
          // Victim bailed out (e.g. user expanded/interacted during poster capture):
          // re-insert it at MRU tail preserving its real pin state (or any concurrent setPinned override)
          // so note-mode pointer interaction does not permanently poison pool capacity.
          const pinOverride = this.consumePinOverride(victim.instanceId, victimPrevGen + 1);
          if (
            !this.instanceToPool.has(victim.instanceId) &&
            (this.releaseGenById.get(victim.instanceId) ?? 0) === victimPrevGen + 1
          ) {
            map.set(victim.instanceId, {
              ...victim,
              pinned: pinOverride ?? victim.pinned,
              lastUsedSeq: ++this.seq,
            });
            this.instanceToPool.set(victim.instanceId, poolKey);
          }
          skipped.add(victim.instanceId);
        } else {
          const ov = this.pendingPinOverrides.get(victim.instanceId);
          if (
            ov &&
            (ov.gen < victimNextGen ||
              (ov.gen === victimNextGen &&
                !this.hasActiveAcquireForGen(victim.instanceId, victimNextGen)))
          ) {
            this.pendingPinOverrides.delete(victim.instanceId);
          }
        }
        if (isStaleAcquire()) {
          maybeClearStalePinOverride();
          return;
        }
      }

      if (isStaleAcquire()) {
        maybeClearStalePinOverride();
        return;
      }
      if (migratingFromPool && migratingOrig) {
        if (
          this.instanceToPool.get(instanceId) !== migratingFromPool ||
          this.pools[migratingFromPool].get(instanceId) !== migratingOrig
        ) {
          // Evicted or replaced in source pool during await — do not resurrect.
          maybeClearStalePinOverride();
          return;
        }
        if (opts?.pinned === undefined || (migratingOrig.pinSeq ?? 0) > pinSeqAtStart) {
          effectivePinned = Boolean(migratingOrig.pinned);
        }
        this.pools[migratingFromPool].delete(instanceId);
      } else if (this.instanceToPool.has(instanceId)) {
        // Another pool concurrently acquired `instanceId` while we awaited eviction.
        maybeClearStalePinOverride();
        return;
      }
      const pinOverride = this.consumePinOverride(instanceId, genAtStart);
      map.set(instanceId, {
        instanceId,
        elementId,
        pool: poolKey,
        lastUsedSeq: ++this.seq,
        pinned: pinOverride ?? effectivePinned,
        pinSeq: migratingOrig?.pinSeq ?? 0,
        evict,
      });
      this.instanceToPool.set(instanceId, poolKey);
    } finally {
      this.decActiveAcquire(instanceId, genAtStart);
      if (!this.activeAcquires.has(instanceId)) {
        this.acquireSeqById.delete(instanceId);
      }
      releaseLock();
    }
  }

  private bumpReleaseGen(instanceId: string): void {
    this.releaseGenById.set(instanceId, (this.releaseGenById.get(instanceId) ?? 0) + 1);
    if (this.releaseGenById.size > 512) {
      for (const key of this.releaseGenById.keys()) {
        if (!this.activeAcquires.has(key)) {
          this.releaseGenById.delete(key);
          this.acquireSeqById.delete(key);
          if (this.releaseGenById.size <= 512) break;
        }
      }
    }
  }

  release(instanceId: string): void {
    this.bumpReleaseGen(instanceId);
    this.pendingPinOverrides.delete(instanceId);
    const poolKey = this.instanceToPool.get(instanceId);
    if (!poolKey) return;
    this.pools[poolKey].delete(instanceId);
    this.instanceToPool.delete(instanceId);
  }

  async evictAll(): Promise<void> {
    this.evictEpoch += 1;
    this.pendingPinOverrides.clear();
    for (const key of this.acquireSeqById.keys()) {
      if (!this.activeAcquires.has(key)) this.acquireSeqById.delete(key);
    }
    const poolTasks: Promise<void>[] = [];
    for (const k of ['webgl', 'heavy-wasm', 'light'] as const) {
      const items = Array.from(this.pools[k].values());
      this.pools[k].clear();
      if (items.length === 0) continue;
      const runTeardown = this.poolLocks[k]
        .catch(() => {})
        .then(async () => {
          for (const item of items) {
            this.evictionCount += 1;
            await evictWithTimeout(item.evict);
          }
        });
      const tracked = runTeardown.catch(() => {});
      this.inFlightEvictions.add(tracked);
      void tracked.finally(() => {
        this.inFlightEvictions.delete(tracked);
      });
      this.poolLocks[k] = tracked;
      poolTasks.push(runTeardown);
    }
    this.instanceToPool.clear();
    if (poolTasks.length > 0) {
      await Promise.allSettled(poolTasks);
    }
    if (this.inFlightEvictions.size > 0) {
      await Promise.allSettled(Array.from(this.inFlightEvictions));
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
