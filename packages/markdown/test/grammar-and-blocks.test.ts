import { describe, expect, test } from 'bun:test';
import {
  buildSafeFenceMarker,
  compileActiveBlockSegments,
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
  stripMarkdownLinksAndImages,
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

  test('R42: stripMarkdownLinksAndImages stays linear on unclosed bracket/paren floods', () => {
    expect(stripMarkdownLinksAndImages('See [a](https://x.com/1) and ![pic](https://x.com/p.png)')).toBe(
      'See a and  ',
    );
    expect(stripMarkdownLinksAndImages('[lbl](<https://x.com/a)b.png>) ok')).toBe('lbl ok');
    expect(stripMarkdownLinksAndImages('[outer [inner](u1)](u2)')).toBe('outer inner');
    expect(stripMarkdownLinksAndImages('[bad](https://example.com/unclosed tail')).toBe('bad tail');
    const t0 = performance.now();
    stripMarkdownLinksAndImages('[a]('.repeat(50_000));
    stripMarkdownLinksAndImages('[a]('.repeat(50_000) + ')');
    stripMarkdownLinksAndImages('['.repeat(50_000));
    stripMarkdownLinksAndImages('[a](<'.repeat(20_000));
    expect(performance.now() - t0).toBeLessThan(80);
  });

  test('R43: stripMarkdownLinksAndImages keeps < unclosed linear and matches len<=128 vs >128', () => {
    const shortEsc = `${'x'.repeat(103)}\\[a](https://example.com)`;
    const longEsc = `${'x'.repeat(104)}\\[a](https://example.com)`;
    expect(shortEsc.length).toBe(128);
    expect(longEsc.length).toBe(129);
    expect(stripMarkdownLinksAndImages(shortEsc)).toBe(shortEsc);
    expect(stripMarkdownLinksAndImages(longEsc)).toBe(longEsc);
    expect(stripMarkdownLinksAndImages(`${'x'.repeat(130)}([a](<b)c>) [y](z))`)).toBe(
      `${'x'.repeat(130)}(a y)`,
    );
    const t0 = performance.now();
    stripMarkdownLinksAndImages('[a](<'.repeat(80_000));
    expect(performance.now() - t0).toBeLessThan(120);
  });

  test('R44: compileActiveBlockSegments caps delimiter depth and stripMarkdownLinksAndImages preserves links after prose (<', () => {
    const deep = `${' (**a'.repeat(20_000)}Z${'a**) '.repeat(20_000)}`;
    const segs = compileActiveBlockSegments(deep, 0, 0);
    expect(segs.kind).toBe('paragraph');

    const prose = `${'A'.repeat(140)} typo (<b and [Docs](https://example.com) ![pic](https://example.com/a.png) with x > 1`;
    expect(stripMarkdownLinksAndImages(prose).slice(140)).toBe(
      ' typo (<b and Docs   with x > 1',
    );
    const nl = `${'A'.repeat(140)} [a](<b\n> [c](https://x.com))`;
    expect(stripMarkdownLinksAndImages(nl).slice(140)).toBe(' [a](<b\n> c)');
  });

  test('R45: link/color recursion never bypasses MAX_INLINE_NESTING_DEPTH = 32', async () => {
    const { parseInlineLiveTokens } = await import('../src/markdown-inline-live.ts');
    const measureDepth = (nodes: ReadonlyArray<object>): number => {
      let max = 0;
      for (const n of nodes) {
        if ('children' in n && Array.isArray(n.children) && n.children.length > 0) {
          const d = 1 + measureDepth(n.children as ReadonlyArray<object>);
          if (d > max) max = d;
        }
      }
      return max;
    };
    const deep = '[**'.repeat(600) + 'x' + '**](https://a.com)'.repeat(600);
    const nodes = parseInlineLiveTokens(deep);
    expect(measureDepth(nodes)).toBeLessThanOrEqual(32);
  });

  test('R49: unclosed [[, [^, and <!-- inside recursive link labels stay linear', async () => {
    const { parseInlineLiveTokens } = await import('../src/markdown-inline-live.ts');
    const tWiki = performance.now();
    parseInlineLiveTokens('[[a\n'.repeat(40_000));
    expect(performance.now() - tWiki).toBeLessThan(150);

    const tFn = performance.now();
    parseInlineLiveTokens('[^a\n'.repeat(40_000));
    expect(performance.now() - tFn).toBeLessThan(150);

    const tComment = performance.now();
    parseInlineLiveTokens('[<!--](https://x)'.repeat(10_000));
    expect(performance.now() - tComment).toBeLessThan(150);

    const valid = parseInlineLiveTokens('see [[Note]] and [^1] and <!-- hidden --> end');
    expect(valid.some((n) => n.type === 'wikilink')).toBe(true);
    expect(valid.some((n) => n.type === 'footnoteRef')).toBe(true);
    expect(valid.some((n) => n.type === 'comment')).toBe(true);
  });

  test('R50: shared InlineScanMemo and wiki/footnote/comment EOF closers stay linear', async () => {
    const { parseInlineLiveTokens } = await import('../src/markdown-inline-live.ts');
    const { parseMarkdownTags } = await import('../src/hashtags.ts');

    const tBt = performance.now();
    compileActiveBlockSegments(`${'`a\n'.repeat(15_000)}\``, 0, 0);
    expect(performance.now() - tBt).toBeLessThan(150);

    const tCmt = performance.now();
    compileActiveBlockSegments(`${'<!--\n'.repeat(15_000)}-->`, 0, 0);
    expect(performance.now() - tCmt).toBeLessThan(150);

    const tWiki = performance.now();
    parseInlineLiveTokens(`${'[[a\n'.repeat(15_000)}]]`);
    expect(performance.now() - tWiki).toBeLessThan(150);

    const tFn = performance.now();
    parseInlineLiveTokens(`${'[^a\n'.repeat(15_000)}]`);
    expect(performance.now() - tFn).toBeLessThan(150);

    const tHash = performance.now();
    parseMarkdownTags(`${'[[a\n'.repeat(15_000)}]]`);
    expect(performance.now() - tHash).toBeLessThan(150);
  });

  test('R51: replaceTagInMarkdown and removeTagFromMarkdown stay linear on 30k tags', async () => {
    const { replaceTagInMarkdown, removeTagFromMarkdown } = await import('../src/hashtags.ts');
    const src = '#tag '.repeat(30_000);
    const tRep = performance.now();
    const rep = replaceTagInMarkdown(src, 'tag', 'next');
    expect(performance.now() - tRep).toBeLessThan(200);
    expect(rep.replacedCount).toBe(30_000);
    expect(rep.markdown.startsWith('#next #next ')).toBe(true);

    const tRem = performance.now();
    const rem = removeTagFromMarkdown(src, 'tag');
    expect(performance.now() - tRem).toBeLessThan(200);
    expect(rem.removedCount).toBe(30_000);
  });

  test('R53: detectMarkdownDbFeatures and slugifyHeading stay linear on adversarial inputs', async () => {
    const { detectMarkdownDbFeatures } = await import('../src/db-table.ts');
    const { slugifyHeading } = await import('../src/markdown-inline-live.ts');
    const tDb = performance.now();
    expect(detectMarkdownDbFeatures(' '.repeat(40_000)).hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('|---|').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('| --- | --- |').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('| A | B |\n| --- | --- |').hasTable).toBe(true);
    expect(detectMarkdownDbFeatures('---|---').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('a|b\n---|---').hasTable).toBe(true);
    expect(performance.now() - tDb).toBeLessThan(100);

    const tSlug = performance.now();
    slugifyHeading('<!--'.repeat(20_000));
    expect(performance.now() - tSlug).toBeLessThan(100);
  });

  test('R73: table header/separator col-count parity, separator-shaped headers, and backtick-info inline db comments', async () => {
    const { detectMarkdownDbFeatures, extractDbSearchableText, hasMarkdownTableSeparatorLineLinear } = await import('../src/db-table.ts');
    expect(hasMarkdownTableSeparatorLineLinear('| a | b |\n| --- |')).toBe(false);
    expect(hasMarkdownTableSeparatorLineLinear('| a | b |\n| --- | --- |')).toBe(true);
    expect(hasMarkdownTableSeparatorLineLinear('| --- | --- |\n| --- | --- |')).toBe(true);
    const md = '```x` <!-- {"db":{"name":"指标汇总","views":[{"id":"v1","type":"line","title":"走势"}]}} -->';
    expect(extractDbSearchableText(md)).toContain('指标汇总');
    expect(detectMarkdownDbFeatures(md).hasChart).toBe(true);
  });

  test('R74: db-table tracks multi-line HTML comments and matches bear-syntax 1-col/escaped-pipe tables', async () => {
    const { detectMarkdownDbFeatures, extractDbSearchableText, hasMarkdownTableSeparatorLineLinear } = await import('../src/db-table.ts');
    const { isPipeTableStart } = await import('../src/bear-syntax.ts');
    const ghost = '<!--\n<!-- {"db":{"views":[{"id":"v1","type":"line","title":"GHOST"}]}} -->\n-->';
    expect(detectMarkdownDbFeatures(ghost).hasChart).toBe(false);
    expect(extractDbSearchableText(ghost)).toBe('');
    expect(hasMarkdownTableSeparatorLineLinear('<!--\n| A | B |\n| --- | --- |\n-->')).toBe(false);
    const afterComment = '<!--\n```\n-->\n| A | B |\n| --- | --- |\n<!-- {"db":{"views":[{"id":"v1","type":"line","title":"LIVE"}]}} -->';
    expect(hasMarkdownTableSeparatorLineLinear(afterComment)).toBe(true);
    expect(extractDbSearchableText(afterComment)).toContain('LIVE');
    expect(isPipeTableStart(['| A \\|', '| --- |'], 0)).toBe(false);
    expect(hasMarkdownTableSeparatorLineLinear('| A \\|\n| --- |')).toBe(false);
    expect(isPipeTableStart(['||', '|---|'], 0)).toBe(false);
    expect(hasMarkdownTableSeparatorLineLinear('||\n|---|')).toBe(false);
    expect(isPipeTableStart(['A \\| B', '---'], 0)).toBe(false);
    expect(hasMarkdownTableSeparatorLineLinear('A \\| B\n---')).toBe(false);
  });

  test('R75: CRLF & multi-trailing-newline closing fence dimming + unsorted tagPills', async () => {
    const { parseInlineLiveTokens } = await import('../src/markdown-inline-live.ts');
    const crlfModel = compileActiveBlockSegments('```js\r\nfoo\r\n```\r\n', 0, 0);
    const crlfSyntax = crlfModel.nodes
      .filter((n) => n.type === 'leaf' && n.kind === 'syntax')
      .map((n) => (n.type === 'leaf' ? n.text : ''));
    expect(crlfSyntax).toEqual(['```js\r', '```\r']);

    const crlfNoTrail = compileActiveBlockSegments('```js\r\nfoo\r\n```', 0, 0);
    const crlfNoTrailSyntax = crlfNoTrail.nodes
      .filter((n) => n.type === 'leaf' && n.kind === 'syntax')
      .map((n) => (n.type === 'leaf' ? n.text : ''));
    expect(crlfNoTrailSyntax).toEqual(['```js\r', '```']);

    const lfTrail = compileActiveBlockSegments('```js\nfoo\n```\n\n', 0, 0);
    const lfTrailSyntax = lfTrail.nodes
      .filter((n) => n.type === 'leaf' && n.kind === 'syntax')
      .map((n) => (n.type === 'leaf' ? n.text : ''));
    expect(lfTrailSyntax).toEqual(['```js', '```']);

    const unsorted = parseInlineLiveTokens('hi #a #b', 0, {
      tagPills: [
        { start: 6, end: 8, path: 'b' },
        { start: 3, end: 5, path: 'a' },
      ],
    });
    expect(unsorted.filter((n) => n.type === 'hashtag').map((n) => n.path)).toEqual(['a', 'b']);
  });

  test('R76: inspectActiveCodeFenceBounds handles trailing blank lines and inspectActiveMathFenceBounds handles CRLF', async () => {
    const { inspectActiveCodeFenceBounds, inspectActiveMathFenceBounds } = await import(
      '../src/markdown-inline-live.ts'
    );
    expect(inspectActiveCodeFenceBounds('```js\nfoo\n```\n\n')?.hasClosingFence).toBe(true);
    expect(inspectActiveCodeFenceBounds('```js\r\nfoo\r\n```\r\n\r\n')?.hasClosingFence).toBe(true);
    const cleanModel = compileActiveBlockSegments('```js\nfoo\n```\n\n', 0, 0, {
      revealMarkSyntax: false,
    });
    expect(cleanModel.nodes.some((n) => n.type === 'leaf' && n.text.includes('```'))).toBe(false);
    expect(inspectActiveMathFenceBounds('$$\r\nx^2\r\n$$')?.hasClosingFence).toBe(true);
    expect(compileActiveBlockSegments('$$\r\nx^2\r\n$$', 4, 4).kind).toBe('math');
  });
});
