import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { createRef } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MarkdownEditor, type MarkdownEditorHandle } from '../src/MarkdownEditor.tsx';
import { preloadAllTier1Elements } from '../src/elements/tier1-loaders.tsx';

beforeAll(async () => {
  await preloadAllTier1Elements();
});

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  cleanup();
});

describe('@qipao/editor review regression guards', () => {
  test('WhiteboardBlock omits dead upload button when host does not supply onUploadImage', () => {
    const wbRaw = '```whiteboard\n{"version":1,"elements":[]}\n```';
    const { container, rerender } = render(<MarkdownEditor value={wbRaw} onChange={() => {}} />);
    expect(container.querySelector('[data-wb-tool="image"]')).toBeNull();

    rerender(
      <MarkdownEditor
        value={wbRaw}
        onChange={() => {}}
        onUploadImage={async () => ({ url: '/a.png' })}
      />,
    );
    expect(container.querySelector('[data-wb-tool="image"]')).not.toBeNull();
  });

  test('MarkHoverPalette clears hovered mark state when readOnly flips true so it never resurrects', () => {
    const { container, rerender } = render(
      <MarkdownEditor value="==高亮文字==" onChange={() => {}} readOnly={false} />,
    );
    const mark = container.querySelector('mark[data-mark-rs]')!;
    fireEvent.mouseOver(mark, { bubbles: true });
    expect(document.querySelector('[data-md-mark-palette]')).not.toBeNull();

    rerender(<MarkdownEditor value="==高亮文字==" onChange={() => {}} readOnly={true} />);
    expect(document.querySelector('[data-md-mark-palette]')).toBeNull();

    rerender(<MarkdownEditor value="==高亮文字==" onChange={() => {}} readOnly={false} />);
    expect(document.querySelector('[data-md-mark-palette]')).toBeNull();
  });

  test('SelectionFloatingToolbar clears stale state when disabled and re-enabled before rAF', async () => {
    const origRaf = window.requestAnimationFrame;
    const queued: Array<() => void> = [];
    window.requestAnimationFrame = (cb) => {
      queued.push(() => cb(0));
      return queued.length;
    };
    try {
      const { container, rerender } = render(
        <MarkdownEditor value="测试一段文本内容" onChange={() => {}} selectionToolbarEnabled />,
      );
      const txt = container.querySelector('[data-rs][data-re]')!.firstChild!;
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

      sel.removeAllRanges();
      rerender(
        <MarkdownEditor value="测试一段文本内容" onChange={() => {}} selectionToolbarEnabled={false} />,
      );
      rerender(
        <MarkdownEditor value="测试一段文本内容" onChange={() => {}} selectionToolbarEnabled />,
      );
      expect(document.querySelector('[data-md-selection-toolbar]')).toBeNull();
    } finally {
      window.requestAnimationFrame = origRaf;
    }
  });

  test('insertSnippet and applyFormat commit a single atomic transaction without reverting or double-emitting over a persistOnExit gap', () => {
    let latest = '# 标题\n\n正文段落';
    const log: string[] = [];
    const editorRef = createRef<MarkdownEditorHandle | null>();
    const onChange = (next: string) => {
      latest = next;
      log.push(next);
    };
    const { container, rerender } = render(
      <MarkdownEditor value={latest} editorRef={editorRef} onChange={onChange} />,
    );
    const sync = () => rerender(<MarkdownEditor value={latest} editorRef={editorRef} onChange={onChange} />);

    // Enter at end of heading creates a gap cursor with persistOnExit
    fireEvent.click(container.querySelector('[data-block-index="0"]')!);
    const inp = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const txt = inp.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(txt, txt.textContent!.length);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    fireEvent.mouseUp(inp);
    fireEvent.keyDown(inp, { key: 'Enter' });
    sync();
    expect(container.querySelector('[data-md-virtual-empty]')).not.toBeNull();

    log.length = 0;
    act(() => {
      editorRef.current!.insertSnippet('插入段', 'block');
    });
    sync();
    expect(log).toEqual(['# 标题\n\n正文段落\n\n插入段']);

    // Repeat with applyFormat('bold') on rendered heading while persistOnExit gap is active
    fireEvent.click(container.querySelector('[data-block-index="0"]')!);
    const inp2 = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const txt2 = inp2.querySelector('span[data-rs]')!.firstChild!;
    const r2 = document.createRange();
    r2.setStart(txt2, txt2.textContent!.length);
    r2.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r2);
    fireEvent.mouseUp(inp2);
    fireEvent.keyDown(inp2, { key: 'Enter' });
    sync();
    log.length = 0;

    const b0Txt = container.querySelector('[data-block-index="0"] span[data-rs]')!.firstChild!;
    const r3 = document.createRange();
    r3.setStart(b0Txt, 0);
    r3.setEnd(b0Txt, 2);
    sel.removeAllRanges();
    sel.addRange(r3);
    act(() => {
      editorRef.current!.applyFormat('bold');
    });
    sync();
    expect(log).toEqual(['# **标题**\n\n正文段落\n\n插入段']);
  });

  test('picking a WikiLink suggestion records exact post-insertion caret and stays clean across Undo/Redo', () => {
    let latest = '查看 [[测';
    const editorRef = createRef<MarkdownEditorHandle | null>();
    const onChange = (next: string) => {
      latest = next;
    };
    const suggestions = [{ id: '1', title: '测试笔记' }];
    const { container, rerender } = render(
      <MarkdownEditor value={latest} editorRef={editorRef} wikiSuggestions={suggestions} onChange={onChange} />,
    );
    const sync = () =>
      rerender(
        <MarkdownEditor value={latest} editorRef={editorRef} wikiSuggestions={suggestions} onChange={onChange} />,
      );

    fireEvent.click(container.querySelector('[data-block-index="0"]')!);
    const inp = container.querySelector<HTMLElement>('[data-md-block-active-input]')!;
    const txt = inp.querySelector('span[data-rs]')!.firstChild!;
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(txt, txt.textContent!.length);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    inp.textContent = '查看 [[测试';
    fireEvent.input(inp);
    sync();

    const btn = container.querySelector<HTMLButtonElement>('.qe-wiki-suggest-item')!;
    fireEvent.mouseDown(btn);
    sync();
    expect(latest).toBe('查看 [[测试笔记]]');

    act(() => {
      expect(editorRef.current!.undo()).toBe(true);
    });
    sync();
    expect(latest).toBe('查看 [[测试');

    act(() => {
      expect(editorRef.current!.redo()).toBe(true);
    });
    sync();
    expect(latest).toBe('查看 [[测试笔记]]');
  });

  test('hovering a mark or selecting text never invalidates inactive sibling EditorBlockRow DOM identity', () => {
    const { container } = render(
      <MarkdownEditor value={'第一段\n\n==高亮词== 第二段\n\n第三段'} onChange={() => {}} />,
    );
    const row0 = container.querySelector('[data-block-index="0"]');
    const row2 = container.querySelector('[data-block-index="2"]');
    const mark = container.querySelector('mark[data-mark-rs]')!;
    fireEvent.mouseOver(mark, { bubbles: true });
    expect(document.querySelector('[data-md-mark-palette]')).not.toBeNull();
    expect(container.querySelector('[data-block-index="0"]')).toBe(row0);
    expect(container.querySelector('[data-block-index="2"]')).toBe(row2);
  });
});
