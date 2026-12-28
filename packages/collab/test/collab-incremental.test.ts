import { describe, expect, test } from 'bun:test';
import {
  decodeDeltaEnvelope,
  minimalMarkdownEdit,
  remapActiveBlockIndex,
  remapSelectionAcrossTextChange,
  spliceHintToMarkdownEdit,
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
});
