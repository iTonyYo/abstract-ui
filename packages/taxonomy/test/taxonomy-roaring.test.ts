import { describe, expect, test } from 'bun:test';
import {
  buildPersonalDataTrie,
  EDITOR_SYS_TRIE_PATHS,
  RoaringTaxonomyIndex,
  tsTaxonomyBitmapEngine,
} from '../src/index.ts';
import { selectTaxonomyEngine } from '../src/node.ts';

describe('@qipao/taxonomy TS/WASM parity & browser-boundary guard', () => {
  test('TS and WASM roaring indexes agree on multi-word Bear tags & system branches', () => {
    const selected = selectTaxonomyEngine({ mode: 'on' });
    expect(selected.getDiagnostics().status).toBe('wasm_active');

    const trie = buildPersonalDataTrie({
      persistedTagPaths: ['work/client name/empty'],
      docs: [
        { id: 'd1', tags: ['work/client name', 'project plan'], pinned: true },
        { id: 'd2', tags: ['work/client name/sub'], shared: true },
        { id: 'd3', tags: [], archived: false },
        { id: 'd4', tags: ['work'], trashed: true },
      ],
    });

    const tsIdx = RoaringTaxonomyIndex.fromTrie(trie, { engine: tsTaxonomyBitmapEngine });
    const wasmIdx = RoaringTaxonomyIndex.fromTrie(trie, { engine: selected.engine });
    try {
      expect(wasmIdx.countNode(EDITOR_SYS_TRIE_PATHS.ALL)).toBe(3);
      expect(wasmIdx.countNode(EDITOR_SYS_TRIE_PATHS.SHARED)).toBe(1);
      expect(wasmIdx.countNode(EDITOR_SYS_TRIE_PATHS.PINNED)).toBe(1);
      expect(wasmIdx.countNode(EDITOR_SYS_TRIE_PATHS.UNCLASSIFIED)).toBe(1);
      expect(wasmIdx.countNode(EDITOR_SYS_TRIE_PATHS.TRASH)).toBe(1);
      expect(wasmIdx.countNode('__tag__/work/client name')).toBe(
        tsIdx.countNode('__tag__/work/client name'),
      );
      expect(wasmIdx.countNode('__tag__/work/client name')).toBe(2);
      expect(wasmIdx.exportSnapshot()).toEqual(tsIdx.exportSnapshot());
    } finally {
      tsIdx.dispose();
      wasmIdx.dispose();
    }
  });

  test('browser entry points of all packages contain zero node:* imports', async () => {
    const root = new URL('../../../', import.meta.url).pathname;
    const browserFiles = [
      'packages/markdown/src',
      'packages/collab/src',
      'packages/taxonomy/src',
    ];
    const violations: string[] = [];
    for (const rel of browserFiles) {
      const glob = new Bun.Glob('**/*.{ts,tsx}');
      for await (const file of glob.scan({ cwd: `${root}${rel}` })) {
        if (file === 'node.ts' || file === 'wasm/node-loader.ts') continue;
        const src = await Bun.file(`${root}${rel}/${file}`).text();
        if (/['"]node:/.test(src)) {
          violations.push(`${rel}/${file}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
