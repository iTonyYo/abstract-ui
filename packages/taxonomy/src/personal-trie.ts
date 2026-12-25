/**
 * Unified personal-data multi-tag Trie builder (zero `node:*` deps).
 * Isolates system branches (`__sys__`) from user `#tags` (`__tag__`),
 * and mounts symmetric `my-shares` / `shared` virtual subtrees without leaking private tags.
 */

import { splitTagPath, tagPathKey } from './paths.ts';
import { TaxonomyTrie } from './trie.ts';

export type PersonalResourceKind = 'doc' | 'ws' | 'saved' | 'place';

const RESOURCE_KINDS = new Set<PersonalResourceKind>(['doc', 'ws', 'saved', 'place']);

export const SYS_TRIE_PREFIX = '__sys__';
export const USER_TAG_TRIE_PREFIX = '__tag__';
export const SHARED_MOUNT_SEGMENT_PREFIX = 'mount:';

export const EDITOR_SYS_TRIE_PATHS = {
  ALL: '__sys__/all',
  MY_SHARES: '__sys__/my-shares',
  SHARED: '__sys__/shared',
  PINNED: '__sys__/pinned',
  UNCLASSIFIED: '__sys__/unclassified',
  ARCHIVE: '__sys__/archive',
  TRASH: '__sys__/trash',
} as const;

export type EditorSysTriePath =
  (typeof EDITOR_SYS_TRIE_PATHS)[keyof typeof EDITOR_SYS_TRIE_PATHS];

export function encodeResourceHandle(kind: PersonalResourceKind, id: string): string {
  const trimmed = id.trim();
  if (!trimmed) throw new Error('Resource handle id must not be empty');
  return `${kind}:${trimmed}`;
}

export function decodeResourceHandle(
  handle: string,
): { kind: PersonalResourceKind; id: string } | null {
  const sep = handle.indexOf(':');
  if (sep <= 0 || sep >= handle.length - 1) return null;
  const kind = handle.slice(0, sep) as PersonalResourceKind;
  const id = handle.slice(sep + 1).trim();
  if (!RESOURCE_KINDS.has(kind) || !id) return null;
  return { kind, id };
}

export function toUserTagTriePath(tagPath: string): string {
  const parts = splitTagPath(tagPath);
  if (parts.length === 0) return '';
  return [USER_TAG_TRIE_PREFIX, ...parts].join('/');
}

export function fromUserTagTriePath(triePath: string): string | null {
  const prefix = `${USER_TAG_TRIE_PREFIX}/`;
  if (!triePath.startsWith(prefix)) return null;
  const rest = triePath.slice(prefix.length).trim();
  return rest.length > 0 ? rest : null;
}

function safeDecodeSegment(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function encodeSharedOwnerTriePath(ownerSub: string): string {
  return `${EDITOR_SYS_TRIE_PATHS.SHARED}/${encodeURIComponent(ownerSub)}`;
}

export function encodeSharedMountTriePath(
  ownerSub: string,
  rootPathKey: string,
  subParts: ReadonlyArray<string> = [],
): string {
  const base = [
    SYS_TRIE_PREFIX,
    'shared',
    encodeURIComponent(ownerSub),
    `${SHARED_MOUNT_SEGMENT_PREFIX}${encodeURIComponent(rootPathKey)}`,
  ];
  for (const seg of subParts) {
    const trimmed = seg.trim();
    if (trimmed) base.push(trimmed);
  }
  return base.join('/');
}

export function encodeMySharesMountTriePath(
  rootPathKey: string,
  subParts: ReadonlyArray<string> = [],
): string {
  const base = [
    SYS_TRIE_PREFIX,
    'my-shares',
    `${SHARED_MOUNT_SEGMENT_PREFIX}${encodeURIComponent(rootPathKey)}`,
  ];
  for (const seg of subParts) {
    const trimmed = seg.trim();
    if (trimmed) base.push(trimmed);
  }
  return base.join('/');
}

export type ParsedSharedMountTriePath =
  | { kind: 'owner'; ownerSub: string }
  | { kind: 'mount'; ownerSub: string; rootPathKey: string; subParts: string[] };

export function parseSharedMountTriePath(triePath: string): ParsedSharedMountTriePath | null {
  const prefix = `${EDITOR_SYS_TRIE_PATHS.SHARED}/`;
  if (!triePath.startsWith(prefix)) return null;
  const parts = splitTagPath(triePath);
  if (parts.length < 3 || parts[0] !== SYS_TRIE_PREFIX || parts[1] !== 'shared') return null;
  const ownerSub = safeDecodeSegment(parts[2]!);
  if (!ownerSub) return null;
  if (parts.length === 3) {
    return { kind: 'owner', ownerSub };
  }
  const mountSeg = parts[3]!;
  if (!mountSeg.startsWith(SHARED_MOUNT_SEGMENT_PREFIX)) return null;
  const rootPathKey = safeDecodeSegment(mountSeg.slice(SHARED_MOUNT_SEGMENT_PREFIX.length));
  if (!rootPathKey) return null;
  return {
    kind: 'mount',
    ownerSub,
    rootPathKey,
    subParts: parts.slice(4),
  };
}

export interface ParsedMySharesMountTriePath {
  kind: 'mount';
  rootPathKey: string;
  subParts: string[];
}

export function parseMySharesMountTriePath(triePath: string): ParsedMySharesMountTriePath | null {
  const prefix = `${EDITOR_SYS_TRIE_PATHS.MY_SHARES}/`;
  if (!triePath.startsWith(prefix)) return null;
  const parts = splitTagPath(triePath);
  if (parts.length < 3 || parts[0] !== SYS_TRIE_PREFIX || parts[1] !== 'my-shares') return null;
  const mountSeg = parts[2]!;
  if (!mountSeg.startsWith(SHARED_MOUNT_SEGMENT_PREFIX)) return null;
  const rootPathKey = safeDecodeSegment(mountSeg.slice(SHARED_MOUNT_SEGMENT_PREFIX.length));
  if (!rootPathKey) return null;
  return {
    kind: 'mount',
    rootPathKey,
    subParts: parts.slice(3),
  };
}

export interface SharedTagMountEntry {
  id?: string;
  ownerSub: string;
  ownerName?: string;
  ownerHint?: string;
  pathKey: string;
  displayPath: string;
  role?: 'viewer' | 'editor';
}

export interface OutgoingTagMountEntry {
  id?: string;
  pathKey: string;
  displayPath: string;
  isPublic?: boolean;
  hasCollabs?: boolean;
}

export interface OwnerProfileHint {
  name?: string;
  email?: string;
  hint?: string;
}

export interface EditorDocTrieEntry {
  id: string;
  ownerId?: string;
  tags?: ReadonlyArray<string>;
  shared?: boolean;
  /** True when the current user owns this doc and explicitly shares this single doc (direct collabs/pending/link/invite). */
  sharedOut?: boolean;
  /** Override for tag-share visibility mirror; defaults to `!passwordProtected && !trashed && !archived && !excludeFromTagShare`. */
  eligibleForTagShare?: boolean;
  pinned?: boolean;
  archived?: boolean;
  trashed?: boolean;
  passwordProtected?: boolean;
  excludeFromTagShare?: boolean;
}

export interface BuildPersonalDataTrieInput {
  /** When supplied, enforces strict personal-space isolation plus symmetric `my-shares` / `shared` mounts. */
  currentUserSub?: string;
  docs?: ReadonlyArray<EditorDocTrieEntry>;
  persistedTagPaths?: ReadonlyArray<string>;
  incomingTagShares?: ReadonlyArray<SharedTagMountEntry>;
  outgoingTagShares?: ReadonlyArray<OutgoingTagMountEntry>;
  ownerProfiles?: Readonly<Record<string, OwnerProfileHint>>;
  assignments?: ReadonlyArray<{ resourceId: string; paths: ReadonlyArray<string> }>;
}

function keyMatchesPrefix(docTagKey: string, rootKey: string): boolean {
  return docTagKey === rootKey || docTagKey.startsWith(`${rootKey}/`);
}

function mergeOutermostRoots<T extends { pathKey: string }>(entries: ReadonlyArray<T>): T[] {
  if (entries.length <= 1) return entries.length === 1 ? [entries[0]!] : [];
  const sorted = [...entries].sort((a, b) => {
    const da = a.pathKey.split('/').length;
    const db = b.pathKey.split('/').length;
    if (da !== db) return da - db;
    return a.pathKey < b.pathKey ? -1 : a.pathKey > b.pathKey ? 1 : 0;
  });
  const kept: T[] = [];
  for (const item of sorted) {
    if (!item.pathKey) continue;
    if (kept.some((r) => keyMatchesPrefix(item.pathKey, r.pathKey))) continue;
    kept.push(item);
  }
  return kept;
}

export function maskEmailHint(email?: string): string | undefined {
  if (!email) return undefined;
  const trimmed = email.trim();
  const at = trimmed.indexOf('@');
  if (at <= 0 || at >= trimmed.length - 1) return undefined;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (local.length <= 1) return `${local}***@${domain}`;
  return `${local[0]}***@${domain}`;
}

function buildOwnerDisplayLabels(
  ownerSubs: ReadonlyArray<string>,
  profiles: Readonly<Record<string, OwnerProfileHint>>,
  shareFallbackNames: ReadonlyMap<string, { name?: string; hint?: string }>,
): Map<string, string> {
  const uniqueSubs = Array.from(new Set(ownerSubs));
  const rawNames = new Map<string, string>();
  const byNameKey = new Map<string, string[]>();

  for (const sub of uniqueSubs) {
    const prof = profiles[sub];
    const fb = shareFallbackNames.get(sub);
    const name = (prof?.name || fb?.name || '').trim() || sub.slice(0, 6);
    rawNames.set(sub, name);
    const nameKey = name.toLowerCase();
    const list = byNameKey.get(nameKey);
    if (list) list.push(sub);
    else byNameKey.set(nameKey, [sub]);
  }

  const out = new Map<string, string>();
  for (const [nameKey, subs] of byNameKey) {
    void nameKey;
    if (subs.length === 1) {
      const sub = subs[0]!;
      out.set(sub, `@${rawNames.get(sub)!}`);
      continue;
    }
    const hints = new Map<string, string>();
    const hintCounts = new Map<string, number>();
    for (const sub of subs) {
      const prof = profiles[sub];
      const fb = shareFallbackNames.get(sub);
      const hint =
        prof?.hint?.trim() ||
        fb?.hint?.trim() ||
        maskEmailHint(prof?.email) ||
        (sub.length > 8 ? sub.slice(-6) : sub);
      hints.set(sub, hint);
      hintCounts.set(hint, (hintCounts.get(hint) ?? 0) + 1);
    }
    for (const sub of subs) {
      const name = rawNames.get(sub)!;
      const hint = hints.get(sub)!;
      const finalHint = (hintCounts.get(hint) ?? 0) > 1 ? sub : hint;
      out.set(sub, `@${name} (${finalHint})`);
    }
  }
  return out;
}

export function buildPersonalDataTrie(input: BuildPersonalDataTrieInput): TaxonomyTrie {
  const trie = new TaxonomyTrie();

  for (const sysPath of Object.values(EDITOR_SYS_TRIE_PATHS)) {
    trie.ensurePath(splitTagPath(sysPath));
  }

  for (const rawTagPath of input.persistedTagPaths ?? []) {
    if (typeof rawTagPath !== 'string' || !rawTagPath) continue;
    const namespaced = toUserTagTriePath(rawTagPath);
    if (namespaced) trie.ensurePath(splitTagPath(namespaced));
  }

  const currentUserSub = input.currentUserSub?.trim() || '';
  if (!currentUserSub) {
    // Legacy compatibility mode (no currentUserSub supplied).
    for (const doc of input.docs ?? []) {
      const id = doc.id?.trim();
      if (!id) continue;
      const handle = encodeResourceHandle('doc', id);
      if (doc.trashed) {
        trie.addResource(handle, splitTagPath(EDITOR_SYS_TRIE_PATHS.TRASH));
        continue;
      }
      if (doc.archived) {
        trie.addResource(handle, splitTagPath(EDITOR_SYS_TRIE_PATHS.ARCHIVE));
      } else {
        trie.addResource(handle, splitTagPath(EDITOR_SYS_TRIE_PATHS.ALL));
      }
      if (doc.shared) {
        trie.addResource(handle, splitTagPath(EDITOR_SYS_TRIE_PATHS.SHARED));
      }
      if (doc.pinned) {
        trie.addResource(handle, splitTagPath(EDITOR_SYS_TRIE_PATHS.PINNED));
      }
      let boundAnyUserTag = false;
      for (const rawTag of doc.tags ?? []) {
        const parts = splitTagPath(rawTag);
        if (parts.length === 0) continue;
        trie.addResource(handle, [USER_TAG_TRIE_PREFIX, ...parts]);
        boundAnyUserTag = true;
      }
      if (!boundAnyUserTag && !doc.archived) {
        trie.addResource(handle, splitTagPath(EDITOR_SYS_TRIE_PATHS.UNCLASSIFIED));
      }
    }

    for (const assignment of input.assignments ?? []) {
      const resourceId = assignment.resourceId?.trim();
      if (!resourceId) continue;
      for (const rawPath of assignment.paths ?? []) {
        const parts = splitTagPath(rawPath);
        if (parts.length === 0) continue;
        trie.addResource(resourceId, parts);
      }
    }
    return trie;
  }

  // Strict multi-user symmetric mode.
  const tagMetaCache = new Map<
    string,
    { parts: string[]; userTagParts: string[]; key: string }
  >();
  const getTagMeta = (raw: string) => {
    let cached = tagMetaCache.get(raw);
    if (cached !== undefined) return cached;
    const parts = splitTagPath(raw);
    cached = {
      parts,
      userTagParts: parts.length > 0 ? [USER_TAG_TRIE_PREFIX, ...parts] : [],
      key: parts.length > 0 ? tagPathKey(raw) : '',
    };
    tagMetaCache.set(raw, cached);
    return cached;
  };

  // Ensure outgoing tag shares stay visible under personal `__tag__` even when 0 docs match.
  const outgoingRoots = mergeOutermostRoots(
    (input.outgoingTagShares ?? []).filter((s) => Boolean(s.pathKey)),
  );
  const outgoingMountPartsByKey = new Map<string, { rootDepth: number; mountParts: string[] }>();
  for (const s of input.outgoingTagShares ?? []) {
    const namespaced = toUserTagTriePath(s.displayPath || s.pathKey);
    if (namespaced) trie.ensurePath(splitTagPath(namespaced));
  }
  for (const root of outgoingRoots) {
    const mountParts = [
      SYS_TRIE_PREFIX,
      'my-shares',
      `${SHARED_MOUNT_SEGMENT_PREFIX}${encodeURIComponent(root.pathKey)}`,
    ];
    trie.ensurePath(mountParts);
    trie.setDisplayLabel(mountParts, root.displayPath || root.pathKey);
    outgoingMountPartsByKey.set(root.pathKey, {
      rootDepth: root.pathKey.split('/').filter(Boolean).length,
      mountParts,
    });
  }

  // Prepare incoming tag-share mounts grouped by ownerSub with ancestor dedupe.
  const incomingRawByOwner = new Map<string, SharedTagMountEntry[]>();
  const shareFallbackNames = new Map<string, { name?: string; hint?: string }>();
  for (const s of input.incomingTagShares ?? []) {
    if (!s.ownerSub || s.ownerSub === currentUserSub || !s.pathKey) continue;
    let list = incomingRawByOwner.get(s.ownerSub);
    if (!list) {
      list = [];
      incomingRawByOwner.set(s.ownerSub, list);
    }
    list.push(s);
    if ((s.ownerName || s.ownerHint) && !shareFallbackNames.has(s.ownerSub)) {
      shareFallbackNames.set(s.ownerSub, { name: s.ownerName, hint: s.ownerHint });
    }
  }

  const allIncomingOwnerSubs: string[] = Array.from(incomingRawByOwner.keys());
  for (const doc of input.docs ?? []) {
    if (doc.ownerId && doc.ownerId !== currentUserSub && !doc.trashed) {
      allIncomingOwnerSubs.push(doc.ownerId);
    }
  }
  const ownerLabels = buildOwnerDisplayLabels(
    allIncomingOwnerSubs,
    input.ownerProfiles ?? {},
    shareFallbackNames,
  );

  const mergedIncomingByOwner = new Map<
    string,
    Array<{ root: SharedTagMountEntry; rootDepth: number; mountParts: string[] }>
  >();
  const ownerPartsBySub = new Map<string, string[]>();

  for (const [ownerSub, entries] of incomingRawByOwner) {
    const encOwner = encodeURIComponent(ownerSub);
    const ownerParts = [SYS_TRIE_PREFIX, 'shared', encOwner];
    trie.ensurePath(ownerParts);
    trie.setDisplayLabel(ownerParts, ownerLabels.get(ownerSub) ?? `@${ownerSub.slice(0, 6)}`);
    ownerPartsBySub.set(ownerSub, ownerParts);

    const merged = mergeOutermostRoots(entries);
    const compiled = merged.map((root) => {
      const mountParts = [
        SYS_TRIE_PREFIX,
        'shared',
        encOwner,
        `${SHARED_MOUNT_SEGMENT_PREFIX}${encodeURIComponent(root.pathKey)}`,
      ];
      trie.ensurePath(mountParts);
      trie.setDisplayLabel(mountParts, root.displayPath || root.pathKey);
      return {
        root,
        rootDepth: root.pathKey.split('/').filter(Boolean).length,
        mountParts,
      };
    });
    mergedIncomingByOwner.set(ownerSub, compiled);
  }

  const mySharesRootParts = [SYS_TRIE_PREFIX, 'my-shares'];
  const allParts = splitTagPath(EDITOR_SYS_TRIE_PATHS.ALL);
  const pinnedParts = splitTagPath(EDITOR_SYS_TRIE_PATHS.PINNED);
  const unclassifiedParts = splitTagPath(EDITOR_SYS_TRIE_PATHS.UNCLASSIFIED);
  const archiveParts = splitTagPath(EDITOR_SYS_TRIE_PATHS.ARCHIVE);
  const trashParts = splitTagPath(EDITOR_SYS_TRIE_PATHS.TRASH);

  for (const doc of input.docs ?? []) {
    const id = doc.id?.trim();
    if (!id) continue;
    const handle = `doc:${id}`;
    const isOwned = doc.ownerId === currentUserSub;
    const tagEligible =
      doc.eligibleForTagShare ??
      (!doc.passwordProtected && !doc.trashed && !doc.archived && !doc.excludeFromTagShare);

    if (isOwned) {
      // Iron Law 1: Personal workspace strictly contains owned documents only.
      if (doc.trashed) {
        trie.addResource(handle, trashParts);
        continue;
      }
      if (doc.archived) {
        trie.addResource(handle, archiveParts);
      } else {
        trie.addResource(handle, allParts);
      }
      if (doc.pinned) {
        trie.addResource(handle, pinnedParts);
      }
      let boundAnyUserTag = false;
      for (const rawTag of doc.tags ?? []) {
        const metaTag = getTagMeta(rawTag);
        if (metaTag.parts.length === 0) continue;
        trie.addResource(handle, metaTag.userTagParts);
        boundAnyUserTag = true;

        // Iron Law 3: `my-shares` tag mounts mirror only eligible owned docs.
        if (tagEligible && outgoingRoots.length > 0) {
          const docTagKey = metaTag.key;
          if (!docTagKey) continue;
          for (const root of outgoingRoots) {
            if (!keyMatchesPrefix(docTagKey, root.pathKey)) continue;
            const meta = outgoingMountPartsByKey.get(root.pathKey)!;
            const subParts = metaTag.parts.slice(meta.rootDepth);
            trie.addResource(handle, [...meta.mountParts, ...subParts]);
          }
        }
      }
      if (!boundAnyUserTag && !doc.archived) {
        trie.addResource(handle, unclassifiedParts);
      }
      if (doc.sharedOut) {
        trie.addResource(handle, mySharesRootParts);
      }
      continue;
    }

    // Foreign document: Iron Law 2 (`__sys__/shared`).
    if (!doc.ownerId || doc.trashed) continue;
    let ownerParts = ownerPartsBySub.get(doc.ownerId);
    if (!ownerParts) {
      const encOwner = encodeURIComponent(doc.ownerId);
      ownerParts = [SYS_TRIE_PREFIX, 'shared', encOwner];
      trie.ensurePath(ownerParts);
      trie.setDisplayLabel(ownerParts, ownerLabels.get(doc.ownerId) ?? `@${doc.ownerId.slice(0, 6)}`);
      ownerPartsBySub.set(doc.ownerId, ownerParts);
    }

    const ownerRoots = tagEligible ? mergedIncomingByOwner.get(doc.ownerId) : undefined;
    let boundToTagMount = false;
    if (ownerRoots && ownerRoots.length > 0) {
      for (const rawTag of doc.tags ?? []) {
        const metaTag = getTagMeta(rawTag);
        if (metaTag.parts.length === 0) continue;
        const docTagKey = metaTag.key;
        if (!docTagKey) continue;
        for (const entry of ownerRoots) {
          if (!keyMatchesPrefix(docTagKey, entry.root.pathKey)) continue;
          const subParts = metaTag.parts.slice(entry.rootDepth);
          trie.addResource(handle, [...entry.mountParts, ...subParts]);
          boundToTagMount = true;
        }
      }
    }
    if (!boundToTagMount) {
      // Single-doc share (or excluded/password/archived direct share): bind ONLY at owner root, never expand tags.
      trie.addResource(handle, ownerParts);
    }
  }

  for (const assignment of input.assignments ?? []) {
    const resourceId = assignment.resourceId?.trim();
    if (!resourceId) continue;
    for (const rawPath of assignment.paths ?? []) {
      const parts = splitTagPath(rawPath);
      if (parts.length === 0) continue;
      trie.addResource(resourceId, parts);
    }
  }

  return trie;
}
