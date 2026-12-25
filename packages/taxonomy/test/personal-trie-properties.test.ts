import { describe, expect, test } from 'bun:test';
import {
  buildPersonalDataTrie,
  decodeResourceHandle,
  EDITOR_SYS_TRIE_PATHS,
  encodeMySharesMountTriePath,
  encodeSharedMountTriePath,
  encodeSharedOwnerTriePath,
  splitTagPath,
  type EditorDocTrieEntry,
  type OutgoingTagMountEntry,
  type SharedTagMountEntry,
} from '../src/index.ts';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function keyMatchesPrefix(docTagKey: string, rootKey: string): boolean {
  return docTagKey === rootKey || docTagKey.startsWith(`${rootKey}/`);
}

const TAG_POOL = [
  '3D',
  '3D/工艺',
  '3D/工艺/SLA',
  '3D/耗材',
  '3D打印',
  '旅行',
  '旅行/云南',
  '旅行/云南/滇西',
  '私密',
  'work/plan',
];

describe('@qipao/taxonomy property-based tests (seeded mulberry32)', () => {
  test('Property 3: 600 random multi-user graphs preserve personal isolation, MY_SHARES exact mirror, and unexpanded single-doc shares', () => {
    const rng = mulberry32(0x51a9c0de);
    const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;

    for (let iter = 0; iter < 600; iter += 1) {
      const userCount = 2 + Math.floor(rng() * 5); // 2..6 users
      const users = Array.from({ length: userCount }, (_, i) => `u${i}`);
      const me = users[0]!;
      const docCount = 4 + Math.floor(rng() * 14);

      const docs: EditorDocTrieEntry[] = [];
      const outgoingTagShares: OutgoingTagMountEntry[] = [];
      const incomingTagShares: SharedTagMountEntry[] = [];

      const shareCount = Math.floor(rng() * 6);
      for (let s = 0; s < shareCount; s += 1) {
        const tag = pick(TAG_POOL);
        const pk = tag.toLowerCase();
        outgoingTagShares.push({ pathKey: pk, displayPath: tag, isPublic: rng() < 0.5 });
      }
      const inShareCount = Math.floor(rng() * 8);
      for (let s = 0; s < inShareCount; s += 1) {
        const owner = users[1 + Math.floor(rng() * (userCount - 1))]!;
        const tag = pick(TAG_POOL);
        const pk = tag.toLowerCase();
        incomingTagShares.push({
          ownerSub: owner,
          pathKey: pk,
          displayPath: tag,
          role: rng() < 0.5 ? 'editor' : 'viewer',
        });
      }

      for (let i = 0; i < docCount; i += 1) {
        const ownerId = pick(users);
        const tagsLen = Math.floor(rng() * 4);
        const tags = Array.from({ length: tagsLen }, () => pick(TAG_POOL));
        docs.push({
          id: `d${i}`,
          ownerId,
          tags,
          sharedOut: ownerId === me && rng() < 0.25,
          pinned: rng() < 0.2,
          archived: rng() < 0.2,
          trashed: rng() < 0.15,
          passwordProtected: rng() < 0.15,
          excludeFromTagShare: rng() < 0.2,
        });
      }

      const trie = buildPersonalDataTrie({
        currentUserSub: me,
        docs,
        incomingTagShares,
        outgoingTagShares,
      });

      const docById = new Map(docs.map((d) => [d.id, d]));
      const idsAt = (path: string) =>
        new Set(
          trie
            .resourcesUnder(splitTagPath(path))
            .map((h) => decodeResourceHandle(h)?.id)
            .filter((x): x is string => Boolean(x)),
        );

      // 1) Personal views strictly contain only ownerId === me
      for (const sys of [
        EDITOR_SYS_TRIE_PATHS.ALL,
        EDITOR_SYS_TRIE_PATHS.PINNED,
        EDITOR_SYS_TRIE_PATHS.UNCLASSIFIED,
        EDITOR_SYS_TRIE_PATHS.ARCHIVE,
        EDITOR_SYS_TRIE_PATHS.TRASH,
      ]) {
        for (const id of idsAt(sys)) {
          expect(docById.get(id)?.ownerId).toBe(me);
        }
      }
      for (const id of idsAt('__tag__')) {
        expect(docById.get(id)?.ownerId).toBe(me);
      }

      // 2) MY_SHARES exact mirror equals eligible tag-matched owned docs ∪ non-trashed sharedOut owned docs
      const expectedMyShares = new Set<string>();
      for (const d of docs) {
        if (d.ownerId !== me || d.trashed) continue;
        if (d.sharedOut) {
          expectedMyShares.add(d.id);
          continue;
        }
        const eligible = !d.passwordProtected && !d.trashed && !d.archived && !d.excludeFromTagShare;
        if (
          eligible &&
          (d.tags ?? []).some((t) =>
            outgoingTagShares.some((s) => keyMatchesPrefix(t.toLowerCase(), s.pathKey)),
          )
        ) {
          expectedMyShares.add(d.id);
        }
      }
      expect(idsAt(EDITOR_SYS_TRIE_PATHS.MY_SHARES)).toEqual(expectedMyShares);

      // 3) Every doc under SHARED has ownerId !== me && !trashed
      for (const id of idsAt(EDITOR_SYS_TRIE_PATHS.SHARED)) {
        const d = docById.get(id)!;
        expect(d.ownerId).not.toBe(me);
        expect(Boolean(d.trashed)).toBe(false);
      }

      // 4) Single-doc-only foreign docs (no eligible incoming tag-share match) never appear in any mount:* node
      for (const d of docs) {
        if (d.ownerId === me || d.trashed) continue;
        const eligible = !d.passwordProtected && !d.trashed && !d.archived && !d.excludeFromTagShare;
        const matchesIncoming =
          eligible &&
          (d.tags ?? []).some((t) =>
            incomingTagShares.some(
              (s) => s.ownerSub === d.ownerId && keyMatchesPrefix(t.toLowerCase(), s.pathKey),
            ),
          );
        const ownerPath = encodeSharedOwnerTriePath(d.ownerId!);
        expect(idsAt(ownerPath).has(d.id)).toBe(true);
        const ownerNode = trie.navigate(splitTagPath(ownerPath));
        for (const child of ownerNode?.children.values() ?? []) {
          const bound = child.resourceCounts.has(`doc:${d.id}`);
          if (!matchesIncoming) {
            expect(bound).toBe(false);
          }
        }
        // Check mounted paths parse cleanly
        for (const child of ownerNode?.children.values() ?? []) {
          expect(child.path.startsWith(`${ownerPath}/mount:`)).toBe(true);
        }
      }

      // 5) Outgoing mounts never leak ineligible docs
      const mySharesNode = trie.navigate(splitTagPath(EDITOR_SYS_TRIE_PATHS.MY_SHARES));
      for (const child of mySharesNode?.children.values() ?? []) {
        expect(child.path.startsWith(encodeMySharesMountTriePath('').slice(0, -6))).toBe(true);
        for (const h of child.resourceCounts.keys()) {
          const id = decodeResourceHandle(h)!.id;
          const d = docById.get(id)!;
          expect(d.ownerId).toBe(me);
          expect(Boolean(d.passwordProtected)).toBe(false);
          expect(Boolean(d.trashed)).toBe(false);
          expect(Boolean(d.archived)).toBe(false);
          expect(Boolean(d.excludeFromTagShare)).toBe(false);
        }
      }
      // Also touch encodeSharedMountTriePath so helper import stays verified
      void encodeSharedMountTriePath('u1', '3d');
    }
  });
});
