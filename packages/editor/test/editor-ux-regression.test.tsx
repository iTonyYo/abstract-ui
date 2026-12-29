import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MarkdownEditor, preloadAllTier1Elements, type MarkdownChangeMeta, type MarkdownEditorHandle } from '../src/index.ts';

beforeAll(async () => {
  await preloadAllTier1Elements();
});
import { findDomPosition } from '../src/editor/dom/selection-controller.ts';
import { ensureCaretVisibleInViewport } from '../src/editor/dom/caret-viewport.ts';
import { resolveBlockEnterAction } from '../src/editor/model/block-behaviors.ts';
import { resolveBlockFormatShortcut } from '../src/editor/model/format-commands.ts';
import { resolveGapOrBlockAtClientPoint } from '../src/editor/dom/gap-cursor.ts';

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

function placeCaretAtText(el: HTMLElement, where: 'start' | 'end' | number): void {
  const nodes: Text[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) {
      nodes.push(n as Text);
      return;
    }
    if (n.nodeType === Node.ELEMENT_NODE && (n as HTMLElement).hasAttribute('data-md-decor')) return;
    for (let i = 0; i < n.childNodes.length; i += 1) walk(n.childNodes[i]!);
  };
  walk(el);
  const sel = window.getSelection()!;
  const r = document.createRange();
  if (nodes.length === 0) {
    r.setStart(el, 0);
  } else if (where === 'start') {
    r.setStart(nodes[0]!, 0);
  } else if (where === 'end') {
    const last = nodes[nodes.length - 1]!;
    r.setStart(last, (last.textContent ?? '').length);
  } else {
    let rem = where;
    let placed = false;
    for (const tn of nodes) {
      const len = tn.textContent?.length ?? 0;
      if (rem <= len) {
        r.setStart(tn, rem);
        placed = true;
        break;
      }
      rem -= len;
    }
    if (!placed) {
      const last = nodes[nodes.length - 1]!;
      r.setStart(last, last.textContent?.length ?? 0);
    }
  }
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
}

describe('@qipao/editor Wave 1–4 UX regression matrix (15 defects + user video feedbacks)', () => {
  test('1. typing ``` and ```ts mid-document holds draft visibly without swallowing text below and auto-closes on Enter', () => {
    let latest = '# 标题\n\n下方正文保持安全';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    // Open gap between heading and body paragraph
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    const hEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(hEl, 'end');
    fireEvent.keyDown(hEl, { key: 'Enter' });
    sync();

    const vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    vInput.textContent = '```';
    fireEvent.input(vInput);
    sync();
    // MUST NOT have emitted unclosed ``` that swallows 下方正文保持安全!
    expect(latest).toContain('下方正文保持安全');
    expect(latest).not.toContain('```\n\n下方正文保持安全');

    const draftInput = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(draftInput.getAttribute('data-fence-draft')).toBe('true');
    draftInput.textContent = '```ts';
    fireEvent.input(draftInput);
    sync();
    expect(draftInput.textContent).toBe('```ts');

    fireEvent.keyDown(draftInput, { key: 'Enter' });
    sync();
    expect(latest).toContain('```ts\n\n```');
    expect(latest).toContain('下方正文保持安全');
    expect(container.querySelector('[data-md-code-lang-btn]')?.textContent).toContain('ts');
  });

  test('2. pasting ``` inside fenced code block escalates outer fence and never splits outer block', () => {
    let latest = '```md\nhello\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    const codeInput = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    placeCaretAtText(codeInput, 'end');
    fireEvent.mouseUp(codeInput);
    fireEvent.paste(codeInput, {
      clipboardData: {
        getData: (t: string) => (t === 'text/plain' ? '\n```js\nconst a = 1;\n```' : ''),
        items: [],
        files: [],
      },
    });
    sync();
    expect(latest.startsWith('````md\n')).toBe(true);
    expect(latest.endsWith('\n````')).toBe(true);
    expect(container.querySelectorAll('.qe-code-wrap').length).toBe(1);
  });

  test('3. code block preserves 2nd Enter blank line, inherits indentation, and handles multi-line Tab/Shift+Tab without losing focus', () => {
    let latest = '```ts\nfunction f() {\n  const x = 1;\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    let codeEl = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    placeCaretAtText(codeEl, 'end');
    fireEvent.mouseUp(codeEl);

    // Enter inherits 2-space indent of `  const x = 1;`
    fireEvent.keyDown(codeEl, { key: 'Enter' });
    sync();
    expect(latest).toBe('```ts\nfunction f() {\n  const x = 1;\n  \n```');

    // Select both code lines and press Tab then Shift+Tab
    codeEl = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    fireEvent.keyDown(codeEl, { key: 'a', metaKey: true });
    fireEvent.keyDown(codeEl, { key: 'Tab' });
    sync();
    expect(latest).toContain('  function f() {\n    const x = 1;');
    expect(document.activeElement).toBe(container.querySelector<HTMLElement>('[data-md-block-active-input]'));

    codeEl = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    fireEvent.keyDown(codeEl, { key: 'Tab', shiftKey: true });
    sync();
    expect(latest).toContain('function f() {\n  const x = 1;');
    expect(document.activeElement).toBe(container.querySelector<HTMLElement>('[data-md-block-active-input]'));
  });

  test('4. GapCursor opens above block 0 code block via Shift+Cmd+Enter, ArrowUp, or top-gap click with zero pollution if untouched', () => {
    let latest = '```ts\nconst a = 1;\n```';
    const editorRef = { current: null as MarkdownEditorHandle | null };
    const { container, rerender } = render(
      <MarkdownEditor editorRef={editorRef} value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor editorRef={editorRef} value={latest} onChange={(v) => { latest = v; }} />);

    // Enter code block, press ArrowUp on line 1 -> enters unpersisted GapCursor above block 0
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    const codeEl = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    placeCaretAtText(codeEl, 'start');
    fireEvent.keyDown(codeEl, { key: 'ArrowUp' });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).not.toBeNull();
    // Leaving without typing leaves 0 blank-line pollution!
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!, {
      key: 'Escape',
    });
    sync();
    expect(latest).toBe('```ts\nconst a = 1;\n```');

    // Shift+Cmd+Enter above block 0 and typing inserts a heading cleanly above code block
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    fireEvent.keyDown(container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!, {
      key: 'Enter',
      metaKey: true,
      shiftKey: true,
    });
    sync();
    const topInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    topInput.textContent = '# 顶部标题';
    fireEvent.input(topInput);
    sync();
    expect(latest).toBe('# 顶部标题\n\n```ts\nconst a = 1;\n```');

    // Clicking above block 0 without a leading blank line MUST NOT spawn a virtual empty row (snaps to block 0 instead)
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    sync();
    const row = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
    row.getBoundingClientRect = () =>
      ({ top: 100, left: 40, right: 600, bottom: 140, width: 560, height: 40, x: 40, y: 100, toJSON: () => ({}) }) as DOMRect;
    editorRef.current?.focusAtPoint?.(120, 60);
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    expect(container.querySelector('[data-active-block-index="0"] [data-md-block-active-input]')).not.toBeNull();
    expect(latest).toBe('# 顶部标题\n\n```ts\nconst a = 1;\n```');
  });

  test('5. clicking bottom blank canvas preserves caret inside existing last empty line, otherwise focuses last existing block end without spawning a row', () => {
    let latest = '```text\n阿大使萨方\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    // Without a trailing blank line, clicking bottom canvas focuses end of the existing code block (no new row created)
    const hitZone = container.querySelector<HTMLElement>('[data-md-bottom-hit-zone]')!;
    fireEvent.click(hitZone, { clientX: 120, clientY: 400 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    const codeInp = container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]')!;
    expect(codeInp).not.toBeNull();

    // Once Enter / ArrowDown opens the trailing empty line, clicking again in the dark bottom blank space
    // MUST keep focus AND keep a live Selection range inside that last empty line!
    fireEvent.keyDown(codeInp, { key: 'ArrowDown' });
    sync();
    const lastLineInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    expect(lastLineInput).not.toBeNull();

    fireEvent.mouseDown(hitZone, { button: 0, detail: 1, clientX: 200, clientY: 500 });
    fireEvent.pointerDown(hitZone, { button: 0, clientX: 200, clientY: 500 });
    fireEvent.pointerUp(hitZone, { button: 0, clientX: 200, clientY: 500 });
    fireEvent.click(hitZone, { clientX: 200, clientY: 500 });
    sync();

    const sel = window.getSelection();
    expect(document.activeElement).toBe(lastLineInput);
    expect(sel?.rangeCount).toBeGreaterThan(0);
    expect(lastLineInput.contains(sel!.getRangeAt(0).startContainer)).toBe(true);
  });

  test('6. Shift+ArrowUp/Down inside code block never jumps out, rapid Enter uses live DOM caret, and findDomPosition skips newline node end', () => {
    let latest = '```ts\nline1\nline2\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    const codeEl = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    placeCaretAtText(codeEl, 'start');
    // Shift+ArrowUp/Down must NOT jump out of the code block!
    fireEvent.keyDown(codeEl, { key: 'ArrowUp', shiftKey: true });
    sync();
    expect(container.querySelector('.qe-code-wrap.is-active')).not.toBeNull();
    fireEvent.keyDown(codeEl, { key: 'ArrowDown', shiftKey: true });
    sync();
    expect(container.querySelector('.qe-code-wrap.is-active')).not.toBeNull();

    // findDomPosition at start of line 2 (rawOffset === 12, matching `\n` leaf data-re === 12)
    // MUST land on `line2` text node offset 0, NOT on `\n` node offset 1!
    const pos = findDomPosition(codeEl, 12);
    expect(pos).not.toBeNull();
    expect(pos!.node.textContent).not.toBe('\n');
    expect(pos!.offset).toBe(0);

    // Rapid overlapping Enter splits at live DOM caret WITHOUT a preceding mouseUp/keyUp
    latest = '甲乙丙丁';
    fireEvent.keyDown(codeEl, { key: 'Escape' });
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    const pEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(pEl, 2);
    fireEvent.keyDown(pEl, { key: 'Enter' });
    sync();
    expect(latest).toBe('甲乙\n丙丁');
  });

  test('7. CaretViewportCoordinator scrolls .ed-editor-scroll past floating EditorFormatBar and syncs code scrollLeft', () => {
    const scroller = document.createElement('div');
    scroller.className = 'ed-editor-scroll';
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true });
    scroller.scrollTop = 0;
    scroller.getBoundingClientRect = () =>
      ({ top: 0, bottom: 400, left: 0, right: 800, width: 800, height: 400, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    const fmt = document.createElement('div');
    fmt.setAttribute('data-qe-format-bar', '');
    fmt.getBoundingClientRect = () =>
      ({ top: 340, bottom: 388, left: 200, right: 600, width: 400, height: 48, x: 200, y: 340, toJSON: () => ({}) }) as DOMRect;

    const active = document.createElement('div');
    active.setAttribute('data-block-cls', 'paragraph');
    const leaf = document.createElement('span');
    leaf.setAttribute('data-rs', '0');
    leaf.setAttribute('data-re', '1');
    const tn = document.createTextNode('x');
    leaf.appendChild(tn);
    active.appendChild(leaf);
    scroller.appendChild(active);
    document.body.appendChild(scroller);
    document.body.appendChild(fmt);

    const r = document.createRange();
    r.setStart(tn, 1);
    r.collapse(true);
    r.getClientRects = () =>
      [{ top: 330, bottom: 355, left: 100, right: 101, width: 1, height: 25, x: 100, y: 330, toJSON: () => ({}) }] as unknown as DOMRectList;
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(r);

    const scrolled = ensureCaretVisibleInViewport(active, { margin: 48 });
    expect(scrolled).toBe(true);
    expect(scroller.scrollTop).toBeGreaterThan(0);

    scroller.remove();
    fmt.remove();
  });

  test('8. heading-new-line CSS keeps spacing symmetric across fresh virtual rows, persisted blank lines, and soft-next headings', async () => {
    const css = await Bun.file(new URL('../src/editor.css', import.meta.url)).text();
    expect(css).toMatch(
      /\.qe-block-row\[data-kind="heading"\]:has\(\+\s*\.qe-blank-line\),\s*\.qe-block-row\[data-kind="heading"\]:has\(\+\s*\[data-md-virtual-empty\]\)\s*\{[^}]*margin-bottom:\s*6px;/,
    );
    expect(css).toMatch(
      /\.qe-blank-line\s*\+\s*\.qe-block-row\[data-kind="heading"\],\s*\.qe-block-row\[data-md-virtual-empty\]\s*\+\s*\.qe-block-row\[data-kind="heading"\]\s*\{[^}]*margin-top:\s*calc\(26px \+ var\(--qe-paragraph-spacing, 10px\)\);/,
    );
    expect(css).toMatch(
      /\.qe-block-row\[data-soft-next="true"\]\s*\+\s*\.qe-block-row\[data-md-virtual-empty\]\s*\+\s*\.qe-block-row\[data-kind="heading"\]\s*\{[^}]*margin-top:\s*26px;/,
    );
    // Also verify DOM state before & after typing `123` between two H2 headings (no `data-blank-slot` on fresh new line).
    let latest = '高压 139，低压 96\n\n## 我是谁\n\n## 你是谁?';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="1"]')!);
    const h2 = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(h2, 'end');
    fireEvent.keyDown(h2, { key: 'Enter' });
    sync();
    const freshRow = container.querySelector<HTMLElement>('[data-md-virtual-empty]');
    expect(freshRow).not.toBeNull();
    expect(freshRow!.getAttribute('data-blank-slot')).toBeNull();
    expect(freshRow!.nextElementSibling?.getAttribute('data-kind')).toBe('heading');
    const vInput = freshRow!.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    vInput.textContent = '123';
    fireEvent.input(vInput);
    sync();
    expect(latest).toBe('高压 139，低压 96\n\n## 我是谁\n\n123\n\n## 你是谁?');
  });

  test('8b. clicking pure CSS margin gap between two adjacent code blocks never invents a new row', () => {
    let latest = '```ts\nconst a = 1;\n```\n\n```ts\nconst b = 2;\n```';
    const editorRef = { current: null as MarkdownEditorHandle | null };
    const { container, rerender } = render(
      <MarkdownEditor editorRef={editorRef} value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor editorRef={editorRef} value={latest} onChange={(v) => { latest = v; }} />);

    const r0 = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
    const r1 = container.querySelector<HTMLElement>('[data-block-index="1"]')!;
    r0.getBoundingClientRect = () =>
      ({ top: 20, left: 40, right: 600, bottom: 100, width: 560, height: 80, x: 40, y: 20, toJSON: () => ({}) }) as DOMRect;
    r1.getBoundingClientRect = () =>
      ({ top: 110, left: 40, right: 600, bottom: 190, width: 560, height: 80, x: 40, y: 110, toJSON: () => ({}) }) as DOMRect;

    editorRef.current?.focusAtPoint?.(200, 105);
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    expect(latest).toBe('```ts\nconst a = 1;\n```\n\n```ts\nconst b = 2;\n```');
  });

  test('9. blockquote Enter continues > cleanly, empty quote exits cleanly, list Shift+Enter renders <br> without fake bullets/numbers, middle empty list item exits to gap', () => {
    // Blockquote mid-line Enter carries right half to `> ` line
    let latest = '> 你好世界';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    let qEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(qEl, 2);
    fireEvent.keyDown(qEl, { key: 'Enter' });
    sync();
    expect(latest).toBe('> 你好\n> 世界');

    // List Shift+Enter renders <br> inside a SINGLE <li> (zero fake • or 2.!)
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '- 第一项';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    let liEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(liEl, 'end');
    fireEvent.keyDown(liEl, { key: 'Enter', shiftKey: true });
    sync();
    expect(latest).toBe('- 第一项\n  ');
    liEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    liEl.appendChild(document.createTextNode('软折行'));
    fireEvent.input(liEl);
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    sync();
    expect(container.querySelectorAll('.qe-list > li').length).toBe(1);
    expect(container.querySelectorAll('.qe-list > li br').length).toBe(1);

    latest = '1. 第一项\n   续行\n2. 第二项';
    sync();
    expect(container.querySelectorAll('ol.qe-list > li').length).toBe(2);
    expect(container.querySelectorAll('ol.qe-list > li br').length).toBe(1);

    // Middle empty list item exits to clean virtual gap (no `- 项1- 项2` smash!)
    latest = '- 项1\n- \n- 项2';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    liEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    // Place caret inside the empty middle item `- ` (ZWSP leaf at raw offset 7)
    const emptyMidLeaf = liEl.querySelector<HTMLElement>('[data-rs="7"][data-re="7"]')!;
    const midRange = document.createRange();
    midRange.setStart(emptyMidLeaf.firstChild!, 0);
    midRange.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(midRange);
    fireEvent.mouseUp(liEl);
    fireEvent.keyDown(liEl, { key: 'Enter' });
    sync();
    expect(latest).toBe('- 项1\n\n- 项2');
    expect(container.querySelector('[data-md-virtual-empty]')).not.toBeNull();
  });

  test('10. empty heading Enter degrades to paragraph, table last-row Enter transitions to gap cursor, and Shift+Enter inserts <br> in cells', () => {
    let latest = '## ';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    const hEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(hEl, 'end');
    fireEvent.keyDown(hEl, { key: 'Enter' });
    sync();
    expect(latest).toBe('');

    // Table last-row Enter exits to bottom GapCursor instead of losing focus!
    latest = '| 列1 | 列2 |\n| --- | --- |\n| 甲 | 乙 |';
    sync();
    const cell = container.querySelector<HTMLElement>('tbody td .qe-table-cell-view')!;
    fireEvent.click(cell);
    const ta = container.querySelector<HTMLTextAreaElement>('textarea.qe-table-textarea')!;
    // Shift+Enter inserts <br> soft break
    ta.setSelectionRange(1, 1);
    fireEvent.keyDown(ta, { key: 'Enter', shiftKey: true });
    sync();
    expect(latest).toContain('甲<br>');
    // Plain Enter on last row transitions cleanly into bottom GapCursor
    fireEvent.keyDown(container.querySelector<HTMLTextAreaElement>('textarea.qe-table-textarea')!, { key: 'Enter' });
    sync();
    expect(container.querySelector('[data-md-virtual-empty] [data-md-block-active-input]')).not.toBeNull();
  });

  test('11. emits accurate optional splice metadata onChange(next, meta) and maps cross-platform shortcuts cleanly', () => {
    const events: Array<{ next: string; meta?: MarkdownChangeMeta }> = [];
    let latest = 'Hello world';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(v, meta) => {
          events.push({ next: v, meta });
          latest = v;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(v, meta) => {
            events.push({ next: v, meta });
            latest = v;
          }}
        />,
      );

    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    const pEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    pEl.querySelector('[data-rs]')!.firstChild!.textContent = 'Hello Qipao world';
    fireEvent.input(pEl);
    sync();

    const last = events[events.length - 1]!;
    expect(last.next).toBe('Hello Qipao world');
    expect(last.meta?.splice).toBeDefined();
    const { utf16Index, utf16DeleteCount, insertText } = last.meta!.splice!;
    expect(
      'Hello world'.slice(0, utf16Index) +
        insertText +
        'Hello world'.slice(utf16Index + utf16DeleteCount),
    ).toBe('Hello Qipao world');

    // Cross-platform codeBlock shortcuts: macOS uses Cmd+Ctrl+C; Win/Linux uses Ctrl+Shift+C / Ctrl+Alt+C
    const origPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
    try {
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
      expect(
        resolveBlockFormatShortcut({ key: 'c', code: 'KeyC', metaKey: true, ctrlKey: true, altKey: false, shiftKey: false } as KeyboardEvent),
      ).toBe('codeBlock');
      // macOS Ctrl+A must NOT be misread as Cmd+A primary shortcut!
      expect(
        resolveBlockFormatShortcut({ key: 't', code: 'KeyT', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false } as KeyboardEvent),
      ).toBeNull();

      Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true });
      expect(
        resolveBlockFormatShortcut({ key: 'c', code: 'KeyC', metaKey: false, ctrlKey: true, altKey: false, shiftKey: true } as KeyboardEvent),
      ).toBe('codeBlock');
      expect(
        resolveBlockFormatShortcut({ key: 'c', code: 'KeyC', metaKey: false, ctrlKey: true, altKey: true, shiftKey: false } as KeyboardEvent),
      ).toBe('codeBlock');
    } finally {
      if (origPlatform) Object.defineProperty(navigator, 'platform', origPlatform);
    }
  });

  test('12. preserves pure-insert caret position at hidden syntax boundary (**a**| + a -> **a**a)', () => {
    let latest = '**a**';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    const pEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    // Place caret right AFTER closing `**` (ZWSP leaf with data-rs=5 data-re=5)
    const leaves = Array.from(pEl.querySelectorAll<HTMLElement>('[data-rs][data-re]'));
    const trailingZwsp = leaves.find((l) => l.getAttribute('data-rs') === '5')!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(trailingZwsp.firstChild!, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    fireEvent.mouseUp(pEl);

    trailingZwsp.firstChild!.textContent = 'a';
    fireEvent.input(pEl);
    sync();
    expect(latest).toBe('**a**a');
  });

  test('13. readPlainDomText handles mobile <div><br></div> without doubling newlines', () => {
    let latest = 'abc';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    const pEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const div = document.createElement('div');
    div.appendChild(document.createElement('br'));
    pEl.appendChild(div);
    fireEvent.input(pEl);
    sync();
    expect(latest).toBe('abc\n');
  });

  test('14. H1 -> Enter -> # -> ## -> space stays body-class until trailing space and keeps stable bottom gap to H2', () => {
    let latest = '# 血压\n\n## 2026/12/29';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    const h1 = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(h1, 'end');
    fireEvent.keyDown(h1, { key: 'Enter' });
    sync();

    const vRow = container.querySelector<HTMLElement>('[data-md-virtual-empty]')!;
    expect(vRow.getAttribute('data-blank-slot')).toBeNull();
    expect(vRow.nextElementSibling?.getAttribute('data-kind')).toBe('heading');

    const vInput = vRow.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    vInput.textContent = '#';
    fireEvent.input(vInput);
    sync();
    expect(container.querySelector('[data-active-block-index]')?.getAttribute('data-kind')).toBe('paragraph');
    expect(container.querySelector('[data-md-block-active-input]')?.getAttribute('data-block-cls')).toBe('');

    const a2 = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    a2.textContent = '##';
    fireEvent.input(a2);
    sync();
    expect(container.querySelector('[data-active-block-index]')?.getAttribute('data-kind')).toBe('paragraph');
    expect(container.querySelector('[data-md-block-active-input]')?.getAttribute('data-block-cls')).toBe('');

    const a3 = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    a3.textContent = '## ';
    fireEvent.input(a3);
    sync();
    expect(container.querySelector('[data-active-block-index]')?.getAttribute('data-kind')).toBe('heading');
    expect(container.querySelector('[data-md-block-active-input]')?.getAttribute('data-block-cls')).toBe('h2');
  });

  test('15. editing line 1 after mid-doc paragraph-end Enter and pressing Escape leaks zero phantom newlines', () => {
    let latest = '第一段\n\n第二段';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    let p = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(p, 'end');
    fireEvent.keyDown(p, { key: 'Enter' });
    sync();
    expect(latest).toBe('第一段\n\n第二段');

    p = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    p.querySelector('[data-rs="0"]')!.firstChild!.textContent = '第一段!';
    fireEvent.input(p);
    sync();
    expect(latest).toBe('第一段!\n\n第二段');

    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    sync();
    expect(latest).toBe('第一段!\n\n第二段');
  });

  test('16. unclosed code block auto-seals on ArrowDown past EOF and ArrowUp above block 0', () => {
    let latest = '```ts\nconst a = 1;';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    let codeEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(codeEl, 'end');
    fireEvent.mouseUp(codeEl);
    fireEvent.keyDown(codeEl, { key: 'ArrowDown' });
    sync();
    expect(latest).toBe('```ts\nconst a = 1;\n```');
    expect(container.querySelector('[data-md-virtual-empty]')).not.toBeNull();

    // Upward exit from block 0 unclosed code block also seals closing fence
    latest = '```ts\nconst b = 2;';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    codeEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtText(codeEl, 'start');
    fireEvent.mouseUp(codeEl);
    fireEvent.keyDown(codeEl, { key: 'ArrowUp' });
    sync();
    expect(latest).toBe('```ts\nconst b = 2;\n```');
    expect(container.querySelector('[data-md-virtual-empty]')).not.toBeNull();
  });

  test('17. bottom blank click preserves existing fenceDraft caret end offset and resists 5px pointer jitter beneath paragraphs', () => {
    let latest = '```text\nhello\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    const hitZone = container.querySelector<HTMLElement>('[data-md-bottom-hit-zone]')!;
    fireEvent.click(hitZone, { clientX: 100, clientY: 400 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]')!, { key: 'ArrowDown' });
    sync();
    const vInp = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    vInp.textContent = '```ts';
    fireEvent.input(vInp);
    sync();
    placeCaretAtText(vInp, 'end');
    fireEvent.mouseUp(vInp);
    fireEvent.click(hitZone, { clientX: 100, clientY: 450 });
    sync();
    expect(window.getSelection()?.anchorOffset).toBe(5);

    // Paragraph + existing trailing blank line: 5px micro-twitch keeps virtual empty line alive
    fireEvent.keyDown(vInp, { key: 'Escape' });
    latest = 'hello\n\n\n';
    sync();
    const pHitZone = container.querySelector<HTMLElement>('[data-md-bottom-hit-zone]')!;
    const pRow = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
    pRow.getBoundingClientRect = () =>
      ({ top: 20, bottom: 46, left: 40, right: 600, width: 560, height: 26, x: 40, y: 20, toJSON: () => ({}) }) as DOMRect;
    pHitZone.getBoundingClientRect = () =>
      ({ top: 72, bottom: 400, left: 0, right: 800, width: 800, height: 328, x: 0, y: 72, toJSON: () => ({}) }) as DOMRect;
    fireEvent.click(pHitZone, { clientX: 100, clientY: 200 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).not.toBeNull();
    fireEvent.mouseDown(pHitZone, { button: 0, detail: 1, clientX: 100, clientY: 200 });
    fireEvent.pointerDown(pHitZone, { button: 0, buttons: 1, clientX: 100, clientY: 200 });
    fireEvent.pointerMove(pHitZone, { button: 0, buttons: 1, clientX: 105, clientY: 203 });
    fireEvent.pointerUp(pHitZone, { button: 0, clientX: 105, clientY: 203 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).not.toBeNull();
  });

  test('18. TableBlockEditor Shift+Enter mid-cell restores caret synchronously right after newline', () => {
    let latest = '| A | B |\n| --- | --- |\n| abcd | 1 |';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    fireEvent.click(container.querySelector<HTMLElement>('tbody td .qe-table-cell-view')!);
    const ta = container.querySelector<HTMLTextAreaElement>('textarea.qe-table-textarea')!;
    ta.setSelectionRange(2, 2);
    fireEvent.keyDown(ta, { key: 'Enter', shiftKey: true });
    sync();
    const taAfter = container.querySelector<HTMLTextAreaElement>('textarea.qe-table-textarea')!;
    expect(taAfter.value).toBe('ab\ncd');
    expect(taAfter.selectionStart).toBe(3);
    expect(taAfter.selectionEnd).toBe(3);
    expect(latest).toBe('| A | B |\n| --- | --- |\n| ab<br>cd | 1 |');
    // Out-of-flow textarea + cols=1 keeps auto-layout tables from jumping width on cell activation.
    expect(taAfter.getAttribute('cols')).toBe('1');
    expect(taAfter.closest('.qe-table-cell-edit-wrap')?.querySelector('.qe-table-cell-sizer')).not.toBeNull();
  });

  test('19. CaretViewportCoordinator syncs horizontal scrollLeft inside overflowing white-space: pre code blocks', () => {
    const codeEl = document.createElement('div');
    codeEl.setAttribute('data-block-cls', 'code');
    Object.defineProperty(codeEl, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(codeEl, 'scrollWidth', { value: 900, configurable: true });
    codeEl.scrollLeft = 0;
    codeEl.getBoundingClientRect = () =>
      ({ top: 40, bottom: 120, left: 50, right: 350, width: 300, height: 80, x: 50, y: 40, toJSON: () => ({}) }) as DOMRect;
    const leaf = document.createElement('span');
    leaf.setAttribute('data-rs', '0');
    leaf.setAttribute('data-re', '10');
    const tn = document.createTextNode('0123456789');
    leaf.appendChild(tn);
    codeEl.appendChild(leaf);
    document.body.appendChild(codeEl);

    // Caret pushed past right edge -> scrolls right
    const r = document.createRange();
    r.setStart(tn, 10);
    r.collapse(true);
    r.getClientRects = () =>
      [{ top: 50, bottom: 70, left: 420, right: 421, width: 1, height: 20, x: 420, y: 50, toJSON: () => ({}) }] as unknown as DOMRectList;
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(r);
    expect(ensureCaretVisibleInViewport(codeEl)).toBe(true);
    expect(codeEl.scrollLeft).toBeGreaterThan(0);

    // Caret jumps back left past left edge -> scrolls left back toward 0
    const prevScrollLeft = codeEl.scrollLeft;
    r.getClientRects = () =>
      [{ top: 50, bottom: 70, left: 10, right: 11, width: 1, height: 20, x: 10, y: 50, toJSON: () => ({}) }] as unknown as DOMRectList;
    expect(ensureCaretVisibleInViewport(codeEl)).toBe(true);
    expect(codeEl.scrollLeft).toBeLessThan(prevScrollLeft);

    codeEl.remove();
  });

  test('20. resolveGapOrBlockAtClientPoint snaps flanking clicks to existing block, routes below clicks to bottom, and honors existing virtual-empty', () => {
    const root = document.createElement('div');
    const codeRow = document.createElement('div');
    codeRow.setAttribute('data-block-index', '0');
    codeRow.getBoundingClientRect = () =>
      ({ top: 20, bottom: 120, left: 40, right: 600, width: 560, height: 100, x: 40, y: 20, toJSON: () => ({}) }) as DOMRect;
    root.appendChild(codeRow);
    const blocks = [{ kind: 'code', raw: '```text\nhello\n```', before: '' }];
    expect(resolveGapOrBlockAtClientPoint(root, blocks, 200, 140)).toEqual({ kind: 'bottom' });
    expect(resolveGapOrBlockAtClientPoint(root, blocks, 640, 80)).toEqual({ kind: 'block', index: 0, row: codeRow });
    expect(resolveGapOrBlockAtClientPoint(root, blocks, 20, 100)).toEqual({ kind: 'block', index: 0, row: codeRow });
    expect(resolveGapOrBlockAtClientPoint(root, blocks, 200, 80)).toEqual({ kind: 'block', index: 0, row: codeRow });

    const vRow = document.createElement('div');
    vRow.setAttribute('data-md-virtual-empty', '');
    vRow.setAttribute('data-blank-insert-at', '1');
    vRow.getBoundingClientRect = () =>
      ({ top: 132, bottom: 158, left: 40, right: 600, width: 560, height: 26, x: 40, y: 132, toJSON: () => ({}) }) as DOMRect;
    root.appendChild(vRow);
    expect(resolveGapOrBlockAtClientPoint(root, blocks, 200, 126)).toEqual({
      kind: 'gap',
      insertAt: 1,
      slot: null,
      side: 'before',
    });
  });

  test('21. mixed-list todo checkbox toggles cleanly without entering edit mode, and Shift+Cmd+Enter opens line above paragraph', () => {
    let latest = '- plain item\n- [ ] task item';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const cb = container.querySelector<HTMLInputElement>('.qe-todo-checkbox')!;
    fireEvent.click(cb);
    rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);
    expect(latest).toBe('- plain item\n- [x] task item');
    expect(container.querySelector('[data-md-block-active-input]')).toBeNull();

    const origPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
    try {
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
      const action = resolveBlockEnterAction({
        curRaw: 'hello',
        start: 2,
        end: 2,
        shiftKey: true,
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        fenceBounds: null,
        headingPrefix: null,
        firstQuote: null,
        revealHighlightSyntax: false,
        hasInsertLineBelow: true,
        hasInsertLineAbove: true,
        hasSplitBlock: true,
        hasSplitWithEmptyGap: true,
        hasFenceInputRule: true,
      });
      expect(action).toEqual({ type: 'insertAbove' });
    } finally {
      if (origPlatform) Object.defineProperty(navigator, 'platform', origPlatform);
    }
  });
});
