import { describe, expect, test } from 'bun:test';
import {
  buildPersonalDataTrie,
  decodeResourceHandle,
  EDITOR_SYS_TRIE_PATHS,
  encodeMySharesMountTriePath,
  encodeSharedMountTriePath,
  encodeSharedOwnerTriePath,
  splitTagPath,
  TaxonomyTrie,
  type EditorDocTrieEntry,
  type OutgoingTagMountEntry,
  type SharedTagMountEntry,
} from '../src/index.ts';
import { tsTaxonomyBitmapEngine } from '../src/roaring-ts.ts';
import { selectTaxonomyEngine } from '../src/node.ts';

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

  test('R26 P2-C9: TaxonomyTrie.pruneEmpty ignores nonexistent paths safely', () => {
    const trie = new TaxonomyTrie();
    expect(() => trie.pruneEmpty(['nonexistent'])).not.toThrow();
    expect(() => trie.pruneEmpty(['a', 'b', 'c'])).not.toThrow();
  });

  test('R27: pruneEmpty trims & cascades ancestors, addResource validates atomically, and roaring limits match (TS === WASM)', () => {
    const trie = new TaxonomyTrie();
    expect(trie.addResource('doc:1', ['work', 'proj', 'alpha'])).toBe(true);
    expect(trie.removeResource('doc:1', ['work', 'proj', 'alpha'])).toBe(true);
    trie.pruneEmpty([' work ', ' proj ', ' alpha ']);
    expect(trie.root.children.has('work')).toBe(false);

    // Invalid trailing segment must not mutate children with leading valid segment
    const trie2 = new TaxonomyTrie();
    expect(trie2.addResource('doc:2', ['valid', '   '])).toBe(false);
    expect(trie2.root.children.has('valid')).toBe(false);

    // Roaring TS === WASM: > 1024 B UTF-8 path rejected & non-finite/huge offset/limit aligned
    const wasmEngine = selectTaxonomyEngine({ mode: 'on' }).engine;
    const tooLong = '中'.repeat(342); // 1026 UTF-8 bytes
    for (const eng of [tsTaxonomyBitmapEngine, wasmEngine]) {
      const idx = eng.create();
      try {
        expect(() => idx.ensurePaths([tooLong])).toThrow();
        expect(() => idx.bindBatch([{ handle: 'doc:1', path: tooLong }])).toThrow();
        idx.ensurePaths(['work']);
        idx.bindBatch([
          { handle: 'doc:1', path: 'work' },
          { handle: 'doc:2', path: 'work' },
          { handle: 'doc:3', path: 'work' },
        ]);
        expect(idx.queryFacet({ allOf: ['work'], offset: Number.NaN, limit: Number.POSITIVE_INFINITY }).docIds.length).toBe(3);
        expect(idx.queryFacet({ allOf: ['work'], offset: Number.NEGATIVE_INFINITY, limit: 2 }).docIds.length).toBe(2);
        expect(idx.queryFacet({ allOf: ['work'], offset: 2 ** 32, limit: 5 }).docIds.length).toBe(0);
        expect(idx.queryFacet({ allOf: ['work'], offset: 0, limit: 2 ** 32 }).docIds.length).toBe(3);
        expect(idx.queryFacet({ allOf: ['work'], offset: 0, limit: Number.NaN }).docIds.length).toBe(0);
      } finally {
        idx.free();
      }
    }
  });

  test('R28: roaring TS === WASM rejects full path > 1024 B even when each segment is <= 1024 B', () => {
    const longFullPath = `${'a'.repeat(600)}/${'b'.repeat(600)}`;
    const wasmEngine = selectTaxonomyEngine({ mode: 'on' }).engine;
    for (const eng of [tsTaxonomyBitmapEngine, wasmEngine]) {
      const idx = eng.create();
      try {
        expect(() => idx.ensurePaths([longFullPath])).toThrow();
        expect(() => idx.bindBatch([{ handle: 'doc:lp', path: longFullPath }])).toThrow();
      } finally {
        idx.free();
      }
    }
  });

  test('R29: roaring queryFacet/facetCounts reject >1024 B terms in TS===WASM and loader retries after arrayBuffer() throw', async () => {
    const tooLong = '中'.repeat(342); // 1026 UTF-8 bytes
    const wasmEngine = selectTaxonomyEngine({ mode: 'on' }).engine;
    for (const eng of [tsTaxonomyBitmapEngine, wasmEngine]) {
      const idx = eng.create();
      try {
        expect(() => idx.queryFacet({ allOf: [tooLong] })).toThrow();
        expect(() => idx.queryFacet({ anyOf: [tooLong] })).toThrow();
        expect(() => idx.queryFacet({ exclude: [tooLong] })).toThrow();
        expect(() => idx.facetCounts({}, [tooLong])).toThrow();
      } finally {
        idx.free();
      }
    }

    const { loadBrowserTaxonomyEngine, resetBrowserTaxonomyEngineForTests } = await import(
      '../src/wasm/browser-loader.ts'
    );
    const origFetch = globalThis.fetch;
    let calls = 0;
    try {
      resetBrowserTaxonomyEngineForTests();
      globalThis.fetch = (async () => {
        calls += 1;
        if (calls === 1) {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => {
              throw new Error('stream read aborted by proxy');
            },
          } as unknown as Response;
        }
        return { ok: false, status: 404 } as unknown as Response;
      }) as unknown as typeof fetch;
      await loadBrowserTaxonomyEngine();
      // Second call must retry (fetch count advances from 1 -> 2) instead of caching permanent TS fallback.
      await loadBrowserTaxonomyEngine();
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = origFetch;
      resetBrowserTaxonomyEngineForTests();
    }
  });

  test('R30: unbindByDocId/docTags reject NaN and non-integers; .sha256 404 clears cache slot and retries', async () => {
    const wasmEngine = selectTaxonomyEngine({ mode: 'on' }).engine;
    for (const eng of [tsTaxonomyBitmapEngine, wasmEngine]) {
      const idx = eng.create();
      try {
        idx.bindBatch([{ handle: 'doc:0', path: 'work' }]);
        expect(idx.unbindByDocId(Number.NaN, 'work')).toBe(false);
        expect(idx.unbindByDocId(1.5, 'work')).toBe(false);
        expect(idx.unbindByDocId(0.5, 'work')).toBe(false);
        expect(idx.docTags(Number.NaN)).toEqual([]);
        expect(idx.docTags(1.5)).toEqual([]);
        expect(idx.docTags(0)).toEqual(['work']);
        expect(idx.countNode('work')).toBe(1);
      } finally {
        idx.free();
      }
    }

    const { loadBrowserTaxonomyEngine, resetBrowserTaxonomyEngineForTests } = await import(
      '../src/wasm/browser-loader.ts'
    );
    const origFetch = globalThis.fetch;
    const seen: string[] = [];
    try {
      resetBrowserTaxonomyEngineForTests();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        seen.push(url);
        if (url.endsWith('.sha256')) {
          return new Response('missing', { status: 404 });
        }
        return new Response(new Uint8Array([0, 97, 115, 109]), { status: 200 });
      }) as unknown as typeof fetch;
      await loadBrowserTaxonomyEngine({ verifyIntegrity: true });
      await loadBrowserTaxonomyEngine({ verifyIntegrity: true });
      // Transient 404 on .sha256 must NOT stick in cache: second attempt re-fetches .wasm + .sha256.
      expect(seen.filter((u) => u.endsWith('.sha256')).length).toBe(2);
    } finally {
      globalThis.fetch = origFetch;
      resetBrowserTaxonomyEngineForTests();
    }
  });

  test('R31: RoaringIndex rejects docId > 0xffffffff and browser-loader classifies verify errors separately from fetch', async () => {
    const wasmEngine = selectTaxonomyEngine({ mode: 'on' }).engine;
    for (const eng of [tsTaxonomyBitmapEngine, wasmEngine]) {
      const idx = eng.create();
      try {
        expect(idx.unbindByDocId(0x1_0000_0000, 'work')).toBe(false);
        expect(idx.docTags(0x1_0000_0000)).toEqual([]);
      } finally {
        idx.free();
      }
    }

    const { loadBrowserTaxonomyEngine, resetBrowserTaxonomyEngineForTests } = await import(
      '../src/wasm/browser-loader.ts'
    );
    const origFetch = globalThis.fetch;
    let calls = 0;
    try {
      resetBrowserTaxonomyEngineForTests();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        calls += 1;
        if (url.endsWith('.sha256')) {
          return new Response('not-a-valid-hex-digest', { status: 200 });
        }
        return new Response(new Uint8Array([0, 97, 115, 109]), { status: 200 });
      }) as unknown as typeof fetch;
      const eng = await loadBrowserTaxonomyEngine({ verifyIntegrity: true });
      expect(eng.backend).toBe('ts');
      const callsAfterFirst = calls;
      // Integrity/verify failure must stick (no retry storm).
      await loadBrowserTaxonomyEngine({ verifyIntegrity: true });
      expect(calls).toBe(callsAfterFirst);
    } finally {
      globalThis.fetch = origFetch;
      resetBrowserTaxonomyEngineForTests();
    }
  });
});
