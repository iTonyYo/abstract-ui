import { describe, expect, test } from 'bun:test';
import {
  buildSafeFenceMarker,
  computeListContinuationIndent,
  continueListOnEnter,
  escalateFencedBlock,
  formatPasteForIndentedCode,
  indentCodeLines,
  isEmptyHeadingLine,
  isEmptyQuoteLine,
  isFenceCloseLine,
  isOpeningFenceDraftLine,
  parseFenceOpenLine,
  parseListContinuationGroups,
  parseMarkdownDocument,
  parsePipeTable,
  sealFenceBlockRaw,
  serializeMarkdownDocument,
  serializePipeTable,
  splitBlock,
  tryApplyFenceInputRule,
  wrapCodeBlock,
  wrapMathBlock,
} from '../src/index.ts';

describe('@qipao/markdown Wave 1 grammar spec, fence escalation & block semantics', () => {
  test('enforces CommonMark fence space rules (rejects tab-indented fence and backtick info string)', () => {
    expect(parseFenceOpenLine('   ```ts')).toMatchObject({ marker: '```', lang: 'ts', char: '`' });
    expect(parseFenceOpenLine('    ```ts')).toBeNull();
    expect(parseFenceOpenLine('\t```ts')).toBeNull();
    expect(parseFenceOpenLine('```a`b')).toBeNull();
    expect(parseFenceOpenLine('~~~py title="demo"')).toMatchObject({ marker: '~~~', lang: 'py', char: '~' });
    expect(isFenceCloseLine('   ```  ', '```')).toBe(true);
    expect(isFenceCloseLine('``', '```')).toBe(false);
    expect(isOpeningFenceDraftLine('```ts')).toBe(true);
    expect(isOpeningFenceDraftLine('$$')).toBe(true);
    expect(isOpeningFenceDraftLine('hello')).toBe(false);
  });

  test('auto-closes fence InputRule without swallowing following lines', () => {
    const rule = tryApplyFenceInputRule('前文\n```ts\n下文', 8);
    expect(rule).toEqual({
      handled: true,
      beforeRaw: '前文',
      fenceRaw: '```ts\n\n```',
      afterRaw: '下文',
      caretInFence: 6,
    });

    const mathRule = tryApplyFenceInputRule('$$', 2);
    expect(mathRule).toEqual({
      handled: true,
      beforeRaw: '',
      fenceRaw: '$$\n\n$$',
      afterRaw: '',
      caretInFence: 3,
    });

    expect(sealFenceBlockRaw('```js\nconst a = 1;')).toBe('```js\nconst a = 1;\n```');
    expect(sealFenceBlockRaw('$$\nx^2')).toBe('$$\nx^2\n$$');
    expect(sealFenceBlockRaw('```js')).toBe('```js\n\n```');
  });

  test('dynamically escalates outer fence length when inner text contains backtick runs', () => {
    expect(buildSafeFenceMarker('plain code')).toBe('```');
    expect(buildSafeFenceMarker('```\ninner\n```')).toBe('````');
    const esc = escalateFencedBlock('```md\n```\nhello\n```\n```');
    expect(esc.changed).toBe(true);
    expect(esc.marker).toBe('````');
    expect(esc.deltaStart).toBe(1);
    expect(esc.raw).toBe('````md\n```\nhello\n```\n````');
    const reparsed = parseMarkdownDocument(esc.raw);
    expect(reparsed.blocks).toHaveLength(1);
    expect(reparsed.blocks[0]?.kind).toBe('code');
  });

  test('wrapCodeBlock and wrapMathBlock auto-separate inline text with blank lines', () => {
    const inlineCode = wrapCodeBlock({ value: '文字后文', selectionStart: 2, selectionEnd: 2 });
    expect(inlineCode.value).toBe('文字\n\n```\n\n```\n\n后文');
    expect(inlineCode.selectionStart).toBe(8);
    expect(parseMarkdownDocument(inlineCode.value).blocks.map((b) => b.kind)).toEqual([
      'paragraph',
      'code',
      'paragraph',
    ]);

    const inlineMath = wrapMathBlock({ value: '前x+1后', selectionStart: 1, selectionEnd: 4 });
    expect(inlineMath.value).toBe('前\n\n$$\nx+1\n$$\n\n后');
    expect(parseMarkdownDocument(inlineMath.value).blocks.map((b) => b.kind)).toEqual([
      'paragraph',
      'math',
      'paragraph',
    ]);
  });

  test('splitBlock strips accidental leading/trailing newlines so no triple-newline gaps appear', () => {
    const doc = parseMarkdownDocument('> 一\n> 二');
    const split = splitBlock(doc, 0, '> 一\n', '\n> 二');
    expect(serializeMarkdownDocument(split)).toBe('> 一\n\n> 二');
  });

  test('indents multiline code paste and supports multi-line Tab/Shift+Tab (spaces and tabs)', () => {
    expect(formatPasteForIndentedCode('a\n  b\n\nc', '    ')).toBe('a\n      b\n\n    c');
    expect(formatPasteForIndentedCode('a\nb', '')).toBe('    a\n    b');

    const indented = indentCodeLines(
      { value: '```ts\nconst a = 1;\nconst b = 2;\n```', selectionStart: 6, selectionEnd: 31 },
      false,
      '  ',
      { min: 6, max: 31 },
    );
    expect(indented.value).toBe('```ts\n  const a = 1;\n  const b = 2;\n```');

    const outdented = indentCodeLines(
      { value: '```ts\n\tconst a = 1;\n  const b = 2;\n```', selectionStart: 6, selectionEnd: 34 },
      true,
      '  ',
      { min: 6, max: 34 },
    );
    expect(outdented.value).toBe('```ts\nconst a = 1;\nconst b = 2;\n```');
  });

  test('groups list continuation lines cleanly and continues next sibling from a continuation line', () => {
    const groups = parseListContinuationGroups('1. 第一项\n   续行A\n   续行B\n2. 第二项');
    expect(groups).toHaveLength(2);
    expect(groups[0]?.body).toBe('第一项');
    expect(groups[0]?.continuations.map((c) => c.text)).toEqual(['续行A', '续行B']);
    expect(groups[1]?.body).toBe('第二项');

    expect(computeListContinuationIndent('- item')).toBe('  ');
    expect(computeListContinuationIndent('  - nested')).toBe('    ');
    expect(computeListContinuationIndent('1. item')).toBe('   ');
    expect(computeListContinuationIndent('- [x] todo')).toBe('  ');

    const cont = continueListOnEnter({ value: '1. 第一项\n   续行', selectionStart: 12, selectionEnd: 12 });
    expect(cont.handled).toBe(true);
    expect(cont.state.value).toBe('1. 第一项\n   续行\n2. ');

    expect(isEmptyHeadingLine('## ')).toBe(true);
    expect(isEmptyHeadingLine('## 标题')).toBe(false);
    expect(isEmptyQuoteLine('> ')).toBe(true);
    expect(isEmptyQuoteLine('> 内容')).toBe(false);
  });

  test('preserves <br> soft breaks inside pipe table cells losslessly', () => {
    const table = parsePipeTable('| 列1 | 列2 |\n| --- | --- |\n| 第一行<br>第二行 | 普通 |')!;
    expect(table.rows[0]?.[0]).toBe('第一行<br>第二行');
    expect(serializePipeTable(table)).toContain('| 第一行<br>第二行 | 普通 |');
  });

  test('wrapCodeBlock/wrapMathBlock do not unwrap two adjacent blocks or append phantom EOF blank line', () => {
    const twoCode = '```ts\nconst a = 1;\n```\n\n```\nconst b = 2;\n```';
    const wrappedCode = wrapCodeBlock({ value: twoCode, selectionStart: 0, selectionEnd: twoCode.length });
    expect(wrappedCode.value.startsWith('````\n')).toBe(true);
    expect(wrappedCode.value.endsWith('\n````')).toBe(true);
    expect(wrappedCode.value).toContain(twoCode);

    const twoMath = '$$\na\n$$\n\n$$\nb\n$$';
    const wrappedMath = wrapMathBlock({ value: twoMath, selectionStart: 0, selectionEnd: twoMath.length });
    expect(wrappedMath.value).toBe(`$$\n${twoMath}\n$$`);

    const eofSingleNl = wrapCodeBlock({ value: 'hello\n', selectionStart: 0, selectionEnd: 5 });
    expect(eofSingleNl.value).toBe('```\nhello\n```\n');
    const eofSingleNlMath = wrapMathBlock({ value: 'x+1\n', selectionStart: 0, selectionEnd: 3 });
    expect(eofSingleNlMath.value).toBe('$$\nx+1\n$$\n');
  });

  test('formatPasteForIndentedCode avoids double-indenting already indented blocks and pads partial indents', () => {
    expect(formatPasteForIndentedCode('    a\n    b', '')).toBe('    a\n    b');
    expect(formatPasteForIndentedCode('    a\n\n    b', '')).toBe('    a\n\n    b');
    expect(formatPasteForIndentedCode('a\nb', '  ')).toBe('  a\n    b');
  });

  test('continueListOnEnter on mid-continuation line avoids double space and TODO regexes match bare "- [ ]"', () => {
    const cont = continueListOnEnter({ value: '- item\n  hello world', selectionStart: 14, selectionEnd: 14 });
    expect(cont.handled).toBe(true);
    expect(cont.state.value).toBe('- item\n  hello\n- world');

    expect(parseListContinuationGroups('- [ ]\n- [x] done').map((g) => g.isTodo)).toEqual([true, true]);
    expect(parseMarkdownDocument('- [ ]\n- [x] done').blocks[0]?.todo).toBe(true);
  });
});
