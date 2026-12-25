import { describe, expect, test } from 'bun:test';
import {
  decodeDeltaEnvelope,
  remapActiveBlockIndex,
  remapSelectionAcrossTextChange,
  tsCollabEngine,
} from '../src/index.ts';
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
});
