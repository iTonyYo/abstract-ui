import { describe, expect, test } from 'bun:test';
import { extractMarkdownImageUrls, parseInlineTags } from '../src/hashtags.ts';
import { isPipeTableMetaCommentLine } from '../src/bear-syntax.ts';
import { canonicalizeJsonValue, normalizeNumberCell } from '../src/db-table.ts';
import { isSafeLiveUrl, parseInlineLiveTokens } from '../src/markdown-inline-live.ts';
import {
  addTableColumn,
  addTableRow,
  moveTableColumn,
  moveTableRow,
  setTableColumnWidths,
  applyLiveBackspace,
  applyLiveDeleteLineBackward,
  applyLiveDeleteWordBackward,
  applyWikiLink,
  compileActiveBlockSegments,
  stepRawHorizontalArrow,
  computeHeadingFoldRanges,
  formatBearInlineTag,
  insertFootnote,
  nextFootnoteLabel,
  buildBearAttachmentLine,
  parseBearAttachmentLine,
  parseBearImageLine,
  setBearAttachmentPdfNotes,
  parseMarkdownBlocks,
  parseMarkdownDocument,
  classifyBlock,
  activeBlockClass,
  parseMathBlockContent,
  isSafeAnchorUrl,
  parseMarkdownTags,
  slugifyHeading,
  parsePipeTable,
  removeTagFromMarkdown,
  replaceTagInMarkdown,
  serializeMarkdownDocument,
  serializePipeTable,
  setBearImageAlign,
  setBearImageFullWidth,
  setBearImageWidth,
  stripMarkdownLinksAndImages,
  toggleHighlight,
  toggleInlineMath,
  toggleStrikethrough,
  toggleTodoLineInBlock,
  toggleUnderline,
  tokenizeCodeLine,
  wrapMathBlock,
  utf16OffsetToCp,
  cpOffsetToUtf16,
  utf16SpliceToCpEdit,
} from '../src/index.ts';

describe('@qipao/markdown Bear 2 full syntax & lossless roundtrip', () => {
  test('distinguishes single-tilde underline from double-tilde strikethrough and supports highlight + nesting', () => {
    const blocks = parseMarkdownBlocks(
      '~underline~ and ~~strike~~ and ==highlight== and **~==nested==~**',
    );
    expect(blocks).toHaveLength(1);
    const para = blocks[0]!;
    expect(para.type).toBe('paragraph');
    if (para.type !== 'paragraph') return;
    expect(para.children.some((n) => n.type === 'u')).toBe(true);
    expect(para.children.some((n) => n.type === 'del')).toBe(true);
    expect(para.children.some((n) => n.type === 'mark')).toBe(true);
    const strong = para.children.find((n) => n.type === 'strong');
    expect(strong && strong.type === 'strong' && strong.children[0]?.type).toBe('u');
    const uInStrong =
      strong && strong.type === 'strong' ? strong.children[0] : undefined;
    expect(uInStrong && uInStrong.type === 'u' && uInStrong.children[0]?.type).toBe('mark');

    // Editing commands keep single ~ and double ~~ strictly separate
    expect(toggleUnderline({ value: 'hello', selectionStart: 0, selectionEnd: 5 }).value).toBe('~hello~');
    expect(toggleStrikethrough({ value: 'hello', selectionStart: 0, selectionEnd: 5 }).value).toBe('~~hello~~');
    expect(toggleHighlight({ value: 'hello', selectionStart: 0, selectionEnd: 5 }).value).toBe('==hello==');
    expect(toggleUnderline({ value: '~~hello~~', selectionStart: 2, selectionEnd: 7 }).value).toBe('~~hello~~'.slice(0, 2) + '~hello~' + '~~hello~~'.slice(7));
  });

  test('parses Bear 2 closing-hash multi-word tags and rewrites tags safely via AST spans', () => {
    const md = [
      '# 标题 #not heading',
      '普通 #work、#2026#、#project plan#、#work/client name/sub# 和 ＃中文标签。',
      '忽略 PR #1634、#1637/#1638、颜色 #12151A / #EDEDEB、#130、[[页|#标签#整理]] 与 #facade 保留。',
      '`#code-tag` 与 https://example.com/#frag 与 \\#escaped',
      '<!-- #hidden-comment -->',
      '```ts',
      'const x = "#fenced";',
      '```',
      '    #indented-code',
    ].join('\n');

    const parsed = parseMarkdownTags(md);
    expect(parsed.tags).toEqual([
      'not',
      'work',
      '2026',
      'project plan',
      'work/client name/sub',
      '中文标签',
      'facade',
    ]);

    const renamed = replaceTagInMarkdown(md, 'work', '公司 项目');
    expect(renamed.replacedCount).toBe(2);
    expect(renamed.markdown).toContain('#公司 项目#');
    expect(renamed.markdown).toContain('#公司 项目/client name/sub#');
    expect(renamed.markdown).toContain('`#code-tag`');
    expect(renamed.markdown).toContain('https://example.com/#frag');
    expect(renamed.markdown).toContain('\\#escaped');
    expect(renamed.markdown).toContain('<!-- #hidden-comment -->');
    expect(renamed.markdown).toContain('"#fenced"');
    expect(renamed.markdown).toContain('    #indented-code');
    expect(formatBearInlineTag('project plan')).toBe('#project plan#');

    const removed = removeTagFromMarkdown('hello #work/client name/sub# world #work', 'work');
    expect(removed.removedCount).toBe(2);
    expect(removed.markdown).toBe('hello  world ');
  });

  test('supports wiki links, footnotes, comments, image width metadata, todos, tables, indented code, and folding', () => {
    const md = [
      '# 根节点',
      '',
      '参阅 [[架构设计/CRDT|协同方案]][^1] <!-- 内部备注 -->',
      '',
      '![图](https://example.com/a.png)<!-- {"width":562} -->',
      '',
      '- [ ] 任务一',
      '- [x] 任务二',
      '',
      '| 名称 | 数值 |',
      '| :--- | ---: |',
      '| 甲 | 10 |',
      '',
      '    const indented = 42;',
      '',
      '[^1]: 脚注正文',
      '',
      '## 子节',
    ].join('\n');

    // Lossless block roundtrip
    const doc = parseMarkdownDocument(md);
    expect(serializeMarkdownDocument(doc)).toBe(md);
    expect(doc.blocks.some((b) => b.kind === 'image')).toBe(true);
    expect(doc.blocks.some((b) => b.kind === 'table')).toBe(true);
    expect(doc.blocks.some((b) => b.kind === 'code')).toBe(true);
    expect(doc.blocks.some((b) => b.kind === 'footnote')).toBe(true);
    expect(doc.blocks.some((b) => b.kind === 'list' && b.todo)).toBe(true);

    // Folding ranges (UI only)
    const folds = computeHeadingFoldRanges(doc.blocks);
    expect(folds[0]?.level).toBe(1);
    expect(folds[0]?.headingIndex).toBe(0);

    // Image resize, alignment, and full-width metadata comment
    const img = parseBearImageLine('![图](https://example.com/a.png)<!-- {"width":562} -->');
    expect(img?.width).toBe(562);
    expect(setBearImageWidth('![图](https://example.com/a.png)', 420)).toBe(
      '![图](https://example.com/a.png)<!-- {"width":420} -->',
    );
    const leftAligned = setBearImageAlign('![图](https://example.com/a.png)<!-- {"width":420} -->', 'left');
    expect(parseBearImageLine(leftAligned)).toMatchObject({ width: 420, align: 'left' });
    // Center is the default alignment and omits the key for clean Bear Markdown.
    expect(setBearImageAlign(leftAligned, 'center')).toBe('![图](https://example.com/a.png)<!-- {"width":420} -->');
    const full = setBearImageFullWidth(leftAligned, true);
    expect(parseBearImageLine(full)).toMatchObject({ fullWidth: true });
    expect(parseBearImageLine(full)?.width).toBeUndefined();
    expect(setBearImageFullWidth(full, false)).toBe('![图](https://example.com/a.png)');

    // Todo toggle
    expect(toggleTodoLineInBlock('- [ ] 任务一\n- [x] 任务二', 0)).toBe(
      '- [x] 任务一\n- [x] 任务二',
    );

    // Pipe table mutation
    const tbl = parsePipeTable('| 名称 | 数值 |\n| :--- | ---: |\n| 甲 | 10 |')!;
    const expanded = addTableColumn(addTableRow(tbl), '备注');
    expect(serializePipeTable(expanded)).toContain('| 名称 | 数值 | 备注 |');
    expect(expanded.rows).toHaveLength(2);

    // Live inline HTML comment hidden when caret outside, revealed when caret inside
    const hidden = compileActiveBlockSegments('hello <!-- secret --> world', 0, 0);
    expect(hidden.nodes.some((n) => n.type === 'leaf' && n.kind === 'comment')).toBe(false);
    const revealed = compileActiveBlockSegments('hello <!-- secret --> world', 10, 10);
    expect(revealed.nodes.some((n) => n.type === 'leaf' && n.kind === 'comment')).toBe(true);

    // Wiki link & footnote helpers
    expect(applyWikiLink({ value: '说明', selectionStart: 0, selectionEnd: 2 }).value).toBe('[[说明]]');
    expect(insertFootnote({ value: '正文', selectionStart: 2, selectionEnd: 2 }, '1').value).toBe('正文[^1]\n\n[^1]: ');

    // Safe syntax highlighter tokenizer
    const tokens = tokenizeCodeLine('const count = 42; // ok', 'ts');
    expect(tokens.some((t) => t.kind === 'keyword' && t.text === 'const')).toBe(true);
    expect(tokens.some((t) => t.kind === 'number' && t.text === '42')).toBe(true);
    expect(tokens.some((t) => t.kind === 'comment')).toBe(true);

    // Mermaid syntax highlighting (keywords, comments, URLs not treated as // comments)
    const mTokens = tokenizeCodeLine('flowchart LR %% 注释', 'mermaid');
    expect(mTokens.some((t) => t.kind === 'keyword' && t.text === 'flowchart')).toBe(true);
    expect(mTokens.some((t) => t.kind === 'keyword' && t.text === 'LR')).toBe(true);
    expect(mTokens.some((t) => t.kind === 'comment' && t.text.includes('注释'))).toBe(true);
    const mUrlTokens = tokenizeCodeLine('click A https://example.com', 'mmd');
    expect(mUrlTokens.some((t) => t.kind === 'comment')).toBe(false);

    // UTF-16 <-> code-point conversion with emoji surrogate pairs
    const emoji = 'a😀b';
    expect(utf16OffsetToCp(emoji, 3)).toBe(2);
    expect(cpOffsetToUtf16(emoji, 2)).toBe(3);
    expect(utf16SpliceToCpEdit(emoji, 3, 4, 'X')).toEqual({ index: 2, deleteCount: 1, text: 'X' });
  });

  test('supports Bear 2.3+ multi-color highlights without rendering color emojis when inactive', () => {
    const line = '我==🟣Day1==【帕羊镇】 ==🟢绿== ==🔴红== ==🔵蓝== ==🟡黄== ==🟣==';
    const blocks = parseMarkdownBlocks(line);
    expect(blocks).toHaveLength(1);
    const para = blocks[0]!;
    expect(para.type).toBe('paragraph');
    if (para.type !== 'paragraph') return;
    const marks = para.children.filter((n) => n.type === 'mark');
    expect(marks).toHaveLength(6);
    expect(marks.map((m) => (m.type === 'mark' ? m.color : undefined))).toEqual([
      'purple',
      'green',
      'red',
      'blue',
      'yellow',
      undefined,
    ]);
    // Empty `==🟣==` keeps the emoji literal; colored highlights hide their emoji prefix.
    const firstMark = marks[0]!;
    expect(
      firstMark.type === 'mark' && firstMark.children[0]?.type === 'text'
        ? firstMark.children[0].text
        : '',
    ).toBe('Day1');

    // Active block hides `==🟣` and `==` when caret outside, reveals full raw syntax when inside.
    const hidden = compileActiveBlockSegments('？==🟣Day1==【帕羊镇】', 0, 0);
    const hiddenWrap = hidden.nodes.find((n) => n.type === 'wrap' && n.tag === 'mark');
    expect(hiddenWrap?.type === 'wrap' && hiddenWrap.highlightColor).toBe('purple');
    const hiddenText = JSON.stringify(hidden.nodes);
    expect(hiddenText).not.toContain('🟣');
    expect(hiddenText).toContain('Day1');

    const revealed = compileActiveBlockSegments('？==🟣Day1==【帕羊镇】', 6, 6);
    const revealedText = JSON.stringify(revealed.nodes);
    expect(revealedText).toContain('==🟣');
    expect(revealedText).toContain('Day1');

    // When revealMarkSyntax is false, `==` and color emoji stay hidden even when caret is inside the highlight.
    const suppressed = compileActiveBlockSegments('？==🟣Day1==【帕羊镇】', 6, 6, {
      revealMarkSyntax: false,
    });
    const suppressedText = JSON.stringify(suppressed.nodes);
    expect(suppressedText).not.toContain('==');
    expect(suppressedText).not.toContain('🟣');
    expect(suppressedText).toContain('Day1');
  });

  test('keeps trailing slash inside live hashtag pill while keeping taxonomy tag clean', () => {
    expect(parseMarkdownTags('#123/').tags).toEqual([]);
    expect(parseMarkdownTags('#abc/').tags).toEqual(['abc']);
    const live = compileActiveBlockSegments('#abc/', 0, 0);
    const pill = live.nodes.find((n) => n.type === 'leaf' && n.kind === 'hashtag');
    expect(pill && pill.type === 'leaf' ? pill.text : '').toBe('#abc/');
    const liveFull = compileActiveBlockSegments('#abc／', 0, 0);
    const pillFull = liveFull.nodes.find((n) => n.type === 'leaf' && n.kind === 'hashtag');
    expect(pillFull && pillFull.type === 'leaf' ? pillFull.text : '').toBe('#abc／');
  });

  test('hides blockquote > prefix in active edit segments and handles Backspace/Delete/arrows cleanly', () => {
    const seg = compileActiveBlockSegments('> ddsdd fff', 0, 0);
    expect(seg.kind).toBe('quote');
    const serialized = JSON.stringify(seg.nodes);
    expect(serialized).not.toContain('>');
    expect(serialized).toContain('ddsdd fff');
    expect(seg.nodes[0]).toMatchObject({ type: 'leaf', rawStart: 2, rawEnd: 11, text: 'ddsdd fff' });

    const emptySeg = compileActiveBlockSegments('> ', 2, 2);
    expect(emptySeg.kind).toBe('quote');
    expect(emptySeg.nodes).toMatchObject([{ type: 'leaf', kind: 'zwsp', rawStart: 2, rawEnd: 2 }]);

    // Backspace at visual start unwraps `> `
    expect(applyLiveBackspace('> hello', 2, 2)).toEqual({ raw: 'hello', selStart: 0, selEnd: 0 });
    expect(applyLiveBackspace('> line1\n> line2', 10, 10)).toEqual({
      raw: '> line1\nline2',
      selStart: 8,
      selEnd: 8,
    });
    // Word / line delete clamps at visual start, then unwraps on next press
    expect(applyLiveDeleteLineBackward('> hello world', 7, 7)).toEqual({
      raw: '>  world',
      selStart: 2,
      selEnd: 2,
    });
    expect(applyLiveDeleteLineBackward('> hello', 2, 2)).toEqual({
      raw: 'hello',
      selStart: 0,
      selEnd: 0,
    });
    expect(applyLiveDeleteWordBackward('> hello', 7, 7)).toEqual({
      raw: '> ',
      selStart: 2,
      selEnd: 2,
    });
    // Arrow keys never step invisibly into `> `
    expect(stepRawHorizontalArrow('> hello', 2, 2, -1, false)).toEqual({
      handled: true,
      selStart: 2,
      selEnd: 2,
    });
    expect(stepRawHorizontalArrow('> line1\n> line2', 10, 10, -1, false)).toEqual({
      handled: true,
      selStart: 7,
      selEnd: 7,
    });
    expect(stepRawHorizontalArrow('> line1\n> line2', 7, 7, 1, false)).toEqual({
      handled: true,
      selStart: 10,
      selEnd: 10,
    });
  });

  test('renders Bear ==...== marker highlights ending or starting with punctuation next to CJK text', () => {
    const line = '→26==5km/4h/铺装路→ 【昂仁浪措湖】 →182km/3h/==铺装路→ ==（重点）==字 a == b';
    const blocks = parseMarkdownBlocks(line);
    expect(blocks).toHaveLength(1);
    const para = blocks[0]!;
    expect(para.type).toBe('paragraph');
    if (para.type !== 'paragraph') return;
    const marks = para.children.filter((n) => n.type === 'mark');
    expect(marks).toHaveLength(2);
    expect(
      marks[0]?.type === 'mark' && marks[0].children[0]?.type === 'text'
        ? marks[0].children[0].text
        : '',
    ).toBe('5km/4h/铺装路→ 【昂仁浪措湖】 →182km/3h/');
    expect(
      marks[1]?.type === 'mark' && marks[1].children[0]?.type === 'text'
        ? marks[1].children[0].text
        : '',
    ).toBe('（重点）');
    // Spaced `a == b` stays plain text
    expect(JSON.stringify(para.children)).toContain('a == b');
  });

  test('wraps checked todo text inside active edit mode and preserves multi-image metadata', () => {
    const activeTodo = compileActiveBlockSegments('- [x] 已完成\n- [ ] 待完成', 20, 20, {
      revealMarkSyntax: false,
    });
    const checkedWrap = activeTodo.nodes.find(
      (n) => n.type === 'wrap' && n.tag === 'span' && n.className === 'qe-active-todo-checked',
    );
    expect(checkedWrap).toBeDefined();
    expect(
      activeTodo.nodes.some((n) => n.type === 'leaf' && n.kind === 'todoBoxChecked'),
    ).toBe(true);
    expect(activeTodo.nodes.some((n) => n.type === 'leaf' && n.kind === 'todoBox')).toBe(true);

    const dualLine =
      '![](/api/uploads/files/EHDAihUaPz93tESbuLvDie3t.jpg)<!-- {"width":382} -->![](/api/uploads/files/mj24EVBXLSsn-HYR5dMkjLjn.jpg)<!-- {"width":352,"align":"left"} -->';
    const compiled = compileActiveBlockSegments(dualLine, 0, 0, { revealMarkSyntax: false });
    expect(compiled.nodes.length).toBeGreaterThan(0);
    const refs = parseInlineLiveTokens(dualLine).filter((n) => n.type === 'imageRef');
    expect(refs).toHaveLength(2);
    expect(refs[0]).toMatchObject({
      type: 'imageRef',
      src: '/api/uploads/files/EHDAihUaPz93tESbuLvDie3t.jpg',
      width: 382,
    });
    expect(refs[1]).toMatchObject({
      type: 'imageRef',
      src: '/api/uploads/files/mj24EVBXLSsn-HYR5dMkjLjn.jpg',
      width: 352,
      align: 'left',
    });
  });

  test('parses same-document Markdown heading anchor links (#slug) and slugifies CJK headings cleanly', () => {
    expect(isSafeAnchorUrl('#舱内电池供电为什么必须放弃单节点直连-wi-fi')).toBe(true);
    expect(isSafeAnchorUrl('#')).toBe(false);
    expect(isSafeAnchorUrl('#bad space')).toBe(false);
    expect(isSafeAnchorUrl('javascript:alert(1)')).toBe(false);

    expect(slugifyHeading('舱内电池供电为什么必须放弃单节点直连 Wi-Fi')).toBe(
      '舱内电池供电为什么必须放弃单节点直连-wi-fi',
    );
    expect(slugifyHeading('舱内发包配舱外常电网关: 分布式 BLE 协议选型与耗电账')).toBe(
      '舱内发包配舱外常电网关-分布式-ble-协议选型与耗电账',
    );
    expect(slugifyHeading('穿过打印舱金属背板与 89 ㎡ 承重墙的信号底线与极限兜底')).toBe(
      '穿过打印舱金属背板与-89-㎡-承重墙的信号底线与极限兜底',
    );
    expect(slugifyHeading('阶段一: 用百元原型验透温湿度光照传感、休眠电流与热舱温漂')).toBe(
      '阶段一-用百元原型验透温湿度光照传感休眠电流与热舱温漂',
    );

    const listBlock = [
      '- [舱内电池供电为什么必须放弃单节点直连 Wi-Fi](#舱内电池供电为什么必须放弃单节点直连-wi-fi)',
      '- [穿过打印舱金属背板与 89 ㎡ 承重墙的信号底线与极限兜底](#穿过打印舱金属背板与-89-㎡-承重墙的信号底线与极限兜底)',
    ].join('\n');
    const seg = compileActiveBlockSegments(listBlock, 0, 0);
    const serialized = JSON.stringify(seg.nodes);
    expect(serialized).toContain('"tag":"a"');
    expect(serialized).toContain('"href":"#舱内电池供电为什么必须放弃单节点直连-wi-fi"');
    expect(serialized).toContain('"href":"#穿过打印舱金属背板与-89-㎡-承重墙的信号底线与极限兜底"');
  });

  test('strips Markdown links and images in bounded linear time with optional image formatter', () => {
    expect(
      stripMarkdownLinksAndImages(
        '![cover(1).png](/api/uploads/files/cover_(1).png) [Spec](https://example.com/a_(b_(c)).pdf) 价格 (含税)',
      ),
    ).toBe('  Spec 价格 (含税)');
    expect(stripMarkdownLinksAndImages('[v1 [draft].pdf](/api/uploads/files/def.pdf)')).toBe(
      'v1 [draft].pdf',
    );
    expect(stripMarkdownLinksAndImages('[Spec](<https://example.com/a)b.pdf>) tail')).toBe(
      'Spec tail',
    );
    expect(stripMarkdownLinksAndImages('[white-sheet.pdf](/api/uploads/files/abc 说明')).toBe(
      'white-sheet.pdf 说明',
    );
    expect(stripMarkdownLinksAndImages('备注 [草稿] (待确认)')).toBe('备注 [草稿] (待确认)');
    expect(stripMarkdownLinksAndImages('[](https://example.com/empty)')).toBe('');
    expect(stripMarkdownLinksAndImages('[a\\]b](https://example.com/x) ok')).toBe('a\\]b ok');

    const formatImage = (alt: string) => (alt ? `[图片: ${alt}]` : '[图片]');
    expect(
      stripMarkdownLinksAndImages(
        '![示意图](https://example.com/a_(1).png) ![](https://example.com/b.png) [![嵌套](https://example.com/c.png)](https://example.com/d)',
        { formatImage },
      ),
    ).toBe('[图片: 示意图] [图片] [图片: 嵌套]');

    // Label exceeding 512-char bound must not swallow text
    const longLabel = 'x'.repeat(520);
    const untouched = `[${longLabel}](https://example.com/file)`;
    expect(stripMarkdownLinksAndImages(untouched)).toBe(untouched);
  });

  test('supports pipe table column widths metadata, column drag reorder, and row drag reorder losslessly', () => {
    const raw = [
      '| 序号 | 类别 | 考核 | 评分 |',
      '| :--- | :---: | :--- | ---: |',
      '| 1 | 研发 | 线上出现问题 | A |',
      '| 2 | 协作 | ==合理规划== | C |',
    ].join('\n');

    const tbl = parsePipeTable(raw)!;
    expect(tbl).not.toBeNull();

    const sized = setTableColumnWidths(tbl, [64, 110, 420, 88]);
    const serialized = serializePipeTable(sized);
    expect(serialized).toContain('<!-- {"colWidths":[64,110,420,88]} -->');

    // Block parser keeps colWidths comment attached to the table block (no stray comment block!)
    const doc = parseMarkdownDocument(`# 细节\n\n${serialized}\n\n结尾段落`);
    expect(doc.blocks.map((b) => b.kind)).toEqual(['heading', 'table', 'paragraph']);
    expect(serializeMarkdownDocument(doc)).toBe(`# 细节\n\n${serialized}\n\n结尾段落`);

    // Column reorder moves headers, alignments, row cells, AND colWidths together
    const colMoved = moveTableColumn(parsePipeTable(serialized)!, 2, 0);
    expect(colMoved.headers).toEqual(['考核', '序号', '类别', '评分']);
    expect(colMoved.alignments).toEqual(['left', 'left', 'center', 'right']);
    expect(colMoved.rows[0]).toEqual(['线上出现问题', '1', '研发', 'A']);
    expect(colMoved.colWidths).toEqual([420, 64, 110, 88]);

    // Row reorder moves body rows cleanly
    const rowMoved = moveTableRow(colMoved, 1, 0);
    expect(rowMoved.rows[0]?.[0]).toBe('==合理规划==');
    expect(rowMoved.rows[1]?.[0]).toBe('线上出现问题');

    // Resetting colWidths omits trailing HTML comment completely
    const reset = setTableColumnWidths(rowMoved, null);
    expect(serializePipeTable(reset)).not.toContain('colWidths');
  });

  test('parses inline and display LaTeX math losslessly while ignoring currencies and auto-numbering footnotes', () => {
    const md = '行内 $E=mc^2$ 与 $a+b$，金额 $10 and $20。\n\n$$\n\\frac{1}{2}\n$$\n\n$$x^2 + y^2 = z^2$$';
    const doc = parseMarkdownDocument(md);
    expect(serializeMarkdownDocument(doc)).toBe(md);
    expect(doc.blocks.map((b) => b.kind)).toEqual(['paragraph', 'math', 'math']);
    expect(parseMathBlockContent(doc.blocks[1]!.raw)).toBe('\\frac{1}{2}');
    expect(parseMathBlockContent(doc.blocks[2]!.raw)).toBe('x^2 + y^2 = z^2');

    const preview = parseMarkdownBlocks(md);
    expect(preview[1]).toMatchObject({ type: 'math', tex: '\\frac{1}{2}' });
    expect(preview[2]).toMatchObject({ type: 'math', tex: 'x^2 + y^2 = z^2' });

    const tokens = parseInlineLiveTokens(doc.blocks[0]!.raw);
    expect(tokens.filter((t) => t.type === 'math').length).toBe(2);

    expect(toggleInlineMath({ value: 'x', selectionStart: 0, selectionEnd: 1 })).toEqual({
      value: '$x$',
      selectionStart: 1,
      selectionEnd: 2,
    });
    expect(toggleInlineMath({ value: '$x$', selectionStart: 1, selectionEnd: 2 })).toEqual({
      value: 'x',
      selectionStart: 0,
      selectionEnd: 1,
    });
    expect(wrapMathBlock({ value: 'a+b', selectionStart: 0, selectionEnd: 3 })).toEqual({
      value: '$$\na+b\n$$',
      selectionStart: 3,
      selectionEnd: 6,
    });
    expect(nextFootnoteLabel('a[^1] b[^3]\n\n[^1]: x')).toBe('4');
    expect(insertFootnote({ value: 'a[^1]\n\n[^1]: x', selectionStart: 5, selectionEnd: 5 }).value).toContain('[^2]: ');
  });

  test('round-trips nested PDF annotations in Bear attachment metadata safely', () => {
    const base = buildBearAttachmentLine('毛泽东选集.pdf', '/api/uploads/files/abc.qpe', {
      preview: true,
    });
    const note = {
      id: 'n1',
      page: 2,
      x: 0.25,
      y: 0.4,
      text: '重点批注 {a} --> b',
      fontSize: 22,
      color: '#dc2626',
      bg: 'amber' as const,
    };
    const withNotes = setBearAttachmentPdfNotes(base, [note]);
    expect(withNotes).not.toContain('} --> b');
    const parsed = parseBearAttachmentLine(withNotes);
    expect(parsed?.preview).toBe(true);
    expect(parsed?.embed).toBe(true);
    expect(parsed?.pdfNotes).toEqual([note]);

    const cleared = setBearAttachmentPdfNotes(withNotes, []);
    const reparsed = parseBearAttachmentLine(cleared);
    expect(reparsed?.preview).toBe(true);
    expect(reparsed?.pdfNotes).toBeUndefined();
  });

  test('splits paragraph cleanly before single-line or fenced display math blocks without a blank line', () => {
    const single = parseMarkdownDocument('公式如下\n$$x^2 + 1$$');
    expect(single.blocks.map((b) => [b.kind, b.raw])).toEqual([
      ['paragraph', '公式如下'],
      ['math', '$$x^2 + 1$$'],
    ]);
    const fenced = parseMarkdownDocument('推导：\n$$\na + b = c\n$$');
    expect(fenced.blocks.map((b) => [b.kind, b.raw])).toEqual([
      ['paragraph', '推导：'],
      ['math', '$$\na + b = c\n$$'],
    ]);
  });

  test('never swallows trailing blank lines into unclosed code, math, or comment blocks', () => {
    const codeMd = '```\n阿大使萨方法\n\n\n';
    const codeDoc = parseMarkdownDocument(codeMd);
    expect(codeDoc.blocks).toEqual([{ kind: 'code', raw: '```\n阿大使萨方法', before: '' }]);
    expect(codeDoc.tail).toBe('\n\n\n');

    const mathMd = '$$\nx^2\n\n\n';
    const mathDoc = parseMarkdownDocument(mathMd);
    expect(mathDoc.blocks).toEqual([{ kind: 'math', raw: '$$\nx^2', before: '' }]);
    expect(mathDoc.tail).toBe('\n\n\n');

    const commentMd = '<!-- draft\n\n\n';
    const commentDoc = parseMarkdownDocument(commentMd);
    expect(commentDoc.blocks).toEqual([{ kind: 'comment', raw: '<!-- draft', before: '' }]);
    expect(commentDoc.tail).toBe('\n\n\n');

    // Interior blank lines before code content & closed fences remain 100% intact.
    const inner = parseMarkdownDocument('```ts\nconst a = 1;\n\nconst b = 2;\n\n\n');
    expect(inner.blocks).toEqual([{ kind: 'code', raw: '```ts\nconst a = 1;\n\nconst b = 2;', before: '' }]);
    expect(inner.tail).toBe('\n\n\n');
    const closed = parseMarkdownDocument('```ts\nconst a = 1;\n\n```');
    expect(closed.blocks).toEqual([{ kind: 'code', raw: '```ts\nconst a = 1;\n\n```', before: '' }]);
    expect(closed.tail).toBe('');
  });

  test('supports all 9 inline text colors and 9 highlight background colors with syntax hiding and nesting', () => {
    const line =
      '=={gray}灰== =={brown}棕== =={orange}橙== ==🟡黄== ==🟢绿== ==🔵蓝== ==🟣紫== =={pink}粉== ==🔴红== =={gray}== =={cyan}原==';
    const blocks = parseMarkdownBlocks(line);
    const para = blocks[0]!;
    expect(para.type).toBe('paragraph');
    if (para.type !== 'paragraph') return;
    const marks = para.children.filter((n) => n.type === 'mark');
    expect(marks.map((m) => (m.type === 'mark' ? m.color : undefined))).toEqual([
      'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red', undefined, undefined,
    ]);
    // Empty `=={gray}==` and unknown `=={cyan}原==` stay literal inside default marks.
    const emptyMark = marks[9]!;
    expect(emptyMark.type === 'mark' && emptyMark.children[0]?.type === 'text' ? emptyMark.children[0].text : '').toBe('{gray}');
    const unknownMark = marks[10]!;
    expect(unknownMark.type === 'mark' && unknownMark.children[0]?.type === 'text' ? unknownMark.children[0].text : '').toBe('{cyan}原');

    const fgLine =
      '[灰]{color=gray} [棕]{color=brown} [橙]{color=orange} [黄]{color=yellow} [绿]{color=green} [蓝]{color=blue} [紫]{color=purple} [粉]{color=pink} [红]{color=red} []{color=red} [错]{color=cyan} [注]{color=red;x=1}';
    const fgPara = parseMarkdownBlocks(fgLine)[0]!;
    expect(fgPara.type).toBe('paragraph');
    if (fgPara.type !== 'paragraph') return;
    const colors = fgPara.children.filter((n) => n.type === 'color');
    expect(colors.map((c) => (c.type === 'color' ? c.color : undefined))).toEqual([
      'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red',
    ]);
    const fgRawText = JSON.stringify(fgPara.children);
    expect(fgRawText).toContain('[]{color=red}');
    expect(fgRawText).toContain('[错]{color=cyan}');
    expect(fgRawText).toContain('[注]{color=red;x=1}');

    // Active syntax hiding / revealing & arrow navigation skip markers cleanly
    const hiddenFg = compileActiveBlockSegments('甲[红字]{color=red}乙', 3, 3, { revealMarkSyntax: false });
    const hiddenWrap = hiddenFg.nodes.find((n) => n.type === 'wrap' && n.textColor === 'red');
    expect(hiddenWrap).toBeDefined();
    expect(JSON.stringify(hiddenFg.nodes)).not.toContain('{color=red}');
    const revealedFg = compileActiveBlockSegments('甲[红字]{color=red}乙', 3, 3, { revealMarkSyntax: true });
    expect(JSON.stringify(revealedFg.nodes)).toContain(']{color=red}');
    expect(stepRawHorizontalArrow('甲[红字]{color=red}乙', 1, 1, 1, false, undefined, { revealMarkSyntax: false })).toEqual({
      handled: true,
      selStart: 2,
      selEnd: 2,
    });
    expect(stepRawHorizontalArrow('甲[红字]{color=red}乙', 4, 4, 1, false, undefined, { revealMarkSyntax: false })).toEqual({
      handled: true,
      selStart: 16,
      selEnd: 16,
    });

    // Nesting: text color + highlight + bold + link + hashtag
    const nested = parseInlineLiveTokens('**[=={orange}重点 #tag==]{color=blue}** [点 [红链](https://example.com)]{color=red}');
    expect(nested[0]?.type).toBe('strong');
    if (nested[0]?.type === 'strong') {
      expect(nested[0].children[0]?.type).toBe('color');
      const c = nested[0].children[0];
      if (c?.type === 'color') {
        expect(c.color).toBe('blue');
        expect(c.children[0]?.type).toBe('mark');
        if (c.children[0]?.type === 'mark') {
          expect(c.children[0].color).toBe('orange');
          expect(c.children[0].children.some((x) => x.type === 'hashtag' && x.path === 'tag')).toBe(true);
        }
      }
    }
    const second = nested.find((n) => n.type === 'color');
    expect(second?.type === 'color' && second.children.some((x) => x.type === 'link')).toBe(true);
  });

  test('CRLF todo toggle and standalone pipe table metadata comment line', async () => {
    const { toggleTodoLineInBlock, isPipeTableMetaCommentLine } = await import('../src/bear-syntax.ts');
    expect(toggleTodoLineInBlock('- [ ] one\r\n- [ ] two', 0)).toBe('- [x] one\r\n- [ ] two');
    expect(isPipeTableMetaCommentLine('<!-- {"colWidths":[100]} -->\r')).toBe(true);
  });

  test('linear-time inline and hashtag scans on adversarial unclosed tokens', async () => {
    const { extractDbSearchableText, detectMarkdownDbFeatures } = await import('../src/db-table.ts');
    const { extractMarkdownImageUrls } = await import('../src/hashtags.ts');
    const { parseMarkdownDocument } = await import('../src/markdown-blocks.ts');
    const inputs = [
      '![a'.repeat(4000),
      '[a](x'.repeat(4000),
      '['.repeat(5000),
      '[['.repeat(3000),
      '[^'.repeat(3000),
      '*a '.repeat(3000),
      '<!--'.repeat(4000),
      '#t *a* '.repeat(4000),
    ];
    for (const s of inputs) {
      const t0 = performance.now();
      parseInlineLiveTokens(s);
      parseMarkdownTags(s);
      const elapsed = performance.now() - t0;
      expect(elapsed).toBeLessThan(200);
    }
    const tImg = performance.now();
    extractMarkdownImageUrls('!['.repeat(3000));
    expect(performance.now() - tImg).toBeLessThan(200);
    const hugeComment = `<!-- {${'a'.repeat(50000)}`;
    const tDb = performance.now();
    expect(extractDbSearchableText(hugeComment)).toBe('');
    expect(detectMarkdownDbFeatures(hugeComment).hasChart).toBe(false);
    expect(performance.now() - tDb).toBeLessThan(100);
    // Single-line comment followed by trailing prose stays a paragraph, not standalone comment block.
    const mixedBlocks = parseMarkdownDocument('<!-- meta --> trailing prose').blocks;
    expect(mixedBlocks[0]?.kind).toBe('paragraph');
    // Heading whose text starts with `#` must keep exact inline offset past prefix.
    const hBlocks = parseMarkdownBlocks('# #foo');
    expect(hBlocks[0]?.type).toBe('heading');
    if (hBlocks[0]?.type === 'heading') {
      const firstChild = hBlocks[0].children[0];
      expect(firstChild && 'text' in firstChild ? firstChild.text : '').toBe('#foo');
    }
    // Verify nested brackets and tags still parse properly alongside memoization.
    const nested = parseInlineLiveTokens('![a [b](https://example.com) #hello *world*');
    expect(nested.some((n) => n.type === 'link')).toBe(true);
    expect(nested.some((n) => n.type === 'hashtag' && n.path === 'hello')).toBe(true);
    // Overlapping/adjacent hashtag tokens never duplicate text slices.
    const pills = parseInlineLiveTokens('prefix #a #b suffix');
    expect(pills.filter((n) => n.type === 'hashtag')).toHaveLength(2);

    // Round 14 regressions:
    // 1. Bear 2 `~` openerBottom must not drop valid outer underline.
    const tilde = parseInlineLiveTokens('~a ~b~~~.~~~');
    expect(tilde.some((n) => n.type === 'u' && n.start === 0)).toBe(true);
    // 2. Two comments on one line with visible prose between them stays a paragraph.
    const dualComment = parseMarkdownDocument('<!-- a --> text <!-- b -->').blocks;
    expect(dualComment[0]?.kind).toBe('paragraph');
    // 3. Backslash before newline must not break indented-code / fence line boundaries.
    expect(parseMarkdownTags('foo\\\n    #indented').tags).toEqual([]);
    expect(parseMarkdownTags('foo\\\n~~~\n#insideTilde\n~~~').tags).toEqual([]);
    // 4. Nested matched brackets stay fast (memoized ends).
    const tNest = performance.now();
    parseInlineLiveTokens(`${'['.repeat(4000)}${']'.repeat(4000)}`);
    expect(performance.now() - tNest).toBeLessThan(200);
    // 5. extractMarkdownImageUrls ignores HTML comments and preserves bracketed titles/URLs.
    expect(
      extractMarkdownImageUrls(
        '<!-- ![fake](https://evil.test/x.png) -->\n![real](https://ok.test/r.png "see [x](y)")',
      ),
    ).toEqual(['https://ok.test/r.png']);
    // 6. detectMarkdownDbFeatures ignores fenced code blocks.
    expect(
      detectMarkdownDbFeatures('```md\n<!-- {"db":{"views":[{"type":"kanban"}]}} -->\n```')
        .hasChart,
    ).toBe(false);
    // 7. normalizeNumberCell supports leading decimal with unit.
    const { normalizeNumberCell } = await import('../src/db-table.ts');
    expect(normalizeNumberCell('.5%')).toBe(0.5);
  });

  test('Round 15 regressions: bounded image meta, math backslash-newline, doubly-linked delims, nested brackets O(N), and trailing open multi-line comment', () => {
    // 1. parseTrailingImageMeta linear time on repeated unclosed comments
    const imgRepeated = '![a](https://x)<!-- {'.repeat(8000);
    const t0 = performance.now();
    parseInlineLiveTokens(imgRepeated, 0, { tagPills: [] });
    expect(performance.now() - t0).toBeLessThan(200);

    // 2. Inline math must not cross backslash-newline
    const mathNl = parseInlineLiveTokens('$a\\\nb$', 0, { tagPills: [] });
    expect(mathNl.some((n) => n.type === 'math')).toBe(false);

    // 3. Nested balanced brackets without following '(' stay linear across all 3 scanners
    const nested = '['.repeat(4000) + 'a]'.repeat(4000);
    const t1 = performance.now();
    parseMarkdownTags(nested);
    extractMarkdownImageUrls('!' + nested);
    parseInlineLiveTokens(nested);
    expect(performance.now() - t1).toBeLessThan(200);

    // 4. Delimiter-dense line produces identical AST in linear time
    const dense = '*~a~* '.repeat(2000);
    const t2 = performance.now();
    const denseNodes = parseInlineLiveTokens(dense, 0, { tagPills: [] });
    expect(performance.now() - t2).toBeLessThan(200);
    expect(denseNodes.filter((n) => n.type === 'em').length).toBe(2000);

    // 5. Trailing unclosed HTML comment after a closed comment stays a single comment block
    const parsed = parseMarkdownDocument('<!-- a --> <!-- b\nc -->');
    expect(parsed.blocks.length).toBe(1);
    expect(parsed.blocks[0]?.kind).toBe('comment');
  });

  test('Round 16 regressions: comment parity, nested links/color, repeated tag pills, image meta newline, backticks', () => {
    // 1. Mixed prose + trailing open comment MUST NOT swallow following paragraphs
    const mixed = parseMarkdownDocument('<!-- a --> text <!-- b\n\nParagraph after');
    expect(mixed.blocks.length).toBe(2);
    expect(mixed.blocks[0]?.kind).toBe('paragraph');
    expect(mixed.blocks[1]?.kind).toBe('paragraph');

    // 2. Trailing prose after closing comment stays consistent across parse/classify/active
    const trailing = parseMarkdownDocument('<!-- a\nb --> trailing');
    expect(trailing.blocks.length).toBe(1);
    expect(trailing.blocks[0]?.kind).toBe('comment');
    expect(classifyBlock(trailing.blocks[0]!.raw).kind).toBe('comment');
    expect(activeBlockClass(trailing.blocks[0]!.raw)).toBe('comment');

    // 3. Nested links & color spans stay bounded & fast
    const nestedLinks = '['.repeat(500) + 'a' + '](https://a)'.repeat(500);
    const t0 = performance.now();
    parseInlineLiveTokens(nestedLinks, 0, { tagPills: [] });
    expect(performance.now() - t0).toBeLessThan(200);

    // 4. Trailing image meta must NOT cross newlines
    const imgNewline = parseInlineLiveTokens('![a](https://x/y.png)\n<!-- {"width":400} -->', 0, {
      tagPills: [],
    });
    const imgNode = imgNewline.find((n) => n.type === 'imageRef');
    expect(imgNode?.type === 'imageRef' ? imgNode.width : undefined).toBeUndefined();

    // 5. Distinct increasing backtick runs stay fast
    const ticks = Array.from({ length: 300 }, (_, i) => '`'.repeat(i + 1) + 'x').join(' ');
    const t1 = performance.now();
    parseMarkdownTags(ticks);
    parseInlineLiveTokens(ticks, 0, { tagPills: [] });
    expect(performance.now() - t1).toBeLessThan(200);

    // 6. Non-BMP emoji before emphasis does not break flanking
    const emojiNodes = parseInlineLiveTokens('==🔴**a**==', 0, { tagPills: [] });
    expect(emojiNodes.some((n) => n.type === 'mark')).toBe(true);

    // 7. Unclosed backtick run inside recursive link/color label must NOT poison outer code spans (R17)
    const afterLink = parseInlineLiveTokens('[`a](https://x.com) `code`', 0, { tagPills: [] });
    expect(afterLink.some((n) => n.type === 'code')).toBe(true);
    const afterColor = parseInlineLiveTokens('[literal `]{color=blue} then `real code`', 0, {
      tagPills: [],
    });
    expect(afterColor.some((n) => n.type === 'code')).toBe(true);
    const doubleTick = parseInlineLiveTokens('[``x](https://x.com) ``code`` and `single`', 0, {
      tagPills: [],
    });
    expect(doubleTick.filter((n) => n.type === 'code').length).toBe(2);

    // 8. Nested link URLs, wiki-links & footnote refs stay linear-time (R18)
    const tNested = performance.now();
    parseInlineLiveTokens('[a]('.repeat(4000) + 'x)'.repeat(4000), 0, { tagPills: [] });
    expect(performance.now() - tNested).toBeLessThan(100);
    const tWiki = performance.now();
    parseInlineLiveTokens('[[a['.repeat(8000) + ']]', 0, { tagPills: [] });
    expect(performance.now() - tWiki).toBeLessThan(100);
    const tFn = performance.now();
    parseInlineLiveTokens('[^a '.repeat(8000) + ']', 0, { tagPills: [] });
    expect(performance.now() - tFn).toBeLessThan(100);

    // 9. Long single-line repeated patterns & mixed-case URL schemes (R19)
    const tImg = performance.now();
    parseInlineLiveTokens('![a](x'.repeat(16000), 0, { tagPills: [] });
    expect(performance.now() - tImg).toBeLessThan(100);
    const tWikiRep = performance.now();
    parseInlineLiveTokens('[[a]] '.repeat(16000), 0, { tagPills: [] });
    expect(performance.now() - tWikiRep).toBeLessThan(100);
    const tFnRep = performance.now();
    parseInlineLiveTokens('[^a] '.repeat(16000), 0, { tagPills: [] });
    expect(performance.now() - tFnRep).toBeLessThan(100);
    const tSpan = performance.now();
    parseInlineTags('<span> '.repeat(16000));
    expect(performance.now() - tSpan).toBeLessThan(100);
    const mixedCase = parseInlineLiveTokens('[link](Https://example.com)', 0, { tagPills: [] });
    expect(mixedCase.some((n) => n.type === 'link')).toBe(true);

    // 10. Nested valid link/image inside unclosed outer paren must NOT be poisoned (R21)
    const nestedUnclosed = parseInlineLiveTokens(
      '[a [b](https://x.com) ![img](https://y.com/a.png) c](https://unclosed',
      0,
      { tagPills: [] },
    );
    expect(nestedUnclosed.some((n) => n.type === 'link')).toBe(true);
    expect(nestedUnclosed.some((n) => n.type === 'imageRef')).toBe(true);
    // 11. TABLE_META_FALLBACK_COMMENT_RE linear check & splitPipeRow backslash parity (R21)
    const tMeta = performance.now();
    expect(isPipeTableMetaCommentLine('<!-- {' + ' '.repeat(40_000) + 'X')).toBe(false);
    expect(performance.now() - tMeta).toBeLessThan(80);
    const tbl = parsePipeTable('| A | B |\n| --- | --- |\n| 1 | 2\\\\|');
    expect(tbl?.rows[0]).toEqual(['1', '2\\\\']);

    // 12. escapeCell backslash parity, multi-comment rejection & rangeEnd backtick bound (R22)
    expect(isPipeTableMetaCommentLine('<!-- {"colWidths":[120,null]} --> <!-- user note -->')).toBe(
      false,
    );
    const roundTripSrc = {
      headers: ['A', 'B'],
      alignments: [null, null] as Array<'left' | 'center' | 'right' | null>,
      rows: [
        ['x\\\\|y', 'z'],
        ['x\\\\|', 'w'],
        ['x|y', 'q'],
        ['x\\\\\\\\|y', 'r'],
      ],
    };
    const reparsed = parsePipeTable(serializePipeTable(roundTripSrc));
    expect(reparsed?.rows).toEqual(roundTripSrc.rows);
    const bounded = parseInlineLiveTokens('````` ``a``', 0, {
      rangeStart: 0,
      rangeEnd: 10,
      tagPills: [],
    });
    expect(bounded.every((n) => n.end <= 10)).toBe(true);

    // 13. escapeCell linear scaling on long backslashes & unindexed backtick run straddling rangeEnd (R23)
    const tEsc = performance.now();
    const longCell = '\\'.repeat(40_000) + '|';
    const serializedLong = serializePipeTable({
      headers: ['A', 'B'],
      alignments: [null, null],
      rows: [[longCell, 'b']],
    });
    expect(serializedLong.length).toBeGreaterThan(40_000);
    expect(performance.now() - tEsc).toBeLessThan(80);
    const straddle = parseInlineLiveTokens('`x ``', 0, {
      rangeStart: 0,
      rangeEnd: 4,
      tagPills: [],
    });
    expect(straddle.some((n) => n.type === 'code')).toBe(false);

    // 14. CommonMark backtick fence info string cannot contain backticks (R26 P2-C10)
    expect(parseInlineTags('```foo`bar\n#shouldBeTag\n').tags).toEqual(['shouldBeTag']);

    // 15. R27: linear HTML strip in normalizeNumberCell, prototype-safe canonicalizeJsonValue, linear hashtags scanner
    const tNum = performance.now();
    expect(normalizeNumberCell('<'.repeat(40_000))).toBeNull();
    expect(performance.now() - tNum).toBeLessThan(100);

    const poisoned = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"b":2,"a":1}');
    const canon = canonicalizeJsonValue(poisoned) as Record<string, unknown>;
    expect(Object.keys(canon)).toEqual(['a', 'b']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const tTag = performance.now();
    expect(parseInlineTags('< '.repeat(20_000) + '> #ok').tags).toEqual(['ok']);
    expect(performance.now() - tTag).toBeLessThan(100);

    // 16. R31: astral/surrogate-pair boundary before hashtag (`𝐀#tag` is not a standalone tag)
    expect(parseInlineTags('𝐀#tag').tags).toEqual([]);
    expect(parseInlineTags('𝐀 #tag').tags).toEqual(['tag']);

    // 17. R32: astral/surrogate-pair boundary right after closing `#tag#`
    expect(parseInlineTags('#tag#𝐀').tags).toEqual(['tag']);
    expect(parseInlineTags('#tag#𠀀').tags).toEqual(['tag']);
    expect(parseInlineTags('#tag# 𝐀').tags).toEqual(['tag']);

    // 18. R34: isSafeLiveUrl rejects backslash paths (`/\evil.example/x`)
    expect(isSafeLiveUrl('/\\evil.example/x')).toBe(false);
    expect(isSafeLiveUrl('/normal/path')).toBe(true);

    // 19. R61: readImageMeta / readAttachmentMeta strip __proto__/constructor/prototype own keys
    const imgOut = setBearImageWidth(
      '![a](https://example.com/a.png)<!-- {"width":100,"__proto__":1,"constructor":2,"prototype":3,"align":"center"} -->',
      200,
    );
    expect(imgOut).not.toContain('__proto__');
    expect(imgOut).not.toContain('constructor');
    expect(imgOut).not.toContain('prototype');
    expect(imgOut).toContain('"width":200');
    expect(imgOut).toContain('"align":"center"');
    const attOut = setBearAttachmentPdfNotes(
      '[a.pdf](/api/uploads/files/a.pdf)<!-- {"embed":"true","__proto__":{"a":1},"constructor":2,"prototype":3} -->',
      [],
    );
    expect(attOut).not.toContain('__proto__');
    expect(attOut).not.toContain('constructor');
    expect(attOut).not.toContain('prototype');
    expect(attOut).toContain('"embed":"true"');
  });

  test('R79: parseInlineLiveTokens strips <...> angle brackets and optional Markdown link title', () => {
    const tokens = parseInlineLiveTokens('[hi](<https://example.com/a> "title")');
    expect(tokens.some((t) => JSON.stringify(t).includes('https://example.com/a'))).toBe(true);
    expect(isSafeLiveUrl('https://example.com/a')).toBe(true);
  });

  test('R80: rejects trailing URL junk, bounds angle scan, and strips <...> / title on imageRef', () => {
    for (const bad of [
      '[a](<https://x.com/a>b)',
      '[a](<https://x.com/a> "unclosed)',
      '[a](https://x.com/a(1) garbage)',
    ]) {
      expect(parseInlineLiveTokens(bad).some((t) => t.type === 'link')).toBe(false);
    }
    const imgToks = parseInlineLiveTokens('![alt](<https://x.com/a.png> "t")');
    expect(imgToks.some((t) => t.type === 'imageRef' && t.src === 'https://x.com/a.png')).toBe(true);
  });

  test('R81: findClosingParen skips ) inside <...> destinations and quoted titles', () => {
    for (const [md, type, url] of [
      ['![a](<https://example.com/a)b.mp4>)', 'imageRef', 'https://example.com/a)b.mp4'],
      ['[a](<https://example.com/a)b>)', 'link', 'https://example.com/a)b'],
      ['[a](https://example.com "t)itle")', 'link', 'https://example.com'],
      ['![a](https://example.com/a.mp4 "t)itle")', 'imageRef', 'https://example.com/a.mp4'],
    ] as const) {
      const toks = parseInlineLiveTokens(md);
      expect(toks.some((t) => t.type === type && JSON.stringify(t).includes(url))).toBe(true);
    }
  });

  test('R87: parseMarkdownTags handles lone CR inside link text before hashtag', async () => {
    const { parseMarkdownTags } = await import('../src/hashtags.ts');
    expect(parseMarkdownTags('[a\r#tag](b)').tags).toEqual(['tag']);
  });
});
