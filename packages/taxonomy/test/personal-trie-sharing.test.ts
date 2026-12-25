import { describe, expect, test } from 'bun:test';
import {
  buildPersonalDataTrie,
  decodeResourceHandle,
  EDITOR_SYS_TRIE_PATHS,
  encodeMySharesMountTriePath,
  encodeSharedMountTriePath,
  encodeSharedOwnerTriePath,
  parseMySharesMountTriePath,
  parseSharedMountTriePath,
  splitTagPath,
  TaxonomyTrie,
} from '../src/index.ts';

describe('@qipao/taxonomy sharing trie & displayLabel', () => {
  test('setDisplayLabel decouples UI label from routing segment without breaking listPreorder', () => {
    const trie = new TaxonomyTrie();
    trie.ensurePath(['__sys__', 'shared', 'user%201', 'mount:3d%2F%E5%B7%A5%E8%89%BA']);
    trie.setDisplayLabel(['__sys__', 'shared', 'user%201'], '@Alex');
    trie.setDisplayLabel(['__sys__', 'shared', 'user%201', 'mount:3d%2F%E5%B7%A5%E8%89%BA'], '3D/工艺');

    const ownerNode = trie.navigate(['__sys__', 'shared', 'user%201']);
    expect(ownerNode?.label).toBe('user%201');
    expect(ownerNode?.displayLabel).toBe('@Alex');

    const mountNode = trie.navigate(['__sys__', 'shared', 'user%201', 'mount:3d%2F%E5%B7%A5%E8%89%BA']);
    expect(mountNode?.displayLabel).toBe('3D/工艺');

    // listPreorder remains backward-compatible and returns original routing segments.
    const snap = trie.listPreorder();
    expect(snap.some((n) => n.label === 'user%201')).toBe(true);

    // Calling setDisplayLabel on empty or missing path is a safe no-op.
    trie.setDisplayLabel([], 'root');
    expect(trie.root.displayLabel).toBeUndefined();
    trie.setDisplayLabel(['does-not-exist'], 'nope');
    expect(trie.navigate(['does-not-exist'])).toBeNull();
  });

  test('mount trie path encode/decode round-trips Unicode & rejects malformed percent sequences', () => {
    const ownerPath = encodeSharedOwnerTriePath('user/a:b');
    expect(parseSharedMountTriePath(ownerPath)).toEqual({
      kind: 'owner',
      ownerSub: 'user/a:b',
    });

    const mountPath = encodeSharedMountTriePath('u_1', '3d/工艺', ['SLA', '树脂']);
    expect(parseSharedMountTriePath(mountPath)).toEqual({
      kind: 'mount',
      ownerSub: 'u_1',
      rootPathKey: '3d/工艺',
      subParts: ['SLA', '树脂'],
    });

    const myPath = encodeMySharesMountTriePath('3d/工艺', ['FDM']);
    expect(parseMySharesMountTriePath(myPath)).toEqual({
      kind: 'mount',
      rootPathKey: '3d/工艺',
      subParts: ['FDM'],
    });

    expect(parseSharedMountTriePath(EDITOR_SYS_TRIE_PATHS.SHARED)).toBeNull();
    expect(parseSharedMountTriePath('__sys__/shared/%E0%A4%A')).toBeNull();
    expect(parseSharedMountTriePath('__sys__/shared/u1/not-mount')).toBeNull();
    expect(parseMySharesMountTriePath('__sys__/my-shares/not-mount')).toBeNull();
    expect(parseMySharesMountTriePath('__tag__/3D')).toBeNull();
  });

  test('isolates 3 owners with identical #3D tags, disambiguates duplicate names, merges ancestors, and keeps single-doc shares unexpanded', () => {
    const trie = buildPersonalDataTrie({
      currentUserSub: 'me',
      persistedTagPaths: ['3D'],
      ownerProfiles: {
        u_alex_1: { name: 'Alex', hint: 'a***@one.dev' },
        u_alex_2: { name: 'Alex', hint: 'a***@two.dev' },
        u_bob: { name: 'Bob', hint: 'b***@bob.dev' },
      },
      incomingTagShares: [
        // Alex 1 shares both ancestor #3D and descendant #3D/工艺 -> must merge to outermost #3D
        { ownerSub: 'u_alex_1', pathKey: '3d', displayPath: '3D', role: 'viewer' },
        { ownerSub: 'u_alex_1', pathKey: '3d/工艺', displayPath: '3D/工艺', role: 'editor' },
        // Alex 2 shares deep #3D/工艺 directly -> must mount as 3D/工艺 without empty #3D parent
        { ownerSub: 'u_alex_2', pathKey: '3d/工艺', displayPath: '3D/工艺', role: 'viewer' },
        // Bob shares empty #3D -> must still appear
        { ownerSub: 'u_bob', pathKey: '3d', displayPath: '3D', role: 'editor' },
      ],
      outgoingTagShares: [
        { pathKey: '3d', displayPath: '3D', isPublic: true },
        { pathKey: '3d/打印', displayPath: '3D/打印', hasCollabs: true },
        { pathKey: '空共享', displayPath: '空共享', hasCollabs: true },
      ],
      docs: [
        { id: 'mine_1', ownerId: 'me', tags: ['3D/打印'], sharedOut: false },
        { id: 'mine_excluded', ownerId: 'me', tags: ['3D'], excludeFromTagShare: true },
        { id: 'mine_direct', ownerId: 'me', tags: ['私密'], sharedOut: true },
        { id: 'mine_archived', ownerId: 'me', tags: ['3D'], archived: true },
        { id: 'a1_doc', ownerId: 'u_alex_1', tags: ['3D/工艺/SLA', '对方私密'] },
        { id: 'a2_doc', ownerId: 'u_alex_2', tags: ['3D/工艺', '绝密'] },
        { id: 'single_doc', ownerId: 'u_bob', tags: ['绝不展开', '机密/财务'] },
        { id: 'bob_trashed', ownerId: 'u_bob', tags: ['3D'], trashed: true },
      ],
    });

    const idsAt = (path: string) =>
      trie
        .resourcesUnder(splitTagPath(path))
        .map((h) => decodeResourceHandle(h)?.id)
        .filter((id): id is string => Boolean(id))
        .sort((a, b) => a.localeCompare(b));

    // Personal space strictly contains ONLY owned docs
    expect(idsAt(EDITOR_SYS_TRIE_PATHS.ALL)).toEqual(['mine_1', 'mine_direct', 'mine_excluded']);
    expect(idsAt('__tag__/3D')).toEqual(['mine_1', 'mine_archived', 'mine_excluded']);
    expect(idsAt('__tag__/空共享')).toEqual([]);
    expect(trie.navigate(['__tag__', '空共享'])).not.toBeNull();
    expect(trie.navigate(['__tag__', '对方私密'])).toBeNull();
    expect(trie.navigate(['__tag__', '绝不展开'])).toBeNull();

    // Duplicate owner names disambiguated; unique Bob stays clean
    expect(trie.navigate(splitTagPath(encodeSharedOwnerTriePath('u_alex_1')))?.displayLabel).toBe(
      '@Alex (a***@one.dev)',
    );
    expect(trie.navigate(splitTagPath(encodeSharedOwnerTriePath('u_alex_2')))?.displayLabel).toBe(
      '@Alex (a***@two.dev)',
    );
    expect(trie.navigate(splitTagPath(encodeSharedOwnerTriePath('u_bob')))?.displayLabel).toBe(
      '@Bob',
    );

    // Ancestor merged for Alex 1 (only mount:3d, no sibling mount:3d/工艺)
    const a1OwnerNode = trie.navigate(splitTagPath(encodeSharedOwnerTriePath('u_alex_1')));
    expect(Array.from(a1OwnerNode!.children.keys())).toEqual(['mount:3d']);
    expect(idsAt(encodeSharedMountTriePath('u_alex_1', '3d', ['工艺', 'SLA']))).toEqual(['a1_doc']);

    // Deep share mounted directly for Alex 2
    const a2OwnerNode = trie.navigate(splitTagPath(encodeSharedOwnerTriePath('u_alex_2')));
    expect(Array.from(a2OwnerNode!.children.keys())).toEqual(['mount:3d%2F%E5%B7%A5%E8%89%BA']);
    expect(
      trie.navigate(splitTagPath(encodeSharedMountTriePath('u_alex_2', '3d/工艺')))?.displayLabel,
    ).toBe('3D/工艺');
    expect(idsAt(encodeSharedMountTriePath('u_alex_2', '3d/工艺'))).toEqual(['a2_doc']);

    // Single-doc share stays strictly on Bob owner root with zero expanded tags
    const bobOwnerNode = trie.navigate(splitTagPath(encodeSharedOwnerTriePath('u_bob')));
    expect(Array.from(bobOwnerNode!.children.keys())).toEqual(['mount:3d']);
    expect(idsAt(encodeSharedOwnerTriePath('u_bob'))).toEqual(['single_doc']);
    expect(idsAt(encodeSharedMountTriePath('u_bob', '3d'))).toEqual([]);

    // My shares mirrors ONLY eligible owned docs + direct sharedOut doc
    expect(idsAt(EDITOR_SYS_TRIE_PATHS.MY_SHARES)).toEqual(['mine_1', 'mine_direct']);
    expect(idsAt(encodeMySharesMountTriePath('3d'))).toEqual(['mine_1']);
    expect(trie.navigate(splitTagPath(encodeMySharesMountTriePath('空共享')))).not.toBeNull();
  });
});
