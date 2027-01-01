import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { createRef } from 'react';
import { render, fireEvent, act, cleanup } from '@testing-library/react';
import { buildPersonalDataTrie, EDITOR_SYS_TRIE_PATHS } from '@qipao/taxonomy';
import {
  clampScrollAssistSpeed,
  EditorFormatBar,
  extractMarkdownImages,
  ImageBlock,
  ImageGalleryCarousel,
  MarkdownEditor,
  preloadAllTier1Elements,
  ScrollAssist,
  ScrollRail,
  TagTreeRail,
  type MarkdownEditorHandle,
} from '../src/index.ts';

beforeAll(async () => {
  await preloadAllTier1Elements();
});

afterEach(() => {
  cleanup();
});

describe('@qipao/editor controlled Bear 2 components', () => {
  test('renders Bear 2 screenshot syntax, interactive todo toggle, wiki links, tags, and table controls', () => {
    let latest = '# 我是谁？\n\n*hello* **我怎么知道** 唉...\n\n~下划线~ ~~删除线~~ ==高亮==\n\n> ddsdd fff\n\n- [ ] 待办\n\n[[目标文档|别名]] #project plan#';
    const onWiki: string[] = [];
    const onTag: string[] = [];
    const { container, getByRole, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        onWikiLinkClick={(target) => onWiki.push(target)}
        onTagClick={(path) => onTag.push(path)}
      />,
    );

    expect(container.querySelector('[data-md-heading-badge="1"]')).not.toBeNull();
    expect(container.querySelector('u')?.textContent).toBe('下划线');
    expect(container.querySelector('del')?.textContent).toBe('删除线');
    expect(container.querySelector('mark')?.textContent).toBe('高亮');
    expect(container.querySelector('.qe-quote')).not.toBeNull();

    const checkbox = getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(latest).toContain('- [x] 待办');

    rerender(<MarkdownEditor value={latest} onChange={(next) => (latest = next)} onWikiLinkClick={(t) => onWiki.push(t)} onTagClick={(p) => onTag.push(p)} />);
    const wiki = container.querySelector('.qe-wikilink');
    expect(wiki?.textContent).toBe('别名');
    fireEvent.click(wiki!);
    expect(onWiki).toEqual(['目标文档']);

    const tag = container.querySelector('.qe-hashtag');
    expect(tag?.textContent).toBe('#project plan#');
    fireEvent.click(tag!);
    expect(onTag).toEqual(['project plan']);
  });

  test('renders TagTreeRail with system branches, immediate expand on click, and right-click subtree/CRUD menu', () => {
    const trie = buildPersonalDataTrie({
      docs: [
        { id: 'd1', tags: ['工作/设计/系统'], pinned: true },
        { id: 'd2', tags: [], shared: true },
      ],
    });
    const events: string[] = [];
    const { container, getByText, queryByText } = render(
      <TagTreeRail
        trie={trie}
        selectedTriePath={EDITOR_SYS_TRIE_PATHS.ALL}
        onSelectTriePath={(p) => events.push(`sel:${p}`)}
        onRenameTag={(p) => events.push(`ren:${p}`)}
        onDeleteTag={(p) => events.push(`del:${p}`)}
      />,
    );

    fireEvent.click(getByText('与我共享'));
    expect(events).toContain(`sel:${EDITOR_SYS_TRIE_PATHS.SHARED}`);

    // Inline hover action buttons are removed; actions live in the context menu.
    expect(container.querySelector('.qe-tree-actions')).toBeNull();

    // Clicking outer parent node immediately expands only its direct child (`设计`), not grandchild (`系统`).
    fireEvent.click(getByText('工作'));
    expect(queryByText('设计')).not.toBeNull();
    expect(queryByText('系统')).toBeNull();

    // Right-clicking opens context menu with recursive expand/collapse + rename + delete.
    const workRow = container.querySelector<HTMLElement>('.qe-tree-row[data-trie-path="__tag__/工作"]')!;
    fireEvent.contextMenu(workRow, { clientX: 80, clientY: 120 });
    fireEvent.click(getByText('展开全部子级'));
    expect(queryByText('系统')).not.toBeNull();

    fireEvent.contextMenu(workRow, { clientX: 80, clientY: 120 });
    fireEvent.click(getByText('折叠全部子级'));
    expect(queryByText('设计')).toBeNull();

    fireEvent.contextMenu(workRow, { clientX: 80, clientY: 120 });
    fireEvent.click(getByText('重命名标签'));
    expect(events).toContain('ren:工作');

    fireEvent.contextMenu(workRow, { clientX: 80, clientY: 120 });
    fireEvent.click(getByText('删除标签'));
    expect(events).toContain('del:工作');
  });

  test('renders unified TagTreeRail without section headers, separators, or empty virtual tags', () => {
    const trie = buildPersonalDataTrie({
      docs: [{ id: 'd1', tags: ['旅行/西藏'] }],
    });
    const { container, queryByText } = render(
      <TagTreeRail
        mode="unified"
        trie={trie}
        selectedTriePath={EDITOR_SYS_TRIE_PATHS.ALL}
        onSelectTriePath={() => {}}
      />,
    );

    expect(container.querySelector('.qe-tree-section')).toBeNull();
    expect(container.querySelector('.qe-tree-sep')).toBeNull();
    expect(queryByText('全部文档')).not.toBeNull();
    expect(queryByText('旅行')).not.toBeNull();
    expect(queryByText('与我共享')).toBeNull();
    expect(queryByText('置顶')).toBeNull();
    expect(queryByText('未分类')).toBeNull();
    expect(queryByText('归档')).toBeNull();
    expect(queryByText('废纸篓')).toBeNull();
  });

  test('pressing Enter at end of heading immediately opens a new empty body line and commits typed text', () => {
    let latest = '# hello';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    const headingRow = container.querySelector('.qe-block-row[data-kind="heading"]')!;
    expect(headingRow.querySelector('.qe-heading-wrap[data-heading-level="1"]')).not.toBeNull();
    fireEvent.click(headingRow);
    expect(headingRow.querySelector('.qe-heading-wrap[data-heading-level="1"] [data-md-block-active-input]')).not.toBeNull();
    const activeHeading = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.keyDown(activeHeading, { key: 'Enter' });

    // Re-render with updated markdown (`# hello\n\n`)
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    expect(latest).toBe('# hello\n\n');
    const virtualRow = container.querySelector('[data-md-virtual-empty]');
    expect(virtualRow).not.toBeNull();
    expect(virtualRow?.getAttribute('data-kind')).toBe('paragraph');
    const activeBody = virtualRow?.querySelector<HTMLElement>('[data-md-block-active-input]');
    expect(activeBody).not.toBeNull();
    expect(activeBody?.getAttribute('data-block-cls')).toBe('');
    // Heading must no longer be active
    expect(container.querySelector('.qe-block-row[data-kind="heading"] [data-md-block-active-input]')).toBeNull();

    // Typing on the new body line writes a normal paragraph below the heading
    activeBody!.textContent = 'world';
    fireEvent.input(activeBody!);
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(latest).toBe('# hello\n\nworld');
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
  });

  test('clicking bottom blank canvas below heading without trailing blank line focuses heading end without spawning a new row', () => {
    let latest = '# hello';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    const hitZone = container.querySelector('[data-md-bottom-hit-zone]');
    expect(hitZone).not.toBeNull();
    fireEvent.click(hitZone!);
    // Pure canvas click when no trailing blank line exists must NOT invent a new virtual row.
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    const activeHeading = container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]');
    expect(activeHeading).not.toBeNull();

    // Only Enter creates a new line below `# hello`.
    fireEvent.keyDown(activeHeading!, { key: 'Enter' });
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const virtualRow = container.querySelector('[data-md-virtual-empty]');
    expect(virtualRow).not.toBeNull();
    const activeBody = virtualRow?.querySelector<HTMLElement>('[data-md-block-active-input]');
    expect(activeBody).not.toBeNull();
    expect(activeBody?.getAttribute('data-placeholder')).toBe('');

    activeBody!.textContent = 'tail';
    fireEvent.input(activeBody!);
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(latest).toBe('# hello\n\ntail');
  });

  test('preserves non-collapsed native text selection when mouse drag releases on rendered block', () => {
    const { container } = render(
      <MarkdownEditor
        value={'# hello\n\nselectable paragraph'}
        onChange={() => {}}
      />,
    );
    const pRow = container.querySelector('.qe-block-row[data-kind="paragraph"]')!;
    const textNode = pRow.querySelector('span')?.firstChild ?? pRow.firstChild!;
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 10);
    sel.removeAllRanges();
    sel.addRange(range);

    fireEvent.click(pRow);
    // Must stay rendered (not collapse selection by mounting ActiveLiveBlock!)
    expect(container.querySelector('[data-md-block-active-input]')).toBeNull();
    expect(sel.toString()).toBe('selectable');
    sel.removeAllRanges();
  });

  test('preserves hidden heading prefix `# ` when editing text inside active H1', () => {
    let latest = '# sfaa';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const headingRow = container.querySelector('.qe-block-row[data-kind="heading"]')!;
    fireEvent.click(headingRow);
    const activeHeading = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    // In active H1 with caret at end (raw len 6 >= prefix len 2), `# ` is hidden in DOM textContent.
    expect(activeHeading.textContent?.replaceAll('\u200B', '')).toBe('sfaa');

    // Append ` dasa` to visible text and trigger input — hidden `# ` MUST remain intact!
    activeHeading.textContent = 'sfaa dasa';
    fireEvent.input(activeHeading);
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(latest).toBe('# sfaa dasa');
    expect(container.querySelector('.qe-heading-wrap[data-heading-level="1"]')).not.toBeNull();
  });

  test('deletes multi-block rendered selection in one Backspace press', () => {
    let latest = '# hello\n\nhi\n\ndf d\n\n?';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const rows = container.querySelectorAll<HTMLElement>('[data-block-index]');
    expect(rows.length).toBe(4);
    const startText = rows[1]!.querySelector('span')!.firstChild!;
    const endText = rows[3]!.querySelector('span')!.firstChild!;
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(startText, 0);
    range.setEnd(endText, 1);
    sel.removeAllRanges();
    sel.addRange(range);

    fireEvent.keyDown(window, { key: 'Backspace' });
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(latest).toBe('# hello');
  });

  test('renders Bear 2.3+ purple highlight without showing emoji when inactive, and preserves markers on edit', () => {
    let latest = '？==🟣Day1==【帕羊镇】';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const mark = container.querySelector('mark');
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute('data-highlight-color')).toBe('purple');
    expect(mark?.textContent).toBe('Day1');
    expect(container.textContent).not.toContain('🟣');

    // Click paragraph to activate at end (outside `==🟣Day1==`) and append `!`
    const pRow = container.querySelector('.qe-block-row[data-kind="paragraph"]')!;
    fireEvent.click(pRow);
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(active.querySelector('mark')?.getAttribute('data-highlight-color')).toBe('purple');
    expect(active.textContent?.replaceAll('\u200B', '')).toBe('？Day1【帕羊镇】');
    active.textContent = '？Day1【帕羊镇】!';
    fireEvent.input(active);
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(latest).toBe('？==🟣Day1==【帕羊镇】!');
  });

  test('applies Shift+Cmd+M marker highlight on rendered selection with accurate raw offsets after hidden syntax', () => {
    let latest = '？==🟣Day1==【帕羊镇】 →265km/4h/铺装路→ 【昂仁浪措湖】';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const pRow = container.querySelector('.qe-block-row[data-kind="paragraph"]')!;
    const tailLeaf = Array.from(pRow.querySelectorAll('span[data-rs]')).find((el) =>
      el.textContent?.includes('铺装路→'),
    )!;
    const textNode = tailLeaf.firstChild!;
    const idxStart = textNode.textContent!.indexOf('铺装路→');
    const idxEnd = textNode.textContent!.indexOf('【昂仁浪措湖】') + '【昂仁浪措湖】'.length;
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(textNode, idxStart);
    range.setEnd(textNode, idxEnd);
    sel.removeAllRanges();
    sel.addRange(range);

    fireEvent.keyDown(window, { key: 'M', code: 'KeyM', metaKey: true, shiftKey: true });
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(latest).toBe('？==🟣Day1==【帕羊镇】 →265km/4h/==铺装路→ 【昂仁浪措湖】==');
    const marks = container.querySelectorAll('mark');
    expect(marks.length).toBe(2);
    expect(marks[0]?.getAttribute('data-highlight-color')).toBe('purple');
    expect(marks[1]?.textContent).toBe('铺装路→ 【昂仁浪措湖】');
    sel.removeAllRanges();
  });

  test('uploads pasted image file and embeds it as a Bear image block', async () => {
    let latest = '正文';
    const uploadedNames: string[] = [];
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        onUploadImage={async (file) => {
          uploadedNames.push(file.name);
          return { url: '/api/uploads/files/test-photo.png', alt: '旅行照片' };
        }}
      />,
    );
    const root = container.querySelector('.qe-editor')!;
    const imgFile = new File([new Uint8Array([137, 80, 78, 71])], 'trip.png', {
      type: 'image/png',
    });
    fireEvent.paste(root, {
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => imgFile }],
        files: [imgFile],
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(uploadedNames).toEqual(['trip.png']);
    expect(latest).toBe('正文\n\n![旅行照片](/api/uploads/files/test-photo.png)');
    expect(container.querySelector('[data-md-image] img')?.getAttribute('src')).toBe(
      '/api/uploads/files/test-photo.png',
    );
  });

  test('hides blockquote > prefix in active edit mode like Bear, preserves raw > on edit, and unwraps on Backspace', () => {
    let latest = '> ddsdd fff';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const quoteRow = container.querySelector('.qe-block-row.qe-quote')!;
    expect(quoteRow.textContent).toBe('ddsdd fff');
    fireEvent.click(quoteRow);

    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(active.getAttribute('data-block-cls')).toBe('quote');
    expect(active.textContent?.replaceAll('\u200B', '')).toBe('ddsdd fff');
    expect(active.textContent).not.toContain('>');

    // Editing inside active quote preserves raw `> ` prefix
    active.textContent = 'ddsdd fff!';
    fireEvent.input(active);
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(latest).toBe('> ddsdd fff!');
    expect(active.textContent?.replaceAll('\u200B', '')).toBe('ddsdd fff!');

    // Backspace at visual start unwraps `> ` back to plain paragraph
    const leaf = active.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(leaf, 0);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'Backspace' });
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(latest).toBe('ddsdd fff!');
  });

  test('ignores stale local echo props so rapid typing never deletes chars or jumps caret backward', () => {
    let latest = '> hff';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.click(container.querySelector('.qe-block-row.qe-quote')!);
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;

    // User types `h` then `e` rapidly before host commits `> hffh`
    active.textContent = 'hffh';
    fireEvent.input(active);
    active.textContent = 'hffhe';
    fireEvent.input(active);
    expect(latest).toBe('> hffhe');

    // Host commits stale earlier echo `> hffh`
    rerender(
      <MarkdownEditor
        value="> hffh"
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(active.textContent?.replaceAll('\u200B', '')).toBe('hffhe');

    // Next keystroke `l` appends cleanly at the end instead of before `e`
    active.textContent = 'hffhel';
    fireEvent.input(active);
    expect(latest).toBe('> hffhel');
  });

  test('supports document-level Cmd+Z / Shift+Cmd+Z across Enter, multi-block delete, and rendered selections', () => {
    let latest = '# Title';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    // Click heading, move caret to end, press Enter, type a new body line
    fireEvent.click(container.querySelector('.qe-block-row[data-kind="heading"]')!);
    let active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const hLeaf = active.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(hLeaf, hLeaf.textContent!.length);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();

    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    active.textContent = 'Body line';
    fireEvent.input(active);
    sync();
    expect(latest).toBe('# Title\n\nBody line');

    // Undo body line -> empty line created by Enter, undo again -> `# Title`
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true });
    sync();
    expect(latest).toBe('# Title\n\n');
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true });
    sync();
    expect(latest).toBe('# Title');

    // Redo twice -> `# Title\n\nBody line`
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true });
    sync();
    expect(latest).toBe('# Title\n\n');
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true });
    sync();
    expect(latest).toBe('# Title\n\nBody line');

    // Exit edit mode, select across both blocks, delete with Backspace, then undo restores both blocks
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, {
      key: 'Escape',
    });
    sync();
    const rows = container.querySelectorAll('.qe-block-row');
    const startText = rows[0]!.querySelector('span[data-rs]')!.firstChild!;
    const endText = rows[1]!.querySelector('span[data-rs]')!.firstChild!;
    const delRange = document.createRange();
    delRange.setStart(startText, 0);
    delRange.setEnd(endText, endText.textContent!.length);
    sel.removeAllRanges();
    sel.addRange(delRange);
    fireEvent.keyDown(window, { key: 'Backspace' });
    sync();
    expect(latest).not.toBe('# Title\n\nBody line');

    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true });
    sync();
    expect(latest).toBe('# Title\n\nBody line');
  });

  test('stays on the same blank line when backspacing the single character on a new line', () => {
    let latest = '上一行正文';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    // Click bottom hit zone focuses end of paragraph; double Enter opens a new blank paragraph to type `》`
    fireEvent.click(container.querySelector('[data-md-bottom-hit-zone]')!);
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Enter' });
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Enter' });
    sync();
    let active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    active.textContent = '》';
    fireEvent.input(active);
    sync();
    expect(latest).toBe('上一行正文\n\n》');

    // Backspace deletes `》` and MUST stay on the new blank line (NOT jump up into `上一行正文`)
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const leaf = active.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(leaf, 1);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'Backspace' });
    sync();

    expect(latest).toBe('上一行正文');
    // Previous line MUST stay rendered (inactive), and virtual empty input stays active on its own line
    expect(container.querySelector('[data-md-block-rendered]')?.textContent).toBe('上一行正文');
    const virtualEmpty = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]');
    expect(virtualEmpty).not.toBeNull();
    expect(virtualEmpty?.textContent?.replaceAll('\u200B', '')).toBe('');

    // Typing again inserts right onto that same new line
    virtualEmpty!.textContent = '新';
    fireEvent.input(virtualEmpty!);
    sync();
    expect(latest).toBe('上一行正文\n\n新');

    // Undo restores blank line then `》`
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true });
    sync();
    expect(latest).toBe('上一行正文');
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true });
    sync();
    expect(latest).toBe('上一行正文\n\n》');
  });

  test('Shift+Enter inside blockquote keeps one quote block with hidden > prefix and never duplicates lines on IME commit', () => {
    let latest = '> fffdsd 发发发';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    fireEvent.click(container.querySelector('.qe-block-row.qe-quote')!);
    let active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const leaf = active.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(leaf, leaf.textContent!.length);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    fireEvent.mouseUp(active);

    // Shift+Enter inserts `\n> ` inside the same quote block
    fireEvent.keyDown(active, { key: 'Enter', shiftKey: true });
    sync();
    expect(latest).toBe('> fffdsd 发发发\n> ');
    expect(container.querySelectorAll('.qe-block-row').length).toBe(1);

    // Typing / IME commit on line 2 stays inside the single quote block with zero duplication
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(active.textContent).not.toContain('>');
    fireEvent.compositionStart(active);
    active.textContent = 'fffdsd 发发发\n啊说法是否';
    fireEvent.compositionEnd(active);
    sync();
    expect(latest).toBe('> fffdsd 发发发\n> 啊说法是否');
    expect(container.querySelectorAll('.qe-block-row').length).toBe(1);

    fireEvent.compositionStart(active);
    active.textContent = 'fffdsd 发发发\n啊说法是否发沙发上';
    fireEvent.compositionEnd(active);
    sync();
    expect(latest).toBe('> fffdsd 发发发\n> 啊说法是否发沙发上');
    expect(container.querySelectorAll('.qe-block-row').length).toBe(1);
  });

  test('pressing Enter repeatedly on an empty trailing line creates lossless blank lines and preserves them when typing', () => {
    let latest = '> fffdsd 发发发\n> 123assay';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    // Clicking bottom hit zone without a trailing blank line focuses the end of the quote (no phantom row);
    // Double Enter exits the quote into a new empty line below, and repeated Enter creates lossless blank lines.
    fireEvent.click(container.querySelector('[data-md-bottom-hit-zone]')!);
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    const quoteActive = container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]')!;
    fireEvent.keyDown(quoteActive, { key: 'Enter' });
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]')!, { key: 'Enter' });
    sync();
    expect(latest).toBe('> fffdsd 发发发\n> 123assay\n\n');

    // Pressing Enter inside the promoted virtual empty line preserves slot 0 as a blank line and activates slot 1
    let vEmpty = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    fireEvent.keyDown(vEmpty, { key: 'Enter' });
    sync();
    expect(latest).toBe('> fffdsd 发发发\n> 123assay\n\n\n\n');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    expect(container.querySelector('[data-md-virtual-empty]')?.getAttribute('data-blank-slot')).toBe('1');

    // Backspace steps up 1 blank line cleanly instead of jumping into the quote
    vEmpty = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    fireEvent.keyDown(vEmpty, { key: 'Backspace' });
    sync();
    expect(latest).toBe('> fffdsd 发发发\n> 123assay\n\n\n');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    expect(container.querySelector('[data-md-virtual-empty]')?.getAttribute('data-blank-slot')).toBe('0');

    // Typing in slot 0 replaces slot 0 directly with the new paragraph (0 remaining blank lines)
    vEmpty = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    vEmpty.textContent = '新段落';
    fireEvent.input(vEmpty);
    sync();
    expect(latest).toBe('> fffdsd 发发发\n> 123assay\n\n新段落');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
  });

  test('deletes image block via hover button and restores it cleanly on Cmd+Z', () => {
    let latest = '前面\n\n![图](/api/uploads/files/demo.png)\n\n后面';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    const delBtn = container.querySelector<HTMLButtonElement>('[data-md-image-delete]');
    expect(delBtn).not.toBeNull();
    fireEvent.click(delBtn!);
    sync();
    expect(latest).toBe('前面\n\n后面');
    expect(container.querySelector('[data-md-image]')).toBeNull();

    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true });
    sync();
    expect(latest).toBe('前面\n\n![图](/api/uploads/files/demo.png)\n\n后面');
    expect(container.querySelector('[data-md-image]')).not.toBeNull();
  });

  test('supports polymorphic tagging on images and selected text ranges via callbacks and Cmd+Shift+T', () => {
    const md = '前文 重点内容 后文\n\n![路线图](/api/uploads/files/map.png)';
    const requested: Array<{ kind: string; excerpt: string; resourceRef?: string; exact?: string }> = [];
    const { container } = render(
      <MarkdownEditor
        value={md}
        onChange={() => {}}
        annotations={[
          {
            id: 'ann_img_1',
            docId: 'd1',
            tags: ['西藏/地图'],
            kind: 'image',
            excerpt: '路线图',
            selectors: [{ kind: 'image', resourceRef: '/api/uploads/files/map.png', blockKind: 'image' }],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ]}
        onRequestTagSelection={(draft) => {
          requested.push({
            kind: draft.kind,
            excerpt: draft.excerpt,
            resourceRef: draft.selectors[0]?.resourceRef,
            exact: draft.selectors[0]?.exact,
          });
        }}
      />,
    );

    // Tagged image shows count chip `#1`
    expect(container.querySelector('[data-md-image-tag-chip]')?.textContent).toBe('#1');
    fireEvent.click(container.querySelector('[data-md-image-tag]')!);
    expect(requested[0]).toMatchObject({
      kind: 'image',
      excerpt: '路线图',
      resourceRef: '/api/uploads/files/map.png',
    });

    // Cmd+Shift+T on text selection produces text selector with exact excerpt
    const pLeaf = container.querySelector('.qe-block-row[data-kind="paragraph"] span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(pLeaf, 3);
    r.setEnd(pLeaf, 7);
    sel.removeAllRanges();
    sel.addRange(r);
    fireEvent.keyDown(window, { key: 'T', code: 'KeyT', metaKey: true, shiftKey: true });
    expect(requested[1]).toMatchObject({
      kind: 'text',
      excerpt: '重点内容',
      exact: '重点内容',
    });
  });

  test('places caret at clicked position and line start instead of jumping to end of line', () => {
    window.getSelection()?.removeAllRanges();
    const sample = 'ddddddddddasasa我是谁我怎么知道呢？';
    const { container } = render(
      <MarkdownEditor value={sample} onChange={() => {}} />,
    );

    const row = container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!;
    const leaf = row.querySelector<HTMLElement>('span[data-rs]')!;
    const textNode = leaf.firstChild!;

    // Case 1: clicking left of the first character places caret at offset 0.
    row.getBoundingClientRect = () =>
      ({ left: 40, top: 20, right: 440, bottom: 44, width: 400, height: 24, x: 40, y: 20, toJSON: () => ({}) });
    leaf.getBoundingClientRect = () =>
      ({ left: 40, top: 20, right: 320, bottom: 44, width: 280, height: 24, x: 40, y: 20, toJSON: () => ({}) });

    fireEvent.click(row, { clientX: 12, clientY: 32 });
    const activeAfterLeftClick = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(activeAfterLeftClick).not.toBeNull();
    const selAfterLeft = window.getSelection()!;
    expect(selAfterLeft.anchorOffset).toBe(0);

    // Exit active block via Escape and click in the middle via caretRangeFromPoint.
    fireEvent.keyDown(activeAfterLeftClick, { key: 'Escape' });
    expect(container.querySelector('[data-md-block-active-input]')).toBeNull();
    const row2 = container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!;
    const leaf2 = row2.querySelector<HTMLElement>('span[data-rs]')!;
    const textNode2 = leaf2.firstChild!;
    row2.getBoundingClientRect = () =>
      ({ left: 40, top: 20, right: 440, bottom: 44, width: 400, height: 24, x: 40, y: 20, toJSON: () => ({}) });
    leaf2.getBoundingClientRect = () =>
      ({ left: 40, top: 20, right: 320, bottom: 44, width: 280, height: 24, x: 40, y: 20, toJSON: () => ({}) });

    const docAny = document as unknown as Record<string, unknown>;
    const origRange = docAny.caretRangeFromPoint;
    const origPos = docAny.caretPositionFromPoint;
    docAny.caretPositionFromPoint = undefined;
    docAny.caretRangeFromPoint = () => {
      const r = document.createRange();
      r.setStart(textNode2, 5);
      r.collapse(true);
      return r;
    };
    try {
      fireEvent.click(row2, { clientX: 100, clientY: 32 });
      const activeAfterMidClick = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
      expect(activeAfterMidClick).not.toBeNull();
      const selAfterMid = window.getSelection()!;
      expect(selAfterMid.anchorOffset).toBe(5);
    } finally {
      docAny.caretRangeFromPoint = origRange;
      docAny.caretPositionFromPoint = origPos;
    }
    expect(textNode).not.toBeNull();
  });

  test('hides == marker syntax by default when caret is inside highlight, and reveals when revealHighlightSyntax=true', () => {
    const sample = '→26==5km/4h/铺装路==铺装路';
    const { container, rerender } = render(
      <MarkdownEditor value={sample} onChange={() => {}} />,
    );
    const row = container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!;
    const markSpan = row.querySelector<HTMLElement>('mark span[data-rs]')!;
    const markText = markSpan.firstChild!;
    const docAny = document as unknown as Record<string, unknown>;
    const origRange = docAny.caretRangeFromPoint;
    const origPos = docAny.caretPositionFromPoint;
    docAny.caretPositionFromPoint = undefined;
    docAny.caretRangeFromPoint = () => {
      const r = document.createRange();
      r.setStart(markText, 2);
      r.collapse(true);
      return r;
    };
    try {
      fireEvent.click(row, { clientX: 80, clientY: 20 });
    } finally {
      docAny.caretRangeFromPoint = origRange;
      docAny.caretPositionFromPoint = origPos;
    }
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(active.querySelector('mark')).not.toBeNull();
    expect(active.textContent?.replaceAll('\u200B', '')).not.toContain('==');

    // Enabling revealHighlightSyntax reveals raw `==` markers immediately on the active block.
    rerender(<MarkdownEditor value={sample} onChange={() => {}} revealHighlightSyntax />);
    expect(active.textContent?.replaceAll('\u200B', '')).toContain('==5km/4h/铺装路==');
  });

  test('hides all inline style syntax markers (**, *, ~, ~~, ==, code, link) by default when clicking inside', () => {
    const sample = '**加粗** *斜体* ~下划线~ ~~删除线~~ ==高亮== `代码` [链接](https://example.com)';
    const { container, rerender } = render(
      <MarkdownEditor value={sample} onChange={() => {}} />,
    );
    const row = container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!;
    const delSpan = row.querySelector<HTMLElement>('del span[data-rs]')!;
    const delText = delSpan.firstChild!;
    const docAny = document as unknown as Record<string, unknown>;
    const origRange = docAny.caretRangeFromPoint;
    const origPos = docAny.caretPositionFromPoint;
    docAny.caretPositionFromPoint = undefined;
    docAny.caretRangeFromPoint = () => {
      const r = document.createRange();
      r.setStart(delText, 1);
      r.collapse(true);
      return r;
    };
    try {
      fireEvent.click(row, { clientX: 160, clientY: 20 });
    } finally {
      docAny.caretRangeFromPoint = origRange;
      docAny.caretPositionFromPoint = origPos;
    }
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const hiddenText = active.textContent?.replaceAll('\u200B', '') ?? '';
    expect(hiddenText).not.toContain('~~');
    expect(hiddenText).not.toContain('**');
    expect(hiddenText).not.toContain('==');
    expect(hiddenText).not.toContain('`');
    expect(hiddenText).not.toContain('https://example.com');
    expect(active.querySelector('del')).not.toBeNull();
    expect(active.querySelector('strong')).not.toBeNull();
    expect(active.querySelector('mark')).not.toBeNull();

    // Toggling syntax reveal on reveals the active token's raw markers (`~~`).
    rerender(<MarkdownEditor value={sample} onChange={() => {}} revealHighlightSyntax />);
    expect(active.textContent?.replaceAll('\u200B', '')).toContain('~~删除线~~');
  });

  test('shows icon-only selection toolbar (format + copy + tag) and scrolls/flashes focusedAnnotation', async () => {
    let latest = '第一段普通文字\n\n这里是目标重点片段内容';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        onRequestTagSelection={() => {}}
      />,
    );

    // Trigger non-collapsed selection with non-zero rect so floating icon toolbar opens.
    const targetRow = container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"]')[1]!;
    const targetText = targetRow.querySelector<HTMLElement>('span[data-rs]')!.firstChild!;
    const r = document.createRange();
    r.setStart(targetText, 3);
    r.setEnd(targetText, 9);
    r.getBoundingClientRect = () =>
      ({ left: 120, top: 200, right: 240, bottom: 224, width: 120, height: 24, x: 120, y: 200, toJSON: () => ({}) });
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    const origGetRangeAt = sel.getRangeAt.bind(sel);
    sel.getRangeAt = () => r;
    document.dispatchEvent(new Event('selectionchange'));
    await act(async () => {
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
    });
    sel.getRangeAt = origGetRangeAt;

    const toolbar = document.querySelector<HTMLElement>('[data-md-selection-toolbar]');
    expect(toolbar).not.toBeNull();
    expect(toolbar?.textContent?.trim()).toBe(''); // icon-only: zero visible text labels
    for (const action of ['bold', 'italic', 'underline', 'strike', 'highlight', 'copy', 'tag']) {
      expect(toolbar?.querySelector(`[data-md-sel-action="${action}"]`)).not.toBeNull();
    }

    // Clicking bold icon formats selected text cleanly.
    fireEvent.click(toolbar!.querySelector('[data-md-sel-action="bold"]')!);
    expect(latest).toContain('**目标重点片段**');

    // focusedAnnotation scrolls the matched block into view and marks it flashing.
    let scrolled = false;
    const rowBeforeFocus = container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"]')[1]!;
    rowBeforeFocus.scrollIntoView = () => {
      scrolled = true;
    };
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        focusedAnnotation={{
          nonce: 101,
          annotation: {
            id: 'ann-1',
            docId: 'd1',
            tags: ['重点'],
            kind: 'text',
            excerpt: '目标重点片段',
            selectors: [{ kind: 'text', exact: '目标重点片段' }],
            createdAt: '',
            updatedAt: '',
          },
        }}
      />,
    );
    await act(async () => {
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
    });
    const rowAfter = container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"]')[1]!;
    expect(scrolled).toBe(true);
    expect(rowAfter.getAttribute('data-md-flash')).toBe('true');
  });

  test('hides TagTreeRail row counts when showCounts={false}', () => {
    const trie = buildPersonalDataTrie({
      persistedTagPaths: ['西藏/路线'],
      docs: [{ id: 'd1', tags: ['西藏/路线'], shared: false, pinned: false, archived: false, trashed: false }],
    });
    const { container } = render(
      <TagTreeRail
        mode="unified"
        showCounts={false}
        trie={trie}
        selectedTriePath={EDITOR_SYS_TRIE_PATHS.ALL}
        onSelectTriePath={() => {}}
      />,
    );
    expect(container.querySelectorAll('.qe-tree-count')).toHaveLength(0);
  });

  test('locks caret to the exact end of the aligned visual line when clicking far-right blank margin (Bear-style)', () => {
    window.getSelection()?.removeAllRanges();
    const md = '# 标题\n\n- 第一条较短内容\n- 第二条典型场景：PostgreSQL 与事件驱动\n\n末尾段落';
    const { container } = render(
      <MarkdownEditor value={md} onChange={() => {}} />,
    );
    const editorRoot = container.querySelector<HTMLElement>('.qe-editor')!;
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-block-index]'));
    expect(rows.length).toBe(3);

    // Mock vertical layout: heading (y 20-52), list (y 70-130 with two visual lines), tail paragraph (y 150-174).
    const mkRect = (left: number, top: number, right: number, bottom: number): DOMRect =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) });
    rows[0]!.getBoundingClientRect = () => mkRect(200, 20, 680, 52);
    rows[1]!.getBoundingClientRect = () => mkRect(200, 70, 680, 130);
    rows[2]!.getBoundingClientRect = () => mkRect(200, 150, 680, 174);
    const listLeaves = Array.from(rows[1]!.querySelectorAll<HTMLElement>('[data-rs][data-re]'));
    expect(listLeaves.length).toBe(2);
    listLeaves[0]!.getBoundingClientRect = () => mkRect(222, 72, 360, 96);
    listLeaves[1]!.getBoundingClientRect = () => mkRect(222, 102, 540, 126);

    // Click far-right blank margin (clientX=1100) aligned with line 2 of the list (clientY=114).
    fireEvent.click(editorRoot, { clientX: 1100, clientY: 114 });
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(active).not.toBeNull();
    const sel = window.getSelection()!;
    // Bullet markers (`- `) stay hidden by default in active edit mode (replaced by visual dot decor).
    const visibleListText = '第一条较短内容\n第二条典型场景：PostgreSQL 与事件驱动';
    expect(active.querySelectorAll('.qe-active-list-bullet').length).toBe(2);
    expect(active.textContent).toBe(visibleListText);
    // Caret must sit right at the end of line 2 (total visible length).
    const range = sel.getRangeAt(0);
    const beforeCaret = document.createRange();
    beforeCaret.selectNodeContents(active);
    beforeCaret.setEnd(range.startContainer, range.startOffset);
    expect(beforeCaret.toString().length).toBe(visibleListText.length);

    // Exit and click far-right blank margin aligned with line 1 (clientY=84): must stop at end of line 1!
    fireEvent.keyDown(active, { key: 'Escape' });
    const listRowAgain = container.querySelectorAll<HTMLElement>('[data-block-index]')[1]!;
    listRowAgain.getBoundingClientRect = () => mkRect(200, 70, 680, 130);
    const listLeavesAgain = Array.from(listRowAgain.querySelectorAll<HTMLElement>('[data-rs][data-re]'));
    listLeavesAgain[0]!.getBoundingClientRect = () => mkRect(222, 72, 360, 96);
    listLeavesAgain[1]!.getBoundingClientRect = () => mkRect(222, 102, 540, 126);

    fireEvent.click(editorRoot, { clientX: 1100, clientY: 84 });
    const active2 = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const r2 = window.getSelection()!.getRangeAt(0);
    const before2 = document.createRange();
    before2.selectNodeContents(active2);
    before2.setEnd(r2.startContainer, r2.startOffset);
    expect(before2.toString()).toBe('第一条较短内容');
  });

  test('hides bullet and todo syntax prefixes by default in active edit mode and reveals when revealHighlightSyntax=true', () => {
    let latest = '* 实时所见即所得\n* 纯图标工具栏';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.click(container.querySelector('.qe-block-row[data-kind="list"]')!);
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(active.querySelectorAll('.qe-active-list-bullet').length).toBe(2);
    expect(active.textContent?.replaceAll('\u200B', '')).not.toContain('*');

    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        revealHighlightSyntax
      />,
    );
    expect(active.querySelectorAll('.qe-active-list-bullet').length).toBe(0);
    expect(active.textContent).toContain('* 实时所见即所得');
  });

  test('applies upstream caret affinity when clicking far-right margin of a soft-wrapped visual line', () => {
    window.getSelection()?.removeAllRanges();
    const md = '气泡文床是一个简洁的 Markdown 知识空间。你可以在这里记录灵感、规划待办、沉淀资料。';
    const splitIdx = md.indexOf('感');
    expect(splitIdx).toBeGreaterThan(0);

    const { container } = render(<MarkdownEditor value={md} onChange={() => {}} />);
    const editorRoot = container.querySelector<HTMLElement>('.qe-editor')!;
    const row = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
    const mkRect = (left: number, top: number, right: number, bottom: number): DOMRect =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) });
    row.getBoundingClientRect = () => mkRect(200, 40, 680, 96);

    const rangeProto = Object.getPrototypeOf(document.createRange()) as Range;
    const origGetClientRectsDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getClientRects');
    const origGetBoundingDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getBoundingClientRect');
    rangeProto.getClientRects = function () {
      return [mkRect(200, 40, 680, 64), mkRect(200, 68, 520, 92)] as unknown as DOMRectList;
    };
    rangeProto.getBoundingClientRect = function () {
      return this.startOffset < splitIdx
        ? mkRect(200 + this.startOffset * 10, 40, 210 + this.startOffset * 10, 64)
        : mkRect(200 + (this.startOffset - splitIdx) * 10, 68, 210 + (this.startOffset - splitIdx) * 10, 92);
    };

    const sel = window.getSelection()! as Selection & {
      modify?: (alter: string, direction: string, granularity: string) => void;
    };
    const origModify = sel.modify;
    const modifyCalls: Array<{ args: [string, string, string]; fromOffset: number }> = [];
    sel.modify = (alter: string, direction: string, granularity: string) => {
      const r = sel.getRangeAt(0);
      const fromOffset = r.startOffset;
      modifyCalls.push({ args: [alter, direction, granularity], fromOffset });
      if (alter === 'move' && direction === 'forward' && granularity === 'lineboundary') {
        const nextR = document.createRange();
        nextR.setStart(r.startContainer, Math.min(splitIdx, fromOffset + 1));
        nextR.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextR);
      }
    };

    try {
      // Click far-right blank margin aligned with wrapped visual line 1 (ending at `灵`).
      fireEvent.click(editorRoot, { clientX: 980, clientY: 52 });
      const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
      expect(active).not.toBeNull();
      expect(modifyCalls.length).toBeGreaterThan(0);
      expect(modifyCalls[0]).toEqual({
        args: ['move', 'forward', 'lineboundary'],
        fromOffset: splitIdx - 1,
      });
      const finalRange = sel.getRangeAt(0);
      const before = document.createRange();
      before.selectNodeContents(active);
      before.setEnd(finalRange.startContainer, finalRange.startOffset);
      expect(before.toString()).toBe(md.slice(0, splitIdx));
      expect(before.toString().endsWith('灵')).toBe(true);

      // Navigating with ArrowLeft must clear upstream affinity so subsequent paints don't snap back.
      const beforeArrowCount = modifyCalls.length;
      fireEvent.keyDown(active, { key: 'ArrowLeft' });
      expect(modifyCalls.length).toBe(beforeArrowCount);
    } finally {
      if (origGetClientRectsDesc) Object.defineProperty(rangeProto, 'getClientRects', origGetClientRectsDesc);
      else Reflect.deleteProperty(rangeProto, 'getClientRects');
      if (origGetBoundingDesc) Object.defineProperty(rangeProto, 'getBoundingClientRect', origGetBoundingDesc);
      else Reflect.deleteProperty(rangeProto, 'getBoundingClientRect');
      sel.modify = origModify;
    }
  });

  test('supports horizontal image alignment (left/center/right) and full-width toggle via icon bar', () => {
    let latest = '![插画](/welcome-hero.jpg)<!-- {"width":420} -->';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    // Images default to horizontal center without requiring extra metadata.
    expect(container.querySelector('[data-md-image]')?.getAttribute('data-align')).toBe('center');
    fireEvent.click(container.querySelector('[data-md-image-align="left"]')!);
    sync();
    expect(latest).toBe('![插画](/welcome-hero.jpg)<!-- {"width":420,"align":"left"} -->');
    expect(container.querySelector('[data-md-image]')?.getAttribute('data-align')).toBe('left');

    fireEvent.click(container.querySelector('[data-md-image-align="right"]')!);
    sync();
    expect(latest).toBe('![插画](/welcome-hero.jpg)<!-- {"width":420,"align":"right"} -->');
    expect(container.querySelector('[data-md-image]')?.getAttribute('data-align')).toBe('right');

    fireEvent.click(container.querySelector('[data-md-image-full-width]')!);
    sync();
    expect(latest).toBe('![插画](/welcome-hero.jpg)<!-- {"fullWidth":true} -->');
    expect(container.querySelector('[data-md-image]')?.getAttribute('data-full-width')).toBe('true');

    fireEvent.click(container.querySelector('[data-md-image-align="center"]')!);
    sync();
    expect(latest).toBe('![插画](/welcome-hero.jpg)');
  });

  test('restores previous width and alignment when toggling full-width off, or shrinks cleanly when none was saved', () => {
    let latest = '![插画](/welcome-hero.jpg)<!-- {"width":420,"align":"left"} -->';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    // Toggle full-width ON -> keeps clean Bear fullWidth metadata
    fireEvent.click(container.querySelector('[data-md-image-full-width]')!);
    sync();
    expect(latest).toBe('![插画](/welcome-hero.jpg)<!-- {"fullWidth":true} -->');
    expect(container.querySelector('[data-md-image-full-width]')?.getAttribute('aria-label')).toBe('缩回原宽');

    // Toggle full-width OFF -> restores prior width + align instead of staying stuck at naturalWidth
    fireEvent.click(container.querySelector('[data-md-image-full-width]')!);
    sync();
    expect(latest).toBe('![插画](/welcome-hero.jpg)<!-- {"width":420,"align":"left"} -->');

    // Freshly mounted full-width image with no prior width -> falls back to explicit shrink width
    latest = '![插画](/welcome-hero.jpg)<!-- {"fullWidth":true} -->';
    const fresh = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.click(fresh.container.querySelector('[data-md-image-full-width]')!);
    expect(latest).toBe('![插画](/welcome-hero.jpg)<!-- {"width":480} -->');
  });

  test('keeps activeTagDraft visually highlighted via CSS Custom Highlight API until closed', () => {
    const g = globalThis as unknown as {
      CSS?: { highlights?: { set: (k: string, h: unknown) => void; delete: (k: string) => void } };
      Highlight?: new (...ranges: Range[]) => unknown;
    };
    const origCSS = g.CSS;
    const origHighlight = g.Highlight;
    const highlights = new Map<string, unknown>();
    g.CSS = {
      highlights: {
        set: (k, h) => {
          highlights.set(k, h);
        },
        delete: (k) => {
          highlights.delete(k);
        },
      },
    };
    g.Highlight = class FakeHighlight {
      ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    };
    try {
      const md = '气泡文床支持多端实时协同的 Markdown 知识空间。';
      const exact = '多端实时协同';
      const start = md.indexOf(exact);
      const { rerender } = render(
        <MarkdownEditor
          value={md}
          onChange={() => {}}
          activeTagDraft={{
            kind: 'text',
            excerpt: exact,
            selectors: [{ kind: 'text', exact, startOffset: start, endOffset: start + exact.length }],
          }}
        />,
      );
      expect(highlights.has('qe-pending-selection')).toBe(true);
      rerender(<MarkdownEditor value={md} onChange={() => {}} activeTagDraft={null} />);
      expect(highlights.has('qe-pending-selection')).toBe(false);
    } finally {
      g.CSS = origCSS;
      g.Highlight = origHighlight;
    }
  });

  test('applies custom measureWidth CSS variable for per-note and full-width layouts', () => {
    const { container, rerender } = render(
      <MarkdownEditor value="测试宽度" onChange={() => {}} measureWidth={980} />,
    );
    const root = container.querySelector<HTMLElement>('.qe-editor')!;
    expect(root.style.getPropertyValue('--qe-measure')).toBe('980px');

    rerender(<MarkdownEditor value="测试宽度" onChange={() => {}} measureWidth="full" />);
    expect(root.style.getPropertyValue('--qe-measure')).toBe('100%');
  });

  test('renders fenced ```whiteboard blocks as interactive whiteboard canvas and deletes cleanly', () => {
    let latest = '前面\n\n```whiteboard\n{"v":1,"h":300,"strokes":[{"c":"ink","w":2,"t":"pen","p":[10,20,40,60]}]}\n```\n\n后面';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(container.querySelector('[data-md-whiteboard]')).not.toBeNull();
    expect(container.querySelector('canvas')).not.toBeNull();
    // Clear button removes strokes cleanly into valid fenced whiteboard markdown.
    fireEvent.click(container.querySelector('button[aria-label="清空白板"]')!);
    expect(latest).toContain('```whiteboard\n{"v":1,"h":300,"strokes":[]}\n```');
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.click(container.querySelector('[data-md-whiteboard-delete]')!);
    expect(latest).toBe('前面\n\n后面');
  });

  test('formats multi-block selection preserving prefixes, keeps selection & active state, and toggles off cleanly', async () => {
    let latest = '## 标题\n\n第一段文字\n\n第二段文字';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        onRequestTagSelection={() => {}}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
          onRequestTagSelection={() => {}}
        />,
      );

    const mkRect = (left: number, top: number, right: number, bottom: number): DOMRect =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) });
    const rangeProto = Object.getPrototypeOf(document.createRange()) as Range;
    const origGetClientRectsDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getClientRects');
    const origGetBoundingDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getBoundingClientRect');
    rangeProto.getClientRects = () =>
      [mkRect(120, 120, 260, 144), mkRect(120, 200, 260, 224)] as unknown as DOMRectList;
    rangeProto.getBoundingClientRect = () => mkRect(120, 120, 260, 224);

    try {
      const rows = container.querySelectorAll<HTMLElement>('[data-block-index]');
      const startText = rows[0]!.querySelector<HTMLElement>('span[data-rs]')!.firstChild!;
      const endText = rows[2]!.querySelector<HTMLElement>('span[data-rs]')!.firstChild!;
      const sel = window.getSelection()!;
      const r = document.createRange();
      r.setStart(startText, 0);
      r.setEnd(endText, endText.textContent!.length);
      sel.removeAllRanges();
      sel.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      });

      const toolbar = document.querySelector<HTMLElement>('[data-md-selection-toolbar]')!;
      expect(toolbar).not.toBeNull();
      // Anchors above the topmost line rect (120 - 10 = 110px), not the bounding box center.
      expect(toolbar.style.top).toBe('110px');
      const boldBtn = toolbar.querySelector<HTMLButtonElement>('[data-md-sel-action="bold"]')!;
      const italicBtn = toolbar.querySelector<HTMLButtonElement>('[data-md-sel-action="italic"]')!;
      expect(boldBtn.getAttribute('aria-pressed')).toBe('false');

      // Pointerdown on the toolbar button must NOT unmount toolbar before click fires.
      fireEvent.pointerDown(boldBtn);
      expect(document.querySelector('[data-md-selection-toolbar]')).not.toBeNull();
      fireEvent.click(boldBtn);
      sync();
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      });

      expect(latest).toBe('## **标题**\n\n**第一段文字**\n\n**第二段文字**');
      expect(sel.isCollapsed).toBe(false);
      expect(document.querySelector('[data-md-selection-toolbar]')).not.toBeNull();
      expect(
        document.querySelector('[data-md-sel-action="bold"]')?.getAttribute('aria-pressed'),
      ).toBe('true');
      // Bold `**` must never falsely trigger italic `*`.
      expect(italicBtn.getAttribute('aria-pressed')).toBe('false');

      // Clicking bold a second time unwraps all selected blocks cleanly.
      fireEvent.click(document.querySelector('[data-md-sel-action="bold"]')!);
      sync();
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      });
      expect(latest).toBe('## 标题\n\n第一段文字\n\n第二段文字');
      expect(
        document.querySelector('[data-md-sel-action="bold"]')?.getAttribute('aria-pressed'),
      ).toBe('false');
    } finally {
      if (origGetClientRectsDesc) Object.defineProperty(rangeProto, 'getClientRects', origGetClientRectsDesc);
      else Reflect.deleteProperty(rangeProto, 'getClientRects');
      if (origGetBoundingDesc) Object.defineProperty(rangeProto, 'getBoundingClientRect', origGetBoundingDesc);
      else Reflect.deleteProperty(rangeProto, 'getBoundingClientRect');
      window.getSelection()?.removeAllRanges();
    }
  });

  test('suppresses selection toolbar during drag and promotes active-block drag smoothly across paragraphs', async () => {
    const md = '第一段简介内容\n\n第二段说明文字';
    const { container } = render(
      <MarkdownEditor value={md} onChange={() => {}} onRequestTagSelection={() => {}} />,
    );
    const mkRect = (left: number, top: number, right: number, bottom: number): DOMRect =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) });
    const rangeProto = Object.getPrototypeOf(document.createRange()) as Range;
    const origGetClientRectsDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getClientRects');
    const origGetBoundingDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getBoundingClientRect');
    rangeProto.getClientRects = () => [mkRect(100, 120, 320, 144)] as unknown as DOMRectList;
    rangeProto.getBoundingClientRect = () => mkRect(100, 120, 320, 144);

    try {
      const initialRows = container.querySelectorAll<HTMLElement>('[data-block-index]');
      initialRows[0]!.getBoundingClientRect = () => mkRect(100, 120, 420, 160);
      initialRows[1]!.getBoundingClientRect = () => mkRect(100, 176, 420, 216);

      // Click inside paragraph 2 so ActiveLiveBlock mounts (contentEditable boundary).
      fireEvent.click(initialRows[1]!, { clientX: 410, clientY: 196 });
      const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
      expect(active).not.toBeNull();
      const activeRow = container.querySelector<HTMLElement>('[data-active-block-index="1"]')!;
      const p1Row = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
      p1Row.getBoundingClientRect = () => mkRect(100, 120, 420, 160);
      activeRow.getBoundingClientRect = () => mkRect(100, 176, 420, 216);

      // Start dragging from end of active paragraph 2 up to left margin of paragraph 1.
      fireEvent.pointerDown(active, { button: 0, buttons: 1, clientX: 410, clientY: 196 });
      fireEvent.pointerMove(window, { buttons: 1, clientX: 80, clientY: 140 });
      document.dispatchEvent(new Event('selectionchange'));
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      });

      // ActiveLiveBlock must have yielded to flat rendered DOM and toolbar must stay hidden mid-drag.
      expect(container.querySelector('[data-md-block-active-input]')).toBeNull();
      expect(document.querySelector('[data-md-selection-toolbar]')).toBeNull();
      const sel = window.getSelection()!;
      expect(sel.isCollapsed).toBe(false);
      expect(sel.toString()).toContain('第一段简介内容');
      expect(sel.toString()).toContain('第二段说明文字');

      // On pointerup, toolbar appears cleanly with format buttons AND the tag button.
      fireEvent.pointerUp(window, { button: 0, buttons: 0, clientX: 80, clientY: 140 });
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      });
      const toolbar = document.querySelector<HTMLElement>('[data-md-selection-toolbar]');
      expect(toolbar).not.toBeNull();
      expect(toolbar?.querySelector('[data-md-selection-tag-fab]')).not.toBeNull();
    } finally {
      if (origGetClientRectsDesc) Object.defineProperty(rangeProto, 'getClientRects', origGetClientRectsDesc);
      else Reflect.deleteProperty(rangeProto, 'getClientRects');
      if (origGetBoundingDesc) Object.defineProperty(rangeProto, 'getBoundingClientRect', origGetBoundingDesc);
      else Reflect.deleteProperty(rangeProto, 'getBoundingClientRect');
      window.getSelection()?.removeAllRanges();
    }
  });

  test('cleanly bolds partially-bolded multi-paragraph selection without emitting broken **** markers', async () => {
    let latest =
      '**气泡文床**是一个简洁、私密、支持多端实时协同的 **Markdown** 知识空间。\n\n这份欢迎笔记本身就可以直接编辑和体验。';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    const mkRect = (left: number, top: number, right: number, bottom: number): DOMRect =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) });
    const rangeProto = Object.getPrototypeOf(document.createRange()) as Range;
    const origGetClientRectsDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getClientRects');
    const origGetBoundingDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getBoundingClientRect');
    rangeProto.getClientRects = () => [mkRect(100, 120, 320, 144)] as unknown as DOMRectList;
    rangeProto.getBoundingClientRect = () => mkRect(100, 120, 320, 144);

    try {
      const rows = container.querySelectorAll<HTMLElement>('[data-block-index]');
      // Simulate browser selection starting inside rendered `<strong>气泡文床</strong>` (data-rs="2")
      const startText = rows[0]!.querySelector<HTMLElement>('strong span[data-rs]')!.firstChild!;
      const endText = rows[1]!.querySelector<HTMLElement>('span[data-rs]')!.firstChild!;
      const sel = window.getSelection()!;
      const r = document.createRange();
      r.setStart(startText, 0);
      r.setEnd(endText, endText.textContent!.length);
      sel.removeAllRanges();
      sel.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      });

      fireEvent.click(document.querySelector('[data-md-sel-action="bold"]')!);
      sync();
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      });
      expect(latest).not.toContain('****');
      expect(latest).toBe(
        '**气泡文床是一个简洁、私密、支持多端实时协同的 Markdown 知识空间。**\n\n**这份欢迎笔记本身就可以直接编辑和体验。**',
      );
      expect(
        document.querySelector('[data-md-sel-action="bold"]')?.getAttribute('aria-pressed'),
      ).toBe('true');

      // Second click cleanly unbolds both paragraphs back to plain text.
      fireEvent.click(document.querySelector('[data-md-sel-action="bold"]')!);
      sync();
      await act(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
        await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      });
      expect(latest).toBe(
        '气泡文床是一个简洁、私密、支持多端实时协同的 Markdown 知识空间。\n\n这份欢迎笔记本身就可以直接编辑和体验。',
      );
    } finally {
      if (origGetClientRectsDesc) Object.defineProperty(rangeProto, 'getClientRects', origGetClientRectsDesc);
      else Reflect.deleteProperty(rangeProto, 'getClientRects');
      if (origGetBoundingDesc) Object.defineProperty(rangeProto, 'getBoundingClientRect', origGetBoundingDesc);
      else Reflect.deleteProperty(rangeProto, 'getBoundingClientRect');
      window.getSelection()?.removeAllRanges();
    }
  });

  test('clears is-drag-image cleanly on dragleave, Escape, dragend, and ignores non-file drags', () => {
    const { container } = render(
      <MarkdownEditor
        value={'# 标题\n\n正文段落'}
        onChange={() => {}}
        onUploadImage={async () => ({ url: '/api/uploads/files/test.png' })}
      />,
    );
    const editor = container.querySelector<HTMLElement>('.qe-editor')!;
    const block = container.querySelector<HTMLElement>('[data-block-index="0"]')!;

    // Non-file drag must never show drag-image visual
    fireEvent.dragEnter(editor, { dataTransfer: { types: ['text/plain'] } });
    expect(editor.classList.contains('is-drag-image')).toBe(false);

    // File drag entering editor & child clears properly when leaving to null relatedTarget
    fireEvent.dragEnter(editor, { dataTransfer: { types: ['Files'] } });
    fireEvent.dragEnter(block, { dataTransfer: { types: ['Files'] } });
    expect(editor.classList.contains('is-drag-image')).toBe(true);
    fireEvent.dragLeave(block, { dataTransfer: { types: ['Files'] }, relatedTarget: null });
    expect(editor.classList.contains('is-drag-image')).toBe(false);

    // Escape key safety reset
    fireEvent.dragOver(editor, { dataTransfer: { types: ['Files'] } });
    expect(editor.classList.contains('is-drag-image')).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(editor.classList.contains('is-drag-image')).toBe(false);

    // Window dragend safety reset
    fireEvent.dragOver(editor, { dataTransfer: { types: ['Files'] } });
    expect(editor.classList.contains('is-drag-image')).toBe(true);
    act(() => {
      window.dispatchEvent(new Event('dragend'));
    });
    expect(editor.classList.contains('is-drag-image')).toBe(false);

    // Window blur safety reset
    fireEvent.dragOver(editor, { dataTransfer: { types: ['Files'] } });
    expect(editor.classList.contains('is-drag-image')).toBe(true);
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(editor.classList.contains('is-drag-image')).toBe(false);
  });

  test('keeps image DOM node mounted when blocks are inserted above it and uses sync decoding', () => {
    const initial = '# 欢迎\n\n![封面](/welcome-hero.jpg)\n\n正文';
    const { container, rerender } = render(
      <MarkdownEditor value={initial} onChange={() => {}} />,
    );
    const imgBefore = container.querySelector<HTMLImageElement>('img[src="/welcome-hero.jpg"]')!;
    expect(imgBefore).not.toBeNull();
    expect(imgBefore.getAttribute('decoding')).toBe('sync');

    const withInsertedBlock = '# 欢迎\n\n新增段落\n\n![封面](/welcome-hero.jpg)\n\n正文';
    rerender(<MarkdownEditor value={withInsertedBlock} onChange={() => {}} />);
    const imgAfter = container.querySelector<HTMLImageElement>('img[src="/welcome-hero.jpg"]')!;
    expect(imgAfter).toBe(imgBefore);
  });

  test('keeps checked todo strikethrough wrapper active when caret enters todo list block', () => {
    const md = '- [x] 完成登录\n- [ ] 写笔记';
    const { container } = render(<MarkdownEditor value={md} onChange={() => {}} />);
    const todoText = container.querySelector<HTMLElement>('.qe-todo-text')!;
    fireEvent.click(todoText);
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(active.getAttribute('data-block-cls')).toBe('todo');
    const checkedSpan = active.querySelector('.qe-active-todo-checked');
    expect(checkedSpan).not.toBeNull();
    expect(checkedSpan?.textContent).toContain('完成登录');
  });

  test('does not spawn a virtual empty line when clicking beside an image block', () => {
    const md = '# 欢迎\n\n![封面](/welcome-hero.jpg)\n\n正文';
    const handleRef = { current: null as import('../src/MarkdownEditor.tsx').MarkdownEditorHandle | null };
    const { container } = render(
      <MarkdownEditor value={md} onChange={() => {}} editorRef={handleRef} />,
    );
    const imgRow = container.querySelector<HTMLElement>('[data-kind="image"]')!;
    const origRectDesc = Object.getOwnPropertyDescriptor(imgRow, 'getBoundingClientRect');
    imgRow.getBoundingClientRect = () =>
      ({ top: 100, bottom: 300, left: 200, right: 600, width: 400, height: 200, x: 200, y: 100, toJSON: () => {} }) as DOMRect;
    try {
      act(() => {
        handleRef.current?.focusAtPoint?.(40, 180);
      });
      expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
      expect(container.querySelector('[data-md-block-active-input]')).toBeNull();
    } finally {
      if (origRectDesc) Object.defineProperty(imgRow, 'getBoundingClientRect', origRectDesc);
      else Reflect.deleteProperty(imgRow, 'getBoundingClientRect');
    }
  });

  test('renders multi-image Bear line as side-by-side ImageBlocks instead of raw URLs and opens gallery', () => {
    const md =
      '# 西藏\n\n![](/api/uploads/files/EHDAihUaPz93tESbuLvDie3t.jpg)<!-- {"width":382} -->![](/api/uploads/files/mj24EVBXLSsn-HYR5dMkjLjn.jpg)<!-- {"width":352} -->\n\n![雪山](/api/uploads/files/snow.jpg)';
    const opened: Array<{ src: string; galleryIndex: number }> = [];
    const { container } = render(
      <MarkdownEditor
        value={md}
        onChange={() => {}}
        onOpenGallery={(info) => opened.push({ src: info.src, galleryIndex: info.galleryIndex })}
      />,
    );

    const row = container.querySelector('.qe-image-row');
    expect(row).not.toBeNull();
    expect(container.textContent).not.toContain('/api/uploads/files/EHDAihUaPz93tESbuLvDie3t.jpg');
    expect(container.querySelectorAll('img')).toHaveLength(3);

    const galleryBtns = container.querySelectorAll<HTMLButtonElement>('[data-md-image-gallery]');
    expect(galleryBtns).toHaveLength(3);
    fireEvent.click(galleryBtns[1]!);
    fireEvent.click(galleryBtns[2]!);
    expect(opened).toEqual([
      { src: '/api/uploads/files/mj24EVBXLSsn-HYR5dMkjLjn.jpg', galleryIndex: 1 },
      { src: '/api/uploads/files/snow.jpg', galleryIndex: 2 },
    ]);

    const imgs = extractMarkdownImages(md);
    expect(imgs).toHaveLength(3);
    let idx = 0;
    const { container: gContainer, rerender: gRerender } = render(
      <ImageGalleryCarousel
        images={imgs}
        activeIndex={idx}
        onActiveIndexChange={(next) => {
          idx = next;
        }}
      />,
    );
    expect(gContainer.querySelector('[data-gallery-counter]')?.textContent).toBe('1 / 3');
    fireEvent.click(gContainer.querySelector('[data-gallery-next]')!);
    expect(idx).toBe(1);
    gRerender(
      <ImageGalleryCarousel
        images={imgs}
        activeIndex={idx}
        onActiveIndexChange={(next) => {
          idx = next;
        }}
      />,
    );
    expect(gContainer.querySelector('[data-gallery-counter]')?.textContent).toBe('2 / 3');
    fireEvent.click(gContainer.querySelector('[data-gallery-thumb-index="2"]')!);
    expect(idx).toBe(2);
  });

  test('positions gallery filmstrip immediately at opened photo and restores saved scroll offset', () => {
    const imgs = Array.from({ length: 12 }, (_, i) => ({
      key: `/img/${i}.jpg#0`,
      src: `/img/${i}.jpg`,
      alt: `图 ${i + 1}`,
      blockIndex: i,
      occurrence: 0,
    }));
    const storageKey = 'test-gallery-scroll-doc1';
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({ scrollLeft: 412, lastIndex: 6 }),
    );
    const { container, unmount } = render(
      <ImageGalleryCarousel
        images={imgs}
        activeIndex={6}
        scrollStorageKey={storageKey}
        onActiveIndexChange={() => {}}
      />,
    );
    const strip = container.querySelector<HTMLElement>('[data-gallery-filmstrip]')!;
    Object.defineProperty(strip, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(strip, 'scrollWidth', { value: 1200, configurable: true });
    const targetThumb = container.querySelector<HTMLElement>('[data-gallery-thumb-index="6"]')!;
    Object.defineProperty(targetThumb, 'offsetLeft', { value: 480, configurable: true });
    Object.defineProperty(targetThumb, 'offsetWidth', { value: 56, configurable: true });
    unmount();

    // Re-open with a DIFFERENT photo (index 9): must snap straight to photo 9 instead of staying at 0/412
    const origCW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origSW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    const origOL = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft');
    const origOW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.hasAttribute?.('data-gallery-filmstrip') ? 300 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return this.hasAttribute?.('data-gallery-filmstrip') ? 1200 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
      configurable: true,
      get() {
        const attr = this.getAttribute?.('data-gallery-thumb-index');
        return attr !== null && attr !== undefined ? Number(attr) * 64 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get() { return this.hasAttribute?.('data-gallery-thumb-index') ? 56 : 0; },
    });
    try {
      const r1 = render(
        <ImageGalleryCarousel
          images={imgs}
          activeIndex={9}
          scrollStorageKey={storageKey}
          onActiveIndexChange={() => {}}
        />,
      );
      const strip1 = r1.container.querySelector<HTMLElement>('[data-gallery-filmstrip]')!;
      // Center of thumb 9 (offsetLeft=576, w=56) in 300px viewport = 576 - (300-56)/2 = 454
      expect(strip1.scrollLeft).toBe(454);
      // User scrolls slightly off-center while still viewing photo 9, then closes gallery
      strip1.scrollLeft = 420;
      fireEvent.scroll(strip1);
      r1.unmount();

      // Re-open with photo 9 -> restores exact saved offset 420
      const r2 = render(
        <ImageGalleryCarousel
          images={imgs}
          activeIndex={9}
          scrollStorageKey={storageKey}
          onActiveIndexChange={() => {}}
        />,
      );
      const strip2 = r2.container.querySelector<HTMLElement>('[data-gallery-filmstrip]')!;
      expect(strip2.scrollLeft).toBe(420);
      r2.unmount();

      // Re-open with a DIFFERENT photo (index 2) -> snaps immediately to center photo 2 (128 - 122 = 6)
      const r3 = render(
        <ImageGalleryCarousel
          images={imgs}
          activeIndex={2}
          scrollStorageKey={storageKey}
          onActiveIndexChange={() => {}}
        />,
      );
      const strip3 = r3.container.querySelector<HTMLElement>('[data-gallery-filmstrip]')!;
      expect(strip3.scrollLeft).toBe(6);
      r3.unmount();
    } finally {
      if (origCW) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origCW);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (origSW) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', origSW);
      else delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
      if (origOL) Object.defineProperty(HTMLElement.prototype, 'offsetLeft', origOL);
      else delete (HTMLElement.prototype as { offsetLeft?: number }).offsetLeft;
      if (origOW) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOW);
      else delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
      window.localStorage.removeItem(storageKey);
    }
  });

  test('renders video embeds via VideoBlock with hover-only custom controls and excludes them from photo gallery', () => {
    const md = '# 旅行\n\n![封面](/api/uploads/files/cover.jpg)\n\n![日照金山](/api/uploads/files/sunrise.mp4)<!-- {"width":520} -->';
    let latest = md;
    const { container } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    const videoBox = container.querySelector<HTMLElement>('[data-md-video]');
    expect(videoBox).not.toBeNull();
    const videoEl = container.querySelector<HTMLVideoElement>('video');
    expect(videoEl).not.toBeNull();
    expect(videoEl?.hasAttribute('controls')).toBe(false);
    expect(container.querySelector('[data-md-video-controls]')).not.toBeNull();
    // Photo gallery must exclude videos
    const galleryImgs = extractMarkdownImages(md);
    expect(galleryImgs).toHaveLength(1);
    expect(galleryImgs[0]?.src).toBe('/api/uploads/files/cover.jpg');

    // Speed cycle works
    const rateBtn = container.querySelector<HTMLButtonElement>('.qe-video-rate')!;
    expect(rateBtn.textContent).toBe('1×');
    fireEvent.click(rateBtn);
    expect(rateBtn.textContent).toBe('1.25×');

    // Delete removes video cleanly
    fireEvent.click(container.querySelector('[data-md-video-delete]')!);
    expect(latest).not.toContain('sunrise.mp4');
  });

  test('supports hand-drawn whiteboard shapes, arrows, and safe image embeds roundtrip', async () => {
    const initial =
      '```whiteboard\n{"v":1,"h":320,"strokes":[],"shapes":[{"id":7,"k":"rect","x1":20,"y1":30,"x2":140,"y2":110,"c":"#6aa8f8","w":2},{"id":8,"k":"arrow","x1":140,"y1":70,"x2":260,"y2":70,"c":"ink","w":2}],"images":[{"id":9,"src":"/api/uploads/files/pic.png","x":30,"y":120,"w":180,"h":120},{"id":10,"src":"javascript:alert(1)","x":0,"y":0,"w":100,"h":100}]}\n```';
    let latest = initial;
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        onUploadImage={async () => ({ url: '/api/uploads/files/dropped.png', alt: 'dropped' })}
      />,
    );
    expect(container.querySelector('[data-wb-tool="select"]')).not.toBeNull();
    expect(container.querySelector('[data-wb-tool="rect"]')).not.toBeNull();
    expect(container.querySelector('[data-wb-tool="ellipse"]')).not.toBeNull();
    expect(container.querySelector('[data-wb-tool="diamond"]')).not.toBeNull();
    expect(container.querySelector('[data-wb-tool="arrow"]')).not.toBeNull();
    expect(container.querySelector('[data-wb-tool="image"]')).not.toBeNull();

    // Unsafe javascript: image URL must be stripped when clearing/serializing or parsing
    const { parseWhiteboardBlock } = await import('../src/WhiteboardBlock.tsx');
    const parsed = parseWhiteboardBlock(initial);
    expect(parsed.shapes).toHaveLength(2);
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images?.[0]?.src).toBe('/api/uploads/files/pic.png');

    // Round 7: 4-backtick closer accepted by CommonMark / isWhiteboardCodeBlock must not wipe strokes
    const fourBacktickClose = '```whiteboard\n{"v":1,"h":400,"strokes":[{"c":"ink","w":2,"t":"pen","p":[0,0,10,10]}]}\n````';
    const parsed4 = parseWhiteboardBlock(fourBacktickClose);
    expect(parsed4.h).toBe(400);
    expect(parsed4.strokes).toHaveLength(1);

    // Drawing a sketchy arrow via pointer drag commits a new arrow shape
    fireEvent.click(container.querySelector('[data-wb-tool="arrow"]')!);
    const canvas = container.querySelector('canvas')!;
    const origRectDesc = Object.getOwnPropertyDescriptor(canvas, 'getBoundingClientRect');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 600, bottom: 320, width: 600, height: 320, x: 0, y: 0, toJSON: () => {} }) as DOMRect;
    try {
      fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 50, clientY: 60 });
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 200, clientY: 120 });
      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 200, clientY: 120 });
    } finally {
      if (origRectDesc) Object.defineProperty(canvas, 'getBoundingClientRect', origRectDesc);
      else Reflect.deleteProperty(canvas, 'getBoundingClientRect');
    }
    const updated = parseWhiteboardBlock(latest);
    expect(updated.shapes).toHaveLength(3);
    expect(updated.shapes?.[2]).toMatchObject({ k: 'arrow', x1: 50, y1: 60, x2: 200, y2: 120 });

    // Paste image straight into whiteboard uploads & switches to select tool
    const wb = container.querySelector('[data-md-whiteboard]')!;
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        onUploadImage={async () => ({ url: '/api/uploads/files/dropped.png', alt: 'dropped' })}
      />,
    );
    const pngFile = new File([new Uint8Array([1, 2, 3])], 'note.png', { type: 'image/png' });
    const OrigImage = globalThis.Image;
    class MockImage {
      naturalWidth = 320;
      naturalHeight = 200;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;
    try {
      await act(async () => {
        fireEvent.paste(wb, {
          clipboardData: {
            items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
            files: [pngFile],
          },
        });
        await new Promise((r) => setTimeout(r, 20));
      });
    } finally {
      globalThis.Image = OrigImage;
    }
    const afterPaste = parseWhiteboardBlock(latest);
    expect(afterPaste.images?.some((im) => im.src === '/api/uploads/files/dropped.png')).toBe(true);
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
        onUploadImage={async () => ({ url: '/api/uploads/files/dropped.png', alt: 'dropped' })}
      />,
    );

    // Three view modes: note -> editor -> fullscreen (portaled to document.body) -> Escape exits
    fireEvent.click(container.querySelector('[data-wb-mode="editor"]')!);
    expect(document.body.querySelector('[data-wb-editor-overlay]')).not.toBeNull();
    expect(document.body.querySelector('[data-md-whiteboard]')?.getAttribute('data-view-mode')).toBe('editor');
    fireEvent.click(document.body.querySelector('[data-wb-fullscreen]')!);
    expect(document.body.querySelector('[data-wb-fullscreen-overlay]')).not.toBeNull();
    expect(document.body.querySelector('[data-md-whiteboard]')?.getAttribute('data-fullscreen')).toBe('true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.body.querySelector('[data-wb-fullscreen-overlay]')).toBeNull();
    expect(document.body.querySelector('[data-wb-editor-overlay]')).toBeNull();

    // Curved arrow quadratic control point roundtrips cleanly; straight arrows stay compact
    const { WhiteboardBlock, serializeWhiteboardBlock } = await import('../src/WhiteboardBlock.tsx');
    const curvedRaw = serializeWhiteboardBlock({
      v: 1,
      h: 320,
      strokes: [],
      shapes: [
        { id: 11, k: 'arrow', x1: 20, y1: 40, x2: 200, y2: 120, cx: 110, cy: 10, c: '#6aa8f8', w: 2 },
        { id: 12, k: 'arrow', x1: 20, y1: 160, x2: 200, y2: 160, c: 'ink', w: 2 },
      ],
    });
    const curvedParsed = parseWhiteboardBlock(curvedRaw);
    expect(curvedParsed.shapes?.[0]?.cx).toBe(110);
    expect(curvedParsed.shapes?.[0]?.cy).toBe(10);
    expect(curvedParsed.shapes?.[1]?.cx).toBeUndefined();
    expect(curvedParsed.shapes?.[1]?.cy).toBeUndefined();

    // Pasted image auto-selects and shows inline contextual frame micro-bar right beside it
    expect(container.querySelector('[data-wb-tool="pan"]')).not.toBeNull();
    const inlineBar = container.querySelector('[data-wb-inline-bar]');
    expect(inlineBar).not.toBeNull();
    fireEvent.click(inlineBar!.querySelector('[data-wb-image-frame="polaroid"]')!);
    const framed = parseWhiteboardBlock(latest);
    expect(framed.images?.find((im) => im.src === '/api/uploads/files/dropped.png')?.frame).toBe('polaroid');

    // Arrow head variants, line dash styles, image frames, and infinite camera origin roundtrip cleanly
    const richRaw = serializeWhiteboardBlock({
      v: 1,
      h: 320,
      vx: 420,
      vy: -180,
      strokes: [],
      shapes: [
        { id: 21, k: 'arrow', x1: 0, y1: 0, x2: 120, y2: 40, c: 'ink', w: 2, head: 'both', dash: 'dashed' },
        { id: 22, k: 'arrow', x1: 0, y1: 80, x2: 120, y2: 80, c: 'ink', w: 2, head: 'none', dash: 'dotted' },
      ],
      images: [
        { id: 31, src: '/api/uploads/files/pic.png', x: 10, y: 10, w: 120, h: 90, frame: 'sketch', fc: '#f59e0b' },
      ],
    });
    const richParsed = parseWhiteboardBlock(richRaw);
    expect(richParsed.vx).toBe(420);
    expect(richParsed.vy).toBe(-180);
    expect(richParsed.shapes?.[0]?.head).toBe('both');
    expect(richParsed.shapes?.[0]?.dash).toBe('dashed');
    expect(richParsed.shapes?.[1]?.head).toBe('none');
    expect(richParsed.shapes?.[1]?.dash).toBe('dotted');
    expect(richParsed.images?.[0]?.frame).toBe('sketch');
    expect(richParsed.images?.[0]?.fc).toBe('#f59e0b');

    // Multi-strand sketch rendering + snap-inspired counter/text/mosaic roundtrip
    const { resolveSketchStrands } = await import('../src/whiteboard-sketch.ts');
    expect(resolveSketchStrands(2).length).toBeGreaterThanOrEqual(2);
    expect(resolveSketchStrands(4).length).toBeGreaterThanOrEqual(3);
    expect(resolveSketchStrands(7).length).toBeGreaterThanOrEqual(4);
    expect(container.querySelector('[data-wb-tool="counter"]')).not.toBeNull();
    expect(container.querySelector('[data-wb-tool="text"]')).not.toBeNull();
    expect(container.querySelector('[data-wb-tool="mosaic"]')).not.toBeNull();
    const snapRaw = serializeWhiteboardBlock({
      v: 1,
      h: 320,
      strokes: [],
      counters: [{ id: 41, x: 40, y: 50, n: 1, c: '#f87171', r: 15 }],
      texts: [{ id: 42, x: 80, y: 50, text: '关键节点', c: 'ink', fs: 18 }],
      mosaics: [{ id: 43, x: 20, y: 80, w: 90, h: 40, bs: 14 }],
    });
    const snapParsed = parseWhiteboardBlock(snapRaw);
    expect(snapParsed.counters?.[0]?.n).toBe(1);
    expect(snapParsed.texts?.[0]?.text).toBe('关键节点');
    expect(snapParsed.texts?.[0]?.fs).toBe(18);
    expect(snapParsed.mosaics?.[0]?.bs).toBe(14);

    // Regression: hovering counter/text/mosaic in select mode must NOT auto-select or start dragging
    const { container: snapBox } = render(
      <WhiteboardBlock raw={snapRaw} onChange={() => {}} />,
    );
    fireEvent.click(snapBox.querySelector('[data-wb-tool="select"]')!);
    const snapCanvas = snapBox.querySelector('canvas')!;
    fireEvent.pointerMove(snapCanvas, { clientX: 40, clientY: 50 });
    fireEvent.pointerMove(snapCanvas, { clientX: 90, clientY: 55 });
    fireEvent.pointerMove(snapCanvas, { clientX: 50, clientY: 95 });
    expect(snapBox.querySelector('[data-wb-inline-bar]')).toBeNull();

    // Whiteboard export popover offers AVIF, WebP, JPG, PNG and metadata injectors embed real XMP/EXIF/iTXt chunks
    fireEvent.click(snapBox.querySelector('[data-wb-export-toggle]')!);
    const exportPopover = snapBox.querySelector('[data-wb-export-popover]');
    expect(exportPopover).not.toBeNull();
    for (const fmt of ['avif', 'webp', 'jpg', 'png']) {
      expect(exportPopover!.querySelector(`[data-wb-export-format="${fmt}"]`)).not.toBeNull();
    }
    const {
      buildExportFilename,
      injectJpegMetadata,
      injectPngMetadata,
      injectWebpMetadata,
    } = await import('../src/whiteboard-export.ts');
    const sampleMeta = {
      title: '架构草图',
      caption: '白板说明',
      alt: '无障碍描述',
      extendedDesc: '扩展描述',
      copyright: '© Qipao',
      author: 'WeiZhong',
      location: '南山',
      city: '深圳',
      province: '广东',
      country: '中国',
      gps: '22.5431, 114.0579',
      includeTime: true,
    };
    const dec = new TextDecoder();
    const tinyPng = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10,
      0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
      0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ]);
    const pngOut = dec.decode(injectPngMetadata(tinyPng, sampleMeta, '2026-12-24T06:00:00.000Z'));
    expect(pngOut).toContain('XML:com.adobe.xmp');
    expect(pngOut).toContain('架构草图');
    expect(pngOut).toContain('photoshop:City="深圳"');

    const tinyJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const jpgOut = dec.decode(injectJpegMetadata(tinyJpg, sampleMeta, new Date('2026-12-24T06:00:00.000Z')));
    expect(jpgOut).toContain('Exif');
    expect(jpgOut).toContain('http://ns.adobe.com/xap/1.0/');
    expect(jpgOut).toContain('Iptc4xmpCore:Location="南山"');

    const tinyWebp = new Uint8Array([
      82, 73, 70, 70, 16, 0, 0, 0, 87, 69, 66, 80,
      86, 80, 56, 32, 4, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const webpOut = injectWebpMetadata(tinyWebp, sampleMeta, '2026-12-24T06:00:00.000Z', 64, 48);
    const webpStr = dec.decode(webpOut);
    expect(webpStr.slice(12, 16)).toBe('VP8X');
    expect(webpOut[20]! & 0x04).toBe(0x04);
    expect(webpStr).toContain('XMP ');
    expect(webpStr).toContain('© Qipao');
    expect(buildExportFilename('avif', { filenamePrefix: 'demo sketch' }, new Date('2026-12-24T06:30:15'))).toBe(
      'demo-sketch-20261224-063015.avif',
    );
  });

  test('renders toggleable Bear-style EditorFormatBar with heading/list/inline menus and media/whiteboard/source/AI slots', async () => {
    const { EditorFormatBar } = await import('../src/EditorFormatBar.tsx');
    const cmds: string[] = [];
    const snippets: string[] = [];
    let closed = false;
    let aiClicked = false;
    const { container, getByRole, queryByRole } = render(
      <EditorFormatBar
        open
        editorMode="live"
        canEdit
        canAiPolish
        onApplyFormat={(cmd) => cmds.push(cmd)}
        onInsertSnippet={(s) => snippets.push(s)}
        onInsertMedia={() => cmds.push('media')}
        onInsertWhiteboard={() => cmds.push('whiteboard')}
        onToggleSourceMode={() => cmds.push('source')}
        onTriggerAiPolish={() => { aiClicked = true; }}
        onClose={() => { closed = true; }}
      />,
    );
    expect(container.querySelector('[data-qe-format-bar]')).not.toBeNull();
    fireEvent.click(container.querySelector('[aria-label="加粗"]')!);
    fireEvent.click(container.querySelector('[aria-label="待办清单"]')!);
    fireEvent.click(container.querySelector('[aria-label="插入表格"]')!);
    fireEvent.click(container.querySelector('[data-fmt-action="media"]')!);
    fireEvent.click(container.querySelector('[data-fmt-action="whiteboard"]')!);
    fireEvent.click(container.querySelector('[data-fmt-action="source"]')!);
    fireEvent.click(container.querySelector('[data-fmt-action="ai-polish"]')!);
    expect(cmds).toEqual(['bold', 'todo', 'media', 'whiteboard', 'source']);
    expect(snippets[0]).toContain('| 列 1 |');
    expect(aiClicked).toBe(true);

    // Popover menu opens cleanly for heading & more/close
    fireEvent.click(container.querySelector('[aria-label="标题与引用"]')!);
    expect(queryByRole('menu')).not.toBeNull();
    fireEvent.click(getByRole('menuitem', { name: /二级标题/ }));
    expect(cmds).toContain('h2');
    fireEvent.click(container.querySelector('[aria-label="更多插入选项"]')!);
    expect(queryByRole('menuitem', { name: /下划线.*⌘U/ })).not.toBeNull();
    expect(queryByRole('menuitem', { name: /删除线.*⇧⌘U/ })).not.toBeNull();
    expect(queryByRole('menuitem', { name: /脚注.*⇧⌘E/ })).not.toBeNull();
    expect(queryByRole('menuitem', { name: /代码.*⌥⌘C/ })).not.toBeNull();
    expect(queryByRole('menuitem', { name: /代码区块.*⌃⌘C/ })).not.toBeNull();
    expect(queryByRole('menuitem', { name: /行内公式/ })).not.toBeNull();
    expect(queryByRole('menuitem', { name: /行间公式/ })).not.toBeNull();
    expect(queryByRole('menuitem', { name: /维基链接.*⌘D/ })).not.toBeNull();
    fireEvent.click(getByRole('menuitem', { name: /隐藏样式栏.*⇧⌘Y/ }));
    expect(closed).toBe(true);
  });

  test('renders inline and display LaTeX math via KaTeX without parsing prices, and supports Bear shortcuts', () => {
    let latest = '质能方程 $E=mc^2$，价格 $10 and $20。\n\n$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    const inlineMaths = container.querySelectorAll('[data-md-math="inline"]');
    expect(inlineMaths.length).toBe(1);
    expect(inlineMaths[0]?.querySelector('.katex')).not.toBeNull();
    expect(container.textContent).toContain('$10 and $20');

    const blockMath = container.querySelector('[data-md-math-block]');
    expect(blockMath).not.toBeNull();
    expect(blockMath?.querySelector('.katex-display')).not.toBeNull();

    // Auto-numbered footnote (⇧⌘E), inline code (⌥⌘C), code block (⌃⌘C), wiki-link (⌘D)
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE', metaKey: true, shiftKey: true });
    sync();
    expect(latest).toContain('[^1]');
    expect(latest).toContain('[^1]: ');
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE', metaKey: true, shiftKey: true });
    sync();
    expect(latest).toContain('[^2]');
    expect(latest).toContain('[^2]: ');

    fireEvent.keyDown(window, { key: 'd', code: 'KeyD', metaKey: true });
    sync();
    expect(latest).toContain('[[笔记标题]]');
  });

  test('persists whiteboard viewMode (note / editor / fullscreen) via storageKey and callbacks', async () => {
    const { WhiteboardBlock, EMPTY_WHITEBOARD_BLOCK } = await import('../src/WhiteboardBlock.tsx');
    const seen: string[] = [];
    const key = 'doc-wb-test:wb:0';
    window.localStorage.removeItem(`qipao-wb-mode:${key}`);
    const { unmount } = render(
      <WhiteboardBlock
        raw={EMPTY_WHITEBOARD_BLOCK}
        storageKey={key}
        onChange={() => {}}
        onViewModeChange={(m) => seen.push(m)}
      />,
    );
    fireEvent.click(document.body.querySelector('[data-wb-mode="editor"]')!);
    expect(seen).toEqual(['editor']);
    expect(window.localStorage.getItem(`qipao-wb-mode:${key}`)).toBe('editor');
    expect(document.body.querySelector('[data-wb-editor-overlay]')).not.toBeNull();
    unmount();

    // Remount restores `editor` immediately from localStorage without resetting to `note`
    const { unmount: unmount2 } = render(
      <WhiteboardBlock
        raw={EMPTY_WHITEBOARD_BLOCK}
        storageKey={key}
        onChange={() => {}}
      />,
    );
    expect(document.body.querySelector('[data-wb-editor-overlay]')).not.toBeNull();
    unmount2();

    // Remote initialViewMode overrides local fallback cleanly
    render(
      <WhiteboardBlock
        raw={EMPTY_WHITEBOARD_BLOCK}
        storageKey={key}
        initialViewMode="fullscreen"
        onChange={() => {}}
      />,
    );
    expect(document.body.querySelector('[data-wb-fullscreen-overlay]')).not.toBeNull();
    window.localStorage.removeItem(`qipao-wb-mode:${key}`);
  });

  test('reserves exact zero-CLS placeholder box from server-supplied imageDims before load', () => {
    const src = '/api/uploads/files/ssr-placeholder.jpg';
    const { container } = render(
      <MarkdownEditor
        value={`![羊湖](${src})\n\n下面这段文字不能先跳上去`}
        onChange={() => {}}
        measureWidth={760}
        imageDims={{ [src]: [1600, 1200] }}
      />,
    );
    const box = container.querySelector<HTMLElement>('[data-md-image]')!;
    const img = box.querySelector<HTMLImageElement>('img.qe-image-el')!;
    expect(box.style.width).toBe('1600px');
    expect(box.style.maxWidth).toBe('100%');
    expect(img.getAttribute('width')).toBe('1600');
    expect(img.getAttribute('height')).toBe('1200');
    expect(img.style.width).toBe('100%');
    expect(img.style.height).toBe('auto');
    expect(img.style.aspectRatio).toBe('1600 / 1200');
    expect(img.classList.contains('is-loading')).toBe(true);
    expect(img.getAttribute('decoding')).toBe('sync');
  });

  test('computes NoteInspector stats, outline headings, and backlinks cleanly', async () => {
    const { NoteInspector, computeNoteStats, extractNoteOutline } = await import('../src/NoteInspector.tsx');
    const md = '# 行程规划\n\n从深圳出发去 Tibet。\n\n## Day 1\n\n欣赏羊卓雍错雪山。';
    const stats = computeNoteStats(md);
    expect(stats.paragraphs).toBe(4);
    expect(stats.words).toBeGreaterThan(10);
    expect(stats.readingMinutes).toBe(1);
    const outline = extractNoteOutline(md);
    expect(outline.map((h) => [h.level, h.text])).toEqual([
      [1, '行程规划'],
      [2, 'Day 1'],
    ]);

    let jumpedBlock = -1;
    let jumpedDoc = '';
    const { getByRole, getByText } = render(
      <NoteInspector
        markdown={md}
        createdAt="2026-08-12T02:28:00.000Z"
        updatedAt="2026-11-12T02:12:00.000Z"
        backlinks={[{ id: 'd2', title: '西藏反穿成都', excerpt: '参考 [[行程规划]]' }]}
        onSelectHeading={(i) => { jumpedBlock = i; }}
        onSelectBacklink={(id) => { jumpedDoc = id; }}
      />,
    );
    expect(getByText('字数')).toBeTruthy();
    expect(getByText('编辑日期')).toBeTruthy();
    fireEvent.click(getByRole('tab', { name: '大纲' }));
    fireEvent.click(getByText('Day 1'));
    expect(jumpedBlock).toBe(outline[1]!.blockIndex);
    fireEvent.click(getByRole('tab', { name: '反向链接' }));
    fireEvent.click(getByText('西藏反穿成都'));
    expect(jumpedDoc).toBe('d2');
  });

  test('inserts todo/list/quote/heading prefixes on empty lines and EditorFormatBar carries qe-root + drag grip', async () => {
    const md = await import('@qipao/markdown');
    expect(md.toggleTodoList({ value: '', selectionStart: 0, selectionEnd: 0 })).toEqual({
      value: '- [ ] ',
      selectionStart: 6,
      selectionEnd: 6,
    });
    expect(md.toggleBulletList({ value: '', selectionStart: 0, selectionEnd: 0 })).toEqual({
      value: '- ',
      selectionStart: 2,
      selectionEnd: 2,
    });
    expect(md.toggleOrderedList({ value: '', selectionStart: 0, selectionEnd: 0 })).toEqual({
      value: '1. ',
      selectionStart: 3,
      selectionEnd: 3,
    });
    expect(md.toggleQuote({ value: '', selectionStart: 0, selectionEnd: 0 })).toEqual({
      value: '> ',
      selectionStart: 2,
      selectionEnd: 2,
    });
    expect(md.toggleHeading({ value: '', selectionStart: 0, selectionEnd: 0 }, 2)).toEqual({
      value: '## ',
      selectionStart: 3,
      selectionEnd: 3,
    });

    const { EditorFormatBar } = await import('../src/EditorFormatBar.tsx');
    let latest = '# 标题';
    const editorRef = { current: null as import('../src/MarkdownEditor.tsx').MarkdownEditorHandle | null };
    const { container, rerender } = render(
      <>
        <MarkdownEditor editorRef={editorRef} value={latest} onChange={(v) => { latest = v; }} />
        <EditorFormatBar
          open
          editorMode="live"
          canEdit
          colorScheme="dark"
          onApplyFormat={(cmd, color) => editorRef.current?.applyFormat(cmd, color)}
          onInsertSnippet={(s, k) => editorRef.current?.insertSnippet(s, k)}
        />
      </>,
    );
    const bar = container.querySelector<HTMLElement>('[data-qe-format-bar]');
    expect(bar?.classList.contains('qe-root')).toBe(true);
    expect(bar?.querySelector('[data-fmt-drag-handle]')).toBeTruthy();
    expect(bar?.lastElementChild?.hasAttribute('data-fmt-drag-handle')).toBe(true);

    fireEvent.click(bar!.querySelector<HTMLButtonElement>('button[aria-label="待办清单"]')!);
    expect(latest).toContain('- [ ] ');
    rerender(
      <>
        <MarkdownEditor editorRef={editorRef} value={latest} onChange={(v) => { latest = v; }} />
        <EditorFormatBar
          open
          editorMode="live"
          canEdit
          colorScheme="dark"
          onApplyFormat={(cmd, color) => editorRef.current?.applyFormat(cmd, color)}
          onInsertSnippet={(s, k) => editorRef.current?.insertSnippet(s, k)}
        />
      </>,
    );
    expect(container.querySelector('[data-kind="list"]')).toBeTruthy();
    expect(container.querySelector('[data-md-decor="todoBox"]')).toBeTruthy();
  });

  test('clicking an existing blank line replaces it in place with zero extra row shift and preserves surrounding blank lines on input', () => {
    // Single extra blank line between a whiteboard block and a todo item (exact user repro)
    let latest = '```whiteboard\n{"v":1,"s":[]}\n```\n\n\n- [ ] #西藏\n\n**粗体**';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    expect(container.querySelectorAll('.qe-block-row').length).toBe(4);
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);

    // Click blank line -> replaces it in place (still 4 rows, NOT 5!)
    fireEvent.click(container.querySelector('[data-md-blank-line]')!);
    expect(container.querySelectorAll('.qe-block-row').length).toBe(4);
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);

    // Escape restores blank line with zero row shift
    fireEvent.keyDown(
      container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!,
      { key: 'Escape' },
    );
    expect(container.querySelectorAll('.qe-block-row').length).toBe(4);
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(0);

    // Click blank line again & type -> occupies exact slot with no extra newlines
    fireEvent.click(container.querySelector('[data-md-blank-line]')!);
    const vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    vInput.textContent = '说明';
    fireEvent.input(vInput);
    sync();
    expect(latest).toBe('```whiteboard\n{"v":1,"s":[]}\n```\n\n说明\n\n- [ ] #西藏\n\n**粗体**');
    expect(container.querySelectorAll('.qe-block-row').length).toBe(4);

    // Two extra blank lines: clicking slot 0 preserves slot 1 below it
    latest = '前文\n\n\n\n后文';
    sync();
    expect(container.querySelectorAll('.qe-block-row').length).toBe(4);
    const blanks = container.querySelectorAll('[data-md-blank-line]');
    expect(blanks.length).toBe(2);
    fireEvent.click(blanks[0]!);
    expect(container.querySelectorAll('.qe-block-row').length).toBe(4);
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    const firstInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    firstInput.textContent = '第一空行';
    fireEvent.input(firstInput);
    sync();
    expect(latest).toBe('前文\n\n第一空行\n\n\n后文');
    expect(container.querySelectorAll('.qe-block-row').length).toBe(4);

    // Trailing extra blank line also replaces in place without appending an extra row
    latest = '结尾\n\n\n';
    sync();
    expect(container.querySelectorAll('.qe-block-row').length).toBe(2);
    fireEvent.click(container.querySelector('[data-md-blank-line]')!);
    expect(container.querySelectorAll('.qe-block-row').length).toBe(2);
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
  });

  test('smart lazy loading defers offscreen image src on image-heavy notes and silent prefetch caps concurrency at 2', async () => {
    const { ImageBlock, startBackgroundImagePrefetch, markPrefetchedImage } = await import('../src/index.ts');
    const farUrl = '/api/uploads/files/smart-lazy-far-1.jpg';
    const nearUrl = '/api/uploads/files/smart-lazy-near-1.jpg';
    const origIO = globalThis.IntersectionObserver;
    let triggerIntersect: (() => void) | null = null;
    globalThis.IntersectionObserver = class {
      cb: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb;
        triggerIntersect = () =>
          cb(
            [
              {
                isIntersecting: true,
                intersectionRatio: 1,
                boundingClientRect: { top: 20, bottom: 200 } as DOMRectReadOnly,
              } as IntersectionObserverEntry,
            ],
            this as unknown as IntersectionObserver,
          );
      }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    } as unknown as typeof IntersectionObserver;

    try {
      const { container } = render(
        <div>
          <ImageBlock
            raw={`![远图](${farUrl})`}
            deferOffscreen
            imageDims={{ [farUrl]: [1600, 900] }}
            onChange={() => {}}
          />
          <ImageBlock
            raw={`![近图](${nearUrl})`}
            deferOffscreen
            imageDims={{ [nearUrl]: [1200, 800] }}
            onChange={() => {}}
          />
        </div>,
      );
      const imgs = container.querySelectorAll<HTMLImageElement>('img.qe-image-el');
      // Place far image outside viewport mock
      const origRectDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect');
      Element.prototype.getBoundingClientRect = () =>
        ({ top: 9000, bottom: 9400, left: 0, right: 600, width: 600, height: 400, x: 0, y: 9000, toJSON: () => {} }) as DOMRect;
      try {
        const farRender = render(
          <ImageBlock
            raw={`![真远](${farUrl})`}
            deferOffscreen
            imageDims={{ [farUrl]: [1600, 900] }}
            onChange={() => {}}
          />,
        );
        const farImg = farRender.container.querySelector<HTMLImageElement>('img.qe-image-el')!;
        expect(farImg.getAttribute('data-deferred-src')).toBe(farUrl);
        expect(farImg.style.aspectRatio).toBe('1600 / 900');
        expect(farImg.getAttribute('width')).toBe('1600');
        expect(farImg.getAttribute('height')).toBe('900');

        // Silent prefetch completion immediately promotes deferred img src!
        act(() => {
          markPrefetchedImage(farUrl);
        });
        expect(farImg.getAttribute('src')).toBe(farUrl);
        expect(farImg.getAttribute('data-deferred-src')).toBeNull();
      } finally {
        if (origRectDesc) Object.defineProperty(Element.prototype, 'getBoundingClientRect', origRectDesc);
        else Reflect.deleteProperty(Element.prototype, 'getBoundingClientRect');
      }
      expect(imgs.length).toBe(2);
      expect(triggerIntersect).toBeDefined();
    } finally {
      globalThis.IntersectionObserver = origIO;
    }

    // Verify background prefetch queue enforces concurrency=2, deduplicates, and honors orderUrls
    let inFlight = 0;
    let peak = 0;
    const loaded: string[] = [];
    const resolvers: Array<() => void> = [];
    const cancel = startBackgroundImagePrefetch(
      ['/p/a.jpg', '/p/b.jpg', '/p/c.jpg', '/p/a.jpg'],
      {
        concurrency: 2,
        skipLoadWait: true,
        orderUrls: (list) => [...list].reverse(),
        loadImage: (src) => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          loaded.push(src);
          return new Promise((resolve) => {
            resolvers.push(() => {
              inFlight -= 1;
              resolve({ w: 800, h: 600 });
            });
          });
        },
      },
    );
    await new Promise((r) => setTimeout(r, 180));
    expect(loaded.length).toBe(2);
    expect(loaded).toEqual(['/p/c.jpg', '/p/b.jpg']);
    expect(peak).toBe(2);
    resolvers.shift()?.();
    resolvers.shift()?.();
    await new Promise((r) => setTimeout(r, 220));
    expect(loaded).toEqual(['/p/c.jpg', '/p/b.jpg', '/p/a.jpg']);
    resolvers.shift()?.();
    cancel();
  });

  test('image_opt_core.wasm losslessly strips metadata bloat while preserving ICC profiles and pixels', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const wasmBytes = readFileSync(
      join(import.meta.dir, '..', 'wasm', 'image_opt_core.wasm'),
    );
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const ex = instance.exports as unknown as {
      memory: WebAssembly.Memory;
      abi_version(): number;
      alloc(len: number): number;
      dealloc(ptr: number, len: number): void;
      out_ptr(): number;
      out_len(): number;
      optimize_lossless(ptr: number, len: number): number;
    };
    expect(ex.abi_version()).toBe(1);

    const runOpt = (input: Uint8Array) => {
      const ptr = ex.alloc(input.byteLength);
      expect(ptr).toBeGreaterThan(0);
      new Uint8Array(ex.memory.buffer, ptr, input.byteLength).set(input);
      const code = ex.optimize_lossless(ptr, input.byteLength);
      const out =
        code === 1 ? new Uint8Array(ex.memory.buffer, ex.out_ptr(), ex.out_len()).slice() : null;
      ex.dealloc(ptr, input.byteLength);
      return { code, out };
    };

    // Synthetic PNG: IHDR + iCCP (must keep) + bloated tEXt (must strip) + IDAT + IEND (valid IEEE CRC-32)
    const crc32 = (bytes: Uint8Array) => {
      let crc = 0xffffffff;
      for (const b of bytes) {
        crc ^= b;
        for (let k = 0; k < 8; k += 1) {
          crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
      }
      return (crc ^ 0xffffffff) >>> 0;
    };
    const mkChunk = (type: string, data: Uint8Array) => {
      const buf = new Uint8Array(12 + data.length);
      const dv = new DataView(buf.buffer);
      dv.setUint32(0, data.length, false);
      for (let i = 0; i < 4; i += 1) buf[4 + i] = type.charCodeAt(i);
      buf.set(data, 8);
      dv.setUint32(8 + data.length, crc32(buf.subarray(4, 8 + data.length)), false);
      return buf;
    };
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = mkChunk('IHDR', new Uint8Array(13));
    const iccp = mkChunk('iCCP', new Uint8Array([0x50, 0x33, 0x00, 0x00, 0x01]));
    const bloat = mkChunk('tEXt', new Uint8Array(2048).fill(0x41));
    const idat = mkChunk('IDAT', new Uint8Array([1, 2, 3, 4]));
    const iend = mkChunk('IEND', new Uint8Array(0));
    const pngLen = sig.length + ihdr.length + iccp.length + bloat.length + idat.length + iend.length;
    const png = new Uint8Array(pngLen);
    let off = 0;
    for (const p of [sig, ihdr, iccp, bloat, idat, iend]) {
      png.set(p, off);
      off += p.length;
    }
    const pngRes = runOpt(png);
    expect(pngRes.code).toBe(1);
    expect(pngRes.out!.byteLength).toBe(png.byteLength - bloat.length);
    const pngText = new TextDecoder('latin1').decode(pngRes.out!);
    expect(pngText.includes('iCCP')).toBe(true);
    expect(pngText.includes('tEXt')).toBe(false);

    // Synthetic JPEG: SOI + APP2 ICC_PROFILE\0 (keep) + COM bloat (strip) + SOS scan (keep untouched)
    const iccSeg = new Uint8Array([0xff, 0xe2, 0x00, 0x10, ...new TextEncoder().encode('ICC_PROFILE\0'), 0x01, 0x01]);
    const comPayload = new Uint8Array(1024).fill(0x42);
    const comSeg = new Uint8Array(4 + comPayload.length);
    comSeg[0] = 0xff;
    comSeg[1] = 0xfe;
    new DataView(comSeg.buffer).setUint16(2, comPayload.length + 2, false);
    comSeg.set(comPayload, 4);
    const sof0 = new Uint8Array([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]);
    const sos = new Uint8Array([0xff, 0xda, 0x00, 0x04, 0xaa, 0xbb, 0xff, 0xd9]);
    const jpg = new Uint8Array(2 + iccSeg.length + comSeg.length + sof0.length + sos.length);
    jpg.set([0xff, 0xd8], 0);
    jpg.set(iccSeg, 2);
    jpg.set(comSeg, 2 + iccSeg.length);
    jpg.set(sof0, 2 + iccSeg.length + comSeg.length);
    jpg.set(sos, 2 + iccSeg.length + comSeg.length + sof0.length);
    const jpgRes = runOpt(jpg);
    expect(jpgRes.code).toBe(1);
    expect(jpgRes.out!.byteLength).toBe(jpg.byteLength - comSeg.length);
    expect(new TextDecoder('latin1').decode(jpgRes.out!).includes('ICC_PROFILE')).toBe(true);
  });

  test('gallery defaults to lossless master without toggle button, downloads untouched original, and ImageBlock locks zero-CLS placeholder', async () => {
    const { ImageGalleryCarousel, buildProgressiveImageUrls } = await import('../src/index.ts');
    const { buildSizedSvgPlaceholder } = await import('../src/image-prefetch.ts');
    const src = '/api/uploads/files/hero-hd.png';
    const meta = {
      hasAlpha: true,
      isAnimated: false,
      status: 'ready' as const,
      originalBytes: 9_870_000,
      losslessBytes: 4_120_000,
      widths: [800, 1600],
      formatsByTier: {
        '800': ['avif', 'webp', 'png'] as Array<'avif' | 'webp' | 'png'>,
        '1600': ['avif', 'webp', 'png'] as Array<'avif' | 'webp' | 'png'>,
      },
    };
    const prog = buildProgressiveImageUrls(src, meta, 1600);
    expect(prog.avifSrcSet).toContain('fmt=avif 800w');
    expect(prog.avifSrcSet).toContain('fmt=avif 1600w');
    expect(prog.webpSrcSet).toContain('fmt=webp 800w');
    expect(prog.fallbackSrcSet).toContain('fmt=fallback 1600w');
    expect(prog.losslessSrc).toBe(`${src}?variant=lossless`);
    expect(prog.downloadOriginalSrc).toBe(`${src}?variant=original&download=1`);

    const { container } = render(
      <ImageGalleryCarousel
        images={[{ key: `${src}#0`, src, alt: '高清图', blockIndex: 0, occurrence: 0 }]}
        activeIndex={0}
        imageMediaMeta={{ [src]: meta }}
        onActiveIndexChange={() => {}}
      />,
    );
    const img = container.querySelector<HTMLImageElement>('.qe-gallery-card img')!;
    expect(img.getAttribute('src')).toBe(`${src}?variant=lossless`);
    expect(container.querySelector('[data-gallery-toggle-original]')).toBeNull();

    const dl = container.querySelector<HTMLAnchorElement>('[data-gallery-download-original]')!;
    expect(dl.getAttribute('href')).toBe(`${src}?variant=original&download=1`);

    const noteImg = render(
      <ImageBlock
        raw={`![测试](${src})`}
        imageDims={{ [src]: [1200, 800] }}
        mediaMeta={meta}
        deferOffscreen={true}
        onChange={() => {}}
      />,
    );
    const box = noteImg.container.querySelector<HTMLElement>('.qe-image-box')!;
    expect(box.style.aspectRatio).toBe('1200 / 800');
    expect(noteImg.container.querySelector('picture')?.style.aspectRatio).toBe('1200 / 800');
    const el = noteImg.container.querySelector<HTMLImageElement>('.qe-image-el')!;
    expect(el.getAttribute('width')).toBe('1200');
    expect(el.getAttribute('height')).toBe('800');
    expect(buildSizedSvgPlaceholder(1200, 800)).toContain("viewBox='0 0 1200 800'");
    expect(noteImg.container.querySelectorAll('picture source').length).toBe(2);

    // Single-clicking a note image opens the gallery cleanly with zoom-in cursor
    let galleryOpened = 0;
    noteImg.rerender(
      <ImageBlock
        raw={`![测试](${src})`}
        imageDims={{ [src]: [1200, 800] }}
        mediaMeta={meta}
        deferOffscreen={true}
        onOpenGallery={() => { galleryOpened += 1; }}
        onChange={() => {}}
      />,
    );
    const clickEl = noteImg.container.querySelector<HTMLImageElement>('.qe-image-el')!;
    expect(clickEl.style.cursor).toBe('zoom-in');
    fireEvent.click(clickEl, { detail: 1 });
    expect(galleryOpened).toBe(1);

    // Offscreen progressive images must remain deferred with async decoding to prevent compositor flicker on 70+ image notes.
    const offSrc = '/api/uploads/files/offscreen-demo.jpg';
    const origIO = globalThis.IntersectionObserver;
    const origGetRectDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect');
    globalThis.IntersectionObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({ top: 5000, bottom: 5600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 5000, toJSON() {} }) as DOMRect;
    try {
      const off = render(
        <ImageBlock
          raw={`![远景](${offSrc})`}
          imageDims={{ [offSrc]: [1200, 800] }}
          mediaMeta={meta}
          deferOffscreen={true}
          onChange={() => {}}
        />,
      );
      const offEl = off.container.querySelector<HTMLImageElement>('.qe-image-el')!;
      expect(offEl.getAttribute('data-deferred-src')).toBe(offSrc);
      expect(offEl.getAttribute('loading')).toBe('lazy');
      expect(offEl.getAttribute('decoding')).toBe('async');
      expect(off.container.querySelectorAll('picture source').length).toBe(0);
      expect(off.container.querySelector<HTMLElement>('.qe-image-box')?.style.aspectRatio).toBe('1200 / 800');
    } finally {
      globalThis.IntersectionObserver = origIO;
      if (origGetRectDesc) Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origGetRectDesc);
      else Reflect.deleteProperty(HTMLElement.prototype, 'getBoundingClientRect');
    }
  });

  test('selection toolbar highlighter opens Bear 5-color palette, switches colors cleanly, and clears', async () => {
    let latest = 'Day18 行程安排';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />,
    );
    const sync = () =>
      rerender(<MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />);
    const flush = () =>
      act(async () => {
        await new Promise((r) => window.requestAnimationFrame(() => r(null)));
        await new Promise((r) => window.requestAnimationFrame(() => r(null)));
      });

    const row = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
    const mkRect = (left: number, top: number, right: number, bottom: number): DOMRect =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) });
    const rangeProto = Object.getPrototypeOf(document.createRange()) as Range;
    const origGetClientRectsDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getClientRects');
    const origGetBoundingClientRectDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getBoundingClientRect');
    rangeProto.getClientRects = () => [mkRect(80, 120, 160, 140)] as unknown as DOMRectList;
    rangeProto.getBoundingClientRect = () => mkRect(80, 120, 160, 140);

    try {
      const textNode = row.querySelector('[data-rs="0"]')!.firstChild!;
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, 5);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      await flush();

      fireEvent.click(document.querySelector('[data-md-sel-action="highlight"]')!);
      const palette = document.querySelector('[data-md-sel-highlight-palette]')!;
      expect(palette).not.toBeNull();
      expect(palette.querySelectorAll('[data-md-sel-highlight-color]').length).toBe(9);
      expect(palette.querySelectorAll('[role="menuitemradio"]').length).toBe(10);

      fireEvent.click(palette.querySelector('[data-md-sel-highlight-color="purple"]')!);
      sync();
      await flush();
      expect(latest).toBe('==🟣Day18== 行程安排');
      expect(container.querySelector('mark[data-highlight-color="purple"]')?.textContent).toBe('Day18');

      fireEvent.click(document.querySelector('[data-md-sel-action="highlight"]')!);
      const palette2 = document.querySelector('[data-md-sel-highlight-palette]')!;
      expect(palette2.querySelector('[data-md-sel-highlight-color="purple"]')?.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(palette2.querySelector('[data-md-sel-highlight-color="green"]')!);
      sync();
      await flush();
      expect(latest).toBe('==🟢Day18== 行程安排');
      expect(container.querySelector('mark[data-highlight-color="green"]')?.textContent).toBe('Day18');

      fireEvent.click(document.querySelector('[data-md-sel-action="highlight"]')!);
      fireEvent.click(document.querySelector('[data-md-sel-highlight-clear]')!);
      sync();
      await flush();
      expect(latest).toBe('Day18 行程安排');
    } finally {
      if (origGetClientRectsDesc) Object.defineProperty(rangeProto, 'getClientRects', origGetClientRectsDesc);
      else Reflect.deleteProperty(rangeProto, 'getClientRects');
      if (origGetBoundingClientRectDesc) Object.defineProperty(rangeProto, 'getBoundingClientRect', origGetBoundingClientRectDesc);
      else Reflect.deleteProperty(rangeProto, 'getBoundingClientRect');
    }
  });

  test('whiteboard auto-switches to select tool after drawing a shape and moves it when dragged from its interior', () => {
    let latest = '```whiteboard\n{"v":1,"h":320,"strokes":[],"shapes":[]}\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />,
    );
    const canvas = container.querySelector<HTMLCanvasElement>('[data-md-whiteboard] canvas')!;
    const rectBtn = container.querySelector<HTMLButtonElement>('[data-wb-tool="rect"]')!;
    const selectBtn = container.querySelector<HTMLButtonElement>('[data-wb-tool="select"]')!;
    expect(canvas).not.toBeNull();

    // Draw a rectangle (20,20) -> (180,140)
    fireEvent.click(rectBtn);
    expect(rectBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.pointerDown(canvas, { button: 0, clientX: 20, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 180, clientY: 140, pointerId: 1 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 180, clientY: 140, pointerId: 1 });
    rerender(<MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />);

    // Tool automatically returns to `select` with the new rectangle selected
    expect(selectBtn.getAttribute('aria-pressed')).toBe('true');
    expect(latest).toContain('"k":"rect"');
    expect(latest).toContain('"x1":20,"y1":20,"x2":180,"y2":140');

    // Drag directly from the hollow interior (100,80) by (+50, +30) -> moves shape cleanly instead of creating a new one
    fireEvent.pointerDown(canvas, { button: 0, clientX: 100, clientY: 80, pointerId: 2 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 150, clientY: 110, pointerId: 2 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 150, clientY: 110, pointerId: 2 });

    expect(latest).toContain('"x1":70,"y1":50,"x2":230,"y2":170');
    // Still only 1 shape (no accidental mini-rectangle created on top!)
    const matches = latest.match(/"k":"rect"/g) ?? [];
    expect(matches.length).toBe(1);
  });

  test('whiteboard freehand strokes can be selected, moved, recolored, and deleted in select mode', () => {
    let latest =
      '```whiteboard\n{"v":1,"h":320,"strokes":[{"c":"ink","w":2,"t":"pen","p":[40,60,120,60,160,100]}],"shapes":[]}\n```';
    const { container } = render(
      <MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />,
    );
    const canvas = container.querySelector<HTMLCanvasElement>('[data-md-whiteboard] canvas')!;
    const selectBtn = container.querySelector<HTMLButtonElement>('[data-wb-tool="select"]')!;
    fireEvent.click(selectBtn);

    // Grab the stroke near (80,60) and drag it by (+30, +40)
    fireEvent.pointerDown(canvas, { button: 0, clientX: 80, clientY: 60, pointerId: 1 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 110, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 110, clientY: 100, pointerId: 1 });

    expect(latest).toContain('"p":[70,100,150,100,190,140]');

    // Backspace deletes the selected stroke cleanly
    fireEvent.keyDown(canvas, { key: 'Backspace' });
    expect(latest).toContain('"strokes":[]');
  });

  test('whiteboard arrow magnetically snaps to shape anchors, follows connected shape moves, and cleans dangling bindings on delete', () => {
    let latest =
      '```whiteboard\n{"v":1,"h":320,"strokes":[],"shapes":[{"id":1,"k":"rect","x1":40,"y1":80,"x2":140,"y2":160,"c":"ink","w":2},{"id":2,"k":"rect","x1":260,"y1":60,"x2":360,"y2":100,"c":"ink","w":2}]}\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />,
    );
    const canvas = container.querySelector<HTMLCanvasElement>('[data-md-whiteboard] canvas')!;
    const arrowBtn = container.querySelector<HTMLButtonElement>('[data-wb-tool="arrow"]')!;
    fireEvent.click(arrowBtn);

    // Draw arrow starting near rect#1 right midpoint (140,120) and ending within 10px of rect#2 bottom midpoint (310,100)
    fireEvent.pointerDown(canvas, { button: 0, clientX: 146, clientY: 124, pointerId: 1 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 306, clientY: 107, pointerId: 1 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 306, clientY: 107, pointerId: 1 });
    rerender(<MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />);

    // Exact magnetic snap onto (140,120) -> (310,100) with bindings persisted
    expect(latest).toContain('"x1":140,"y1":120,"x2":310,"y2":100');
    expect(latest).toContain('"from":{"k":"s","id":1,"a":"r"}');
    expect(latest).toContain('"to":{"k":"s","id":2,"a":"b"}');

    // Drag rect#2 by its top edge (310,60) by (+20, +30) -> arrow endpoint follows to (330,130)!
    fireEvent.pointerDown(canvas, { button: 0, clientX: 310, clientY: 60, pointerId: 2 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 330, clientY: 90, pointerId: 2 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 330, clientY: 90, pointerId: 2 });
    rerender(<MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />);
    expect(latest).toContain('"x1":140,"y1":120,"x2":330,"y2":130');

    // Deleting rect#2 removes the shape and cleans the arrow's dangling `to` binding
    fireEvent.keyDown(canvas, { key: 'Backspace' });
    expect(latest).not.toContain('"to":{"k":"s","id":2,"a":"b"}');
  });

  test('whiteboard arrow snaps anywhere along shape perimeter (not just 4 midpoints) and opens existing boards in select mode', () => {
    let latest =
      '```whiteboard\n{"v":1,"h":320,"strokes":[],"shapes":[{"id":1,"k":"rect","x1":40,"y1":80,"x2":240,"y2":180,"c":"ink","w":2}]}\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />,
    );
    const selectBtn = container.querySelector<HTMLButtonElement>('[data-wb-tool="select"]')!;
    expect(selectBtn.getAttribute('aria-pressed')).toBe('true');

    const canvas = container.querySelector<HTMLCanvasElement>('[data-md-whiteboard] canvas')!;
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-wb-tool="arrow"]')!);

    // Near arbitrary spot (70,80) on the top edge (far from midpoint 140,80)
    fireEvent.pointerDown(canvas, { button: 0, clientX: 70, clientY: 94, pointerId: 1 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 300, clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 300, clientY: 40, pointerId: 1 });
    rerender(<MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />);

    expect(latest).toContain('"x1":70,"y1":80,"x2":300,"y2":40');
    expect(latest).toContain('"from":{"k":"s","id":1,"u":0.15,"v":0}');

    // Move rect#1 by (+40, +20) -> bound point follows to (110, 100)!
    fireEvent.pointerDown(canvas, { button: 0, clientX: 160, clientY: 180, pointerId: 2 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 200, clientY: 200, pointerId: 2 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 200, clientY: 200, pointerId: 2 });
    expect(latest).toContain('"x1":110,"y1":100,"x2":300,"y2":40');
  });

  test('whiteboard supports marquee multi-select, group move preserving curved arrow, group recolor, and group Backspace delete', () => {
    let latest =
      '```whiteboard\n{"v":1,"h":400,"strokes":[],"shapes":[{"id":1,"k":"rect","x1":40,"y1":40,"x2":140,"y2":100,"c":"ink","w":2},{"id":2,"k":"arrow","x1":90,"y1":100,"x2":180,"y2":180,"cx":90,"cy":220,"c":"ink","w":2,"from":{"k":"s","id":1,"a":"b"},"to":{"k":"s","id":3,"a":"b"}},{"id":3,"k":"ellipse","x1":120,"y1":120,"x2":240,"y2":180,"c":"ink","w":2}]}\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />,
    );
    const canvas = container.querySelector<HTMLCanvasElement>('[data-md-whiteboard] canvas')!;

    // Drag marquee selection box across all 3 elements (10,10) -> (280,260)
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 280, clientY: 260, pointerId: 1 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 280, clientY: 260, pointerId: 1 });

    expect(container.querySelector('[data-wb-multi-count]')?.textContent).toContain('3');

    // Drag the whole selected group by (+50, +30) from inside group bbox -> all 3 move in lockstep keeping curve!
    fireEvent.pointerDown(canvas, { button: 0, clientX: 150, clientY: 90, pointerId: 2 });
    fireEvent.pointerMove(canvas, { button: 0, clientX: 200, clientY: 120, pointerId: 2 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 200, clientY: 120, pointerId: 2 });
    rerender(<MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />);

    expect(latest).toContain('"x1":90,"y1":70,"x2":190,"y2":130');
    expect(latest).toContain('"x1":140,"y1":130,"x2":230,"y2":210,"c":"ink","w":2,"cx":140,"cy":250');
    expect(latest).toContain('"x1":170,"y1":150,"x2":290,"y2":210');

    // Recolor all 3 selected elements from the group micro-bar
    fireEvent.click(container.querySelector<HTMLButtonElement>('[aria-label="全部改为蓝色"]')!);
    rerender(<MarkdownEditor value={latest} onChange={(next) => { latest = next; }} />);
    expect(latest.match(/"c":"#6aa8f8"/g)?.length).toBe(3);

    // Backspace deletes all 3 selected elements at once
    fireEvent.keyDown(canvas, { key: 'Backspace' });
    expect(latest).not.toContain('"shapes"');
  });

  test('renders multi-image Bear line immediately following caption text with full ImageBlock controls and lossless roundtrip', () => {
    const md =
      '【哲古措.哲古草原】顺路打卡；\n![](/api/uploads/files/a.jpg)<!-- {"width":408} --> ![](/api/uploads/files/b.jpg)<!-- {"width":408.00000000000011} -->';
    let latest = md;
    const { container } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => { latest = next; }}
        onOpenGallery={() => {}}
        onRequestTagSelection={() => {}}
      />,
    );
    const row = container.querySelector('.qe-image-row');
    expect(row).not.toBeNull();
    expect(row?.querySelectorAll('[data-md-image]').length).toBe(2);
    expect(row?.querySelectorAll('[data-md-image-align-bar]').length).toBe(2);
    expect(row?.querySelectorAll('[data-md-image-gallery]').length).toBe(2);
    expect(row?.querySelectorAll('[data-md-image-tag]').length).toBe(2);
    expect(row?.querySelectorAll('[data-md-image-delete]').length).toBe(2);
    // Single-newline caption stays separated cleanly without leaking raw image syntax.
    expect(container.textContent).toContain('【哲古措.哲古草原】顺路打卡；');
    expect(container.textContent).not.toContain('/api/uploads/files/a.jpg');
    expect(latest).toBe(md);
  });

  test('hides heading level badge and blocks mutations in readOnly mode', () => {
    const md = '# 只读标题\n\n- [ ] 任务项\n\n正文内容';
    let changed = 0;
    const { container } = render(
      <MarkdownEditor value={md} readOnly onChange={() => { changed += 1; }} />,
    );
    expect(container.querySelector('.qe-heading-badge')).toBeNull();
    expect(container.querySelector('.qe-heading-menu')).toBeNull();
    const checkbox = container.querySelector<HTMLInputElement>('.qe-todo-checkbox')!;
    expect(checkbox.disabled).toBe(true);
    fireEvent.click(checkbox);
    expect(changed).toBe(0);
    // Live downgrade from editor -> viewer closes any open heading menu
    const { container: c2, rerender } = render(
      <MarkdownEditor value={md} readOnly={false} onChange={() => { changed += 1; }} />,
    );
    fireEvent.click(c2.querySelector<HTMLButtonElement>('.qe-heading-badge')!);
    expect(document.body.querySelector('.qe-heading-menu')).not.toBeNull();
    rerender(<MarkdownEditor value={md} readOnly onChange={() => { changed += 1; }} />);
    expect(c2.querySelector('.qe-heading-badge')).toBeNull();
    expect(document.body.querySelector('.qe-heading-menu')).toBeNull();
  });

  test('ScrollAssist hides on short notes, scrolls smoothly with sub-pixel rAF accumulation, yields on wheel, and guards shortcuts while editing', () => {
    expect(clampScrollAssistSpeed(1)).toBe(10);
    expect(clampScrollAssistSpeed(999)).toBe(240);
    expect(clampScrollAssistSpeed(Number.NaN)).toBe(48);

    const scroller = document.createElement('div');
    document.body.appendChild(scroller);
    let scrollHeight = 700;
    const clientHeight = 600;
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => scrollHeight });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => clientHeight });
    scroller.scrollTop = 0;

    const scrollCalls: Array<{ top?: number; behavior?: ScrollBehavior }> = [];
    scroller.scrollTo = ((arg: ScrollToOptions | number) => {
      if (typeof arg === 'number') {
        scrollCalls.push({ top: arg });
        scroller.scrollTop = arg;
      } else {
        scrollCalls.push({ top: arg.top, behavior: arg.behavior });
        if (typeof arg.top === 'number') scroller.scrollTop = arg.top;
      }
    }) as typeof scroller.scrollTo;

    const ref = { current: scroller };
    const md = '# 第一章\n\n正文\n\n## 第二节\n\n更多正文';

    // Short note: floating pill stays hidden, while inline toolbar stays mounted as one unified unit
    const { container, rerender, unmount } = render(
      <ScrollAssist scrollContainerRef={ref} markdown={md} docKey="short" />,
    );
    expect(container.querySelector('[data-scroll-assist]')).toBeNull();
    rerender(<ScrollAssist variant="inline" scrollContainerRef={ref} markdown={md} docKey="short" />);
    const inlineShort = container.querySelector<HTMLElement>('[data-scroll-assist]')!;
    expect(inlineShort).not.toBeNull();
    expect(inlineShort.getAttribute('data-overflowing')).toBe('0');
    expect(inlineShort.querySelector<HTMLButtonElement>('.qe-sa-play-btn')?.disabled).toBe(true);
    expect(inlineShort.querySelector<HTMLButtonElement>('.qe-sa-progress-btn')?.disabled).toBe(true);
    expect(inlineShort.querySelector('.qe-sa-inline-tail')).not.toBeNull();
    rerender(<ScrollAssist scrollContainerRef={ref} markdown={md} docKey="short" />);
    expect(container.querySelector('[data-scroll-assist]')).toBeNull();

    // Long note: pill appears and exposes jump/auto-scroll controls
    scrollHeight = 2000;
    rerender(<ScrollAssist scrollContainerRef={ref} markdown={md} docKey="long" speed={25} />);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    // Wait for rAF-throttled measure manually by mocking/flushing rAF queue
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    const origWinRaf = window.requestAnimationFrame;
    const origWinCancel = window.cancelAnimationFrame;
    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const mockRaf = ((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    }) as typeof window.requestAnimationFrame;
    const mockCancel = ((id: number) => {
      rafQueue.delete(id);
    }) as typeof window.cancelAnimationFrame;
    globalThis.requestAnimationFrame = mockRaf;
    globalThis.cancelAnimationFrame = mockCancel;
    window.requestAnimationFrame = mockRaf;
    window.cancelAnimationFrame = mockCancel;
    const flushRaf = (ts: number) => {
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of pending) cb(ts);
    };

    try {
      rerender(<ScrollAssist scrollContainerRef={ref} markdown={md} docKey="long-2" speed={25} />);
      act(() => {
        flushRaf(0);
      });
      const root = container.querySelector<HTMLElement>('[data-scroll-assist]');
      expect(root).not.toBeNull();

      // Jump to bottom and back to top
      const bottomBtn = container.querySelector<HTMLButtonElement>('button[aria-label="直达底部"]')!;
      fireEvent.click(bottomBtn);
      expect(scrollCalls.at(-1)).toEqual({ top: 1400, behavior: 'smooth' });

      const topBtn = container.querySelector<HTMLButtonElement>('button[aria-label="回到顶部"]')!;
      act(() => {
        fireEvent.scroll(scroller);
        flushRaf(16);
      });
      expect(topBtn.disabled).toBe(false);
      fireEvent.click(topBtn);
      expect(scrollCalls.at(-1)).toEqual({ top: 0, behavior: 'smooth' });
      act(() => {
        fireEvent.scroll(scroller);
        flushRaf(32);
      });

      // Sub-pixel rAF accumulation at 25 px/s: 0.4px/frame at 50ms -> 1.0px exact at dt=40ms
      const playBtn = container.querySelector<HTMLButtonElement>('button[aria-label="开始自动向下滚动"]')!;
      fireEvent.click(playBtn);
      expect(root!.dataset.running).toBe('1');
      act(() => {
        flushRaf(100);
        flushRaf(140); // dt=40ms -> +1.0px exact
      });
      expect(scroller.scrollTop).toBe(1);

      // Manual wheel immediately yields & stops auto-scroll
      act(() => {
        fireEvent.wheel(scroller);
      });
      expect(root!.dataset.running).toBe('0');

      // Alt+ArrowDown inside an editable input is ignored (protects macOS caret movement)
      const inp = document.createElement('input');
      document.body.appendChild(inp);
      fireEvent.keyDown(inp, { key: 'ArrowDown', altKey: true });
      expect(root!.dataset.running).toBe('0');
      inp.remove();

      // Alt+ArrowDown outside editing starts auto-scroll; Escape pauses it
      fireEvent.keyDown(document.body, { key: 'ArrowDown', altKey: true });
      expect(root!.dataset.running).toBe('1');
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(root!.dataset.running).toBe('0');

      // Opening popover exposes outline headings and speed controls
      const progressBtn = container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
      fireEvent.click(progressBtn);
      expect(container.querySelector('.qe-scroll-assist-panel')).not.toBeNull();
      expect(container.querySelectorAll('.qe-sa-outline-btn').length).toBe(2);

      // Double-click speed readout opens zero-shift overlay input, clamps on Enter, cancels on Escape without closing panel
      const speedDisplay = container.querySelector<HTMLElement>('.qe-sa-val-display')!;
      fireEvent.doubleClick(speedDisplay);
      const speedInput = container.querySelector<HTMLInputElement>('.qe-sa-val-input')!;
      expect(speedInput).not.toBeNull();
      expect(speedDisplay.classList.contains('is-hidden')).toBe(true);
      expect(speedInput.value).toBe('25');

      // Escape cancels edit without closing panel
      fireEvent.change(speedInput, { target: { value: '180' } });
      fireEvent.keyDown(speedInput, { key: 'Escape' });
      expect(container.querySelector('.qe-sa-val-input')).toBeNull();
      expect(container.querySelector('.qe-scroll-assist-panel')).not.toBeNull();
      expect(speedDisplay.classList.contains('is-hidden')).toBe(false);

      // Type 999 -> clamped to 240 on Enter (uncontrolled rerender)
      rerender(<ScrollAssist scrollContainerRef={ref} markdown={md} docKey="long-2" />);
      act(() => {
        flushRaf(64);
      });
      fireEvent.doubleClick(container.querySelector<HTMLElement>('.qe-sa-val-display')!);
      const speedInput2 = container.querySelector<HTMLInputElement>('.qe-sa-val-input')!;
      fireEvent.change(speedInput2, { target: { value: '999' } });
      fireEvent.keyDown(speedInput2, { key: 'Enter' });
      expect(container.querySelector('.qe-sa-val-input')).toBeNull();
      expect(container.querySelector<HTMLElement>('.qe-sa-val-display')!.textContent).toBe('240');

      // Persistent on desktop: outside pointerdown does not close the panel
      fireEvent.pointerDown(document.body);
      expect(container.querySelector('.qe-scroll-assist-panel')).not.toBeNull();

      // Clicking Play when already at the bottom automatically reverses direction to 'up'
      scroller.scrollTop = 1400;
      const revDirs: string[] = [];
      rerender(
        <ScrollAssist
          variant="inline"
          scrollContainerRef={ref}
          markdown={md}
          docKey="long-2"
          speed={25}
          onDirectionChange={(d) => revDirs.push(d)}
        />,
      );
      act(() => {
        fireEvent.scroll(scroller);
        flushRaf(80);
      });
      expect(container.querySelector('[data-scroll-assist]')?.getAttribute('data-variant')).toBe('inline');
      const reversePlayBtn = container.querySelector<HTMLButtonElement>('button[aria-label="开始自动向上滚动"]')!;
      fireEvent.click(reversePlayBtn);
      expect(revDirs).toEqual(['up']);
      expect(root!.dataset.running).toBe('1');
      act(() => {
        flushRaf(200);
        flushRaf(240); // dt=40ms at 25 px/s -> -1.0px exact
      });
      expect(scroller.scrollTop).toBe(1399);

      // Adjust page-step size via preset (50% of 600px = 300px) and double-click inline editor
      const step50 = Array.from(container.querySelectorAll<HTMLButtonElement>('.qe-sa-chip')).find(
        (b) => b.textContent === '50%',
      )!;
      fireEvent.click(step50);
      fireEvent.click(container.querySelector<HTMLButtonElement>('.qe-sa-step-btn')!); // ↑ 上一屏
      expect(scrollCalls.at(-1)).toEqual({ top: 1099, behavior: 'smooth' });
      const stepDisplay = container.querySelectorAll<HTMLElement>('.qe-sa-val-display')[1]!;
      fireEvent.doubleClick(stepDisplay);
      const stepInput = container.querySelector<HTMLInputElement>('input[aria-label="自定义按屏步进百分比（25–100）"]')!;
      fireEvent.change(stepInput, { target: { value: '10' } }); // clamped to 25
      fireEvent.keyDown(stepInput, { key: 'Enter' });
      expect(stepDisplay.textContent).toBe('25');

      // Custom 300px vertical ScrollRail hides preview HUD by default, shows it when opted in
      let scrubs = 0;
      const railView = render(
        <ScrollRail
          scrollContainerRef={ref}
          markdown={md}
          docKey="long-2"
          onScrubStart={() => { scrubs += 1; }}
        />,
      );
      const rail = railView.container.querySelector<HTMLElement>('[data-scroll-rail]')!;
      expect(rail).not.toBeNull();
      const track = rail.querySelector<HTMLElement>('.qe-scroll-rail-track')!;
      track.getBoundingClientRect = () =>
        ({ top: 100, bottom: 400, left: 0, right: 4, width: 4, height: 300, x: 0, y: 100, toJSON() {} }) as DOMRect;
      fireEvent.keyDown(rail, { key: 'End' });
      expect(scrubs).toBe(1);
      expect(scrollCalls.at(-1)).toEqual({ top: 1400, behavior: 'smooth' });
      fireEvent.pointerMove(rail, { clientY: 250 });
      expect(rail.querySelector('.qe-scroll-rail-hud')).toBeNull();
      railView.rerender(
        <ScrollRail
          scrollContainerRef={ref}
          markdown={md}
          docKey="long-2"
          showPreview
          onScrubStart={() => { scrubs += 1; }}
        />,
      );
      fireEvent.pointerMove(rail, { clientY: 250 });
      expect(rail.querySelector('.qe-scroll-rail-hud')?.textContent).toContain('50%');
      fireEvent.pointerDown(rail, { clientY: 250, button: 0, pointerId: 1 });
      expect(scroller.scrollTop).toBe(700);
      fireEvent.pointerUp(rail, { clientY: 250, pointerId: 1 });
      railView.unmount();
    } finally {
      unmount();
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
      window.requestAnimationFrame = origWinRaf;
      window.cancelAnimationFrame = origWinCancel;
      scroller.remove();
    }
  });

  test('renders Bear embedded attachments (video link, PDF preview card, zip download card, DNG RAW photo card)', () => {
    const md = [
      '# 附件测试',
      '[demo.mp4](/api/uploads/files/demo-video.mp4)<!-- {"embed":"true"} -->',
      '[report.pdf](/api/uploads/files/demo-report.pdf)<!-- {"embed":"true", "preview":"true"} -->',
      '[archive.zip](/api/uploads/files/demo-archive.zip)<!-- {"embed":"true"} -->',
      '![](/api/uploads/files/IMG_5122.dng)',
    ].join('\n\n');
    const { container } = render(<MarkdownEditor value={md} onChange={() => {}} />);

    expect(container.querySelector('[data-md-video]')).not.toBeNull();
    const cards = container.querySelectorAll<HTMLElement>('[data-md-attachment]');
    expect(cards.length).toBe(3);
    expect(cards[0]?.querySelector('object.qe-attachment-pdf')).toBeNull();
    expect(cards[0]?.querySelector('[data-pdf-reader]')).not.toBeNull();
    expect(cards[0]?.querySelector('[data-md-attachment-download]')).not.toBeNull();
    // PDF 3-mode zoom switcher (note / editor / fullscreen) + Escape exit
    fireEvent.click(cards[0]!.querySelector('[data-pdf-mode="editor"]')!);
    expect(document.body.querySelector('[data-pdf-editor-overlay]')).not.toBeNull();
    fireEvent.click(document.body.querySelector('[data-pdf-editor-overlay] [data-pdf-mode="fullscreen"]')!);
    expect(document.body.querySelector('[data-pdf-fullscreen-overlay]')).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.body.querySelector('[data-pdf-fullscreen-overlay]')).toBeNull();
    expect(document.body.querySelector('[data-pdf-editor-overlay]')).toBeNull();
    expect(cards[1]?.textContent).toContain('archive.zip');
    expect(cards[2]?.textContent).toContain('IMG_5122.dng');
  });

  test('clicking a #heading-slug anchor link scrolls to MarkdownEditor div heading and flashes it', () => {
    const md = [
      '## 目录',
      '- [穿过打印舱金属背板与 89 ㎡ 承重墙的信号底线与极限兜底](#穿过打印舱金属背板与-89-㎡-承重墙的信号底线与极限兜底)',
      '## 穿过打印舱金属背板与 89 ㎡ 承重墙的信号底线与极限兜底',
      '正文内容',
    ].join('\n\n');
    const { container } = render(<MarkdownEditor value={md} onChange={() => {}} />);
    const link = container.querySelector<HTMLAnchorElement>('a.qe-anchor-link');
    expect(link).not.toBeNull();
    const headingRow = container.querySelectorAll<HTMLElement>('[data-kind="heading"]')[1]!;
    let scrolled = false;
    headingRow.scrollIntoView = () => {
      scrolled = true;
    };
    fireEvent.click(link!);
    expect(scrolled).toBe(true);
    expect(headingRow.classList.contains('qe-flash-target')).toBe(true);
  });

  test('keeps fenced code blocks, dividers, comments, footnotes, tables, inline images, and ordered lists free of raw syntax when revealHighlightSyntax=false', () => {
    window.getSelection()?.removeAllRanges();
    let latest = [
      '```ts\nconst a = 1;\nagent B: ts/src/ws/kernel/*.ts\n```',
      '---',
      '<!-- standalone hidden comment -->',
      '正文带注释<!-- inline meta -->与脚注[^1]以及行内图 ![示意图](/api/uploads/files/inline.png) 结尾',
      '1. 第一步\n2. 第二步',
      '| 列A | 列B |\n| --- | --- |\n| 1 | 2 |',
      '[^1]: 脚注解释内容',
    ].join('\n\n');

    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    // Standalone comment block is hidden completely when revealHighlightSyntax=false
    expect(container.querySelector('.qe-comment-hidden-chip')).toBeNull();

    // 1. Clicking fenced code block keeps `.qe-code-wrap.is-active` card + language input, zero ``` fences!
    const codeWrap = container.querySelector<HTMLElement>('.qe-code-wrap')!;
    expect(codeWrap).not.toBeNull();
    fireEvent.click(codeWrap);
    const activeCodeWrap = container.querySelector<HTMLElement>('.qe-code-wrap.is-active');
    expect(activeCodeWrap).not.toBeNull();
    const activeCodeInput = activeCodeWrap!.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const visCodeText = activeCodeInput.textContent?.replaceAll('\u200B', '') ?? '';
    expect(visCodeText).not.toContain('```');
    expect(visCodeText).toContain('const a = 1;');
    expect(visCodeText).toContain('agent B: ts/src/ws/kernel/*.ts');
    // Syntax highlighting stays live inside active code block!
    expect(activeCodeInput.querySelector('.qe-tok-keyword')).not.toBeNull();

    // Pressing Enter inside active code block inserts a newline inside code body without splitting ``` fences!
    fireEvent.keyDown(activeCodeInput, { key: 'Enter' });
    expect(latest.startsWith('```ts\n')).toBe(true);
    expect(latest).toContain('\n```\n\n---');

    // Toggling revealHighlightSyntax=true reveals raw ``` fences, and false hides them again!
    rerender(
      <MarkdownEditor
        value={latest}
        revealHighlightSyntax
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(
      container.querySelector<HTMLElement>('[data-md-block-active-input]')?.textContent,
    ).toContain('```ts');

    rerender(
      <MarkdownEditor
        value={latest}
        revealHighlightSyntax={false}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(
      container.querySelector<HTMLElement>('[data-md-block-active-input]')?.textContent,
    ).not.toContain('```');

    // 2. Clicking paragraph with inline comment, footnoteRef, and inline image keeps raw syntax hidden!
    window.getSelection()?.removeAllRanges();
    const paraRow = container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!;
    fireEvent.click(paraRow);
    const activePara = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const paraVis = activePara.textContent?.replaceAll('\u200B', '') ?? '';
    expect(paraVis).not.toContain('<!--');
    expect(paraVis).not.toContain('[^1]');
    expect(paraVis).toContain('[1]');
    expect(activePara.querySelector('img.qe-inline-image')).not.toBeNull();

    // 3. Clicking ordered list renders accent `.qe-active-ordered-marker` instead of `.qe-syntax`
    window.getSelection()?.removeAllRanges();
    const listRow = container.querySelector<HTMLElement>('.qe-block-row[data-kind="list"]')!;
    fireEvent.click(listRow);
    const activeList = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(activeList.querySelector('.qe-active-ordered-marker')?.textContent).toBe('1. ');
    expect(activeList.querySelector('.qe-syntax')).toBeNull();

    // 4. Clicking table block keeps structured `<table class="qe-table">` instead of raw `| --- |` pipes
    window.getSelection()?.removeAllRanges();
    const tableRow = container.querySelector<HTMLElement>('.qe-block-row[data-kind="table"]')!;
    fireEvent.click(tableRow);
    expect(tableRow.querySelector('table.qe-table')).not.toBeNull();

    // 5. Clicking footnote definition hides raw `:` syntax and keeps prefix badge!
    window.getSelection()?.removeAllRanges();
    const fnRow = container.querySelector<HTMLElement>('.qe-block-row[data-kind="footnote"]')!;
    fireEvent.click(fnRow);
    const activeFn = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(activeFn.querySelector('.qe-active-footnote-prefix')?.textContent).toBe('[^1]');
    expect(activeFn.textContent?.replaceAll('\u200B', '')).not.toContain('[^1]:');

    // 6. Clicking `<hr>` never turns `<hr>` into raw `---` text!
    window.getSelection()?.removeAllRanges();
    const hrRow = container.querySelector<HTMLElement>('.qe-block-row[data-kind="hr"]')!;
    fireEvent.click(hrRow);
    expect(container.querySelector('hr.qe-hr')).not.toBeNull();
    expect(
      container.querySelector<HTMLElement>('[data-md-block-active-input]')?.textContent?.replaceAll('\u200B', ''),
    ).not.toContain('---');
  });

  test('table supports column drag resize, column drag reorder, row drag reorder, inline highlight rendering, and horizontal scroll', () => {
    window.getSelection()?.removeAllRanges();
    let latest = [
      '## 细节',
      [
        '| 序号 | 类别 | 考核 | 评分 |',
        '| --- | --- | --- | --- |',
        '| 1 | 研发 | 线上出现问题，非本人修改模块 | A |',
        '| 5 | 规划 | ==合理、准确地规划每个功能开发== | C |',
      ].join('\n'),
    ].join('\n\n');

    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    // 1. Scroll container exists & inline Bear `==...==` renders as `<mark>` inside unfocused cell!
    expect(container.querySelector('.qe-table-scroll')).not.toBeNull();
    const tableMark = container.querySelector('.qe-table td mark');
    expect(tableMark?.textContent).toBe('合理、准确地规划每个功能开发');

    // 2. Dragging column 3 (`考核`, index 2) resizer widens column and persists `colWidths` metadata
    const ths = Array.from(container.querySelectorAll<HTMLElement>('.qe-table thead th'));
    expect(ths).toHaveLength(4);
    const mockWidths = [64, 100, 260, 72];
    ths.forEach((th, idx) => {
      let left = 0;
      for (let k = 0; k < idx; k += 1) left += mockWidths[k]!;
      th.getBoundingClientRect = () =>
        ({
          left,
          right: left + mockWidths[idx]!,
          top: 0,
          bottom: 40,
          width: mockWidths[idx]!,
          height: 40,
          x: left,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
    });

    const col2Resizer = container.querySelector<HTMLElement>('[data-table-col-resizer="2"]')!;
    expect(col2Resizer).not.toBeNull();
    fireEvent.pointerDown(col2Resizer, { button: 0, clientX: 424, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 604, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 604, pointerId: 1 });

    expect(latest).toContain('<!-- {"colWidths":[64,100,440,72]} -->');
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const fixedTable = container.querySelector<HTMLTableElement>('table.qe-table.is-fixed-cols')!;
    expect(fixedTable).not.toBeNull();
    expect(fixedTable.style.width).toBe('676px');

    // 3. Column drag reorder: drag column 2 (`考核`) before column 1 (`类别`, index 1)
    const updatedThs = Array.from(container.querySelectorAll<HTMLElement>('.qe-table thead th'));
    const curWidths = [64, 100, 440, 72];
    updatedThs.forEach((th, idx) => {
      let left = 0;
      for (let k = 0; k < idx; k += 1) left += curWidths[k]!;
      th.getBoundingClientRect = () =>
        ({
          left,
          right: left + curWidths[idx]!,
          top: 0,
          bottom: 40,
          width: curWidths[idx]!,
          height: 40,
          x: left,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
    });
    const col2Grip = container.querySelector<HTMLElement>('[data-table-col-grip="2"]')!;
    fireEvent.pointerDown(col2Grip, { button: 0, clientX: 300, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 80, pointerId: 2 });
    fireEvent.pointerUp(window, { clientX: 80, pointerId: 2 });

    expect(latest).toContain('| 序号 | 考核 | 类别 | 评分 |');
    expect(latest).toContain('<!-- {"colWidths":[64,440,100,72]} -->');

    // 4. Row drag reorder: drag row 1 (`5`) above row 0 (`1`)
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const trs = Array.from(container.querySelectorAll<HTMLElement>('.qe-table tbody tr'));
    trs.forEach((tr, idx) => {
      const top = 40 + idx * 44;
      tr.getBoundingClientRect = () =>
        ({
          left: 0,
          right: 676,
          top,
          bottom: top + 44,
          width: 676,
          height: 44,
          x: 0,
          y: top,
          toJSON: () => ({}),
        }) as DOMRect;
    });
    const row1Grip = container.querySelector<HTMLElement>('[data-table-row-grip="1"]')!;
    fireEvent.pointerDown(row1Grip, { button: 0, clientY: 100, pointerId: 3 });
    fireEvent.pointerMove(window, { clientY: 44, pointerId: 3 });
    fireEvent.pointerUp(window, { clientY: 44, pointerId: 3 });

    const bodyLines = latest.split('\n').filter((l) => l.startsWith('| '));
    expect(bodyLines[2]).toContain('| 5 |');
    expect(bodyLines[3]).toContain('| 1 |');

    // 5. Clicking "重置列宽" (`自适应列宽`) inside the header `⋯` menu removes explicit widths cleanly
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const moreBtn = container.querySelector<HTMLElement>('button[aria-label="表格更多操作"]')!;
    expect(moreBtn).not.toBeNull();
    fireEvent.click(moreBtn);
    const resetBtn = container.querySelector<HTMLElement>('button[aria-label="重置列宽"]')!;
    expect(resetBtn).not.toBeNull();
    fireEvent.click(resetBtn);
    expect(latest).not.toContain('colWidths');
  });

  test('Bear 2 paragraph Enter inserts single newline, double Enter splits paragraphs, and never doubles blank lines above a table', () => {
    let latest = '# 新笔记\n\n我现在要写点东西。\n\n| 列1 | 列2 |\n| --- | --- |\n| 基础网络/内网 | 内容 |';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    // 1. Single Enter at end of paragraph before table keeps the EXACT SAME ActiveLiveBlock instance
    // (zero unmount, IME-safe!) and inserts an in-place trailing `\n` with 0 extra blank lines.
    const pRow = container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!;
    fireEvent.click(pRow);
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const leaf = active.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(leaf, leaf.textContent!.length);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();

    expect(latest).toBe('# 新笔记\n\n我现在要写点东西。\n\n| 列1 | 列2 |\n| --- | --- |\n| 基础网络/内网 | 内容 |');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(0);
    const sameActive = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    expect(sameActive).toBe(active);

    // Typing merges onto the same paragraph with a single `\n` (Bear 2 tight line break)
    const nlNode = document.createTextNode('[发反反复复]()');
    sameActive.appendChild(nlNode);
    fireEvent.input(sameActive);
    sync();
    expect(latest).toBe(
      '# 新笔记\n\n我现在要写点东西。\n[发反反复复]()\n\n| 列1 | 列2 |\n| --- | --- |\n| 基础网络/内网 | 内容 |',
    );
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);

    // 2. Pressing Enter right after an existing `\n` splits into a true `\n\n` paragraph break
    const mergedActive = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const nlLeaf = Array.from(mergedActive.querySelectorAll<HTMLElement>('span[data-rs]')).find((el) =>
      el.textContent?.includes('[发反反复复]()'),
    )!.firstChild!;
    const rAfterNl = document.createRange();
    rAfterNl.setStart(nlLeaf, 0);
    rAfterNl.collapse(true);
    sel.removeAllRanges();
    sel.addRange(rAfterNl);
    fireEvent.mouseUp(mergedActive);
    fireEvent.keyDown(mergedActive, { key: 'Enter' });
    sync();
    expect(latest).toBe(
      '# 新笔记\n\n我现在要写点东西。\n\n[发反反复复]()\n\n| 列1 | 列2 |\n| --- | --- |\n| 基础网络/内网 | 内容 |',
    );
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);

    // 3. Symmetric check: Enter at offset 0 of a non-first paragraph adds 1 blank line (`\n\n\n`), not `\n\n\n\n`
    const firstText = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const startLeaf = firstText.querySelector('span[data-rs]')!.firstChild!;
    const rStart = document.createRange();
    rStart.setStart(startLeaf, 0);
    rStart.collapse(true);
    sel.removeAllRanges();
    sel.addRange(rStart);
    fireEvent.mouseUp(firstText);
    fireEvent.keyDown(firstText, { key: 'Enter' });
    sync();
    expect(latest).toBe(
      '# 新笔记\n\n我现在要写点东西。\n\n\n[发反反复复]()\n\n| 列1 | 列2 |\n| --- | --- |\n| 基础网络/内网 | 内容 |',
    );
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    sel.removeAllRanges();
  });

  test('Bear 2 trailing paragraph Enter supports single newline, double Enter paragraph upgrade, Escape cleanup, and structural promotion', () => {
    let latest = '第一行';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    const focusEndAndEnter = () => {
      const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
      const leaf = active.querySelector('span[data-rs]')!.firstChild!;
      const sel = window.getSelection()!;
      const r = document.createRange();
      r.setStart(leaf, leaf.textContent!.length);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      fireEvent.mouseUp(active);
      fireEvent.keyDown(active, { key: 'Enter' });
      sync();
    };

    // Single Enter at EOF writes `\n` in-place (zero unmount) and Escape strips unused trailing `\n`
    fireEvent.click(container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!);
    const firstActive = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    focusEndAndEnter();
    expect(latest).toBe('第一行\n');
    expect(container.querySelector<HTMLElement>('[data-md-block-active-input]')).toBe(firstActive);
    fireEvent.keyDown(firstActive, { key: 'Escape' });
    sync();
    expect(latest).toBe('第一行');

    // Single Enter + type plain text -> tight `\n` inside same paragraph block
    fireEvent.click(container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!);
    focusEndAndEnter();
    let pEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    pEl.appendChild(document.createTextNode('第二行'));
    fireEvent.input(pEl);
    sync();
    expect(latest).toBe('第一行\n第二行');
    expect(container.querySelectorAll('.qe-block-row[data-kind="paragraph"]').length).toBe(1);

    // Mid-line Enter inside paragraph inserts single `\n`
    const pActive = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const pText = pActive.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const rMid = document.createRange();
    rMid.setStart(pText, 1);
    rMid.collapse(true);
    sel.removeAllRanges();
    sel.addRange(rMid);
    fireEvent.mouseUp(pActive);
    fireEvent.keyDown(pActive, { key: 'Enter' });
    sync();
    expect(latest).toBe('第\n一行\n第二行');

    // Double Enter at EOF upgrades `\n` -> `\n\n` (true paragraph break)
    latest = '段落A';
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!);
    focusEndAndEnter();
    expect(latest).toBe('段落A\n');
    pEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.keyDown(pEl, { key: 'Enter' });
    sync();
    expect(latest).toBe('段落A\n\n');
    let vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    vInput.textContent = '段落B';
    fireEvent.input(vInput);
    sync();
    expect(latest).toBe('段落A\n\n段落B');

    // Structural input (e.g. `- 项`) after single Enter keeps clean separation
    latest = '前言';
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!);
    focusEndAndEnter();
    expect(latest).toBe('前言\n');
    pEl = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.keyDown(pEl, { key: 'Enter' });
    sync();
    vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    vInput.textContent = '- 列表项';
    fireEvent.input(vInput);
    sync();
    expect(latest).toBe('前言\n\n- 列表项');
    sel.removeAllRanges();
  });

  test('pressing Enter at end of last block above existing trailing blank lines does not double tail newlines', () => {
    let latest = '末尾段落\n\n\n';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    fireEvent.click(container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"]')!);
    const active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const leaf = active.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(leaf, leaf.textContent!.length);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();

    expect(latest).toBe('末尾段落\n\n\n');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
    sel.removeAllRanges();
  });

  test('continues bullet, ordered, and todo lists on Enter, exits empty item cleanly, and handles Tab indent/outdent', () => {
    const placeCaretAtEnd = (activeEl: HTMLElement) => {
      const leaves = activeEl.querySelectorAll<HTMLElement>('[data-rs][data-re]');
      const last = Array.from(leaves)
        .reverse()
        .find((el) => !el.hasAttribute('data-md-decor') && el.firstChild?.nodeType === Node.TEXT_NODE);
      const node = last?.firstChild;
      if (!node) return;
      const sel = window.getSelection()!;
      const range = document.createRange();
      range.setStart(node, node.textContent?.length ?? 0);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      fireEvent.mouseUp(activeEl);
    };

    // 1. Bullet list continuation + Tab/Shift+Tab + Enter exit above a following block
    let latest = '- 第一项\n\n后文';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    fireEvent.click(container.querySelector<HTMLElement>('.qe-block-row[data-kind="list"]')!);
    let active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('- 第一项\n- \n\n后文');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);

    // Tab indents only the current list item, Shift+Tab outdents it back
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.keyDown(active, { key: 'Tab' });
    sync();
    expect(latest).toBe('- 第一项\n  - \n\n后文');
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.keyDown(active, { key: 'Tab', shiftKey: true });
    sync();
    expect(latest).toBe('- 第一项\n- \n\n后文');

    // Enter on empty trailing list item exits into a virtual empty line with zero extra blank lines
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('- 第一项\n\n后文');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);

    // 2. Ordered list increments numbering cleanly
    latest = '1. 步骤一';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-block-row[data-kind="list"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('1. 步骤一\n2. ');

    // 3. Checked todo list continues with an unchecked checkbox
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '- [x] 已完成';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-todo-text')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('- [x] 已完成\n- [ ] ');
    window.getSelection()?.removeAllRanges();
  });

  test('blank lines and virtual empty rows zero out margin-bottom in editor.css', async () => {
    const css = await Bun.file(new URL('../src/editor.css', import.meta.url)).text();
    expect(css).toMatch(
      /\.qe-blank-line,\s*\.qe-block-row\[data-md-virtual-empty\],\s*\.qe-block-row\[data-soft-next="true"\]\s*\{[^}]*margin-bottom:\s*0;/,
    );
    expect(css).toMatch(
      /\.qe-block-row:has\(\+\s*\.qe-blank-line\),\s*\.qe-block-row:has\(\+\s*\[data-md-virtual-empty\]\),\s*\.qe-block-row\[data-kind="heading"\]:has\(\+\s*\.qe-blank-line\),\s*\.qe-block-row\[data-kind="heading"\]:has\(\+\s*\[data-md-virtual-empty\]\)\s*\{[^}]*margin-bottom:\s*0;/,
    );
  });

  test('clicking in the left margin aligned with a blank line focuses that exact blank line slot', () => {
    const editorRef = { current: null as import('../src/MarkdownEditor.tsx').MarkdownEditorHandle | null };
    const { container } = render(
      <MarkdownEditor editorRef={editorRef} value={'第一段\n\n\n第二段'} onChange={() => {}} />,
    );
    const blank = container.querySelector<HTMLElement>('[data-md-blank-line]')!;
    expect(blank.getAttribute('data-blank-insert-at')).toBe('1');
    expect(blank.getAttribute('data-blank-slot')).toBe('0');
    const mkRect = (top: number, bottom: number): DOMRect =>
      ({ left: 80, right: 500, top, bottom, width: 420, height: bottom - top, x: 80, y: top, toJSON: () => ({}) }) as DOMRect;
    const rows = container.querySelectorAll<HTMLElement>('[data-block-index]');
    rows[0]!.getBoundingClientRect = () => mkRect(20, 46);
    blank.getBoundingClientRect = () => mkRect(46, 72);
    rows[1]!.getBoundingClientRect = () => mkRect(72, 98);

    // Click in left margin (x=40) vertically aligned with the blank line (y=58)
    act(() => {
      editorRef.current!.focusAtPoint?.(40, 58);
    });
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
  });

  test('ArrowUp and ArrowDown cross blocks from mid-line when visual rects place caret on edge line', () => {
    const mkRect = (left: number, top: number, right: number, bottom: number): DOMRect =>
      ({
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;

    const win = window as unknown as {
      Range: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    const origRangeGetClientRectsDesc = Object.getOwnPropertyDescriptor(win.Range.prototype, 'getClientRects');
    const origElGetClientRectsDesc = Object.getOwnPropertyDescriptor(win.Element.prototype, 'getClientRects');
    const origCaretFromPointDesc = Object.getOwnPropertyDescriptor(document, 'caretRangeFromPoint');
    try {
      const { container } = render(
        <MarkdownEditor value={'第一行文本\n\n第二行文本'} onChange={() => {}} />,
      );
      const rows = container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"]');
      expect(rows.length).toBe(2);

      // Click first paragraph and mock single-line visual geometry
      fireEvent.click(rows[0]!);
      const active1 = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
      const leaf1 = active1.querySelector<HTMLElement>('span[data-rs]')!;
      const textNode1 = leaf1.firstChild!;
      const sel = window.getSelection()!;
      const r = document.createRange();
      r.setStart(textNode1, 2); // Middle of line (offset 2, NOT raw.length!)
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      fireEvent.mouseUp(active1);

      Object.defineProperty(win.Range.prototype, 'getClientRects', {
        configurable: true,
        value(this: Range) {
          if (this.collapsed) return [mkRect(140, 20, 141, 40)] as unknown as DOMRectList;
          return [mkRect(100, 56, 200, 76)] as unknown as DOMRectList;
        },
      });
      Object.defineProperty(win.Element.prototype, 'getClientRects', {
        configurable: true,
        value(this: Element) {
          if (this.hasAttribute('data-rs')) return [mkRect(100, 20, 200, 40)] as unknown as DOMRectList;
          return [] as unknown as DOMRectList;
        },
      });
      rows[1]!.getBoundingClientRect = () => mkRect(100, 56, 200, 76);
      Object.defineProperty(document, 'caretRangeFromPoint', {
        configurable: true,
        value: () => {
          const targetLeaf = rows[1]!.querySelector('span[data-rs]')?.firstChild;
          if (!targetLeaf) return null;
          const out = document.createRange();
          out.setStart(targetLeaf, 2);
          out.collapse(true);
          return out;
        },
      });

      // Pressing ArrowDown from mid-line on single-line block jumps to block 2 preserving X column
      fireEvent.keyDown(active1, { key: 'ArrowDown' });
      const activeBlock2 = container.querySelector<HTMLElement>('[data-active-block-index="1"]');
      expect(activeBlock2).not.toBeNull();
      expect(activeBlock2!.textContent?.replaceAll('\u200B', '')).toBe('第二行文本');
      // Also verify caret landed at offset 2 (not clamped to 0) when X column matched
      const selAfter = window.getSelection();
      expect(selAfter?.anchorOffset).toBe(2);
      sel.removeAllRanges();
    } finally {
      if (origRangeGetClientRectsDesc) Object.defineProperty(win.Range.prototype, 'getClientRects', origRangeGetClientRectsDesc);
      else delete win.Range.prototype.getClientRects;
      if (origElGetClientRectsDesc) Object.defineProperty(win.Element.prototype, 'getClientRects', origElGetClientRectsDesc);
      else delete win.Element.prototype.getClientRects;
      if (origCaretFromPointDesc) Object.defineProperty(document, 'caretRangeFromPoint', origCaretFromPointDesc);
      else Reflect.deleteProperty(document, 'caretRangeFromPoint');
    }
  });

  test('manually entered blank lines persist when moving caret to another block or deleting nothing', () => {
    const placeCaretAtEnd = (activeEl: HTMLElement) => {
      const leaves = activeEl.querySelectorAll<HTMLElement>('[data-rs][data-re]');
      const last = Array.from(leaves)
        .reverse()
        .find((el) => !el.hasAttribute('data-md-decor') && el.firstChild?.nodeType === Node.TEXT_NODE);
      const node = last?.firstChild;
      if (!node) return;
      const sel = window.getSelection()!;
      const range = document.createRange();
      range.setStart(node, node.textContent?.length ?? 0);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      fireEvent.mouseUp(activeEl);
    };

    // 1. Todo item: Enter -> new empty todo, Enter -> exit into blank row, click another block -> keeps 1 blank line
    let latest = '- [ ] 【丙中洛】->\n\n## 芒康 -> 拉萨市\n\n南南线/喜马拉雅边境线';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    fireEvent.click(container.querySelector<HTMLElement>('.qe-todo-text')!);
    let active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);

    // Click bottom paragraph and ensure the blank row below the todo stays persisted
    fireEvent.click(container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index]')[0]!);
    sync();
    expect(latest).toBe('- [ ] 【丙中洛】->\n\n\n## 芒康 -> 拉萨市\n\n南南线/喜马拉雅边境线');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);

    // 2. Two blank lines created via Enter stay exactly 2 blank lines both while focused and after moving caret
    latest = '- [ ] 【丙中洛】->\n\n## 芒康 -> 拉萨市\n\n南南线/喜马拉雅边境线';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-todo-text')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    let vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    fireEvent.keyDown(vInput, { key: 'Enter' });
    sync();
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);

    fireEvent.click(container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index]')[0]!);
    sync();
    expect(latest).toBe('- [ ] 【丙中洛】->\n\n\n\n## 芒康 -> 拉萨市\n\n南南线/喜马拉雅边境线');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(2);

    // 3. Paragraph Enter between blocks: 1st Enter stays in-place `\n` (0 phantom lines on mouse click away),
    // 2nd Enter creates 1 real blank line (`\n\n\n`), 3rd Enter creates 2 (`\n\n\n\n`) monotonically!
    latest = '第一段\n\n第二段';
    sync();
    fireEvent.click(container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index]')[0]!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(container.querySelector<HTMLElement>('[data-md-block-active-input]')).toBe(active);
    expect(container.querySelectorAll('[data-md-blank-line], [data-md-virtual-empty]').length).toBe(0);
    // Moving away via mouse click after a single unused `\n` keeps 0 phantom blank lines.
    fireEvent.click(container.querySelector<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index="1"]')!);
    sync();
    expect(latest).toBe('第一段\n\n第二段');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);

    // Double & triple Enter between blocks add +1 real blank line monotonically (1 -> 2 -> 3)
    latest = '第一段\n\n第二段';
    sync();
    fireEvent.click(container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index]')[0]!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Enter' });
    sync();
    expect(latest).toBe('第一段\n\n\n第二段');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
    vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    fireEvent.keyDown(vInput, { key: 'Enter' });
    sync();
    expect(latest).toBe('第一段\n\n\n\n第二段');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
    vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    fireEvent.keyDown(vInput, { key: 'Enter' });
    sync();
    expect(latest).toBe('第一段\n\n\n\n\n第二段');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(2);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
    fireEvent.click(container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index]')[1]!);
    sync();
    expect(latest).toBe('第一段\n\n\n\n\n第二段');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(3);

    // Pressing Enter again at end of first paragraph when blank lines already exist still adds +1 blank line
    fireEvent.click(container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index]')[0]!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('第一段\n\n\n\n\n\n第二段');
    expect(container.querySelectorAll('[data-md-blank-line], [data-md-virtual-empty]').length).toBe(4);

    // Backspace on unpersisted blank row after todo exit returns cleanly without leaving extra blank line
    latest = '- [ ] 事项\n\n下文';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-todo-text')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaretAtEnd(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    fireEvent.keyDown(vInput, { key: 'Backspace' });
    sync();
    expect(latest).toBe('- [ ] 事项\n\n下文');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);

    // 4. Deleting an entire middle block does not leave a phantom extra blank line when moving caret away
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '前文\n\n待删\n\n后文';
    sync();
    fireEvent.click(container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index]')[1]!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    active.textContent = '';
    fireEvent.input(active);
    sync();
    fireEvent.click(container.querySelectorAll<HTMLElement>('.qe-block-row[data-kind="paragraph"][data-block-index]')[0]!);
    sync();
    expect(latest).toBe('前文\n\n后文');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    window.getSelection()?.removeAllRanges();
  });

  test('EditorFormatBar matches selection toolbar behavior across active, rendered, wrong-active, and multi-block selections', async () => {
    const { EditorFormatBar } = await import('../src/EditorFormatBar.tsx');
    const editorRef = { current: null as import('../src/MarkdownEditor.tsx').MarkdownEditorHandle | null };
    let latest = '深圳 -> 三亚\n\n赣州 -> 三亚\n\n三亚 -> 拉萨';
    const { container, rerender } = render(
      <>
        <MarkdownEditor editorRef={editorRef} value={latest} onChange={(v) => { latest = v; }} />
        <EditorFormatBar
          open
          editorMode="live"
          canEdit
          colorScheme="dark"
          onApplyFormat={(cmd, color) => editorRef.current?.applyFormat(cmd, color)}
          onInsertSnippet={(s, k) => editorRef.current?.insertSnippet(s, k)}
        />
      </>,
    );
    const sync = () =>
      rerender(
        <>
          <MarkdownEditor editorRef={editorRef} value={latest} onChange={(v) => { latest = v; }} />
          <EditorFormatBar
            open
            editorMode="live"
            canEdit
            colorScheme="dark"
            onApplyFormat={(cmd, color) => editorRef.current?.applyFormat(cmd, color)}
            onInsertSnippet={(s, k) => editorRef.current?.insertSnippet(s, k)}
          />
        </>,
      );

    const selectTextIn = (el: HTMLElement, sub: string) => {
      const findNode = (node: Node): Node | null => {
        if (node.nodeType === Node.TEXT_NODE) {
          return (node.textContent ?? '').includes(sub) ? node : null;
        }
        for (let i = 0; i < node.childNodes.length; i += 1) {
          const hit = findNode(node.childNodes[i]!);
          if (hit) return hit;
        }
        return null;
      };
      const node = findNode(el);
      if (!node) return false;
      const idx = (node.textContent ?? '').indexOf(sub);
      const sel = window.getSelection()!;
      const r = document.createRange();
      r.setStart(node, idx);
      r.setEnd(node, idx + sub.length);
      sel.removeAllRanges();
      sel.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      return true;
    };

    const bar = container.querySelector<HTMLElement>('[data-qe-format-bar]')!;

    // 1. Rendered selection (activeIndex === null) + bold / italic / highlight color / clear
    const rows = () => container.querySelectorAll<HTMLElement>('.qe-block-row[data-block-index]');
    expect(selectTextIn(rows()[1]!, '赣州')).toBe(true);
    fireEvent.pointerDown(bar.querySelector('button[aria-label="加粗"]')!);
    fireEvent.click(bar.querySelector('button[aria-label="加粗"]')!);
    sync();
    expect(latest).toBe('深圳 -> 三亚\n\n**赣州** -> 三亚\n\n三亚 -> 拉萨');

    // Toggle bold off via EditorFormatBar
    expect(selectTextIn(rows()[1]!, '赣州')).toBe(true);
    fireEvent.click(bar.querySelector('button[aria-label="加粗"]')!);
    sync();
    expect(latest).toBe('深圳 -> 三亚\n\n赣州 -> 三亚\n\n三亚 -> 拉萨');

    // Inline dropdown 5-color Bear highlight + clear (menu is portaled to `document.body`)
    expect(selectTextIn(rows()[1]!, '三亚')).toBe(true);
    fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
    fireEvent.click(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-highlight-color="purple"]')!);
    sync();
    expect(latest).toBe('深圳 -> 三亚\n\n赣州 -> ==🟣三亚==\n\n三亚 -> 拉萨');
    expect(selectTextIn(rows()[1]!, '三亚')).toBe(true);
    fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
    fireEvent.click(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-highlight-clear]')!);
    sync();
    expect(latest).toBe('深圳 -> 三亚\n\n赣州 -> 三亚\n\n三亚 -> 拉萨');

    // 2. Rendered selection + code / inlineMath / h2 / wikilink operate IN PLACE (never appended at EOF)
    expect(selectTextIn(rows()[0]!, '三亚')).toBe(true);
    fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
    fireEvent.click(Array.from(document.body.querySelectorAll<HTMLButtonElement>('[data-qe-fmt-menu] [role="menuitem"]')).find((b) => b.textContent?.includes('行内代码'))!);
    sync();
    expect(latest).toBe('深圳 -> `三亚`\n\n赣州 -> 三亚\n\n三亚 -> 拉萨');

    expect(selectTextIn(container.querySelector<HTMLElement>('[data-active-block-index="0"], [data-block-index="0"]')!, '深圳')).toBe(true);
    fireEvent.click(bar.querySelector('button[aria-label="标题与引用"]')!);
    fireEvent.click(Array.from(document.body.querySelectorAll<HTMLButtonElement>('[data-qe-fmt-menu] [role="menuitem"]')).find((b) => b.textContent?.includes('二级标题'))!);
    sync();
    expect(latest).toBe('## 深圳 -> `三亚`\n\n赣州 -> 三亚\n\n三亚 -> 拉萨');

    // 3. Active block with stale activeSel (0..0) + live DOM selection inside active block wraps exact live selection
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    window.getSelection()?.removeAllRanges();
    latest = '第一行文字\n\n第二行目标词';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    const activeInput = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    // Intentionally select inside active block WITHOUT firing mouseUp (simulates stale activeSel!)
    expect(selectTextIn(activeInput, '文字')).toBe(true);
    fireEvent.click(bar.querySelector('button[aria-label="斜体"]')!);
    sync();
    expect(latest).toBe('第一行*文字*\n\n第二行目标词');

    // 4. activeIndex on block 0 while live DOM selection is in rendered block 1 -> formats block 1, NOT block 0!
    expect(selectTextIn(container.querySelector<HTMLElement>('[data-block-index="1"]')!, '目标词')).toBe(true);
    fireEvent.click(bar.querySelector('button[aria-label="加粗"]')!);
    sync();
    expect(latest).toBe('第一行*文字*\n\n第二行**目标词**');

    // 5. Multi-block selection + block toggle (todo) converts all selected blocks in place
    const r0Leaf = container.querySelector<HTMLElement>('[data-block-index="0"] [data-rs]')!.firstChild!;
    const r1Leaf = container.querySelector<HTMLElement>('[data-block-index="1"] [data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const multi = document.createRange();
    multi.setStart(r0Leaf, 0);
    multi.setEnd(r1Leaf, r1Leaf.textContent!.length);
    sel.removeAllRanges();
    sel.addRange(multi);
    fireEvent.click(bar.querySelector('button[aria-label="待办清单"]')!);
    sync();
    expect(latest).toBe('- [ ] 第一行*文字*\n\n- [ ] 第二行**目标词**');

    // 6. Pointerdown on EditorFormatBar must NOT dismiss an open selection toolbar
    const todoRow = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
    expect(selectTextIn(todoRow, '第一行')).toBe(true);
    const origGetRectDesc = Object.getOwnPropertyDescriptor(window.Range.prototype, 'getBoundingClientRect');
    Object.defineProperty(window.Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () =>
        ({ top: 100, left: 100, right: 160, bottom: 120, width: 60, height: 20, x: 100, y: 100, toJSON: () => ({}) }) as DOMRect,
    });
    try {
      document.dispatchEvent(new Event('selectionchange'));
      fireEvent.pointerUp(window);
      await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
      sync();
      const tipBefore = document.querySelector('[data-md-selection-toolbar]');
      expect(tipBefore).not.toBeNull();
      fireEvent.pointerDown(bar.querySelector('button[aria-label="加粗"]')!);
      expect(document.querySelector('[data-md-selection-toolbar]')).not.toBeNull();
    } finally {
      if (origGetRectDesc) Object.defineProperty(window.Range.prototype, 'getBoundingClientRect', origGetRectDesc);
      else Reflect.deleteProperty(window.Range.prototype, 'getBoundingClientRect');
    }
    sel.removeAllRanges();
  });

  test('ArrowUp/ArrowDown and Backspace step accurately across blank lines, land at previous block end, and clean trailing soft newline', () => {
    let latest = '第一段\n\n\n\n第二段';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);

    // 1. ArrowDown from end of block 0 steps into blank slot 0 -> slot 1 -> block 1
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    let active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const leaf0 = active.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(leaf0, leaf0.textContent!.length);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'ArrowDown' });
    sync();
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    expect(container.querySelector('[data-md-blank-line]')!.getAttribute('data-blank-slot')).toBe('1');

    // Step from slot 0 -> slot 1
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!, { key: 'ArrowDown' });
    sync();
    expect(container.querySelector('[data-md-blank-line]')!.getAttribute('data-blank-slot')).toBe('0');

    // Step from slot 1 -> block 1 (start)
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!, { key: 'ArrowDown' });
    sync();
    expect(container.querySelector('[data-active-block-index="1"]')).not.toBeNull();

    // 2. Backspace at offset 0 of block 1 deletes 1 blank line instead of merging into block 0
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const leaf1 = active.querySelector('span[data-rs]')!.firstChild!;
    const r1 = document.createRange();
    r1.setStart(leaf1, 0);
    r1.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r1);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'Backspace' });
    sync();
    expect(latest).toBe('第一段\n\n\n第二段');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);

    // 3. ArrowUp from offset 0 of block 1 steps into blank slot 0, ArrowUp again lands at END of block 0 (offset 3)
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.keyDown(active, { key: 'ArrowUp' });
    sync();
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!, { key: 'ArrowUp' });
    sync();
    expect(container.querySelector('[data-active-block-index="0"]')).not.toBeNull();
    expect(window.getSelection()?.anchorOffset).toBe(3);

    // 4. Backspace on slot 0 of 2 blank lines removes 1 blank line and returns to END of block 0
    latest = '甲\n\n\n\n乙';
    sync();
    fireEvent.click(container.querySelectorAll<HTMLElement>('[data-md-blank-line]')[0]!);
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!, { key: 'Backspace' });
    sync();
    expect(latest).toBe('甲\n\n\n乙');
    expect(container.querySelector('[data-active-block-index="0"]')).not.toBeNull();
    expect(window.getSelection()?.anchorOffset).toBe(1);

    // 5. Escape from trailing soft Enter (`\n`) removes unused trailing newline consistently
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '末尾';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const lf = active.querySelector('span[data-rs]')!.firstChild!;
    const rEnd = document.createRange();
    rEnd.setStart(lf, lf.textContent!.length);
    rEnd.collapse(true);
    sel.removeAllRanges();
    sel.addRange(rEnd);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('末尾\n');
    expect(container.querySelector<HTMLElement>('[data-md-block-active-input]')).toBe(active);
    fireEvent.keyDown(active, { key: 'Escape' });
    sync();
    expect(latest).toBe('末尾');
    sel.removeAllRanges();
  });

  test('file drag displays per-block horizontal drop indicator and inserts at the indicated slot instead of whole-note red border', async () => {
    const css = await Bun.file(new URL('../src/editor.css', import.meta.url)).text();
    expect(css).toContain('.qe-editor[data-editor-mode="source"].is-drag-image');
    expect(css).not.toMatch(/^\.qe-editor\.is-drag-image\s*\{/m);

    let latest = '上段\n\n```whiteboard\n{"v":1,"s":[]}\n```\n\n下段';
    const { container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(v) => { latest = v; }}
        onUploadImage={async (file) => ({ url: `/api/uploads/files/${file.name}`, alt: 'pic', fileName: file.name, mimeType: file.type })}
      />,
    );
    const editor = container.querySelector<HTMLElement>('.qe-editor')!;
    const mkRect = (top: number, bottom: number): DOMRect =>
      ({ left: 56, right: 500, top, bottom, width: 444, height: bottom - top, x: 56, y: top, toJSON: () => ({}) }) as DOMRect;
    editor.getBoundingClientRect = () => mkRect(0, 400);
    const rows = container.querySelectorAll<HTMLElement>('.qe-block-row[data-block-index]');
    rows[0]!.getBoundingClientRect = () => mkRect(20, 60);
    rows[1]!.getBoundingClientRect = () => mkRect(72, 220);
    rows[2]!.getBoundingClientRect = () => mkRect(232, 272);

    const file = new File([new Uint8Array([1, 2, 3])], 'mid.png', { type: 'image/png' });
    const dt = { types: ['Files'], items: [{ kind: 'file', getAsFile: () => file }], files: [file] };
    const mkDragEvent = (type: string, y: number) => {
      const ev = new window.Event(type, { bubbles: true, cancelable: true }) as Event & {
        dataTransfer: typeof dt;
        clientY: number;
      };
      Object.defineProperty(ev, 'dataTransfer', { value: dt });
      Object.defineProperty(ev, 'clientY', { value: y });
      return ev;
    };
    // Hover just below the whiteboard (y=226 -> between block 1 whiteboard and block 2 paragraph -> insertAt=2)
    act(() => {
      editor.dispatchEvent(mkDragEvent('dragover', 226));
    });
    const indicator = container.querySelector<HTMLElement>('[data-md-drop-indicator]');
    expect(indicator).not.toBeNull();
    expect(indicator!.getAttribute('data-drop-insert-at')).toBe('2');

    await act(async () => {
      editor.dispatchEvent(mkDragEvent('drop', 226));
      await Promise.resolve();
      await Promise.resolve();
    });
    rerender(
      <MarkdownEditor
        value={latest}
        onChange={(v) => { latest = v; }}
        onUploadImage={async (f) => ({ url: `/api/uploads/files/${f.name}`, alt: 'pic', fileName: f.name, mimeType: f.type })}
      />,
    );
    expect(container.querySelector('[data-md-drop-indicator]')).toBeNull();
    expect(latest).toBe('上段\n\n```whiteboard\n{"v":1,"s":[]}\n```\n\n![pic](/api/uploads/files/mid.png)\n\n下段');
  });

  test('selected text supports lossless drag-and-drop for both full paragraphs and inline phrases with friendly indicators and Alt-copy', () => {
    let latest = '第一段包含**冰川**风景。\n\n第二段描述河流源头。';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);
    const editor = container.querySelector<HTMLElement>('.qe-editor')!;
    const mkRect = (left: number, right: number, top: number, bottom: number): DOMRect =>
      ({ left, right, top, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

    const selectSub = (blockIdx: number, sub: string) => {
      const row = container.querySelector<HTMLElement>(`[data-block-index="${blockIdx}"]`)!;
      const findNode = (node: Node): Node | null => {
        if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').includes(sub) ? node : null;
        for (let i = 0; i < node.childNodes.length; i += 1) {
          const hit = findNode(node.childNodes[i]!);
          if (hit) return hit;
        }
        return null;
      };
      const node = findNode(row)!;
      const idx = (node.textContent ?? '').indexOf(sub);
      const sel = window.getSelection()!;
      const r = document.createRange();
      r.setStart(node, idx);
      r.setEnd(node, idx + sub.length);
      sel.removeAllRanges();
      sel.addRange(r);
      return r;
    };

    const makeDragEv = (type: string, x: number, y: number, altKey = false) => {
      const store = new Map<string, string>();
      const dt = {
        types: ['application/x-qipao-md-range', 'text/plain'],
        effectAllowed: 'all',
        dropEffect: 'none',
        setData: (k: string, v: string) => { store.set(k, v); },
        getData: (k: string) => store.get(k) ?? '',
        setDragImage: () => {},
      };
      const ev = new window.Event(type, { bubbles: true, cancelable: true }) as Event & {
        dataTransfer: typeof dt;
        clientX: number;
        clientY: number;
        altKey: boolean;
      };
      Object.defineProperty(ev, 'dataTransfer', { value: dt });
      Object.defineProperty(ev, 'clientX', { value: x });
      Object.defineProperty(ev, 'clientY', { value: y });
      Object.defineProperty(ev, 'altKey', { value: altKey });
      return ev;
    };

    const mockLayout = () => {
      editor.getBoundingClientRect = () => mkRect(0, 500, 0, 300);
      const rows = container.querySelectorAll<HTMLElement>('.qe-block-row[data-block-index]');
      if (rows[0]) rows[0].getBoundingClientRect = () => mkRect(56, 460, 20, 48);
      if (rows[1]) rows[1].getBoundingClientRect = () => mkRect(56, 460, 62, 90);
      return rows;
    };

    // 1. Inline phrase drag (`冰川` inside `**冰川**`) -> vertical drop caret -> moves losslessly
    let rows = mockLayout();
    selectSub(0, '冰川');
    const origCaretRange = Object.getOwnPropertyDescriptor(document, 'caretRangeFromPoint');
    Object.defineProperty(document, 'caretRangeFromPoint', {
      configurable: true,
      value: () => {
        const target = rows[1]?.querySelector('[data-rs]')?.firstChild;
        if (!target) return null;
        const r = document.createRange();
        r.setStart(target, 3); // after "第二段"
        r.collapse(true);
        return r;
      },
    });
    try {
      act(() => {
        rows[0]!.dispatchEvent(makeDragEv('dragstart', 120, 34));
        editor.dispatchEvent(makeDragEv('dragover', 120, 76));
      });
      const caret = container.querySelector<HTMLElement>('[data-md-text-drop-caret]');
      expect(caret).not.toBeNull();
      expect(caret!.textContent).toContain('移动');

      // Alt-drag switches badge to "+ 复制" and copies instead of moving
      act(() => {
        editor.dispatchEvent(makeDragEv('dragover', 120, 76, true));
      });
      expect(container.querySelector('[data-md-text-drop-caret]')!.textContent).toContain('+ 复制');
      act(() => {
        editor.dispatchEvent(makeDragEv('drop', 120, 76, true));
      });
      sync();
      expect(latest).toBe('第一段包含**冰川**风景。\n\n第二段冰川描述河流源头。');

      // 2. Full paragraph drag -> horizontal insertion line below block 1 -> moves paragraph cleanly
      rows = mockLayout();
      const row0 = rows[0]!;
      const leaf0 = row0.querySelector('[data-rs]')!.firstChild!;
      const leafEnd = Array.from(row0.querySelectorAll('[data-rs]')).pop()!.firstChild!;
      const sel = window.getSelection()!;
      const fullRange = document.createRange();
      fullRange.setStart(leaf0, 0);
      fullRange.setEnd(leafEnd, leafEnd.textContent!.length);
      sel.removeAllRanges();
      sel.addRange(fullRange);
      act(() => {
        row0.dispatchEvent(makeDragEv('dragstart', 100, 34));
        editor.dispatchEvent(makeDragEv('dragover', 100, 88));
      });
      const line = container.querySelector<HTMLElement>('[data-md-text-drop-line]');
      expect(line).not.toBeNull();
      expect(line!.getAttribute('data-drop-insert-at')).toBe('2');
      expect(line!.textContent).toContain('移动到此处');
      act(() => {
        editor.dispatchEvent(makeDragEv('drop', 100, 88));
      });
      sync();
      expect(latest).toBe('第二段冰川描述河流源头。\n\n第一段包含**冰川**风景。');

      // 3. Self-drop hides indicator and leaves document unchanged
      rows = mockLayout();
      Object.defineProperty(document, 'caretRangeFromPoint', {
        configurable: true,
        value: () => {
          const target = rows[0]?.querySelector('[data-rs]')?.firstChild;
          if (!target) return null;
          const r = document.createRange();
          r.setStart(target, 1); // inside "第二段" (0..3)
          r.collapse(true);
          return r;
        },
      });
      selectSub(0, '第二段');
      act(() => {
        rows[0]!.dispatchEvent(makeDragEv('dragstart', 80, 34));
        editor.dispatchEvent(makeDragEv('dragover', 80, 34));
      });
      expect(container.querySelector('[data-md-text-drop-caret]')).toBeNull();
      act(() => {
        editor.dispatchEvent(makeDragEv('drop', 80, 34));
      });
      sync();
      expect(latest).toBe('第二段冰川描述河流源头。\n\n第一段包含**冰川**风景。');
      sel.removeAllRanges();
    } finally {
      if (origCaretRange) Object.defineProperty(document, 'caretRangeFromPoint', origCaretRange);
      else Reflect.deleteProperty(document, 'caretRangeFromPoint');
    }
  });

  test('AttachmentBlock never mounts <object> with a raw .qpe URL to prevent auto-download on refresh', async () => {
    const { AttachmentBlock } = await import('../src/AttachmentBlock.tsx');
    const { container } = render(
      <AttachmentBlock
        name="手册.pdf"
        href="/api/uploads/files/luuVKQJxDNwGhrXG3dN83W0N.qpe"
        raw='[手册.pdf](/api/uploads/files/luuVKQJxDNwGhrXG3dN83W0N.qpe)<!-- {"preview":"true"} -->'
        defaultPreview
        onChange={() => {}}
      />,
    );
    expect(container.querySelector('object.qe-attachment-pdf')).toBeNull();
    const empty = container.querySelector('.qe-attachment-pdf-empty');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain('重试');
    expect(empty?.textContent).toContain('下载');
    expect(empty?.textContent).toContain('收起');
  });

  test('switching between adjacent blank lines focuses the newly clicked slot on the very first click', () => {
    const { container } = render(
      <MarkdownEditor value={'上段\n\n\n\n\n下段'} onChange={() => {}} />,
    );
    // Click slot 2 first
    fireEvent.click(container.querySelector<HTMLElement>('[data-md-blank-line][data-blank-slot="2"]')!);
    const firstInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    expect(container.querySelector('[data-md-virtual-empty]')!.getAttribute('data-blank-slot')).toBe('2');
    expect(document.activeElement).toBe(firstInput);

    // Click slot 0 directly -> must remount (never move a focused contenteditable) and hold focus on click #1
    fireEvent.click(container.querySelector<HTMLElement>('[data-md-blank-line][data-blank-slot="0"]')!);
    const secondInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    expect(container.querySelector('[data-md-virtual-empty]')!.getAttribute('data-blank-slot')).toBe('0');
    expect(secondInput).not.toBe(firstInput);
    expect(document.activeElement).toBe(secondInput);
  });

  test('untoggling todo on a tight sibling line keeps that line selected instead of selecting the next paragraph', async () => {
    const p0 = '【杰马央宗冰川】';
    const p1 = '继续沿着219国道驾车130km。';
    const p2 = '从源头至中印边境的巴昔卡。';
    let latest = `${p0}\n${p1}\n\n${p2}`;
    const ref = { current: null as import('../src/MarkdownEditor.tsx').MarkdownEditorHandle | null };
    const { container, rerender } = render(
      <MarkdownEditor value={latest} editorRef={ref} onChange={(v) => { latest = v; }} />,
    );
    const sync = () =>
      rerender(<MarkdownEditor value={latest} editorRef={ref} onChange={(v) => { latest = v; }} />);

    // 1. Select only p1 inside tight block 0 (p0\np1) and toggle todo ON -> splits into block 0 & block 1
    const b0 = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
    const p1Leaf = Array.from(b0.querySelectorAll<HTMLElement>('[data-rs]')).find((el) =>
      el.textContent?.includes('继续沿着'),
    )!;
    const textNode = p1Leaf.firstChild!;
    const p1Start = textNode.textContent!.indexOf('继续沿着');
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(textNode, p1Start);
    r.setEnd(textNode, textNode.textContent!.length);
    sel.removeAllRanges();
    sel.addRange(r);
    await act(async () => {
      ref.current?.applyFormat('todo');
    });
    sync();
    expect(latest).toBe(`${p0}\n- [ ] ${p1}\n\n${p2}`);
    expect(container.querySelector('[data-active-block-index]')?.getAttribute('data-active-block-index')).toBe('1');
    expect(sel.toString()).toBe(p1);

    // 2. Toggle todo OFF -> merges back into block 0; selection must stay on p1, NEVER jump to p2
    await act(async () => {
      ref.current?.applyFormat('todo');
    });
    sync();
    expect(latest).toBe(`${p0}\n${p1}\n\n${p2}`);
    expect(container.querySelector('[data-active-block-index]')?.getAttribute('data-active-block-index')).toBe('0');
    expect(sel.toString()).toBe(p1);
    expect(sel.toString()).not.toContain('从源头');

    // 3. Multi-line todo untoggle clamps selection start to 0 when delta is more negative than start
    const fullB0 = container.querySelector<HTMLElement>('[data-active-block-index="0"]')!;
    const leaves = Array.from(fullB0.querySelectorAll<HTMLElement>('[data-rs]')).filter(
      (el) => el.firstChild && el.firstChild.nodeType === Node.TEXT_NODE && el.textContent!.length > 0,
    );
    const multi = document.createRange();
    multi.setStart(leaves[0]!.firstChild!, 0);
    multi.setEnd(leaves[leaves.length - 1]!.firstChild!, leaves[leaves.length - 1]!.firstChild!.textContent!.length);
    sel.removeAllRanges();
    sel.addRange(multi);
    await act(async () => {
      ref.current?.applyFormat('todo');
    });
    sync();
    expect(latest).toBe(`- [ ] ${p0}\n- [ ] ${p1}\n\n${p2}`);
    await act(async () => {
      ref.current?.applyFormat('todo');
    });
    sync();
    expect(latest).toBe(`${p0}\n${p1}\n\n${p2}`);
    expect(sel.toString()).toBe(`${p0}\n${p1}`);
    sel.removeAllRanges();
  });

  test('drag-selecting from outer .ed-editor-scroll margin or .qe-editor gutter works cleanly even with selectionToolbarEnabled=false and readOnly', async () => {
    const md = '第一段文字内容。\n\n第二段目标文字。';
    const scrollHost = document.createElement('div');
    scrollHost.className = 'ed-editor-scroll';
    document.body.appendChild(scrollHost);

    const origRowRectDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect');
    const origRangeRectsDesc = Object.getOwnPropertyDescriptor(window.Range.prototype, 'getClientRects');
    const origRangeRectDesc = Object.getOwnPropertyDescriptor(window.Range.prototype, 'getBoundingClientRect');
    const origRowRect = origRowRectDesc?.value as (() => DOMRect) | undefined;
    const origRangeRect = origRangeRectDesc?.value as (() => DOMRect) | undefined;
    const makeRect = (top: number, left: number, width: number, height: number): DOMRect =>
      ({
        top,
        left,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    const makePointerEv = (type: string, x: number, y: number, buttons = 1): Event => {
      const ev = new window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(ev, {
        clientX: { value: x },
        clientY: { value: y },
        button: { value: 0 },
        buttons: { value: buttons },
        shiftKey: { value: false },
      });
      return ev;
    };

    try {
      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.classList.contains('ed-editor-scroll')) return makeRect(0, 0, 1200, 600);
        const idx = this.getAttribute('data-block-index') ?? this.getAttribute('data-active-block-index');
        if (idx === '0') return makeRect(40, 260, 680, 24);
        if (idx === '1') return makeRect(80, 260, 680, 24);
        if (this.classList.contains('qe-editor')) return makeRect(0, 200, 800, 600);
        return origRowRect ? origRowRect.call(this) : makeRect(0, 0, 0, 0);
      };
      window.Range.prototype.getClientRects = function () {
        const node = this.startContainer;
        const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
        const row = el?.closest?.('[data-block-index], [data-active-block-index]');
        const idx = row?.getAttribute('data-block-index') ?? row?.getAttribute('data-active-block-index');
        const rect = idx === '0' ? makeRect(40, 260, 200, 24) : idx === '1' ? makeRect(80, 260, 200, 24) : null;
        return (rect ? [rect] : []) as unknown as DOMRectList;
      };
      window.Range.prototype.getBoundingClientRect = function () {
        const list = this.getClientRects();
        return list.length > 0 ? list[0]! : (origRangeRect ? origRangeRect.call(this) : makeRect(0, 0, 0, 0));
      };
      Object.defineProperty(scrollHost, 'clientWidth', { configurable: true, get: () => 1200 });

      const { rerender, unmount } = render(
        <MarkdownEditor value={md} onChange={() => {}} selectionToolbarEnabled={false} />,
        { container: scrollHost },
      );

      // 1. Start drag far out in outer `.ed-editor-scroll` left margin (x=20, y=50) -> drag down to right margin of block 1 (x=980, y=92)
      const mdEv = makePointerEv('mousedown', 20, 50, 1);
      scrollHost.dispatchEvent(mdEv);
      expect(mdEv.defaultPrevented).toBe(true);
      await act(async () => {
        scrollHost.dispatchEvent(makePointerEv('pointerdown', 20, 50, 1));
        window.dispatchEvent(makePointerEv('pointermove', 980, 92, 1));
        window.dispatchEvent(makePointerEv('pointerup', 980, 92, 0));
      });
      const sel = window.getSelection()!;
      expect(sel.toString()).toBe('第一段文字内容。第二段目标文字。');
      expect(sel.anchorNode?.parentElement?.closest('[data-block-index]')?.getAttribute('data-block-index')).toBe('0');
      expect(sel.focusNode?.parentElement?.closest('[data-block-index]')?.getAttribute('data-block-index')).toBe('1');

      // 2. Plain mousedown outside selection in outer margin clears the old selection
      const clearEv = new window.Event('mousedown', { bubbles: true, cancelable: true });
      Object.defineProperties(clearEv, {
        clientX: { value: 20 },
        clientY: { value: 50 },
        button: { value: 0 },
        detail: { value: 1 },
        shiftKey: { value: false },
      });
      scrollHost.dispatchEvent(clearEv);
      expect(sel.toString()).toBe('');

      // 3. ReadOnly guest mode also supports margin-to-margin free drag selection
      rerender(<MarkdownEditor value={md} readOnly onChange={() => {}} />);
      await act(async () => {
        scrollHost.dispatchEvent(makePointerEv('pointerdown', 1100, 92, 1));
        window.dispatchEvent(makePointerEv('pointermove', 15, 50, 1));
        window.dispatchEvent(makePointerEv('pointerup', 15, 50, 0));
      });
      expect(sel.toString()).toBe('第一段文字内容。第二段目标文字。');
      expect(sel.anchorNode?.parentElement?.closest('[data-block-index]')?.getAttribute('data-block-index')).toBe('1');
      expect(sel.focusNode?.parentElement?.closest('[data-block-index]')?.getAttribute('data-block-index')).toBe('0');
      sel.removeAllRanges();
      unmount();
    } finally {
      if (origRowRectDesc) Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origRowRectDesc);
      if (origRangeRectsDesc) Object.defineProperty(window.Range.prototype, 'getClientRects', origRangeRectsDesc);
      if (origRangeRectDesc) Object.defineProperty(window.Range.prototype, 'getBoundingClientRect', origRangeRectDesc);
      scrollHost.remove();
    }
  });

  test('AttachmentBlock renders frameless whiteboard-style PdfReader without <object> and maps PDF rotation rects accurately', async () => {
    const { AttachmentBlock } = await import('../src/AttachmentBlock.tsx');
    const { buildAnnotatedPdfFileName, mapStickerRectToPdfSpace } = await import('../src/pdf-export.ts');
    const { container } = render(
      <AttachmentBlock
        name="手册.pdf"
        href="/api/uploads/files/fake-decrypted.pdf"
        raw='[手册.pdf](/api/uploads/files/fake-decrypted.pdf)<!-- {"embed":"true","preview":"true","pdfNotes":[{"id":"n1","page":1,"x":0.2,"y":0.3,"text":"清晰标注","fontSize":20,"color":"#dc2626","bg":"paper"}]} -->'
        defaultPreview
        onChange={() => {}}
      />,
    );
    // Zero native browser plugin `<object>`, zero fat stacked header bar
    expect(container.querySelector('object.qe-attachment-pdf')).toBeNull();
    expect(container.querySelector('.qe-attachment-head')).toBeNull();
    expect(container.querySelector('[data-pdf-reader]')).not.toBeNull();
    expect(container.querySelector('[data-pdf-tool="text"]')).not.toBeNull();
    expect(container.querySelector('[data-pdf-layout="single"]')).not.toBeNull();
    fireEvent.click(container.querySelector('[data-pdf-layout="single"]')!);
    expect(container.querySelector('[data-pdf-layout="double"]')).not.toBeNull();
    expect(container.querySelector('[data-pdf-mode="note"]')).not.toBeNull();
    expect(container.querySelector('[data-pdf-mode="editor"]')).not.toBeNull();
    expect(container.querySelector('[data-pdf-mode="fullscreen"]')).not.toBeNull();

    // Rotation math for baked PDF export
    expect(buildAnnotatedPdfFileName('毛泽东选集.pdf')).toBe('毛泽东选集-已标注.pdf');
    expect(
      mapStickerRectToPdfSpace({
        boxX: 0,
        boxY: 0,
        boxWidth: 600,
        boxHeight: 800,
        rotationDeg: 0,
        xNorm: 0.1,
        yNorm: 0.25,
        stickerW: 100,
        stickerH: 40,
      }),
    ).toEqual({ x: 60, y: 560, rotateDeg: 0 });
    expect(
      mapStickerRectToPdfSpace({
        boxX: 0,
        boxY: 0,
        boxWidth: 600,
        boxHeight: 800,
        rotationDeg: 90,
        xNorm: 0.1,
        yNorm: 0.25,
        stickerW: 100,
        stickerH: 40,
      }),
    ).toEqual({ x: 190, y: 80, rotateDeg: 90 });
  });

  test('renders curved SVG marker strokes, switches/clears highlight color on hover, keeps blank lines on delete/EOF blur, and commits emoji after stuck composition', async () => {
    const css = await Bun.file(new URL('../src/editor.css', import.meta.url)).text();
    expect(css).toContain("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'");
    expect(css).toMatch(/\.qe-blank-line,\s*\.qe-block-row\[data-md-virtual-empty\]\s*\{[^}]*padding-block:\s*0;/);

    // 1. Hovering a <mark> switches color via floating palette & clears highlight cleanly
    let latest = '第一段 ==🟣雪山== 风景';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);
    const mark = container.querySelector<HTMLElement>('mark[data-mark-rs][data-mark-re]')!;
    expect(mark).not.toBeNull();
    mark.getBoundingClientRect = () =>
      ({ top: 120, left: 100, right: 160, bottom: 142, width: 60, height: 22, x: 100, y: 120, toJSON: () => ({}) }) as DOMRect;
    fireEvent.mouseOver(mark);
    const greenBtn = document.body.querySelector<HTMLButtonElement>('[data-md-mark-color="green"]')!;
    expect(greenBtn).not.toBeNull();
    fireEvent.click(greenBtn);
    sync();
    expect(latest).toBe('第一段 ==🟢雪山== 风景');

    fireEvent.mouseOver(container.querySelector<HTMLElement>('mark[data-mark-rs][data-mark-re]')!);
    fireEvent.click(document.body.querySelector<HTMLButtonElement>('[data-md-mark-clear]')!);
    sync();
    expect(latest).toBe('第一段 雪山 风景');

    // 2. Unified EOF exit rule: pressing Enter once at EOF and clicking away strips the unused single `\n`
    // (no phantom `\n\n\n` on mouse click away!).
    latest = '上段\n\n尾段';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="1"]')!);
    let active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const txt = active.querySelector('[data-rs]')!.firstChild!;
    const r = document.createRange();
    r.setStart(txt, txt.textContent!.length);
    r.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(r);
    fireEvent.mouseUp(active);
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    sync();
    expect(latest).toBe('上段\n\n尾段');

    // 3. Emoji picker (⌃⌘Space) input commits surrogate pair even if composingRef was left true
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    fireEvent.compositionStart(active);
    const span = active.querySelector('[data-rs]')!.firstChild!;
    span.textContent = `${span.textContent}🤗`;
    const ev = new window.Event('input', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'isComposing', { value: false });
    active.dispatchEvent(ev);
    sync();
    expect(latest).toContain('🤗');
  });

  test('supports Cmd+T/Cmd+L/Cmd+Shift+L, scopes inline code CSS, uses language dropdown, and exits code block on bottom click or Cmd+Enter', async () => {
    // 1. Inline code styling must not leak onto <pre><code> blocks (prevents stray rounded pills)
    const css = await Bun.file(new URL('../src/editor.css', import.meta.url)).text();
    expect(css).toContain('.qe-root :not(pre) > code {');
    expect(css).toMatch(/\.qe-code-pre > code\s*\{[^}]*display:\s*block;[^}]*padding:\s*0;[^}]*background:\s*transparent;/);

    // 2. Cmd+T on single wrapped paragraph => 1 checkbox; on 2 lines / 2 paragraphs => 2 checkboxes
    let latest = '这是一段自动折成两行的长文字';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    fireEvent.keyDown(window, { key: 't', code: 'KeyT', metaKey: true });
    sync();
    expect(latest).toBe('- [ ] 这是一段自动折成两行的长文字');

    fireEvent.keyDown(window, { key: 'l', code: 'KeyL', metaKey: true });
    sync();
    expect(latest).toBe('- 这是一段自动折成两行的长文字');

    fireEvent.keyDown(window, { key: 'L', code: 'KeyL', metaKey: true, shiftKey: true });
    sync();
    expect(latest).toBe('1. 这是一段自动折成两行的长文字');

    // Cross-block selection: 2 paragraphs -> 2 checkboxes / bullets / sequential ordered list
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '-40 度玻璃水\n\n-40 度防冻液';
    sync();
    const selectAcrossTwo = () => {
      const p0 = container.querySelector<HTMLElement>('[data-block-index="0"] [data-rs]')!.firstChild!;
      const p1 = container.querySelector<HTMLElement>('[data-block-index="1"] [data-rs]')!.firstChild!;
      const r = document.createRange();
      r.setStart(p0, 0);
      r.setEnd(p1, p1.textContent!.length);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(r);
    };
    selectAcrossTwo();
    fireEvent.keyDown(window, { key: 't', code: 'KeyT', metaKey: true });
    sync();
    expect(latest).toBe('- [ ] -40 度玻璃水\n\n- [ ] -40 度防冻液');

    fireEvent.keyDown(window, { key: 'l', code: 'KeyL', metaKey: true });
    sync();
    expect(latest).toBe('- -40 度玻璃水\n\n- -40 度防冻液');

    fireEvent.keyDown(window, { key: 'L', code: 'KeyL', metaKey: true, shiftKey: true });
    sync();
    expect(latest).toBe('1. -40 度玻璃水\n\n2. -40 度防冻液');

    // 3. Single block with explicit newline -> 2 checkboxes on Cmd+T
    window.getSelection()?.removeAllRanges();
    latest = '-40 度玻璃水\n-40 度防冻液';
    sync();
    const pMulti = container.querySelector<HTMLElement>('[data-block-index="0"] [data-rs]')!.firstChild!;
    const rm = document.createRange();
    rm.setStart(pMulti, 0);
    rm.setEnd(pMulti, pMulti.textContent!.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(rm);
    fireEvent.keyDown(window, { key: 't', code: 'KeyT', metaKey: true });
    sync();
    expect(latest).toBe('- [ ] -40 度玻璃水\n- [ ] -40 度防冻液');

    // 4. Code block uses dropdown (no <input>), updates fence lang cleanly, and exits on Cmd+Enter or bottom click
    window.getSelection()?.removeAllRanges();
    latest = '```hedddddd\n\n\n```';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    expect(container.querySelector('input.qe-code-lang-input')).toBeNull();
    const langBtn = container.querySelector<HTMLButtonElement>('[data-md-code-lang-btn]')!;
    expect(langBtn).not.toBeNull();
    expect(langBtn.textContent).toContain('hedddddd');
    fireEvent.click(langBtn);
    const tsOption = document.body.querySelector<HTMLButtonElement>('[data-md-code-lang-option="typescript"]')!;
    expect(tsOption).not.toBeNull();
    fireEvent.click(tsOption);
    sync();
    expect(latest).toBe('```typescript\n\n\n```');

    // Clicking just below a code block with no trailing blank line MUST NOT spawn a new row
    const codeRow = container.querySelector<HTMLElement>('[data-active-block-index="0"]')!;
    codeRow.getBoundingClientRect = () =>
      ({ top: 100, left: 40, right: 600, bottom: 200, width: 560, height: 100, x: 40, y: 100, toJSON: () => ({}) }) as DOMRect;
    const editorEl = container.querySelector<HTMLElement>('.qe-editor')!;
    fireEvent.click(editorEl, { clientX: 80, clientY: 208 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    expect(container.querySelector('[data-active-block-index="0"] [data-md-block-active-input]')).not.toBeNull();

    // Cmd+Enter inside active code block exits to a new paragraph outside the fence; Enter adds a blank line outside
    const activeCodeNow = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    fireEvent.keyDown(activeCodeNow, { key: 'Enter', metaKey: true });
    sync();
    const virtualInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]');
    expect(virtualInput).not.toBeNull();
    fireEvent.keyDown(virtualInput!, { key: 'Enter' });
    sync();
    expect(latest).toBe('```typescript\n\n\n```\n\n\n');

    // Cmd+Enter inside active code block also exits to a new paragraph outside the fence
    latest = '```typescript\nconst x = 1;\n```';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    const activeCode = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    fireEvent.keyDown(activeCode, { key: 'Enter', metaKey: true });
    sync();
    expect(container.querySelector('[data-md-virtual-empty] [data-md-block-active-input]')).not.toBeNull();
    expect(latest).toBe('```typescript\nconst x = 1;\n```');
  });

  test('fixes empty code/math typing fence leakage, empty block deletion (keys + button), math Enter/exit, and blank-line selection/delete', () => {
    // 1. Typing inside empty ` ```hedddddd\n``` ` MUST insert between fences (never ` ```fdsafas `)
    let latest = '```hedddddd\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    let activeCode = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    expect(activeCode.getAttribute('data-body-empty')).toBe('true');
    const codeZwsp = activeCode.querySelector('[data-rs]')!.firstChild!;
    codeZwsp.textContent = 'fdsafas';
    fireEvent.input(activeCode);
    sync();
    expect(latest).toBe('```hedddddd\nfdsafas\n```');

    // 2. Empty code block deletes cleanly with Delete key or Cmd+Backspace or delete button
    latest = '```hedddddd\n```';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    activeCode = container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    fireEvent.keyDown(activeCode, { key: 'Delete' });
    sync();
    expect(latest).toBe('');

    latest = '```ts\nconst a = 1;\n```';
    sync();
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-md-code-delete]')!);
    sync();
    expect(latest).toBe('');

    // 3. Empty math block hides `$$`, types cleanly between fences, Enter adds newline (never splits!), Cmd+Enter exits, delete button works
    latest = '$$\n$$';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-md-math-block]')!);
    const activeMath = container.querySelector<HTMLElement>('.qe-math-block.is-active [data-md-block-active-input]')!;
    expect(activeMath.textContent?.replaceAll('\u200B', '')).not.toContain('$$');
    expect(activeMath.getAttribute('data-body-empty')).toBe('true');
    activeMath.querySelector('[data-rs]')!.firstChild!.textContent = 'x^2';
    fireEvent.input(activeMath);
    sync();
    expect(latest).toBe('$$\nx^2\n$$');

    const mathBody = container.querySelector<HTMLElement>('.qe-math-block.is-active [data-md-block-active-input]')!;
    const mTxt = mathBody.querySelector('[data-rs]')!.firstChild!;
    const mr = document.createRange();
    mr.setStart(mTxt, mTxt.textContent!.length);
    mr.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(mr);
    fireEvent.mouseUp(mathBody);
    fireEvent.keyDown(mathBody, { key: 'Enter' });
    sync();
    expect(latest).toBe('$$\nx^2\n\n$$');

    // 2nd Enter preserves the blank line inside math block; 3rd consecutive empty Enter trims 2 blank lines and exits
    fireEvent.keyDown(container.querySelector<HTMLElement>('.qe-math-block.is-active [data-md-block-active-input]')!, {
      key: 'Enter',
    });
    sync();
    expect(latest).toBe('$$\nx^2\n\n\n$$');
    fireEvent.keyDown(container.querySelector<HTMLElement>('.qe-math-block.is-active [data-md-block-active-input]')!, {
      key: 'Enter',
    });
    sync();
    expect(latest).toBe('$$\nx^2\n$$');
    expect(container.querySelector('[data-md-virtual-empty] [data-md-block-active-input]')).not.toBeNull();

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-md-math-delete]')!);
    sync();
    expect(latest).toBe('');

    // 4. Blank lines contain selectable markers, support selecting blank+text, deleting them, and strip NBSP on copy
    latest = '上段\n\n\ndddd';
    sync();
    const blankRow = container.querySelector<HTMLElement>('[data-md-blank-line]')!;
    const blankMarker = blankRow.querySelector<HTMLElement>('[data-md-blank-marker]')!;
    expect(blankMarker).not.toBeNull();
    const ddddText = container.querySelector<HTMLElement>('[data-block-index="1"] [data-rs]')!.firstChild!;
    const selRange = document.createRange();
    selRange.setStart(blankMarker.firstChild!, 0);
    selRange.setEnd(ddddText, 2);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(selRange);
    let copied = '';
    const copyEv = new window.Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(copyEv, 'clipboardData', {
      value: { setData: (_t: string, v: string) => { copied = v; } },
    });
    container.querySelector<HTMLElement>('.qe-editor')!.dispatchEvent(copyEv);
    expect(copied).not.toContain('\u00A0');
    expect(copied).toContain('dd');

    fireEvent.keyDown(window, { key: 'Backspace' });
    sync();
    expect(latest).toBe('上段\n\ndd');
  });

  test('exits code block reliably via double-Enter, exit button between blocks, and ArrowDown across trailing widget', () => {
    // 1. Inside code block, 2nd Enter preserves blank line; 3rd consecutive empty Enter trims 2 blank lines & exits below
    let latest = '```ts\nconst x = 1;\n```';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    const activeCode = () => container.querySelector<HTMLElement>('.qe-code-wrap.is-active [data-md-block-active-input]')!;
    fireEvent.keyDown(activeCode(), { key: 'Enter' });
    sync();
    expect(latest).toBe('```ts\nconst x = 1;\n\n```');
    fireEvent.keyDown(activeCode(), { key: 'Enter' });
    sync();
    expect(latest).toBe('```ts\nconst x = 1;\n\n\n```');
    fireEvent.keyDown(activeCode(), { key: 'Enter' });
    sync();
    expect(latest).toBe('```ts\nconst x = 1;\n```');
    const virtualAfterTriple = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]');
    expect(virtualAfterTriple).not.toBeNull();
    virtualAfterTriple!.textContent = 'below';
    fireEvent.input(virtualAfterTriple!);
    sync();
    expect(latest).toBe('```ts\nconst x = 1;\n```\n\nbelow');

    // 2. Exit button inserts a new line directly between code block and following paragraph
    latest = '```ts\nconst a = 1;\n```\n\n下文';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-md-code-exit-btn]')!);
    sync();
    const midInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]');
    expect(midInput).not.toBeNull();
    midInput!.textContent = '中间新行';
    fireEvent.input(midInput!);
    sync();
    expect(latest).toBe('```ts\nconst a = 1;\n```\n\n中间新行\n\n下文');

    // 3. ArrowDown on last line of code block followed by a trailing widget (`---`) still exits to EOF
    latest = '```ts\nconst b = 2;\n```\n\n---';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    fireEvent.keyDown(activeCode(), { key: 'ArrowDown' });
    sync();
    expect(container.querySelector('[data-md-virtual-empty] [data-md-block-active-input]')).not.toBeNull();

    // 4. Clicking bottom hit zone below an active code block without a trailing blank line keeps caret in code (zero phantom row);
    // Cmd+Enter exits cleanly and Enter stays outside
    latest = '```ts\nconst c = 3;\n```';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    const activeRow = container.querySelector<HTMLElement>('[data-active-block-index="0"]')!;
    activeRow.getBoundingClientRect = () =>
      ({ top: 100, left: 40, right: 600, bottom: 180, width: 560, height: 80, x: 40, y: 100, toJSON: () => ({}) }) as DOMRect;
    const hitZone = container.querySelector<HTMLElement>('[data-md-bottom-hit-zone]')!;
    fireEvent.pointerDown(hitZone, { button: 0, clientX: 80, clientY: 220 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 86, clientY: 226 });
    fireEvent.pointerUp(window);
    fireEvent.click(hitZone, { clientX: 86, clientY: 226 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]')!, { key: 'Enter', metaKey: true });
    sync();
    const outInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]');
    expect(outInput).not.toBeNull();
    fireEvent.keyDown(outInput!, { key: 'Enter' });
    sync();
    expect(latest).toBe('```ts\nconst c = 3;\n```\n\n\n');

    // 5. Clicking strictly to the right outside the code block card without a trailing blank line does NOT spawn a new row;
    // ArrowDown exits below and Enter never touches the code block
    latest = '```ts\nconst d = 4;\n```';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    const rowRight = container.querySelector<HTMLElement>('[data-active-block-index="0"]')!;
    rowRight.getBoundingClientRect = () =>
      ({ top: 100, left: 40, right: 600, bottom: 180, width: 560, height: 80, x: 40, y: 100, toJSON: () => ({}) }) as DOMRect;
    const edRoot = container.querySelector<HTMLElement>('.qe-editor')!;
    fireEvent.click(edRoot, { clientX: 620, clientY: 140 });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]')!, { key: 'ArrowDown' });
    sync();
    const rightOutInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]');
    expect(rightOutInput).not.toBeNull();
    fireEvent.keyDown(rightOutInput!, { key: 'Enter' });
    sync();
    expect(latest).toBe('```ts\nconst d = 4;\n```\n\n\n');
  });

  test('newline & blank-line audit matrix: fence/widget Backspace guard, Delete merge/blank removal, block-0 blank lines, indented code & empty quote exit, multiline paste, and CSS rhythm', async () => {
    const css = await Bun.file(new URL('../src/editor.css', import.meta.url)).text();
    expect(css).toMatch(/\.qe-block-row\[data-kind="heading"\]:has\(\+\s*\.qe-blank-line\),\s*\.qe-block-row\[data-kind="heading"\]:has\(\+\s*\[data-md-virtual-empty\]\)\s*\{[^}]*margin-bottom:\s*6px;/);
    expect(css).toMatch(/\.qe-blank-line\s*\+\s*\.qe-block-row\[data-kind="heading"\],\s*\.qe-block-row\[data-md-virtual-empty\]\s*\+\s*\.qe-block-row\[data-kind="heading"\]\s*\{[^}]*margin-top:\s*calc\(26px \+ var\(--qe-paragraph-spacing, 10px\)\);/);
    expect(css).toMatch(/\.qe-block-row\[data-kind="hr"\]\s*\{[^}]*min-height:\s*0;/);

    let latest = '';
    const { container, rerender } = render(
      <MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} onChange={(v) => { latest = v; }} />);
    const placeCaret = (el: HTMLElement, where: 'start' | 'end') => {
      const textNodes: Text[] = [];
      const walk = (n: Node) => {
        if (n.nodeType === Node.TEXT_NODE) {
          textNodes.push(n as Text);
          return;
        }
        if (n.nodeType === Node.ELEMENT_NODE && (n as HTMLElement).hasAttribute('data-md-decor')) return;
        for (let i = 0; i < n.childNodes.length; i += 1) walk(n.childNodes[i]!);
      };
      walk(el);
      const sel = window.getSelection()!;
      const r = document.createRange();
      const target = where === 'start' ? textNodes[0] : textNodes[textNodes.length - 1];
      if (!target) {
        r.setStart(el, 0);
      } else {
        r.setStart(target, where === 'start' ? 0 : (target.textContent ?? '').length);
      }
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      fireEvent.mouseUp(el);
    };

    // 1. Backspace at offset 0 of paragraph below fenced code block or math block NEVER corrupts closing fence
    latest = '```ts\nconst a = 1;\n```\n\n后文';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="1"]')!);
    let active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'start');
    fireEvent.keyDown(active, { key: 'Backspace' });
    sync();
    expect(latest).toBe('```ts\nconst a = 1;\n```\n\n后文');
    expect(container.querySelector('[data-active-block-index="0"]')).not.toBeNull();

    latest = '$$\nx^2\n$$\n\n说明';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="1"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'start');
    fireEvent.keyDown(active, { key: 'Backspace' });
    sync();
    expect(latest).toBe('$$\nx^2\n$$\n\n说明');
    expect(container.querySelector('[data-active-block-index="0"]')).not.toBeNull();

    // 2. Backspace at offset 0 below hr widget NEVER appends text onto `---`
    latest = '---\n\n正文';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="1"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'start');
    fireEvent.keyDown(active, { key: 'Backspace' });
    sync();
    expect(latest).toBe('---\n\n正文');

    // 3. Forward Delete removes blank line below paragraph, merges next paragraph, and skips code block
    latest = '甲\n\n\n\n乙';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'end');
    fireEvent.keyDown(active, { key: 'Delete' });
    sync();
    expect(latest).toBe('甲\n\n\n乙');
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Delete' });
    sync();
    expect(latest).toBe('甲\n\n乙');
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Delete' });
    sync();
    expect(latest).toBe('甲乙');

    // Forward Delete refuses to merge into a fenced code block
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '前言\n\n```js\n1\n```';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'end');
    fireEvent.keyDown(active, { key: 'Delete' });
    sync();
    expect(latest).toBe('前言\n\n```js\n1\n```');

    // Forward Delete inside a blank line removes that blank line cleanly
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '上\n\n\n\n下';
    sync();
    fireEvent.click(container.querySelectorAll<HTMLElement>('[data-md-blank-line]')[0]!);
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!, { key: 'Delete' });
    sync();
    expect(latest).toBe('上\n\n\n下');

    // 4. Block 0 Enter at visual start of heading/quote/paragraph creates a clickable leading blank line (never orphan `# ` / `> `)
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '# 标题';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'start');
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('\n# 标题');
    expect(container.querySelector('[data-active-block-index="0"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    fireEvent.click(container.querySelector<HTMLElement>('[data-md-blank-line]')!);
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!, { key: 'Backspace' });
    sync();
    expect(latest).toBe('# 标题');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);

    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '首段';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'start');
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('\n首段');
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Backspace' });
    sync();
    expect(latest).toBe('首段');

    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '> 引用';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'start');
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('\n> 引用');

    // 5. Indented code block: 2nd Enter preserves blank line; 3rd consecutive empty Enter trims 2 blank lines and exits cleanly
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '    const x = 1;';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('.qe-code-wrap')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'end');
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('    const x = 1;\n    ');
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'end');
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('    const x = 1;\n    \n    ');
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'end');
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('    const x = 1;');
    expect(container.querySelector('[data-md-virtual-empty] [data-md-block-active-input]')).not.toBeNull();

    // 6. Plain Enter on trailing empty quote line trims ghost `> ` and exits cleanly
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '> 第一句\n> ';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-block-index="0"]')!);
    active = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    placeCaret(active, 'end');
    fireEvent.keyDown(active, { key: 'Enter' });
    sync();
    expect(latest).toBe('> 第一句\n\n');
    expect(container.querySelector('[data-md-virtual-empty] [data-md-block-active-input]')).not.toBeNull();

    // 7. Multiline paste into blank line splits blocks and preserves trailing blank lines
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '顶\n\n\n底';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-md-blank-line]')!);
    sync();
    const vInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    fireEvent.paste(vInput, {
      clipboardData: {
        getData: (t: string) => (t === 'text/plain' ? '中1\n\n中2\n\n\n' : ''),
        items: [],
        files: [],
      },
    });
    sync();
    expect(latest).toBe('顶\n\n中1\n\n中2\n\n\n底');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);

    // 8. Unclosed code block: exiting via ArrowDown/Cmd+Enter & pressing Enter/typing outside seals the fence and NEVER grows blank lines inside the code block
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '```\n阿大使萨方法';
    sync();
    fireEvent.click(container.querySelector<HTMLElement>('[data-md-bottom-hit-zone]')!);
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).toBeNull();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-active-block-index="0"] [data-md-block-active-input]')!, { key: 'ArrowDown' });
    sync();
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!, { key: 'Enter' });
    sync();
    expect(latest).toBe('```\n阿大使萨方法\n```\n\n\n');
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    const afterCodeLines = container.querySelectorAll('.qe-code-pre code > div');
    expect(afterCodeLines.length).toBe(1);

    const outCodeInput = container.querySelector<HTMLElement>('[data-md-virtual-empty] [data-md-block-active-input]')!;
    outCodeInput.textContent = '外部正文';
    fireEvent.input(outCodeInput);
    sync();
    expect(latest).toBe('```\n阿大使萨方法\n```\n\n\n外部正文');

    // 9. Clicking bottom hit zone when a trailing blank line already exists focuses that existing line in place (no extra row)
    fireEvent.keyDown(container.querySelector<HTMLElement>('[data-md-block-active-input]')!, { key: 'Escape' });
    latest = '```text\n阿大使萨方\n```\n\n\n';
    sync();
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(1);
    fireEvent.click(container.querySelector<HTMLElement>('[data-md-bottom-hit-zone]')!);
    sync();
    expect(container.querySelectorAll('[data-md-blank-line]').length).toBe(0);
    expect(container.querySelectorAll('[data-md-virtual-empty]').length).toBe(1);
    expect(container.querySelector('[data-md-virtual-empty]')!.getAttribute('data-blank-slot')).toBe('0');
    window.getSelection()?.removeAllRanges();
  });

  test('supports 10-item text color & highlight background palettes across SelectionFloatingToolbar, MarkHoverPalette, EditorFormatBar, TableBlockEditor, light/dark CSS, copy/paste, and Undo/Redo', async () => {
    const css = await Bun.file(new URL('../src/editor.css', import.meta.url)).text();
    const expectedColors = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
    for (const c of expectedColors) {
      expect(css).toContain(`.qe-root [data-text-color='${c}']`);
      expect(css).toContain(`.qe-root[data-color-scheme='light'] [data-text-color='${c}']`);
      expect(css).toContain(`.qe-root mark[data-highlight-color='${c}']`);
      expect(css).toContain(`.qe-root[data-color-scheme='light'] mark[data-highlight-color='${c}']`);
    }

    let latest = '色彩测试 段落';
    const editorRef = createRef<MarkdownEditorHandle>();
    const { container, rerender } = render(
      <div data-color-scheme="dark">
        <EditorFormatBar
          open
          editorMode="live"
          canEdit
          colorScheme="dark"
          onApplyFormat={(cmd, color) => editorRef.current?.applyFormat(cmd, color)}
          onInsertSnippet={(s, k) => editorRef.current?.insertSnippet(s, k)}
        />
        <MarkdownEditor
          editorRef={editorRef}
          value={latest}
          colorScheme="dark"
          onChange={(next) => { latest = next; }}
        />
      </div>,
    );
    const sync = (scheme: 'dark' | 'light' = 'dark') =>
      rerender(
        <div data-color-scheme={scheme}>
          <EditorFormatBar
            open
            editorMode="live"
            canEdit
            colorScheme={scheme}
            onApplyFormat={(cmd, color) => editorRef.current?.applyFormat(cmd, color)}
            onInsertSnippet={(s, k) => editorRef.current?.insertSnippet(s, k)}
          />
          <MarkdownEditor
            editorRef={editorRef}
            value={latest}
            colorScheme={scheme}
            onChange={(next) => { latest = next; }}
          />
        </div>,
      );
    const flush = () =>
      act(async () => {
        await new Promise((r) => window.requestAnimationFrame(() => r(null)));
        await new Promise((r) => window.requestAnimationFrame(() => r(null)));
      });
    const mkRect = (left: number, top: number, right: number, bottom: number): DOMRect =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) });
    const rangeProto = Object.getPrototypeOf(document.createRange()) as Range;
    const origGetClientRectsDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getClientRects');
    const origGetBoundingClientRectDesc = Object.getOwnPropertyDescriptor(rangeProto, 'getBoundingClientRect');
    rangeProto.getClientRects = () => [mkRect(80, 420, 160, 440)] as unknown as DOMRectList;
    rangeProto.getBoundingClientRect = () => mkRect(80, 420, 160, 440);

    try {
      // 1. SelectionFloatingToolbar 10-item text color menu: apply, compose with highlight, clear, Undo/Redo
      const selectFirstWord = () => {
        const leaf = container.querySelector('[data-block-index="0"] span[data-rs]')!;
        const textNode = leaf.firstChild!;
        const r = document.createRange();
        r.setStart(textNode, 0);
        r.setEnd(textNode, 4);
        const sel = window.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
      };
      selectFirstWord();
      await flush();

      fireEvent.click(document.querySelector('[data-md-sel-action="textColor"]')!);
      const fgMenu = document.querySelector('[data-md-sel-text-color-palette]')!;
      expect(fgMenu.querySelectorAll('[role="menuitemradio"]').length).toBe(10);
      expect(fgMenu.querySelector('[data-md-sel-text-color-clear]')?.getAttribute('aria-checked')).toBe('true');

      fireEvent.click(fgMenu.querySelector('[data-md-sel-text-color="orange"]')!);
      sync();
      await flush();
      expect(latest).toBe('[色彩测试]{color=orange} 段落');
      expect(container.querySelector('[data-text-color="orange"]')?.textContent).toBe('色彩测试');

      // Compose highlight background on the colored span
      selectFirstWord();
      await flush();
      fireEvent.click(document.querySelector('[data-md-sel-action="highlight"]')!);
      const bgMenu = document.querySelector('[data-md-sel-highlight-palette]')!;
      expect(bgMenu.querySelectorAll('[role="menuitemradio"]').length).toBe(10);
      fireEvent.click(bgMenu.querySelector('[data-md-sel-highlight-color="pink"]')!);
      sync();
      await flush();
      expect(latest).toBe('[=={pink}色彩测试==]{color=orange} 段落');
      expect(container.querySelector('[data-text-color="orange"] mark[data-highlight-color="pink"]')?.textContent).toBe('色彩测试');

      // Undo & Redo
      act(() => { expect(editorRef.current?.undo()).toBe(true); });
      sync();
      expect(latest).toBe('[色彩测试]{color=orange} 段落');
      act(() => { expect(editorRef.current?.redo()).toBe(true); });
      sync();
      expect(latest).toBe('[=={pink}色彩测试==]{color=orange} 段落');

      // Clear text color via Default text item while keeping pink background
      selectFirstWord();
      await flush();
      fireEvent.click(document.querySelector('[data-md-sel-action="textColor"]')!);
      fireEvent.click(document.querySelector('[data-md-sel-text-color-clear]')!);
      sync();
      expect(latest).toBe('=={pink}色彩测试== 段落');

      // 2. MarkHoverPalette lists all 9 highlight colors + Default clear (10 items) and switches pink -> brown -> clear
      window.getSelection()?.removeAllRanges();
      const mark = container.querySelector<HTMLElement>('mark[data-mark-rs][data-mark-re]')!;
      mark.getBoundingClientRect = () => mkRect(100, 120, 160, 142);
      fireEvent.mouseOver(mark);
      const hoverPalette = document.body.querySelector('[data-md-mark-palette]')!;
      expect(hoverPalette.querySelectorAll('[data-md-mark-color]').length).toBe(9);
      expect(hoverPalette.querySelector('[data-md-mark-clear]')).not.toBeNull();
      fireEvent.click(hoverPalette.querySelector('[data-md-mark-color="brown"]')!);
      sync();
      expect(latest).toBe('=={brown}色彩测试== 段落');

      // 3. EditorFormatBar inline dropdown exposes all 10 text colors and 10 highlight backgrounds in light scheme too
      sync('light');
      const bar = container.querySelector<HTMLElement>('[data-qe-format-bar]')!;
      selectFirstWord();
      await flush();
      fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
      expect(document.body.querySelectorAll('[data-qe-fmt-menu] [data-fmt-text-color]').length).toBe(9);
      expect(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-text-color-clear]')).not.toBeNull();
      expect(document.body.querySelectorAll('[data-qe-fmt-menu] [data-fmt-highlight-color]').length).toBe(9);
      expect(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-highlight-clear]')).not.toBeNull();
      fireEvent.click(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-text-color="gray"]')!);
      sync('light');
      expect(latest).toBe('=={brown}[色彩测试]{color=gray}== 段落');
      expect(container.querySelector('mark[data-highlight-color="brown"] [data-text-color="gray"]')?.textContent).toBe('色彩测试');

      // 4. TableBlockEditor renders inline text color and new highlight colors cleanly
      latest = '| 列A | 列B |\n| --- | --- |\n| [灰]{color=gray} | =={orange}橙== |';
      sync('light');
      expect(container.querySelector('table [data-text-color="gray"]')?.textContent).toBe('灰');
      expect(container.querySelector('table mark[data-highlight-color="orange"]')?.textContent).toBe('橙');

      // 5. Light-mode palette/tile CSS selectors & Escape / mixed-color / source-mode UI regressions
      expect(css).toContain("[data-theme='light'] .qe-mark-hover-palette");
      expect(css).toContain('[data-color-scheme="light"] .qe-fmt-color-tile');
      expect(css).toContain('[data-theme="light"] .qe-sel-hl-dot');

      latest = '[红]{color=red}[蓝]{color=blue}';
      sync('dark');
      const mixedRow = container.querySelector('[data-block-index="0"]')!;
      const mixedRange = document.createRange();
      mixedRange.selectNodeContents(mixedRow);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(mixedRange);
      document.dispatchEvent(new Event('selectionchange'));
      await flush();
      fireEvent.click(document.querySelector('[data-md-sel-action="textColor"]')!);
      const mixedMenu = document.querySelector<HTMLElement>('[data-md-sel-text-color-palette]')!;
      expect(mixedMenu.querySelector('[data-md-sel-text-color-clear]')?.getAttribute('aria-checked')).toBe('false');
      expect(mixedMenu.style.maxHeight).toMatch(/^\d+px$/);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(document.querySelector('[data-md-sel-text-color-palette]')).toBeNull();
      // Clicking another toolbar button also dismisses the open color menu
      fireEvent.click(document.querySelector('[data-md-sel-action="highlight"]')!);
      expect(document.querySelector('[data-md-sel-highlight-palette]')).not.toBeNull();
      fireEvent.click(document.querySelector('[data-md-sel-action="copy"]')!);
      expect(document.querySelector('[data-md-sel-highlight-palette]')).toBeNull();
    } finally {
      window.getSelection()?.removeAllRanges();
      if (origGetClientRectsDesc) Object.defineProperty(rangeProto, 'getClientRects', origGetClientRectsDesc);
      else Reflect.deleteProperty(rangeProto, 'getClientRects');
      if (origGetBoundingClientRectDesc) Object.defineProperty(rangeProto, 'getBoundingClientRect', origGetBoundingClientRectDesc);
      else Reflect.deleteProperty(rangeProto, 'getBoundingClientRect');
    }
  });

  test('EditorFormatBar switches and clears textColor and highlight cleanly in source mode', () => {
    let latest = '=={orange}测试==';
    const editorRef = createRef<MarkdownEditorHandle>();
    const { container, rerender } = render(
      <div data-color-scheme="dark">
        <EditorFormatBar
          open
          editorMode="source"
          canEdit
          colorScheme="dark"
          onApplyFormat={(cmd, color) => editorRef.current?.applyFormat(cmd, color)}
          onInsertSnippet={(s, k) => editorRef.current?.insertSnippet(s, k)}
        />
        <MarkdownEditor editorRef={editorRef} value={latest} mode="source" onChange={(next) => { latest = next; }} />
      </div>,
    );
    const sync = () =>
      rerender(
        <div data-color-scheme="dark">
          <EditorFormatBar
            open
            editorMode="source"
            canEdit
            colorScheme="dark"
            onApplyFormat={(cmd, color) => editorRef.current?.applyFormat(cmd, color)}
            onInsertSnippet={(s, k) => editorRef.current?.insertSnippet(s, k)}
          />
          <MarkdownEditor editorRef={editorRef} value={latest} mode="source" onChange={(next) => { latest = next; }} />
        </div>,
      );
    const ta = () => container.querySelector<HTMLTextAreaElement>('textarea')!;
    const bar = container.querySelector<HTMLElement>('[data-qe-format-bar]')!;

    ta().setSelectionRange(0, latest.length);
    fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
    fireEvent.click(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-highlight-color="pink"]')!);
    sync();
    expect(latest).toBe('=={pink}测试==');

    ta().setSelectionRange(0, latest.length);
    fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
    fireEvent.click(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-highlight-clear]')!);
    sync();
    expect(latest).toBe('测试');

    ta().setSelectionRange(0, latest.length);
    fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
    fireEvent.click(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-text-color="blue"]')!);
    sync();
    expect(latest).toBe('[测试]{color=blue}');

    ta().setSelectionRange(0, latest.length);
    fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
    fireEvent.click(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-text-color="purple"]')!);
    sync();
    expect(latest).toBe('[测试]{color=purple}');

    ta().setSelectionRange(0, latest.length);
    fireEvent.click(bar.querySelector('button[aria-label="标记与行内样式"]')!);
    fireEvent.click(document.body.querySelector('[data-qe-fmt-menu] [data-fmt-text-color-clear]')!);
    sync();
    expect(latest).toBe('测试');
  });

  test('R72: db-table CommonMark backtick info-string and standalone separator guards', async () => {
    const { detectMarkdownDbFeatures } = await import('@qipao/markdown');
    expect(
      detectMarkdownDbFeatures(
        '```md`foo\n| d | v |\n| --- | --- |\n| 1 | 2 |\n<!-- {"db":{"name":"Sales","views":[{"id":"v1","type":"line","title":"Revenue"}]}} -->',
      ),
    ).toEqual({ hasTable: true, hasChart: true, hasKanban: false });
    expect(detectMarkdownDbFeatures('---|---').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('hello\n\n--- | ---\n\nworld').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('| A |\n| --- |\n| 1 |').hasTable).toBe(true);
  });
});
