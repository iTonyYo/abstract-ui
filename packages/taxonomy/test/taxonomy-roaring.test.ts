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

  test('R32: rejects NO_ID (0xffffffff) in unbindByDocId/docTags and clamps queryFacet bounds', () => {
    const selected = selectTaxonomyEngine({ mode: 'on' });
    const handle = selected.engine.create();
    try {
      handle.bindBatch([{ handle: 'd1', path: '__tag__/alpha' }]);
      expect(handle.unbindByDocId(0xffffffff, '__tag__/alpha')).toBe(false);
      expect(handle.docTags(0xffffffff)).toEqual([]);
      expect(handle.queryFacet({ allOf: ['__tag__/alpha'], offset: -5, limit: Number.POSITIVE_INFINITY }).docIds).toHaveLength(1);
      expect(handle.queryFacet({ allOf: ['__tag__/alpha'], offset: Number.POSITIVE_INFINITY, limit: 10 }).docIds).toEqual([]);
    } finally {
      handle.free();
    }
  });

  test('R33: idx_bind_batch is strictly atomic on >1024 B or malformed item (zero doc_id/docs desync)', () => {
    const selected = selectTaxonomyEngine({ mode: 'on' });
    const handle = selected.engine.create();
    try {
      expect(() =>
        handle.bindBatch([
          { handle: 'docA', path: '__tag__/a' },
          { handle: 'docB', path: 'x'.repeat(1025) },
        ]),
      ).toThrow();
      expect(handle.countNode('__tag__/a')).toBe(0);
      expect(handle.getDocId('docA')).toBe(-1);
      handle.bindBatch([{ handle: 'docC', path: '__tag__/c' }]);
      expect(handle.getDocId('docC')).toBe(0);
      expect(handle.queryNode('__tag__/c')).toEqual([0]);
    } finally {
      handle.free();
    }
  });

  test('R34: idx_ensure_paths is atomic on invalid/oversized item and TS bindBatch validates empty-handle oversized path', () => {
    const selected = selectTaxonomyEngine({ mode: 'on' });
    const wasmHandle = selected.engine.create();
    const tsHandle = selectTaxonomyEngine({ mode: 'off' }).engine.create();
    try {
      expect(() => wasmHandle.ensurePaths(['__tag__/valid_before', 'x'.repeat(1025)])).toThrow();
      expect(wasmHandle.countNode('__tag__/valid_before')).toBe(0);
      expect(() => tsHandle.bindBatch([{ handle: '', path: 'x'.repeat(1025) }])).toThrow();
      expect(() => wasmHandle.bindBatch([{ handle: '', path: 'x'.repeat(1025) }])).toThrow();
    } finally {
      wasmHandle.free();
      tsHandle.free();
    }
  });

  test('R35: TS ensurePaths is strictly atomic on oversized item (matching Rust WASM)', () => {
    const tsHandle = selectTaxonomyEngine({ mode: 'off' }).engine.create();
    try {
      expect(() => tsHandle.ensurePaths(['valid/path', 'x'.repeat(1025)])).toThrow();
      expect(tsHandle.countNode('valid/path')).toBe(0);
    } finally {
      tsHandle.free();
    }
  });

  test('R36: TS facetCounts rejects > 4096 candidates matching Rust WASM ERR_LIMIT', () => {
    const tsHandle = selectTaxonomyEngine({ mode: 'off' }).engine.create();
    try {
      const tooMany = Array.from({ length: 4097 }, (_, i) => `t${i}`);
      expect(() => tsHandle.facetCounts({}, tooMany)).toThrow(/4096/);
    } finally {
      tsHandle.free();
    }
  });

  test('R43: auto mode keeps wasm_active on caller BAD_INPUT and LIMIT errors', () => {
    const sel = selectTaxonomyEngine({ mode: 'auto' });
    const h = sel.engine.create();
    try {
      expect(sel.getDiagnostics().status).toBe('wasm_active');
      h.bindBatch([{ handle: 'doc1', path: 'a/b' }]);
      expect(() => h.bindBatch([{ handle: 'doc2', path: 'x'.repeat(1200) }])).toThrow(/too long/);
      expect(sel.getDiagnostics().status).toBe('wasm_active');
      expect(h.backend).toBe('wasm');
      expect(() => sel.engine.importSnapshot(new Uint8Array([1, 2, 3, 4]))).toThrow(/code=1/);
      expect(sel.getDiagnostics().status).toBe('wasm_active');
      expect(h.countNode('a/b')).toBe(1);
    } finally {
      h.free();
    }
  });

  test('R45: importSnapshot rejects full_path > 1024B and truncated header counts identically in WASM and TS', () => {
    const enc = new TextEncoder();
    const u32 = (arr: number[], v: number) => {
      arr.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
    };
    // 1. Truncated 20-byte header claiming 500,000 docs
    const trunc = new Uint8Array(20);
    trunc.set([0x51, 0x50, 0x54, 0x58, 1, 0, 0, 0], 0);
    const tv = new DataView(trunc.buffer);
    tv.setUint32(8, 500_000, true);
    tv.setUint32(12, 0, true);
    tv.setUint32(16, 1, true);
    const wasmEng = selectTaxonomyEngine({ mode: 'on' }).engine;
    const tsEng = selectTaxonomyEngine({ mode: 'off' }).engine;
    expect(() => tsEng.importSnapshot(trunc)).toThrow();
    expect(() => wasmEng.importSnapshot(trunc)).toThrow();

    // 2. Deep 150-node chain where each seg is 10 bytes => full_path reaches 1,649 bytes > 1024
    const depth = 150;
    const out: number[] = [0x51, 0x50, 0x54, 0x58, 1, 0, 0, 0];
    u32(out, 0); // docCount
    u32(out, depth); // segCount
    u32(out, depth + 1); // nodeCount (root + depth)
    for (let i = 0; i < depth; i++) {
      const seg = enc.encode(`seg_${String(i).padStart(6, '0')}`);
      u32(out, seg.byteLength);
      for (const b of seg) out.push(b);
    }
    // Root node
    u32(out, 0xffffffff);
    u32(out, 0xffffffff);
    u32(out, 0);
    u32(out, 0);
    for (let i = 1; i <= depth; i++) {
      u32(out, i - 1);
      u32(out, i - 1);
      u32(out, 0);
      u32(out, 0);
    }
    const bomb = new Uint8Array(out);
    expect(() => tsEng.importSnapshot(bomb)).toThrow();
    expect(() => wasmEng.importSnapshot(bomb)).toThrow();
  });

  test('R46: importSnapshot rejects invalid segments and broken direct/subtree invariants in WASM and TS', () => {
    const enc = new TextEncoder();
    const u32 = (arr: number[], v: number) => {
      arr.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
    };
    const encodeBm = (out: number[], ids: number[]) => {
      if (ids.length === 0) {
        u32(out, 0);
        return;
      }
      u32(out, 1); // 1 container
      out.push(0, 0); // high key 0
      out.push(0, 0); // kind=0 array, reserved=0
      out.push(ids.length & 0xff, (ids.length >>> 8) & 0xff);
      for (const id of ids) out.push(id & 0xff, (id >>> 8) & 0xff);
    };
    const buildSnap = (
      seg: string,
      rootDirect: number[],
      rootSub: number[],
      nodeDirect: number[],
      nodeSub: number[],
    ) => {
      const out: number[] = [0x51, 0x50, 0x54, 0x58, 1, 0, 0, 0];
      u32(out, 1); // docCount
      u32(out, 1); // segCount
      u32(out, 2); // nodeCount
      const db = enc.encode('d1');
      u32(out, db.byteLength);
      for (const b of db) out.push(b);
      const sb = enc.encode(seg);
      u32(out, sb.byteLength);
      for (const b of sb) out.push(b);
      // Root
      u32(out, 0xffffffff);
      u32(out, 0xffffffff);
      encodeBm(out, rootDirect);
      encodeBm(out, rootSub);
      // Child
      u32(out, 0);
      u32(out, 0);
      encodeBm(out, nodeDirect);
      encodeBm(out, nodeSub);
      return new Uint8Array(out);
    };
    const wasmEng = selectTaxonomyEngine({ mode: 'on' }).engine;
    const tsEng = selectTaxonomyEngine({ mode: 'off' }).engine;
    const badCases = [
      buildSnap('', [], [0], [0], [0]),
      buildSnap(' a ', [], [0], [0], [0]),
      buildSnap('a/b', [], [0], [0], [0]),
      buildSnap('ok', [0], [0], [], []), // root must not have direct docs
      buildSnap('ok', [], [0], [0], []), // direct not subset of subtree
      buildSnap('ok', [], [], [0], [0]), // child subtree not subset of parent subtree
    ];
    for (const snap of badCases) {
      expect(() => tsEng.importSnapshot(snap)).toThrow();
      expect(() => wasmEng.importSnapshot(snap)).toThrow();
    }
    const valid = buildSnap('ok', [], [0], [0], [0]);
    const hTs = tsEng.importSnapshot(valid);
    const hWasm = wasmEng.importSnapshot(valid);
    try {
      expect(hTs.countNode('ok')).toBe(1);
      expect(hWasm.countNode('ok')).toBe(1);
    } finally {
      hTs.free();
      hWasm.free();
    }
  });

  test('R47: WASM and TS agree on U+0085/U+FEFF trimming and reject phantom subtree docs', () => {
    const enc = new TextEncoder();
    const u32 = (out: number[], v: number) => {
      out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
    };
    const encodeBm = (out: number[], vals: number[]) => {
      if (vals.length === 0) {
        u32(out, 0);
        return;
      }
      u32(out, 1);
      out.push(0, 0, 1);
      out.push((vals.length - 1) & 0xff, ((vals.length - 1) >>> 8) & 0xff);
      for (const v of vals) out.push(v & 0xff, (v >>> 8) & 0xff);
    };
    const buildSnap = (
      seg: string,
      rootDirect: number[],
      rootSub: number[],
      nodeDirect: number[],
      nodeSub: number[],
    ) => {
      const out: number[] = [0x51, 0x50, 0x54, 0x58, 1, 0, 0, 0];
      u32(out, 1);
      u32(out, 1);
      u32(out, 2);
      const db = enc.encode('d1');
      u32(out, db.byteLength);
      for (const b of db) out.push(b);
      const sb = enc.encode(seg);
      u32(out, sb.byteLength);
      for (const b of sb) out.push(b);
      u32(out, 0xffffffff);
      u32(out, 0xffffffff);
      encodeBm(out, rootDirect);
      encodeBm(out, rootSub);
      u32(out, 0);
      u32(out, 0);
      encodeBm(out, nodeDirect);
      encodeBm(out, nodeSub);
      return new Uint8Array(out);
    };
    const wasmEng = selectTaxonomyEngine({ mode: 'on' }).engine;
    const tsEng = selectTaxonomyEngine({ mode: 'off' }).engine;
    for (const bad of [
      buildSnap('\u0085tag', [], [0], [0], [0]),
      buildSnap('\uFEFFtag', [], [0], [0], [0]),
      buildSnap('ok', [], [0], [], [0]), // phantom doc in leaf subtree (not in direct)
      buildSnap('ok', [], [0], [], []), // phantom doc in root subtree
    ]) {
      expect(() => tsEng.importSnapshot(bad)).toThrow();
      expect(() => wasmEng.importSnapshot(bad)).toThrow();
    }
  });

  test('R48: wide multi-container fanout importSnapshot uses in-place OR with WASM/TS parity', () => {
    const wasmEng = selectTaxonomyEngine({ mode: 'on' }).engine;
    const tsEng = selectTaxonomyEngine({ mode: 'off' }).engine;
    const src = tsEng.create();
    const bindings: Array<{ handle: string; path: string }> = [];
    for (let d = 0; d < 4200; d++) {
      bindings.push({ handle: `d${d}`, path: 'big' });
    }
    for (let c = 0; c < 400; c++) {
      bindings.push({ handle: `d${c % 10}`, path: `c${c}` });
    }
    src.bindBatch(bindings);
    const snap = src.exportSnapshot();
    src.free();

    const hTs = tsEng.importSnapshot(snap);
    const hWasm = wasmEng.importSnapshot(snap);
    try {
      expect(hTs.countNode('big')).toBe(4200);
      expect(hWasm.countNode('big')).toBe(4200);
      expect(hTs.countNode('c399')).toBe(1);
      expect(hWasm.countNode('c399')).toBe(1);
    } finally {
      hTs.free();
      hWasm.free();
    }
  });
});
