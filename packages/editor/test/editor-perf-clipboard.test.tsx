import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import * as mdPkg from '@qipao/markdown';
import { MarkdownEditor } from '../src/MarkdownEditor.tsx';
import { EditorBlockRow, type EditorRowCallbacks } from '../src/editor/components/EditorBlockRow.tsx';
import * as widgetRowMod from '../src/editor/components/EditorWidgetRow.tsx';
import * as shortcutsMod from '../src/editor/hooks/useGlobalEditorShortcuts.ts';
import {
  balanceInlineMarkdownSlice,
  extractBlockCutSlice,
  extractBlockMarkdownSlice,
  extractRangeMarkdown,
  QIPAO_MARKDOWN_MIME,
} from '../src/editor/model/clipboard-markdown.ts';
import { computeImageMediaMetaSig } from '../src/editor/model/render-meta.ts';
import { assignStableBlockIds, createBlockIdTable } from '../src/editor/model/doc-blocks.ts';
import { DEFAULT_EDITOR_LABELS } from '../src/types.ts';
import type { ImageMediaMeta } from '../src/image-prefetch.ts';

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  cleanup();
});

function buildLongMarkdown(blockCount = 210): string {
  const parts: string[] = [];
  for (let i = 0; i < blockCount; i += 1) {
    if (i === 0) parts.push('第0段可编辑正文初始内容');
    else if (i % 15 === 0) parts.push(`## 章节标题 ${i}`);
    else if (i % 15 === 3) parts.push(`\`\`\`ts\nconst v${i} = ${i};\n\`\`\``);
    else if (i % 15 === 6) parts.push(`- 列表项 ${i}\n- [x] 已完成 ${i}`);
    else if (i % 15 === 9) parts.push(`![图片${i}](/api/uploads/files/p${i}.png)<!-- {"width":400} -->`);
    else if (i % 15 === 12) parts.push(`> 引用块 ${i} 含 ==🟢高亮词${i}== 与 **粗体${i}**`);
    else parts.push(`普通段落第 ${i} 段，包含 *斜体*、~下划线~、~~删除线~~ 与 \`code${i}\`。`);
  }
  return parts.join('\n\n');
}

describe('@qipao/editor performance & re-render isolation guards', () => {
  test('200+ block document: typing in block 0 causes 0 sibling EditorBlockRow renders and 0 redundant parsing; hover/select/scroll cause 0 MarkdownEditor renders', async () => {
    const uniqueTag = `perf-${Date.now()}`;
    let latest = buildLongMarkdown(210).replaceAll('第0段可编辑正文初始内容', `${uniqueTag}-initial`);
    const onChange = (next: string) => {
      latest = next;
    };

    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={onChange} selectionToolbarEnabled />,
    );
    const sync = () =>
      rerender(<MarkdownEditor value={latest} onChange={onChange} selectionToolbarEnabled />);

    // Snapshot DOM identities of ALL inactive sibling blocks (paragraphs, headings, code, lists, images, quotes).
    const siblingNodes = new Map<number, Element>();
    for (let i = 1; i < 210; i += 1) {
      const el = container.querySelector(`[data-block-index="${i}"]`);
      expect(el).not.toBeNull();
      siblingNodes.set(i, el!);
    }

    // Enter block 0
    fireEvent.click(container.querySelector('[data-block-index="0"]')!);
    sync();

    const parseDocSpy = spyOn(mdPkg, 'parseMarkdownDocument');
    const parseInlineSpy = spyOn(mdPkg, 'parseInlineLiveTokens');
    const parseImgSpy = spyOn(mdPkg, 'parseBearImageLine');
    const parseAttSpy = spyOn(mdPkg, 'parseBearAttachmentLine');
    const rowRenderSpy = spyOn(widgetRowMod, 'tryRenderWidgetRow');

    try {
      // Type 5 characters in block 0 (shifts blockOffset for all 209 trailing blocks!)
      for (let step = 1; step <= 5; step += 1) {
        const inp = container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]')!;
        const nextText = `${uniqueTag}-initial${'X'.repeat(step)}`;
        inp.textContent = nextText;
        fireEvent.input(inp);
        sync();
      }

      // Zero inactive sibling EditorBlockRow renders across all 209 untouched blocks!
      expect(rowRenderSpy.mock.calls.length).toBe(0);
      // Full-doc parser must run at most once per edit (5 edits -> <= 5 full-doc parses).
      const fullDocCalls = parseDocSpy.mock.calls.filter(([arg]) => (arg ?? '').length > 500);
      expect(fullDocCalls.length).toBeLessThanOrEqual(5);
      // Cached image/attachment parsers must never re-run for untouched blocks on subsequent edits.
      expect(parseImgSpy.mock.calls.length).toBe(0);
      expect(parseAttSpy.mock.calls.length).toBe(0);
      // Inline tokenizer must ONLY run for the modified block 0 text (never for untouched siblings 1..209).
      const siblingInlineCalls = parseInlineSpy.mock.calls.filter(
        ([arg]) => typeof arg === 'string' && !arg.includes(uniqueTag),
      );
      expect(siblingInlineCalls.length).toBe(0);
    } finally {
      parseDocSpy.mockRestore();
      parseInlineSpy.mockRestore();
      parseImgSpy.mockRestore();
      parseAttSpy.mockRestore();
      rowRenderSpy.mockRestore();
    }

    // Verify DOM identity of every single trailing block (including images!) survived untouched.
    for (const [idx, origEl] of siblingNodes.entries()) {
      expect(container.querySelector(`[data-block-index="${idx}"]`)).toBe(origEl);
    }

    // Now verify hovering <mark>, selecting text, and scrolling cause ZERO MarkdownEditor main-function calls.
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    sync();

    const parentRenderSpy = spyOn(shortcutsMod, 'useGlobalEditorShortcuts');
    const origRaf = window.requestAnimationFrame;
    const queued: Array<() => void> = [];
    window.requestAnimationFrame = (cb) => {
      queued.push(() => cb(0));
      return queued.length;
    };
    try {
      // 1. Hovering <mark>
      const mark = container.querySelector('mark[data-mark-rs]')!;
      fireEvent.mouseOver(mark, { bubbles: true });
      expect(document.querySelector('[data-md-mark-palette]')).not.toBeNull();
      expect(parentRenderSpy.mock.calls.length).toBe(0);

      // 2. Selecting text + rAF flush for SelectionFloatingToolbar
      const txt = container.querySelector('[data-block-index="1"] [data-rs]')!.firstChild!;
      const r = document.createRange();
      r.setStart(txt, 0);
      r.setEnd(txt, 4);
      r.getClientRects = () =>
        [{ top: 100, bottom: 120, left: 50, right: 120, width: 70, height: 20 } as DOMRect] as unknown as DOMRectList;
      r.getBoundingClientRect = () =>
        ({ top: 100, bottom: 120, left: 50, right: 120, width: 70, height: 20 } as DOMRect);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      await act(async () => {
        queued.splice(0).forEach((fn) => fn());
      });
      expect(document.querySelector('[data-md-selection-toolbar]')).not.toBeNull();
      expect(parentRenderSpy.mock.calls.length).toBe(0);

      // 3. Scrolling with active selection causes 0 MarkdownEditor main-function calls
      await act(async () => {
        window.dispatchEvent(new Event('scroll'));
        queued.splice(0).forEach((fn) => fn());
      });
      expect(parentRenderSpy.mock.calls.length).toBe(0);
    } finally {
      window.requestAnimationFrame = origRaf;
      parentRenderSpy.mockRestore();
    }
  });

  test('EditorBlockRow comparator ignores equal new mediaMeta refs and refreshes on mutated mediaMeta fields', () => {
    const baseMeta = (): ImageMediaMeta => ({
      hasAlpha: false,
      isAnimated: false,
      status: 'pending',
      originalBytes: 1024,
      losslessBytes: 900,
      widths: [400, 800],
      formatsByTier: { '400': ['webp', 'jpeg'] },
    });
    const noop = () => {};
    const callbacks: EditorRowCallbacks = {
      commitBlock: noop,
      deleteBlock: noop,
      enterBlock: noop,
      focusGapAfter: noop,
      openLineAbove: noop,
      openLineBelow: noop,
      toggleFold: noop,
      toggleHeadingMenu: noop,
      onWikiLinkClick: noop,
      onTagClick: noop,
      onFootnoteJump: noop,
      onImageOpenOrTag: noop,
      onOpenGallery: noop,
      onInlineImageClick: noop,
      onWhiteboardModeChange: noop,
    };
    const imgBlock = { kind: 'image' as const, raw: '![图](/api/uploads/files/a.png)', before: '' };
    const rowRenderSpy = spyOn(widgetRowMod, 'tryRenderWidgetRow');
    try {
      const makeRow = (meta: ImageMediaMeta) => (
        <EditorBlockRow
          block={imgBlock}
          index={0}
          readOnly={false}
          revealHighlightSyntax={false}
          isSoftNext={false}
          canFold={false}
          isFolded={false}
          isFlash={false}
          headingMenuOpen={false}
          wbKey=""
          smartLazyImages={false}
          imageDimsSig=""
          allImageWidths={[]}
          allImageWidthsKey=""
          annotationSig=""
          standaloneImageMeta={{
            tagCount: 0,
            mediaMeta: meta,
            mediaMetaSig: computeImageMediaMetaSig(meta),
            galleryIndex: 0,
            occ: 0,
          }}
          hasWikiLinkClick={false}
          hasOpenGallery={false}
          hasRequestTag={false}
          hasAnnotationClick={false}
          hasUploadImage={false}
          labels={DEFAULT_EDITOR_LABELS}
          callbacks={callbacks}
        />
      );

      const m1 = baseMeta();
      const { rerender } = render(makeRow(m1));
      expect(rowRenderSpy.mock.calls.length).toBe(1);

      // Brand-new object with identical fields -> MUST NOT re-render
      rerender(makeRow(baseMeta()));
      expect(rowRenderSpy.mock.calls.length).toBe(1);

      // Same object ref mutated in-place (status pending -> ready) -> signature changed -> MUST re-render
      m1.status = 'ready';
      m1.widths.push(1600);
      rerender(makeRow(m1));
      expect(rowRenderSpy.mock.calls.length).toBe(2);
    } finally {
      rowRenderSpy.mockRestore();
    }
  });

  test('assignStableBlockIds scales linearly on 200+ reordered/inserted blocks without duplicating IDs', () => {
    const blocks = Array.from({ length: 300 }, (_, i) => ({
      kind: 'paragraph',
      raw: `block-${i}`,
    }));
    const table = createBlockIdTable();
    const ids1 = assignStableBlockIds(table, blocks);
    expect(new Set(ids1).size).toBe(300);

    // Reverse and insert a block at index 0
    const nextBlocks = [{ kind: 'paragraph', raw: 'new-top' }, ...[...blocks].reverse()];
    const t0 = performance.now();
    const ids2 = assignStableBlockIds(table, nextBlocks);
    const dt = performance.now() - t0;
    expect(dt).toBeLessThan(20);
    expect(new Set(ids2).size).toBe(301);
    expect(ids2[1]).toBe(ids1[299]);
    expect(ids2[300]).toBe(ids1[0]);
  });
});

describe('@qipao/editor lossless cross-note Markdown copy/paste & click-no-phantom-row guards', () => {
  test('pure Markdown slicer balances Bear 2 inline syntax, prefixes, fences, and blank lines', () => {
    expect(balanceInlineMarkdownSlice('前 **粗体** 后', 4, 6)).toBe('**粗体**');
    expect(balanceInlineMarkdownSlice('前 **粗体** 后', 4, 5)).toBe('**粗**');
    expect(balanceInlineMarkdownSlice('==🟢绿色高亮==', 4, 8)).toBe('==🟢绿色高亮==');
    expect(balanceInlineMarkdownSlice('访问 [气泡](https://qipao.world) 吧', 4, 6)).toBe('[气泡](https://qipao.world)');
    expect(balanceInlineMarkdownSlice('查看 [[笔记A|别名]]', 9, 11)).toBe('[[笔记A|别名]]');
    expect(balanceInlineMarkdownSlice('标签 #旅行/西藏', 3, 5)).toBe('#旅行/西藏');
    expect(extractBlockMarkdownSlice({ kind: 'heading', raw: '# **加粗标题**' }, 4, 8, 'single')).toBe('# **加粗标题**');
    expect(extractBlockMarkdownSlice({ kind: 'heading', raw: '# 这是标题内容' }, 4, 6, 'single')).toBe('标题');
    expect(
      extractBlockMarkdownSlice({ kind: 'code', raw: '```ts\nconst x = 1;\n```' }, 6, 18, 'single'),
    ).toBe('```ts\nconst x = 1;\n```');
    expect(
      extractBlockMarkdownSlice({ kind: 'code', raw: '```ts\nconst x = 1;\n```' }, 6, 13, 'single'),
    ).toBe('const x');

    const full = '# 标题\n\n第一段 **粗体** 与 ==🔴重要==\n\n- [x] 任务';
    const doc = mdPkg.parseMarkdownDocument(full);
    expect(
      extractRangeMarkdown(doc, { kind: 'block', index: 0, offset: 2 }, { kind: 'block', index: 2, offset: 8 }),
    ).toBe('# 标题\n\n第一段 **粗体** 与 ==🔴重要==\n\n- [x] 任务');
  });

  test('cross-note copy from Note A (single partial, cross-block, Select-All, readOnly) and paste into Note B preserves formatting identically with zero innerHTML', () => {
    const noteA = [
      '# 行程标题',
      '正文包含 **加粗**、*斜体*、~下划线~、~~删除线~~、==🟢绿高亮==、[官网](https://qipao.world) 和 [[目标笔记]]',
      '- [x] 订机票',
      '```ts\nconst ok = true;\n```',
      '![封面](/api/uploads/files/cover.png)<!-- {"width":420} -->',
    ].join('\n\n');

    const renderedA = render(<MarkdownEditor value={noteA} readOnly onChange={() => {}} />);
    const rootA = renderedA.container.querySelector<HTMLElement>('.qe-editor')!;

    // 1. Copy entire rendered readOnly note via selectNodeContents (Cmd+A)
    const rangeAll = document.createRange();
    rangeAll.selectNodeContents(rootA);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(rangeAll);

    const store = new Map<string, string>();
    const copyEv = new window.Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(copyEv, 'clipboardData', {
      value: {
        setData: (type: string, val: string) => store.set(type, val),
        getData: (type: string) => store.get(type) ?? '',
      },
    });
    rootA.dispatchEvent(copyEv);
    expect(store.get(QIPAO_MARKDOWN_MIME)).toBe(noteA);
    expect(store.get('text/plain')).toBe(noteA);

    // 2. Partial copy inside `<strong>加粗</strong>` preserves `**加粗**`
    const strongText = rootA.querySelector('strong [data-rs]')!.firstChild!;
    const rBold = document.createRange();
    rBold.setStart(strongText, 0);
    rBold.setEnd(strongText, strongText.textContent!.length);
    sel.removeAllRanges();
    sel.addRange(rBold);
    store.clear();
    const copyBold = new window.Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(copyBold, 'clipboardData', {
      value: {
        setData: (type: string, val: string) => store.set(type, val),
        getData: (type: string) => store.get(type) ?? '',
      },
    });
    rootA.dispatchEvent(copyBold);
    expect(store.get(QIPAO_MARKDOWN_MIME)).toBe('**加粗**');
    expect(store.get('text/plain')).toBe('**加粗**');

    // 3. Re-copy full note and paste into Note B (empty live editor)
    sel.removeAllRanges();
    sel.addRange(rangeAll);
    store.clear();
    const copyAll2 = new window.Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(copyAll2, 'clipboardData', {
      value: {
        setData: (type: string, val: string) => store.set(type, val),
        getData: (type: string) => store.get(type) ?? '',
      },
    });
    rootA.dispatchEvent(copyAll2);

    let noteB = '';
    const renderedB = render(
      <MarkdownEditor value={noteB} onChange={(v) => { noteB = v; }} />,
    );
    fireEvent.click(renderedB.container.querySelector('.qe-block-row')!);
    const inpB = renderedB.container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.paste(inpB, {
      clipboardData: {
        getData: (type: string) => store.get(type) ?? '',
        items: [],
        files: [],
      },
    });
    renderedB.rerender(<MarkdownEditor value={noteB} onChange={(v) => { noteB = v; }} />);
    expect(noteB).toBe(noteA);
    expect(renderedB.container.querySelector('strong')).not.toBeNull();
    expect(renderedB.container.querySelector('mark[data-highlight-color="green"]')).not.toBeNull();
    expect(renderedB.container.querySelector('.qe-code-wrap')).not.toBeNull();
    expect(renderedB.container.querySelector('[data-md-image]')).not.toBeNull();

    // 4. Security: pasting unsafe URL / raw HTML never executes javascript: links or injects raw elements
    let noteC = '';
    const renderedC = render(<MarkdownEditor value={noteC} onChange={(v) => { noteC = v; }} />);
    fireEvent.click(renderedC.container.querySelector('.qe-block-row')!);
    const inpC = renderedC.container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.paste(inpC, {
      clipboardData: {
        getData: (type: string) =>
          type === QIPAO_MARKDOWN_MIME ? '[点我](javascript:alert(1)) <img src=x onerror=alert(1)>' : '',
        items: [],
        files: [],
      },
    });
    renderedC.rerender(<MarkdownEditor value={noteC} onChange={(v) => { noteC = v; }} />);
    fireEvent.keyDown(renderedC.container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    expect(renderedC.container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(renderedC.container.querySelector('img[onerror]')).toBeNull();
  });

  test('cross-note copy/paste preserves inline text color and new highlight background colors losslessly', () => {
    const noteA = '正文包含 [棕字]{color=brown}、[粉字]{color=pink}、=={gray}灰底== 和 =={orange}橙底==';
    const renderedA = render(<MarkdownEditor value={noteA} onChange={() => {}} />);
    const rootA = renderedA.container.querySelector<HTMLElement>('.qe-editor')!;
    const sel = window.getSelection()!;
    const rangeAll = document.createRange();
    rangeAll.selectNodeContents(rootA);
    sel.removeAllRanges();
    sel.addRange(rangeAll);

    const store = new Map<string, string>();
    const copyEv = new window.Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(copyEv, 'clipboardData', {
      value: {
        setData: (type: string, val: string) => store.set(type, val),
        getData: (type: string) => store.get(type) ?? '',
      },
    });
    rootA.dispatchEvent(copyEv);
    expect(store.get(QIPAO_MARKDOWN_MIME)).toBe(noteA);

    let noteB = '';
    const renderedB = render(<MarkdownEditor value={noteB} onChange={(v) => { noteB = v; }} />);
    fireEvent.click(renderedB.container.querySelector('.qe-block-row')!);
    const inpB = renderedB.container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.paste(inpB, {
      clipboardData: {
        getData: (type: string) => store.get(type) ?? '',
        items: [],
        files: [],
      },
    });
    renderedB.rerender(<MarkdownEditor value={noteB} onChange={(v) => { noteB = v; }} />);
    expect(noteB).toBe(noteA);
    expect(renderedB.container.querySelector('[data-text-color="brown"]')?.textContent).toBe('棕字');
    expect(renderedB.container.querySelector('[data-text-color="pink"]')?.textContent).toBe('粉字');
    expect(renderedB.container.querySelector('mark[data-highlight-color="gray"]')?.textContent).toBe('灰底');
    expect(renderedB.container.querySelector('mark[data-highlight-color="orange"]')?.textContent).toBe('橙底');
    sel.removeAllRanges();
  });

  test('clicking margin gaps or bottom blank canvas in a note without extra blank lines NEVER creates new rows (only Enter creates new lines)', () => {
    let latest = '# 血压\n\n#你好\n\n## 2026/12/30\n\n...\n\n## 2026/12/28\n\n高压 139, 低压 96';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    const mkRect = (top: number, bottom: number): DOMRect =>
      ({ top, bottom, left: 80, right: 680, width: 600, height: bottom - top, x: 80, y: top, toJSON: () => ({}) }) as DOMRect;
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-block-index]'));
    expect(rows.length).toBe(6);
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => mkRect(40 + i * 50, 70 + i * 50);
    });

    const ed = container.querySelector<HTMLElement>('.qe-editor')!;
    // Click margin gap between #你好 (70..90) and H2 2026/12/30 (90..120)
    fireEvent.click(ed, { clientX: 200, clientY: 128 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    expect(latest).toBe('# 血压\n\n#你好\n\n## 2026/12/30\n\n...\n\n## 2026/12/28\n\n高压 139, 低压 96');

    // Click bottom hit zone below `高压 139, 低压 96`
    fireEvent.click(container.querySelector('[data-md-bottom-hit-zone]')!, { clientX: 200, clientY: 600 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    expect(container.querySelector('[data-active-block-index="5"] [data-md-block-active-input]')).not.toBeNull();

    // Only Enter (double-Enter on a paragraph) creates a new paragraph block below block 5
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-active-block-index="5"] [data-md-block-active-input]')!, { key: 'Enter' });
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-active-block-index="5"] [data-md-block-active-input]')!, { key: 'Enter' });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).not.toBeNull();
  });

  test('review regressions: balanced cross-block fences, clean widget/prefix edges, zombie-free ActiveLiveBlock cut, embedded widget copy guard, and pendingSoftNl bottom-click caret', () => {
    // 1. Cross-block partial code/math fences remain balanced
    const codeCrossStart = mdPkg.parseMarkdownDocument('```ts\nconst a = 1;\nconst b = 2;\n```\n\n下一段文字');
    expect(
      extractRangeMarkdown(codeCrossStart, { kind: 'block', index: 0, offset: 12 }, { kind: 'block', index: 1, offset: 3 }),
    ).toBe('```ts\na = 1;\nconst b = 2;\n```\n\n下一段');

    const codeCrossEnd = mdPkg.parseMarkdownDocument('上一段文字\n\n```ts\nconst a = 1;\nconst b = 2;\n```');
    expect(
      extractRangeMarkdown(codeCrossEnd, { kind: 'block', index: 0, offset: 2 }, { kind: 'block', index: 1, offset: 12 }),
    ).toBe('段文字\n\n```ts\nconst \n```');

    const closedMath = mdPkg.parseMarkdownDocument('$$\nE = mc^2\n$$\n\n后文');
    expect(
      extractRangeMarkdown(closedMath, { kind: 'block', index: 0, offset: 7 }, { kind: 'block', index: 1, offset: 2 }),
    ).toBe('$$\nmc^2\n$$\n\n后文');

    const unclosedMath = mdPkg.parseMarkdownDocument('$$\nE = mc^2');
    expect(
      extractBlockMarkdownSlice(unclosedMath.blocks[0]!, 7, unclosedMath.blocks[0]!.raw.length, 'cross-start'),
    ).toBe('$$\nmc^2\n$$');

    // 2. Stopping at offset 0 of a trailing widget never leaks widget raw or dangling separator
    for (const widgetMd of [
      '上一段\n\n![img](/a.png)',
      '上一段\n\n| a | b |\n| - | - |\n| 1 | 2 |',
      '上一段\n\n---',
      '上一段\n\n![a](/1.png) ![b](/2.png)',
      '上一段\n\n[report.pdf](/api/uploads/files/abc.pdf)<!-- {"embed":"true"} -->',
    ]) {
      const d = mdPkg.parseMarkdownDocument(widgetMd);
      expect(
        extractRangeMarkdown(d, { kind: 'block', index: 0, offset: 0 }, { kind: 'block', index: 1, offset: 0 }),
      ).toBe('上一段');
    }

    // 3. Grazing the prefix of a trailing list item emits no dangling empty `- [x] ` line
    expect(
      extractBlockMarkdownSlice({ kind: 'list', raw: '- item 1\n  - sub 1\n- [x] task 2' }, 4, 24, 'single'),
    ).toBe('em 1\n  - sub 1');

    // 4. ActiveLiveBlock onCut removes full inline wrappers cleanly (no zombie **** / ==🟢== / []() / # ****)
    const cutBold = extractBlockCutSlice({ kind: 'paragraph', raw: '前 **加粗** 后' }, 4, 6);
    expect(cutBold).toEqual({ markdown: '**加粗**', deleteStart: 2, deleteEnd: 8 });
    const cutPartialBold = extractBlockCutSlice({ kind: 'paragraph', raw: '前 **加粗** 后' }, 5, 6);
    expect(cutPartialBold).toEqual({ markdown: '**粗**', deleteStart: 5, deleteEnd: 6 });
    const cutNested = extractBlockCutSlice({ kind: 'paragraph', raw: '前 **~==🔴文本==~** 后' }, 9, 11);
    expect(cutNested).toEqual({ markdown: '**~==🔴文本==~**', deleteStart: 2, deleteEnd: 16 });

    for (const [mdIn, word, expectedClip, expectedRest] of [
      ['前 [官网](https://qipao.world) 后', '官网', '[官网](https://qipao.world)', '前  后'],
      ['前 **加粗** 后', '加粗', '**加粗**', '前  后'],
      ['前 ==🟢高亮== 后', '高亮', '==🟢高亮==', '前  后'],
      ['# **加粗标题**', '加粗标题', '# **加粗标题**', ''],
    ] as const) {
      let cur: string = mdIn;
      const r = render(<MarkdownEditor value={cur} onChange={(v) => { cur = v; }} />);
      fireEvent.click(r.container.querySelector('[data-block-index="0"]')!);
      r.rerender(<MarkdownEditor value={cur} onChange={(v) => { cur = v; }} />);
      const inp = r.container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
      const span = Array.from(inp.querySelectorAll('span[data-rs]')).find((e) => e.textContent?.includes(word))!;
      const idx = span.textContent!.indexOf(word);
      const rng = document.createRange();
      rng.setStart(span.firstChild!, idx);
      rng.setEnd(span.firstChild!, idx + word.length);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(rng);
      const st = new Map<string, string>();
      const cutEv = new window.Event('cut', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(cutEv, 'clipboardData', {
        value: { setData: (k: string, v: string) => st.set(k, v), getData: (k: string) => st.get(k) ?? '' },
      });
      inp.dispatchEvent(cutEv);
      expect(st.get(QIPAO_MARKDOWN_MIME)).toBe(expectedClip);
      expect(cur).toBe(expectedRest);
      sel.removeAllRanges();
      r.unmount();
    }

    // 5. Embedded PdfReader copy MUST NOT be hijacked into attachment Markdown
    const attMd = '[report.pdf](/api/uploads/files/abc.pdf)<!-- {"embed":"true", "preview":"true"} -->';
    const attRender = render(<MarkdownEditor value={attMd} readOnly onChange={() => {}} />);
    const pdfEl = attRender.container.querySelector('[data-pdf-reader]')!;
    const pdfSpan = document.createElement('span');
    pdfSpan.textContent = 'PDF inner sentence';
    pdfEl.appendChild(pdfSpan);
    const pr = document.createRange();
    pr.setStart(pdfSpan.firstChild!, 0);
    pr.setEnd(pdfSpan.firstChild!, 9);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(pr);
    const stPdf = new Map<string, string>();
    const cePdf = new window.Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(cePdf, 'clipboardData', {
      value: { setData: (k: string, v: string) => stPdf.set(k, v), getData: (k: string) => stPdf.get(k) ?? '' },
    });
    document.dispatchEvent(cePdf);
    expect(cePdf.defaultPrevented).toBe(false);
    expect(stPdf.size).toBe(0);
    sel.removeAllRanges();
    attRender.unmount();

    // 6. Single Enter on last paragraph (pendingSoftNl) + bottom hit zone click preserves caret on new empty line
    let tailDoc = 'hello';
    const rTail = render(<MarkdownEditor value={tailDoc} onChange={(v) => { tailDoc = v; }} />);
    const syncTail = () => rTail.rerender(<MarkdownEditor value={tailDoc} onChange={(v) => { tailDoc = v; }} />);
    fireEvent.click(rTail.container.querySelector('[data-block-index="0"]')!);
    syncTail();
    fireEvent.keyDown(rTail.container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Enter' });
    syncTail();
    expect(tailDoc).toBe('hello\n');
    expect(window.getSelection()?.anchorNode?.textContent).toBe('\u200B');
    fireEvent.click(rTail.container.querySelector('[data-md-bottom-hit-zone]')!);
    syncTail();
    expect(window.getSelection()?.anchorNode?.textContent).toBe('\u200B');
  });
});
