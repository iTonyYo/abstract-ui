/**
 * Bounded O(1) Ordered-Map LRU mirror cache & synchronous UI preference store for `qipao.mermaid`.
 *
 * Security & zero-flicker invariants:
 * - UI preferences (`paneMode`, `splitOrder`, `splitRatio`, `look`, `noteHeight`) are read
 *   synchronously in `useState(() => readMermaidUiPrefs(blockKey, isProtected))` — zero post-paint jump.
 * - Protected docs (`isProtected === true`) NEVER read or write RAM or disk mirrors/prefs.
 * - Memory mirror map enforces BOTH max entry count (24) and max total bytes (1.2 MB) in O(1)
 *   with delete-before-set LRU promotion.
 * - Disk mirrors enforce a global entry cap (24) evicting oldest `updatedAt`.
 */

export type MermaidPaneMode = 'preview' | 'split' | 'code';
export type MermaidSplitOrder = 'code-left' | 'preview-left';
export type MermaidLook = 'handDrawn' | 'classic';

export interface MermaidUiPrefs {
  paneMode: MermaidPaneMode;
  splitOrder: MermaidSplitOrder;
  splitRatio: number;
  look: MermaidLook;
  noteHeight: number;
}

export const DEFAULT_MERMAID_PREFS: MermaidUiPrefs = {
  paneMode: 'preview',
  splitOrder: 'code-left',
  splitRatio: 0.38,
  look: 'handDrawn',
  noteHeight: 380,
};

const PREFS_PREFIX = 'qipao-mermaid:prefs:';
const MIRROR_PREFIX = 'qipao-mermaid:mirror:';
const MIRROR_INDEX_KEY = 'qipao-mermaid:mirror-index';
const MAX_MIRROR_ENTRIES = 24;
const MAX_DISK_MIRROR_ENTRIES = 24;
const MAX_MIRROR_TOTAL_BYTES = 1_200_000;
const MAX_SINGLE_MIRROR_BYTES = 65_000;
const SAFE_MIRROR_RE = /^data:image\/(?:webp|png);base64,[A-Za-z0-9+/=]+$/;

let diskMirrorIndexCache: Record<string, number> | null = null;
let storageListenerAttached = false;

function rebuildDiskMirrorIndexFromStorage(): Record<string, number> {
  const idx: Record<string, number> = {};
  if (typeof window === 'undefined') return idx;
  try {
    const prevRaw = window.localStorage.getItem(MIRROR_INDEX_KEY);
    const prevMap: Record<string, number> = {};
    if (prevRaw) {
      const parsed = JSON.parse(prevRaw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (k.startsWith(MIRROR_PREFIX) && typeof v === 'number' && Number.isFinite(v)) {
            prevMap[k] = v;
          }
        }
      }
    }
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(MIRROR_PREFIX)) {
        idx[k] = prevMap[k] ?? 0;
      }
    }
  } catch {
    // ignore storage errors
  }
  diskMirrorIndexCache = idx;
  return idx;
}

function attachCrossTabStorageListener(): void {
  if (storageListenerAttached || typeof window === 'undefined') return;
  storageListenerAttached = true;
  window.addEventListener('storage', (ev: StorageEvent) => {
    if (ev.key === null) {
      clearMermaidMemoryCaches();
      return;
    }
    if (ev.key === MIRROR_INDEX_KEY || ev.key.startsWith(PREFS_PREFIX)) {
      diskMirrorIndexCache = null;
      return;
    }
    if (ev.key.startsWith(MIRROR_PREFIX)) {
      diskMirrorIndexCache = null;
      const blockKey = ev.key.slice(MIRROR_PREFIX.length);
      const entry = memoryMirrors.get(blockKey);
      if (entry) {
        memoryMirrors.delete(blockKey);
        memoryMirrorBytes = Math.max(0, memoryMirrorBytes - entry.bytes);
      }
      if (ev.newValue === null) {
        for (const fn of highlightCacheClearListeners) {
          try {
            fn();
          } catch {
            // ignore
          }
        }
      }
    }
  });
}

function readDiskMirrorIndex(forceFresh = false): Record<string, number> {
  attachCrossTabStorageListener();
  if (!forceFresh && diskMirrorIndexCache) return diskMirrorIndexCache;
  const idx: Record<string, number> = {};
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(MIRROR_INDEX_KEY);
      let loaded = false;
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
              if (k.startsWith(MIRROR_PREFIX) && typeof v === 'number' && Number.isFinite(v)) {
                idx[k] = v;
              }
            }
            loaded = true;
          }
        } catch {
          loaded = false;
        }
      }
      if (!loaded) {
        // Bootstrap/rebuild if index is missing or corrupted so existing mirrors are never orphaned.
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith(MIRROR_PREFIX)) idx[k] = 0;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  diskMirrorIndexCache = idx;
  return idx;
}

function writeDiskMirrorIndex(idx: Record<string, number>): boolean {
  diskMirrorIndexCache = idx;
  if (typeof window === 'undefined') return true;
  try {
    window.localStorage.setItem(MIRROR_INDEX_KEY, JSON.stringify(idx));
    return true;
  } catch {
    diskMirrorIndexCache = null;
    return false;
  }
}

interface MirrorEntry {
  fp: string;
  dataUrl: string;
  bytes: number;
  updatedAt: number;
}

const memoryMirrors = new Map<string, MirrorEntry>();
let memoryMirrorBytes = 0;
const highlightCacheClearListeners = new Set<() => void>();
const sessionCacheClearListeners = new Set<() => void>();

export function registerMermaidHighlightClearer(fn: () => void): () => void {
  highlightCacheClearListeners.add(fn);
  return () => {
    highlightCacheClearListeners.delete(fn);
  };
}

export function registerElementSessionCacheClearer(fn: () => void): () => void {
  sessionCacheClearListeners.add(fn);
  return () => {
    sessionCacheClearListeners.delete(fn);
  };
}

function evictOverflow(): void {
  while (
    (memoryMirrors.size > MAX_MIRROR_ENTRIES || memoryMirrorBytes > MAX_MIRROR_TOTAL_BYTES) &&
    memoryMirrors.size > 0
  ) {
    const oldestKey = memoryMirrors.keys().next().value;
    if (oldestKey === undefined) break;
    const entry = memoryMirrors.get(oldestKey);
    memoryMirrors.delete(oldestKey);
    if (entry) memoryMirrorBytes = Math.max(0, memoryMirrorBytes - entry.bytes);
  }
}

function pruneDiskMirrors(
  maxKeep = MAX_DISK_MIRROR_ENTRIES,
  incomingKey?: string,
  scanAll = false,
): void {
  if (typeof window === 'undefined') return;
  try {
    const idx = scanAll ? rebuildDiskMirrorIndexFromStorage() : readDiskMirrorIndex(true);
    const entries = Object.entries(idx);
    const needRoom = incomingKey && !(incomingKey in idx) ? 1 : 0;
    if (entries.length + needRoom <= maxKeep) return;
    entries.sort((a, b) => a[1] - b[1]);
    const target = Math.max(0, maxKeep - needRoom);
    const excess = entries.length - target;
    for (let i = 0; i < excess; i += 1) {
      const k = entries[i]![0];
      window.localStorage.removeItem(k);
      delete idx[k];
    }
    writeDiskMirrorIndex(idx);
  } catch {
    // ignore storage errors
  }
}

export function clearMermaidMemoryCaches(): void {
  memoryMirrors.clear();
  memoryMirrorBytes = 0;
  diskMirrorIndexCache = null;
  for (const fn of highlightCacheClearListeners) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
  for (const fn of sessionCacheClearListeners) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

export function purgeMermaidDocCaches(docId: string): void {
  if (!docId) return;
  const prefixes = [`${docId}:`, `popup:${docId}:`];
  for (const key of Array.from(memoryMirrors.keys())) {
    if (prefixes.some((p) => key.startsWith(p))) {
      const entry = memoryMirrors.get(key);
      memoryMirrors.delete(key);
      if (entry) memoryMirrorBytes = Math.max(0, memoryMirrorBytes - entry.bytes);
    }
  }
  // Immediately wipe cached highlighted lines AND doc/token RAM caches on lock/relock.
  for (const fn of highlightCacheClearListeners) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
  for (const fn of sessionCacheClearListeners) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
  if (typeof window === 'undefined') return;
  try {
    const idx = readDiskMirrorIndex(true);
    let idxDirty = false;
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (
        (k.startsWith(MIRROR_PREFIX) &&
          prefixes.some((p) => k.slice(MIRROR_PREFIX.length).startsWith(p))) ||
        (k.startsWith(PREFS_PREFIX) &&
          prefixes.some((p) => k.slice(PREFS_PREFIX.length).startsWith(p)))
      ) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      window.localStorage.removeItem(k);
      if (k in idx) {
        delete idx[k];
        idxDirty = true;
      }
    }
    if (idxDirty) writeDiskMirrorIndex(idx);
  } catch {
    // ignore storage errors
  }
}

export function clampSplitRatio(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_MERMAID_PREFS.splitRatio;
  return Math.max(0.2, Math.min(0.75, Math.round(raw * 1000) / 1000));
}

export function clampMermaidHeight(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_MERMAID_PREFS.noteHeight;
  return Math.max(260, Math.min(960, Math.round(raw)));
}

export function readMermaidUiPrefs(blockKey: string, isProtected = false): MermaidUiPrefs {
  attachCrossTabStorageListener();
  if (!blockKey || isProtected || typeof window === 'undefined') return DEFAULT_MERMAID_PREFS;
  try {
    const raw = window.localStorage.getItem(`${PREFS_PREFIX}${blockKey}`);
    if (!raw) return DEFAULT_MERMAID_PREFS;
    const p = JSON.parse(raw) as Partial<MermaidUiPrefs>;
    const paneMode: MermaidPaneMode =
      p.paneMode === 'code' || p.paneMode === 'split' || p.paneMode === 'preview'
        ? p.paneMode
        : DEFAULT_MERMAID_PREFS.paneMode;
    const splitOrder: MermaidSplitOrder =
      p.splitOrder === 'preview-left' || p.splitOrder === 'code-left'
        ? p.splitOrder
        : DEFAULT_MERMAID_PREFS.splitOrder;
    const look: MermaidLook =
      p.look === 'classic' || p.look === 'handDrawn' ? p.look : DEFAULT_MERMAID_PREFS.look;
    return {
      paneMode,
      splitOrder,
      splitRatio: clampSplitRatio(p.splitRatio),
      look,
      noteHeight: clampMermaidHeight(p.noteHeight),
    };
  } catch {
    return DEFAULT_MERMAID_PREFS;
  }
}

export function writeMermaidUiPrefs(blockKey: string, prefs: MermaidUiPrefs, isProtected = false): void {
  if (!blockKey || isProtected || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${PREFS_PREFIX}${blockKey}`, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

export function readMermaidMirrorSync(
  blockKey: string,
  expectedFp?: string,
  isProtected = false,
): string | null {
  attachCrossTabStorageListener();
  if (!blockKey || isProtected) return null;
  const mem = memoryMirrors.get(blockKey);
  if (mem && (!expectedFp || mem.fp === expectedFp)) {
    memoryMirrors.delete(blockKey);
    memoryMirrors.set(blockKey, mem);
    return mem.dataUrl;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${MIRROR_PREFIX}${blockKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MirrorEntry>;
    if (
      typeof parsed.dataUrl !== 'string' ||
      parsed.dataUrl.length > MAX_SINGLE_MIRROR_BYTES ||
      !SAFE_MIRROR_RE.test(parsed.dataUrl)
    ) {
      return null;
    }
    if (expectedFp && parsed.fp !== expectedFp) {
      return null;
    }
    const entry: MirrorEntry = {
      fp: typeof parsed.fp === 'string' ? parsed.fp : '',
      dataUrl: parsed.dataUrl,
      bytes: parsed.dataUrl.length,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
    const prev = memoryMirrors.get(blockKey);
    if (prev) {
      memoryMirrorBytes = Math.max(0, memoryMirrorBytes - prev.bytes);
      memoryMirrors.delete(blockKey);
    }
    memoryMirrors.set(blockKey, entry);
    memoryMirrorBytes += entry.bytes;
    evictOverflow();
    return entry.dataUrl;
  } catch {
    return null;
  }
}

export function writeMermaidMirror(
  blockKey: string,
  fp: string,
  dataUrl: string,
  isProtected = false,
): void {
  if (
    isProtected ||
    !blockKey ||
    !dataUrl ||
    dataUrl.length > MAX_SINGLE_MIRROR_BYTES ||
    !SAFE_MIRROR_RE.test(dataUrl)
  ) {
    return;
  }
  const now = Date.now();
  const prev = memoryMirrors.get(blockKey);
  if (prev) {
    memoryMirrorBytes = Math.max(0, memoryMirrorBytes - prev.bytes);
    memoryMirrors.delete(blockKey);
  }
  const entry: MirrorEntry = { fp, dataUrl, bytes: dataUrl.length, updatedAt: now };
  memoryMirrors.set(blockKey, entry);
  memoryMirrorBytes += entry.bytes;
  evictOverflow();

  if (typeof window === 'undefined') return;
  const fullKey = `${MIRROR_PREFIX}${blockKey}`;
  const serialized = JSON.stringify({ fp, dataUrl, updatedAt: now });
  try {
    pruneDiskMirrors(MAX_DISK_MIRROR_ENTRIES, fullKey);
    window.localStorage.setItem(fullKey, serialized);
    const idx = readDiskMirrorIndex(true);
    idx[fullKey] = now;
    const entries = Object.entries(idx);
    if (entries.length > MAX_DISK_MIRROR_ENTRIES) {
      entries.sort((a, b) => a[1] - b[1]);
      let remaining = entries.length;
      for (const [oldKey] of entries) {
        if (remaining <= MAX_DISK_MIRROR_ENTRIES) break;
        if (oldKey === fullKey) continue;
        delete idx[oldKey];
        remaining -= 1;
        try {
          window.localStorage.removeItem(oldKey);
        } catch {
          // ignore
        }
      }
    }
    if (!writeDiskMirrorIndex(idx)) {
      window.localStorage.removeItem(fullKey);
      throw new Error('mirror index write failed');
    }
  } catch {
    // Rebuild index from storage to reclaim cross-tab orphans, then retry after evicting half.
    try {
      pruneDiskMirrors(Math.max(1, Math.floor(MAX_DISK_MIRROR_ENTRIES / 2)), fullKey, true);
      window.localStorage.setItem(fullKey, serialized);
      const idx = readDiskMirrorIndex(true);
      idx[fullKey] = now;
      if (!writeDiskMirrorIndex(idx)) {
        window.localStorage.removeItem(fullKey);
      }
    } catch {
      // ignore unrecoverable quota errors
    }
  }
}
