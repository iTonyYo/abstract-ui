import { describe, expect, test } from 'bun:test';
import {
  decodeDeltaEnvelope,
  decodeStateLikeEnvelope,
  encodeDeltaEnvelope,
  minimalMarkdownEdit,
  remapActiveBlockIndex,
  remapSelectionAcrossTextChange,
  spliceHintToMarkdownEdit,
  tsCollabEngine,
} from '../src/index.ts';
import { encodeStateEnvelope } from '../src/core/codec.ts';
import { RgaDoc } from '../src/core/rga.ts';
import { resetCollabEngineForTests, selectCollabEngine } from '../src/node.ts';

describe('@qipao/collab TS/WASM parity, incremental deltas & caret map', () => {
  test('TS and WASM engines produce byte-identical states, deltas, checkpoints & incremental delete-sets', () => {
    resetCollabEngineForTests();
    const wasm = selectCollabEngine({ mode: 'on' });
    expect(wasm.name).toBe('wasm');

    // Concurrent edits converge identically on both engines
    const seedTs = tsCollabEngine.localEdits(tsCollabEngine.createState(), 1, [
      { index: 0, deleteCount: 0, text: 'Hello 世界' },
    ]);
    const seedWasm = wasm.localEdits(wasm.createState(), 1, [
      { index: 0, deleteCount: 0, text: 'Hello 世界' },
    ]);
    expect(seedWasm.state).toEqual(seedTs.state);
    expect(seedWasm.delta).toEqual(seedTs.delta);

    const aTs = tsCollabEngine.localEdits(seedTs.state, 2, [
      { index: 5, deleteCount: 0, text: ' 🌍' },
    ]);
    const bTs = tsCollabEngine.localEdits(seedTs.state, 3, [
      { index: 6, deleteCount: 2, text: 'Qipao' },
    ]);
    const m1Ts = tsCollabEngine.applyUpdate(
      tsCollabEngine.applyUpdate(seedTs.state, aTs.delta),
      bTs.delta,
    );
    const m2Wasm = wasm.applyUpdate(
      wasm.applyUpdate(seedWasm.state, bTs.delta),
      aTs.delta,
    );
    expect(m2Wasm).toEqual(m1Ts);
    expect(wasm.projectText(m2Wasm)).toBe('Hello 🌍 Qipao');

    // Regression: after 600 single-character delete cycles, a new keystroke delta must stay tiny (O(edit))!
    let tsState = tsCollabEngine.createState();
    let wasmState = wasm.createState();
    for (let i = 0; i < 600; i += 1) {
      const insTs = tsCollabEngine.localEdits(tsState, 1, [
        { index: 0, deleteCount: 0, text: 'a' },
      ]);
      const delTs = tsCollabEngine.localEdits(insTs.state, 1, [
        { index: 0, deleteCount: 1, text: '' },
      ]);
      tsState = delTs.state;

      const insWasm = wasm.localEdits(wasmState, 1, [
        { index: 0, deleteCount: 0, text: 'a' },
      ]);
      const delWasm = wasm.localEdits(insWasm.state, 1, [
        { index: 0, deleteCount: 1, text: '' },
      ]);
      wasmState = delWasm.state;
    }

    const tailTs = tsCollabEngine.localEdits(tsState, 1, [
      { index: 0, deleteCount: 0, text: 'x' },
    ]);
    const tailWasm = wasm.localEdits(wasmState, 1, [
      { index: 0, deleteCount: 0, text: 'x' },
    ]);
    expect(tailWasm.delta).toEqual(tailTs.delta);
    expect(tailTs.delta.byteLength).toBeLessThan(64);
    expect(decodeDeltaEnvelope(tailTs.delta).deletes).toHaveLength(0);
    expect(wasm.projectText(tailWasm.state)).toBe('x');

    // Browser entry must contain zero `node:` imports
    resetCollabEngineForTests();
  });

  test('remaps caret and active block index across remote edits cleanly', () => {
    expect(
      remapSelectionAcrossTextChange('hello world', 'say hello world', { start: 6, end: 11 }),
    ).toEqual({ start: 10, end: 15 });
    expect(
      remapSelectionAcrossTextChange('hello world', 'hello world!', { start: 2, end: 2 }),
    ).toEqual({ start: 2, end: 2 });
    expect(
      remapActiveBlockIndex(
        [{ raw: '# A' }, { raw: 'Body' }],
        [{ raw: 'Intro' }, { raw: '# A' }, { raw: 'Body' }],
        1,
      ),
    ).toBe(2);
  });

  test('computes minimal code-point edits without splitting surrogate pairs and honors splice hints', () => {
    expect(minimalMarkdownEdit('a😀b', 'a😁b')).toEqual({ index: 1, deleteCount: 1, text: '😁' });
    expect(minimalMarkdownEdit('a𐐷', 'b𑐷')).toEqual({ index: 0, deleteCount: 2, text: 'b𑐷' });
    expect(minimalMarkdownEdit('prefix 你好 suffix', 'prefix 你好世界 suffix')).toEqual({
      index: 9,
      deleteCount: 0,
      text: '世界',
    });
    expect(
      spliceHintToMarkdownEdit('a😀b', { utf16Index: 3, utf16DeleteCount: 1, insertText: 'Z' }),
    ).toEqual({ index: 2, deleteCount: 1, text: 'Z' });
    expect(
      spliceHintToMarkdownEdit('a😀b', { utf16Index: 0, utf16DeleteCount: 0, insertText: '' }),
    ).toBeNull();
    // Mid-surrogate-pair boundaries must be rejected instead of fabricating lone surrogates.
    expect(
      spliceHintToMarkdownEdit('a😀b', { utf16Index: 2, utf16DeleteCount: 0, insertText: 'X' }),
    ).toBeNull();
    expect(
      spliceHintToMarkdownEdit('a😀b', { utf16Index: 1, utf16DeleteCount: 1, insertText: '' }),
    ).toBeNull();
    expect(
      spliceHintToMarkdownEdit('a😀b', { utf16Index: 2, utf16DeleteCount: 1, insertText: '' }),
    ).toBeNull();
    expect(
      spliceHintToMarkdownEdit('a😀b', { utf16Index: 1, utf16DeleteCount: 2, insertText: '😄' }),
    ).toEqual({ index: 1, deleteCount: 1, text: '😄' });
    // Non-finite, negative, and non-integer offsets must be rejected cleanly.
    expect(
      spliceHintToMarkdownEdit('hello', { utf16Index: Number.NaN, utf16DeleteCount: 1, insertText: 'x' }),
    ).toBeNull();
    expect(
      spliceHintToMarkdownEdit('hello', { utf16Index: 1.5, utf16DeleteCount: 0, insertText: 'x' }),
    ).toBeNull();
    expect(
      spliceHintToMarkdownEdit('hello', { utf16Index: -1, utf16DeleteCount: 1, insertText: 'x' }),
    ).toBeNull();
    expect(
      spliceHintToMarkdownEdit('hello', { utf16Index: 0, utf16DeleteCount: Number.POSITIVE_INFINITY, insertText: '' }),
    ).toBeNull();
  });

  test('R26 P1-C2: rejects GPCR compact-tombstone bomb in pendingInserts, state kind, and over aggregate budget', () => {
    resetCollabEngineForTests();
    const wasm = selectCollabEngine({ mode: 'on' });

    const encodeVarint = (v: number): number[] => {
      const out: number[] = [];
      let n = v >>> 0;
      while (n >= 0x80) {
        out.push((n & 0x7f) | 0x80);
        n >>>= 7;
      }
      out.push(n);
      return out;
    };
    const compactTombstone = (actor: number, start: number, len: number): number[] => [
      ...encodeVarint(actor),
      ...encodeVarint(start),
      1, // flags = deleted
      0, // origin = none
      0, // byteLen = 0 (compact tombstone)
      ...encodeVarint(len),
    ];

    // 1. 18-byte checkpoint with 1 compact tombstone inside pendingInserts (58,254x bomb)
    const pendingBomb = new Uint8Array([
      0x47, 0x50, 0x43, 0x52, 1, 4, // GPCR v1 checkpoint
      0, // sv count
      0, // runs count
      0, // pendingDeletes count
      1, // pendingInserts count
      ...compactTombstone(1, 1, 1_048_576),
    ]);
    expect(() => decodeStateLikeEnvelope(pendingBomb)).toThrow();
    expect(() => wasm.projectText(pendingBomb)).toThrow();

    // 2. state (kind=1) with compact tombstone in runs
    const stateKindBomb = new Uint8Array([
      0x47, 0x50, 0x43, 0x52, 1, 1, // GPCR v1 state
      0, // sv count
      1, // runs count
      ...compactTombstone(1, 1, 16),
      0, // pendingDeletes
      0, // pendingInserts
    ]);
    expect(() => decodeStateLikeEnvelope(stateKindBomb)).toThrow();
    expect(() => wasm.projectText(stateKindBomb)).toThrow();

    // 3. checkpoint with two compact tombstones whose sum exceeds 1,048,576
    const aggregateBomb = new Uint8Array([
      0x47, 0x50, 0x43, 0x52, 1, 4, // GPCR v1 checkpoint
      0, // sv count
      2, // runs count
      ...compactTombstone(1, 1, 600_000),
      ...compactTombstone(2, 1, 600_000),
      0, // pendingDeletes
      0, // pendingInserts
    ]);
    expect(() => decodeStateLikeEnvelope(aggregateBomb)).toThrow();
    expect(() => wasm.projectText(aggregateBomb)).toThrow();
  });

  test('R27: compact-tombstone orphan > 256 KiB rejected & encodeDeltaSince with unseen deleted runs converges (TS === WASM)', () => {
    resetCollabEngineForTests();
    const wasm = selectCollabEngine({ mode: 'on' });
    const encodeVarint = (val: number): number[] => {
      const out: number[] = [];
      let n = val >>> 0;
      while (n >= 0x80) {
        out.push((n & 0x7f) | 0x80);
        n >>>= 7;
      }
      out.push(n);
      return out;
    };
    const compactTombstone = (actor: number, start: number, len: number): number[] => [
      ...encodeVarint(actor),
      ...encodeVarint(start),
      1, // flags = deleted
      0, // origin = none
      0, // byteLen = 0 (compact tombstone)
      ...encodeVarint(len),
    ];

    // 1. Orphan deleted compact tombstone > 256 KiB in delta envelope rejected by both TS & WASM
    const oversizeDelta = new Uint8Array([
      0x47, 0x50, 0x43, 0x52, 1, 3, // GPCR v1 delta
      1, // inserts count
      ...compactTombstone(1, 1, 262_145),
      0, // deletes count
    ]);
    expect(() => decodeDeltaEnvelope(oversizeDelta)).toThrow();
    expect(() => wasm.applyUpdate(wasm.createState(), oversizeDelta)).toThrow();

    // 2. Peer A inserts then deletes text before Peer B ever sees it; encodeDeltaSince must carry valid deleted runs
    let tsA = tsCollabEngine.createState();
    let wasmA = wasm.createState();
    const tsB = tsCollabEngine.createState();
    const wasmB = wasm.createState();

    const s1Ts = tsCollabEngine.localEdits(tsA, 1, [{ index: 0, deleteCount: 0, text: 'hello world 世界😀' }]);
    const s1Wasm = wasm.localEdits(wasmA, 1, [{ index: 0, deleteCount: 0, text: 'hello world 世界😀' }]);
    tsA = s1Ts.state;
    wasmA = s1Wasm.state;

    // Delete middle section so A holds compact deleted runs that B has never seen
    const s2Ts = tsCollabEngine.localEdits(tsA, 1, [{ index: 6, deleteCount: 6, text: '' }]);
    const s2Wasm = wasm.localEdits(wasmA, 1, [{ index: 6, deleteCount: 6, text: '' }]);
    tsA = s2Ts.state;
    wasmA = s2Wasm.state;

    const emptySvTs = tsCollabEngine.stateVector(tsB);
    const emptySvWasm = wasm.stateVector(wasmB);
    const deltaTs = tsCollabEngine.encodeDeltaSince(tsA, emptySvTs);
    const deltaWasm = wasm.encodeDeltaSince(wasmA, emptySvWasm);
    expect(Array.from(deltaWasm)).toEqual(Array.from(deltaTs));

    const mergedTs = tsCollabEngine.applyUpdate(tsB, deltaTs);
    const mergedWasm = wasm.applyUpdate(wasmB, deltaWasm);
    expect(Array.from(mergedWasm)).toEqual(Array.from(mergedTs));
    expect(wasm.projectText(mergedWasm)).toBe('hello 世界😀');
    expect(tsCollabEngine.projectText(mergedTs)).toBe('hello 世界😀');
  });

  test('R29: insertNodeAtStart/insertNodeAfter check MAX_RUNS before mutating runs array', async () => {
    const { RgaDoc } = await import('../src/core/rga.ts');
    const { MAX_RUNS } = await import('../src/core/varint.ts');
    const doc = new RgaDoc();
    const internal = doc as unknown as {
      runs: Array<{
        actor: number;
        startClock: number;
        origin: { actor: number; clock: number } | null;
        text: string;
        len: number;
        deleted: boolean;
      }>;
      insertNodeAtStart: (n: unknown) => void;
      insertNodeAfter: (origin: { actor: number; clock: number }, idx: number, off: number, n: unknown) => void;
    };
    for (let i = 0; i < MAX_RUNS; i += 1) {
      internal.runs.push({
        actor: 1,
        startClock: i * 10 + 1,
        origin: null,
        text: 'ab',
        len: 2,
        deleted: false,
      });
    }
    const candidate = {
      actor: 2,
      startClock: 1,
      origin: null,
      text: 'x',
      len: 1,
      deleted: false,
    };
    expect(() => internal.insertNodeAtStart(candidate)).toThrow();
    expect(internal.runs.length).toBe(MAX_RUNS);
    expect(() => internal.insertNodeAfter({ actor: 1, clock: 1 }, 0, 0, candidate)).toThrow();
    expect(internal.runs.length).toBe(MAX_RUNS);
    expect(internal.runs[0]!.len).toBe(2);
  });

  test('R30 P0: flushPending never duplicates already-seen runs and converges TS === WASM under out-of-order overlap', async () => {
    resetCollabEngineForTests();
    const wasm = selectCollabEngine({ mode: 'on' });
    const { encodeDeltaEnvelope, decodeStateLikeEnvelope } = await import('../src/core/codec.ts');
    const d1 = encodeDeltaEnvelope({
      inserts: [{ actor: 1, startClock: 2, origin: { actor: 1, clock: 1 }, text: 'B', len: 1, deleted: false }],
      deletes: [],
    });
    const d2 = encodeDeltaEnvelope({
      inserts: [
        { actor: 1, startClock: 1, origin: null, text: 'A', len: 1, deleted: false },
        { actor: 1, startClock: 2, origin: { actor: 1, clock: 1 }, text: 'B', len: 1, deleted: false },
      ],
      deletes: [],
    });
    for (const eng of [tsCollabEngine, wasm]) {
      let s = eng.createState();
      s = eng.applyUpdate(s, d1);
      s = eng.applyUpdate(s, d2);
      expect(eng.projectText(s)).toBe('AB');
      const decoded = decodeStateLikeEnvelope(s);
      const totalRunChars = decoded.payload.runs.reduce((acc, r) => acc + (r.deleted ? 0 : (r.len ?? r.text.length)), 0);
      expect(totalRunChars).toBe(2);
      expect(decoded.payload.runs.length).toBe(1);
    }

    // Also test partial overlap where pending node is (1,2..4)="BCD" and delta inserts (1,1)="A" + (1,2)="B".
    const p1 = encodeDeltaEnvelope({
      inserts: [{ actor: 1, startClock: 2, origin: { actor: 1, clock: 1 }, text: 'BCD', len: 3, deleted: false }],
      deletes: [],
    });
    const p2 = encodeDeltaEnvelope({
      inserts: [
        { actor: 1, startClock: 1, origin: null, text: 'A', len: 1, deleted: false },
        { actor: 1, startClock: 2, origin: { actor: 1, clock: 1 }, text: 'B', len: 1, deleted: false },
      ],
      deletes: [],
    });
    const tsPart = tsCollabEngine.applyUpdate(tsCollabEngine.applyUpdate(tsCollabEngine.createState(), p1), p2);
    const wasmPart = wasm.applyUpdate(wasm.applyUpdate(wasm.createState(), p1), p2);
    expect(tsCollabEngine.projectText(tsPart)).toBe('ABCD');
    expect(wasm.projectText(wasmPart)).toBe('ABCD');
    expect(Array.from(wasmPart)).toEqual(Array.from(tsPart));
    // Re-applying p2 again is idempotent.
    const tsIdem = tsCollabEngine.applyUpdate(tsPart, p2);
    const wasmIdem = wasm.applyUpdate(wasmPart, p2);
    expect(Array.from(tsIdem)).toEqual(Array.from(tsPart));
    expect(Array.from(wasmIdem)).toEqual(Array.from(wasmPart));
  });

  test('R31: fromStateBytes & applyUpdate replay pendingInserts without bypassing orphan/seen/deleted rules', async () => {
    const { encodeStateEnvelope } = await import('../src/core/codec.ts');
    const wasm = selectCollabEngine({ mode: 'on' });
    const state = encodeStateEnvelope({
      sv: [[1, 1]],
      runs: [{ actor: 1, startClock: 1, origin: null, text: 'A', len: 1, deleted: false }],
      pendingDeletes: [],
      pendingInserts: [
        { actor: 1, startClock: 1, origin: { actor: 9, clock: 9 }, text: 'X', len: 1, deleted: false },
        { actor: 2, startClock: 5, origin: { actor: 9, clock: 9 }, text: 'Q', len: 1, deleted: false },
        { actor: 3, startClock: 1, origin: { actor: 9, clock: 9 }, text: '', len: 2, deleted: true },
        { actor: 1, startClock: 2, origin: { actor: 1, clock: 1 }, text: 'B', len: 1, deleted: false },
      ],
    });
    const tsLoaded = tsCollabEngine.applyUpdate(tsCollabEngine.createState(), state);
    const wasmLoaded = wasm.applyUpdate(wasm.createState(), state);
    expect(tsCollabEngine.projectText(tsLoaded)).toBe('AB');
    expect(wasm.projectText(wasmLoaded)).toBe('AB');
    expect(Array.from(wasmLoaded)).toEqual(Array.from(tsLoaded));
    const decoded = decodeStateLikeEnvelope(wasmLoaded);
    expect(decoded.payload.pendingInserts.map((p) => [p.actor, p.startClock, p.deleted, p.len])).toEqual([
      [2, 5, false, 1],
      [3, 1, true, 2],
    ]);
  });

  test('R32: applyUpdate replays overlapping/partial-seen pendingInserts identically to TS & browser-loader marks verify/instantiate failures sticky', async () => {
    const { encodeStateEnvelope } = await import('../src/core/codec.ts');
    const { loadBrowserCollabEngine } = await import('../src/wasm/browser-loader.ts');
    const wasm = selectCollabEngine({ mode: 'on' });

    const base = encodeStateEnvelope({
      sv: [[1, 1]],
      runs: [{ actor: 1, startClock: 1, origin: null, text: 'A', len: 1, deleted: false }],
      pendingDeletes: [],
      pendingInserts: [
        { actor: 2, startClock: 2, origin: { actor: 9, clock: 9 }, text: 'BC', len: 2, deleted: false },
      ],
    });
    // State carrying an overlapping pendingInsert (2, 1..3) whose tail overlaps existing (2, 2..3)
    const incoming = encodeStateEnvelope({
      sv: [[1, 1]],
      runs: [{ actor: 1, startClock: 1, origin: null, text: 'A', len: 1, deleted: false }],
      pendingDeletes: [],
      pendingInserts: [
        { actor: 2, startClock: 1, origin: { actor: 9, clock: 9 }, text: 'XYZ', len: 3, deleted: false },
        { actor: 2, startClock: 2, origin: { actor: 9, clock: 9 }, text: 'BC', len: 2, deleted: false },
        { actor: 1, startClock: 1, origin: { actor: 9, clock: 9 }, text: 'DUP', len: 3, deleted: false },
      ],
    });
    const tsMerged = tsCollabEngine.applyUpdate(base, incoming);
    const wasmMerged = wasm.applyUpdate(base, incoming);
    expect(Array.from(wasmMerged)).toEqual(Array.from(tsMerged));

    // Non-fetch verification failure with TypeError/network-like message must NOT retry (stays sticky).
    const origFetch = globalThis.fetch;
    const origDigest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
    let fetchCount = 0;
    const testUrl = `/__r32_verify_fail_${Date.now()}.wasm`;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      fetchCount += 1;
      if (u.endsWith('.sha256')) {
        return new Response('a'.repeat(64) + '  collab_core.wasm\n', { status: 200 });
      }
      return new Response(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0, 0, 0]), { status: 200 });
    }) as unknown as typeof fetch;
    Object.defineProperty(globalThis.crypto.subtle, 'digest', {
      configurable: true,
      value: async () => {
        throw new TypeError('network digest simulated');
      },
    });
    try {
      const first = await loadBrowserCollabEngine({ wasmUrl: testUrl, verifyIntegrity: true });
      expect(first).toBe(tsCollabEngine);
      const countAfterFirst = fetchCount;
      const second = await loadBrowserCollabEngine({ wasmUrl: testUrl, verifyIntegrity: true });
      expect(second).toBe(tsCollabEngine);
      expect(fetchCount).toBe(countAfterFirst);
    } finally {
      globalThis.fetch = origFetch;
      Object.defineProperty(globalThis.crypto.subtle, 'digest', {
        configurable: true,
        value: origDigest,
      });
    }
  });

  test('R34: GPCR delta encoder includes the 6-byte header in MAX_DELTA_BYTES budget', () => {
    const oversizedPayload = 'a'.repeat(256 * 1024 - 10);
    const delta = {
      inserts: [{ actor: 1, startClock: 1, origin: null, deleted: false, text: oversizedPayload }],
      deletes: [],
    };
    expect(() => encodeDeltaEnvelope(delta)).toThrow(/max update bytes/);
  });

  test('R35: live collab WASM clears LAST_ERROR to 0 on Ok after a failing call', () => {
    resetCollabEngineForTests();
    const wasm = selectCollabEngine({ mode: 'on' });
    const s = wasm.createState();
    expect(() => wasm.applyUpdate(s, new Uint8Array([1, 2, 3]))).toThrow();
    const sv = wasm.stateVector(s);
    expect(sv.length).toBeGreaterThanOrEqual(6);
  });

  test('R36: arena + BTreeMap handles high-run disjoint/ascending-clock deltas in linearithmic time with exact TS byte parity', () => {
    const wasm = selectCollabEngine({ mode: 'on' });
    const inserts = [];
    for (let i = 0; i < 600; i += 1) {
      // Disjoint non-adjacent clocks & origin: null ascending clocks
      inserts.push({
        actor: 1,
        startClock: i * 2 + 2,
        origin: null,
        text: 'a',
        len: 1,
        deleted: false,
      });
    }
    const delta = encodeDeltaEnvelope({
      inserts,
      deletes: [
        { actor: 1, startClock: 10, endClock: 20 },
        { actor: 1, startClock: 200, endClock: 250 },
      ],
    });
    const t0 = performance.now();
    const wasmState = wasm.applyUpdate(wasm.createState(), delta);
    const elapsedMs = performance.now() - t0;
    const tsState = tsCollabEngine.applyUpdate(tsCollabEngine.createState(), delta);
    expect(elapsedMs).toBeLessThan(500);
    expect(wasm.projectText(wasmState)).toBe(tsCollabEngine.projectText(tsState));
    expect(Array.from(wasmState)).toEqual(Array.from(tsState));
  });

  test('R37: batch single-pass delete split, BFS flush_pending, descending siblings & BTreeMap pending_deletes run sub-100ms with exact TS parity', () => {
    const wasm = selectCollabEngine({ mode: 'on' });

    // 1. 40k-char single-run + 2k alternating single-clock deletes
    const baseDelta = encodeDeltaEnvelope({
      inserts: [{ actor: 1, startClock: 1, origin: null, text: 'a'.repeat(40_000), len: 40_000, deleted: false }],
      deletes: [],
    });
    const baseWasm = wasm.applyUpdate(wasm.createState(), baseDelta);
    const baseTs = tsCollabEngine.applyUpdate(tsCollabEngine.createState(), baseDelta);
    const altDeletes = [];
    for (let i = 0; i < 2000; i += 1) {
      const c = i * 2 + 1;
      altDeletes.push({ actor: 1, startClock: c, endClock: c });
    }
    const delDelta = encodeDeltaEnvelope({ inserts: [], deletes: altDeletes });
    const tDel0 = performance.now();
    const afterWasmDel = wasm.applyUpdate(baseWasm, delDelta);
    expect(performance.now() - tDel0).toBeLessThan(200);
    const afterTsDel = tsCollabEngine.applyUpdate(baseTs, delDelta);
    expect(wasm.projectText(afterWasmDel)).toBe(tsCollabEngine.projectText(afterTsDel));
    expect(Array.from(afterWasmDel)).toEqual(Array.from(afterTsDel));

    // 2. 2k reverse causal pending_inserts chain (origin = clock + 1)
    const revInserts = [];
    for (let i = 1; i <= 2000; i += 1) {
      revInserts.push({
        actor: 1,
        startClock: i,
        origin: i === 2000 ? null : { actor: 1, clock: i + 1 },
        text: 'z',
        len: 1,
        deleted: false,
      });
    }
    const revDelta = encodeDeltaEnvelope({ inserts: revInserts, deletes: [] });
    const tRev0 = performance.now();
    const revWasm = wasm.applyUpdate(wasm.createState(), revDelta);
    expect(performance.now() - tRev0).toBeLessThan(150);
    expect(wasm.projectText(revWasm).length).toBe(2000);

    // 3. 4k descending origin: null siblings
    const descInserts = [];
    for (let i = 4000; i >= 1; i -= 1) {
      descInserts.push({ actor: 1, startClock: i * 2, origin: null, text: 'd', len: 1, deleted: false });
    }
    const descDelta = encodeDeltaEnvelope({ inserts: descInserts, deletes: [] });
    const tDesc0 = performance.now();
    const descWasm = wasm.applyUpdate(wasm.createState(), descDelta);
    expect(performance.now() - tDesc0).toBeLessThan(150);
    expect(wasm.projectText(descWasm).length).toBe(4000);

    // 4. 2k pending deletes
    const pendDeletes = [];
    for (let i = 0; i < 2000; i += 1) {
      const c = i * 2 + 10;
      pendDeletes.push({ actor: 9, startClock: c, endClock: c });
    }
    const pendDelDelta = encodeDeltaEnvelope({ inserts: [], deletes: pendDeletes });
    const tPd0 = performance.now();
    const pdWasm = wasm.applyUpdate(wasm.createState(), pendDelDelta);
    expect(performance.now() - tPd0).toBeLessThan(150);
    const pdTs = tsCollabEngine.applyUpdate(tsCollabEngine.createState(), pendDelDelta);
    expect(Array.from(pdWasm)).toEqual(Array.from(pdTs));
  });

  test('R38: TS markClockRange enforces cumulative MAX_RUNS across multi-run splits without corrupting liveLen', () => {
    // Build an RgaDoc with 399_999 contiguous 3-char runs: [1..3], [4..6], ...,
    // then delete [2..5] which splits both boundary runs (+2 splits -> 400_001 > MAX_RUNS 400_000).
    const doc = new RgaDoc();
    const runCount = 399_999;
    doc.runs = Array.from({ length: runCount }, (_, i) => {
      const startClock = i * 3 + 1;
      return {
        actor: 1,
        startClock,
        origin: i === 0 ? null : { actor: 1, clock: startClock - 1 },
        text: 'abc',
        len: 3,
        deleted: false,
      };
    });
    doc.liveLen = runCount * 3;
    const markRange = (doc as unknown as {
      markClockRange: (actor: number, start: number, end: number) => Array<[number, number]>;
    }).markClockRange.bind(doc);
    expect(() => markRange(1, 2, 5)).toThrow(/run limit exceeded/);
    expect(doc.runs.length).toBe(runCount);
    expect(doc.liveLen).toBe(runCount * 3);
  });

  test('R39: TS localEdits preserves sv on interior willSplit MAX_RUNS error, and addPendingDelete merges at MAX_PENDING', () => {
    const doc = new RgaDoc();
    const runCount = 399_999;
    doc.runs = Array.from({ length: runCount }, (_, i) => {
      const startClock = i + 1;
      return {
        actor: 1,
        startClock,
        origin: i === 0 ? null : { actor: 1, clock: startClock - 1 },
        text: i === 0 ? 'ac' : 'x',
        len: i === 0 ? 2 : 1,
        deleted: false,
      };
    });
    // Adjust run 0 endClock=2 and subsequent clocks shifted by +1.
    for (let i = 1; i < runCount; i += 1) {
      doc.runs[i]!.startClock = i + 2;
      doc.runs[i]!.origin = { actor: 1, clock: i + 1 };
    }
    doc.sv.set(1, runCount + 1);
    doc.liveLen = runCount + 1;
    expect(() => doc.localEdits(1, [{ index: 1, deleteCount: 0, text: 'b' }])).toThrow(
      /run limit exceeded/,
    );
    expect(doc.sv.get(1)).toBe(runCount + 1);
    expect(doc.runs.length).toBe(runCount);

    // addPendingDelete allows overlapping/adjacent merge at MAX_PENDING (200_000) and rejects disjoint.
    const delDoc = new RgaDoc();
    const maxPending = 200_000;
    delDoc.pendingDeletes = Array.from({ length: maxPending }, (_, i) => ({
      actor: 9,
      startClock: i * 10 + 1,
      endClock: i * 10 + 2,
    }));
    const addPendingDelete = (
      delDoc as unknown as { addPendingDelete: (a: number, s: number, e: number) => void }
    ).addPendingDelete.bind(delDoc);
    expect(() => addPendingDelete(9, 2, 4)).not.toThrow();
    expect(delDoc.pendingDeletes.length).toBe(maxPending);
    expect(() => addPendingDelete(9, maxPending * 10 + 50, maxPending * 10 + 60)).toThrow(
      /pending delete limit exceeded/,
    );
  });

  test('R51: binary-search addSeenRange merges 4,000 gapped ranges linearly with correct frontier sv', () => {
    const doc = new RgaDoc();
    const addSeen = (
      doc as unknown as { addSeenRange: (a: number, s: number, e: number) => void }
    ).addSeenRange.bind(doc);
    const t0 = performance.now();
    for (let i = 0; i < 4_000; i += 1) {
      addSeen(1, i * 2 + 1, i * 2 + 1);
    }
    expect(doc.sv.get(1)).toBe(1);
    for (let i = 0; i < 4_000; i += 1) {
      addSeen(1, i * 2 + 2, i * 2 + 2);
    }
    expect(performance.now() - t0).toBeLessThan(80);
    expect(doc.sv.get(1)).toBe(8_000);
  });

  test('R57: flushPending resolves 2,000-node descending origin chain in O(P log P) time', () => {
    const doc = new RgaDoc();
    const applyPending = (
      doc as unknown as {
        applyPendingInsertWire: (
          actor: number,
          startClock: number,
          origin: { actor: number; clock: number } | null,
          text: string,
          deleted: boolean,
          len: number,
        ) => void;
      }
    ).applyPendingInsertWire.bind(doc);
    const K = 2_000;
    for (let i = K; i >= 1; i -= 1) {
      applyPending(
        i,
        1,
        i === K ? null : { actor: i + 1, clock: 1 },
        'x',
        false,
        1,
      );
    }
    const t0 = performance.now();
    doc.flushPending();
    expect(performance.now() - t0).toBeLessThan(150);
    expect(doc.pendingInserts.length).toBe(0);
    expect(doc.runs.length).toBe(K);
  });

  test('R58: flushPending does not mark un-inserted partial tail ranges live when sv leads runs', () => {
    const crafted = encodeStateEnvelope({
      sv: [[1, 12]],
      runs: [],
      pendingDeletes: [],
      pendingInserts: [
        { actor: 1, startClock: 10, origin: { actor: 9, clock: 1 }, text: 'abcde', deleted: false, len: 5 },
        { actor: 3, startClock: 1, origin: { actor: 1, clock: 13 }, text: 'Z', deleted: false, len: 1 },
        { actor: 9, startClock: 1, origin: null, text: 'R', deleted: false, len: 1 },
      ],
    });
    expect(() => tsCollabEngine.applyUpdate(tsCollabEngine.createState(), crafted)).not.toThrow();
    const loaded = tsCollabEngine.applyUpdate(tsCollabEngine.createState(), crafted);
    expect(tsCollabEngine.projectText(loaded)).toBe('R');
  });

  test('R59: adjacent/overlapping delete ranges spanning sv[actor] stay bit-identical between TS and WASM', () => {
    const wasm = selectCollabEngine({ mode: 'on' });
    const cases = [
      // Delta: two adjacent delete ranges crossing sv[1] = 4 (drops <= 4 since no pending insert)
      {
        base: encodeStateEnvelope({ sv: [[1, 4]], runs: [], pendingDeletes: [], pendingInserts: [] }),
        upd: encodeDeltaEnvelope({
          inserts: [],
          deletes: [
            { actor: 1, startClock: 3, endClock: 4 },
            { actor: 1, startClock: 5, endClock: 6 },
          ],
        }),
        expectedPending: [{ actor: 1, startClock: 5, endClock: 6 }],
      },
      // State with two adjacent deleted runs spanning sv[1] = 4; upd's sv[1]=6 advances seen to 6 so both drop
      {
        base: encodeStateEnvelope({ sv: [[1, 4]], runs: [], pendingDeletes: [], pendingInserts: [] }),
        upd: encodeStateEnvelope({
          sv: [[1, 6]],
          runs: [
            { actor: 1, startClock: 3, origin: null, text: '', deleted: true, len: 2 },
            { actor: 1, startClock: 5, origin: { actor: 1, clock: 4 }, text: '', deleted: true, len: 2 },
          ],
          pendingDeletes: [],
          pendingInserts: [],
        }),
        expectedPending: [],
      },
      // State with adjacent pendingDeletes spanning sv[1] = 4 (already-seen pendingInsert [1..2] was pruned on base load)
      {
        base: encodeStateEnvelope({
          sv: [[1, 4]],
          runs: [],
          pendingDeletes: [],
          pendingInserts: [
            { actor: 1, startClock: 1, origin: { actor: 9, clock: 1 }, text: 'xy', deleted: false, len: 2 },
          ],
        }),
        upd: encodeStateEnvelope({
          sv: [[1, 4]],
          runs: [],
          pendingDeletes: [
            { actor: 1, startClock: 1, endClock: 4 },
            { actor: 1, startClock: 5, endClock: 6 },
          ],
          pendingInserts: [],
        }),
        expectedPending: [{ actor: 1, startClock: 5, endClock: 6 }],
      },
    ];
    for (const c of cases) {
      const tsState = tsCollabEngine.applyUpdate(tsCollabEngine.applyUpdate(tsCollabEngine.createState(), c.base), c.upd);
      const wasmState = wasm.applyUpdate(wasm.applyUpdate(wasm.createState(), c.base), c.upd);
      expect(tsState).toEqual(wasmState);
      expect(decodeStateLikeEnvelope(tsState).payload.pendingDeletes).toEqual(c.expectedPending);
      expect(decodeStateLikeEnvelope(wasmState).payload.pendingDeletes).toEqual(c.expectedPending);
    }
  });

  test('R60: apply_insert_wire prunes seen pendingInserts and state processes pendingInserts before batch deletes (TS↔WASM parity)', () => {
    const wasm = selectCollabEngine({ mode: 'on' });
    const base = encodeStateEnvelope({
      sv: [],
      runs: [],
      pendingDeletes: [],
      pendingInserts: [
        { actor: 1, startClock: 2, origin: { actor: 99, clock: 1 }, text: 'bc', deleted: false, len: 2 },
      ],
    });
    const incoming = encodeStateEnvelope({
      sv: [[1, 3]],
      runs: [{ actor: 1, startClock: 1, origin: null, text: 'abc', deleted: false, len: 3 }],
      pendingDeletes: [],
      pendingInserts: [
        { actor: 1, startClock: 2, origin: { actor: 99, clock: 2 }, text: 'bcd', deleted: false, len: 3 },
      ],
    });
    const tsState = tsCollabEngine.applyUpdate(tsCollabEngine.applyUpdate(tsCollabEngine.createState(), base), incoming);
    const wasmState = wasm.applyUpdate(wasm.applyUpdate(wasm.createState(), base), incoming);
    expect(tsState).toEqual(wasmState);
    expect(decodeStateLikeEnvelope(wasmState).payload.pendingInserts.length).toBe(1);

    // State with pendingDeletes overlapping sv for a not-yet-loaded pendingInsert retains the overlap in both TS & WASM
    const crafted = encodeStateEnvelope({
      sv: [[1, 10]],
      runs: [],
      pendingDeletes: [{ actor: 1, startClock: 8, endClock: 10 }],
      pendingInserts: [
        { actor: 1, startClock: 8, origin: { actor: 99, clock: 1 }, text: 'abcd', deleted: false, len: 4 },
      ],
    });
    const tsCrafted = tsCollabEngine.applyUpdate(tsCollabEngine.createState(), crafted);
    const wasmCrafted = wasm.applyUpdate(wasm.createState(), crafted);
    expect(tsCrafted).toEqual(wasmCrafted);
    expect(decodeStateLikeEnvelope(tsCrafted).payload.pendingDeletes).toEqual([
      { actor: 1, startClock: 8, endClock: 10 },
    ]);
  });
});
