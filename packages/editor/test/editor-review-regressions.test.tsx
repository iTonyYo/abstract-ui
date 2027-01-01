import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { createRef } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ElementHostController } from '@qipao/element-sdk';
import { MarkdownEditor, type MarkdownEditorHandle } from '../src/MarkdownEditor.tsx';
import { loadMermaidMod, preloadAllTier1Elements } from '../src/elements/tier1-loaders.tsx';

beforeAll(async () => {
  await Promise.all([preloadAllTier1Elements(), loadMermaidMod()]);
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
    fireEvent.click(btn);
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

  test('R47: MermaidBlock allows local editor/fullscreen expansion on protected notes without calling host persistence', () => {
    const viewModeCalls: Array<[string, string]> = [];
    const hostConfig: ElementHostController = {
      isProtected: true,
      enabledElements: new Set(['qipao.mermaid']),
      elementViewModes: {},
      onElementViewModeChange: (key, mode) => {
        viewModeCalls.push([key, mode]);
      },
      renderSandboxElement: () => <div data-testid="mock-mermaid-sandbox" />,
    };
    const md = '```mermaid\nflowchart TD\nA-->B\n```';
    const { container } = render(
      <MarkdownEditor value={md} onChange={() => {}} elementHost={hostConfig} />,
    );
    const editorBtn = container.querySelector<HTMLButtonElement>('button[aria-label="编辑区展开"]');
    const fsBtn = container.querySelector<HTMLButtonElement>('button[aria-label="全屏显示"]');
    expect(editorBtn).not.toBeNull();
    expect(fsBtn).not.toBeNull();
    act(() => {
      fireEvent.click(editorBtn!);
    });
    expect(document.body.querySelector('[data-el-editor-overlay]')).not.toBeNull();
    expect(viewModeCalls).toEqual([]);
    const editorExpandedBtn = document.body.querySelector<HTMLButtonElement>('button[aria-label="还原至正文"]');
    expect(editorExpandedBtn).not.toBeNull();
    act(() => {
      fireEvent.click(document.body.querySelector<HTMLButtonElement>('button[aria-label="全屏显示"]')!);
    });
    expect(document.body.querySelector('[data-el-fullscreen-overlay]')).not.toBeNull();
    expect(document.body.querySelector<HTMLButtonElement>('button[aria-label="还原退出全屏"]')).not.toBeNull();
    expect(viewModeCalls).toEqual([]);
  });

  test('R49: MermaidBlock never reads or writes localStorage on guest views (isGuest=true)', () => {
    const ls = window.localStorage;
    ls.clear();
    ls.setItem(
      'qipao-mermaid:prefs:local:mermaid:0',
      JSON.stringify({ paneMode: 'code', splitOrder: 'preview-left', splitRatio: 0.5, look: 'classic', noteHeight: 500 }),
    );
    let capturedRenderStatus: ((s: { ready: boolean; fingerprint?: string; mirrorDataUrl?: string }) => void) | undefined;
    const hostConfig: ElementHostController = {
      isGuest: true,
      isProtected: false,
      enabledElements: new Set(['qipao.mermaid']),
      elementViewModes: {},
      renderSandboxElement: (props) => {
        capturedRenderStatus = props.onRenderStatus;
        return <div data-testid="mock-guest-mermaid-sandbox" />;
      },
    };
    const md = '```mermaid\nflowchart TD\nA-->B\n```';
    const { container } = render(
      <MarkdownEditor value={md} onChange={() => {}} elementHost={hostConfig} />,
    );
    // Guest must ignore pre-seeded localStorage prefs (still renders sandbox in default preview mode).
    expect(container.querySelector('[data-testid="mock-guest-mermaid-sandbox"]')).not.toBeNull();
    const lookBtn = container.querySelector<HTMLButtonElement>('button[data-mermaid-look-btn]');
    expect(lookBtn).not.toBeNull();
    const initialAria = lookBtn?.getAttribute('aria-label') ?? '';
    expect(initialAria.includes('手绘') || initialAria.includes('经典')).toBe(true);
    if (lookBtn) {
      act(() => {
        fireEvent.click(lookBtn);
      });
    }
    act(() => {
      capturedRenderStatus?.({
        ready: true,
        mirrorDataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      });
    });
    const mermaidKeys: string[] = [];
    for (let i = 0; i < ls.length; i += 1) {
      const k = ls.key(i);
      if (k && k.startsWith('qipao-mermaid:') && k !== 'qipao-mermaid:prefs:local:mermaid:0') {
        mermaidKeys.push(k);
      }
    }
    expect(mermaidKeys).toEqual([]);
    ls.clear();
  });

  test('R53: computeNoteStats and extractNoteOutline stay linear on unclosed wiki/image/comment inputs', async () => {
    const { computeNoteStats, extractNoteOutline } = await import('../src/NoteInspector.tsx');
    const t0 = performance.now();
    computeNoteStats('[[id:x|y'.repeat(10_000));
    computeNoteStats('![a]('.repeat(10_000));
    computeNoteStats('<!--'.repeat(10_000));
    extractNoteOutline(`# ${'<!--'.repeat(10_000)}`);
    expect(performance.now() - t0).toBeLessThan(150);
  });

  test('R55: a11y labels on PdfReader/Tier2SandboxWidget/DbViewBar and PieceWindow Escape yield to inline edits', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    const pdfSrc = fs.readFileSync(path.join(base, 'PdfReader.tsx'), 'utf8');
    expect(pdfSrc).toContain("aria-label={ann.text ? `标注：${ann.text}` : '点击输入标注'}");
    expect(pdfSrc).toContain('aria-label="减小字号 (A-)"');
    expect(pdfSrc).toContain('aria-label="增大字号 (A+)"');
    expect(pdfSrc).toContain('data-qpw-inline-edit="true"');
    const tier2Src = fs.readFileSync(path.join(base, 'elements/Tier2SandboxWidget.tsx'), 'utf8');
    expect(tier2Src).toContain('aria-label={`${displayTitle} 源码`}');
    const viewBarSrc = fs.readFileSync(path.join(base, 'database/DbViewBar.tsx'), 'utf8');
    expect((viewBarSrc.match(/aria-haspopup="menu"/g) ?? []).length).toBeGreaterThanOrEqual(3);

    const { PieceWindow } = await import('../../piece-window/src/PieceWindow.tsx');
    let closed = false;
    const { unmount } = render(
      <PieceWindow onClose={() => { closed = true; }} title="Popup" closeOnEscape>
        <input data-qpw-inline-edit="true" aria-label="inline cell" defaultValue="abc" />
      </PieceWindow>,
    );
    const input = document.querySelector<HTMLInputElement>('input[data-qpw-inline-edit="true"]');
    expect(input).not.toBeNull();
    act(() => {
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(closed).toBe(false);
    unmount();
  });

  test('R56: PieceWindow yields Escape to visible descendant guard and inline/focus/a11y regressions hold', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    expect(fs.readFileSync(path.join(base, 'ScrollAssist.tsx'), 'utf8')).toContain(
      'data-qpw-inline-edit="true"',
    );
    const wbSrc = fs.readFileSync(path.join(base, 'WhiteboardBlock.tsx'), 'utf8');
    expect(wbSrc).toContain('data-qpw-inline-edit="true"');
    expect(wbSrc).toContain('data-qpw-escape-guard=""');
    expect(fs.readFileSync(path.join(base, 'AttachmentBlock.tsx'), 'utf8')).toContain(
      '[data-pdf-mode="editor"], [data-pdf-mode="fullscreen"], [data-md-attachment-preview]',
    );
    expect(fs.readFileSync(path.join(base, 'PdfReader.tsx'), 'utf8')).toContain(
      'downloadBtnRef.current?.focus({ preventScroll: true })',
    );
    expect(fs.readFileSync(path.join(base, 'database/DbViewBar.tsx'), 'utf8')).toContain(
      'ev.nativeEvent.keyCode === 229',
    );

    const { PieceWindow } = await import('../../piece-window/src/PieceWindow.tsx');
    let closed = false;
    const { unmount } = render(
      <PieceWindow onClose={() => { closed = true; }} title="Popup" closeOnEscape>
        <div data-qpw-escape-guard="" role="dialog" style={{ display: 'block' }}>
          <button type="button">inner popover</button>
        </div>
      </PieceWindow>,
    );
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(closed).toBe(false);
    unmount();
  });

  test('R57: PdfReader page-input Escape guard, PieceWindow visibility/inert/z-index guards, and WhiteboardBlock waiter cleanup', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    const pdfSrc = fs.readFileSync(path.join(base, 'PdfReader.tsx'), 'utf8');
    expect(pdfSrc).toContain('cancellingPageInputRef.current = true');
    expect(pdfSrc).toContain('if (cancellingPageInputRef.current)');
    const wbSrc = fs.readFileSync(path.join(base, 'WhiteboardBlock.tsx'), 'utf8');
    expect(wbSrc).toContain('const MAX_CACHED_IMAGES = 48;');
    expect(wbSrc).toContain('for (const w of waiters) w.onEvict();');
    const pdfCss = fs.readFileSync(path.join(base, 'elements/pdf.css'), 'utf8');
    expect(pdfCss).toContain('.qe-pdf-reader.is-expanded .qe-pdf-scroll');
    expect(pdfCss).toContain('.qe-pdf-reader.is-expanded .qe-pdf-hint');

    const { PieceWindow } = await import('../../piece-window/src/PieceWindow.tsx');
    let closed = false;
    const { unmount } = render(
      <div>
        <div style={{ opacity: '0' }}>
          <div data-qpw-escape-guard="" style={{ width: 20, height: 20 }}>hidden by ancestor</div>
        </div>
        <div inert={true}>
          <div data-qpw-escape-guard="" style={{ width: 20, height: 20 }}>inert guard</div>
        </div>
        <PieceWindow onClose={() => { closed = true; }} title="Popup" closeOnEscape>
          <div>body</div>
        </PieceWindow>
      </div>,
    );
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(closed).toBe(true);
    unmount();
  });

  test('R58: PieceWindow onPointerDown respects modal dialogs and transform stacking resets; menus carry escape guard; PdfReader text-mode Escape defers to inline inputs and menus', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    const pdfSrc = fs.readFileSync(path.join(base, 'PdfReader.tsx'), 'utf8');
    expect(pdfSrc).toContain("targetEl?.closest('[data-qpw-inline-edit=\"true\"]')");
    expect(pdfSrc).toContain('if (isSurfaceOverlayOccluded(ownOverlay, myZ, { includeFloatingWindows: true })) return;');
    expect(pdfSrc).toContain('data-qpw-escape-guard=""');
    const mermaidSrc = fs.readFileSync(path.join(base, 'MermaidBlock.tsx'), 'utf8');
    expect(mermaidSrc).toContain('data-qpw-escape-guard=""');
    const qpwSrc = fs.readFileSync(path.resolve(base, '../../piece-window/src/PieceWindow.tsx'), 'utf8');
    expect(qpwSrc).toContain('createsNonPositionedStackingContext');

    const { PieceWindow } = await import('../../piece-window/src/PieceWindow.tsx');
    let closed = false;
    const { unmount } = render(
      <div>
        <div role="dialog" aria-modal="true" style={{ width: 100, height: 100, position: 'fixed', zIndex: 20000 }}>
          <button type="button" id="r58-modal-btn">inside modal</button>
        </div>
        <PieceWindow onClose={() => { closed = true; }} title="Popup" closeOnOutsideClick>
          <div>body</div>
        </PieceWindow>
      </div>,
    );
    const btn = document.getElementById('r58-modal-btn');
    act(() => {
      btn?.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
    });
    expect(closed).toBe(false);
    unmount();
  });

  test('R59: FormatBar portals carry escape guard, isSurfaceOverlayOccluded supports .qe-fmt-menu and floating windows, and modal PieceWindow Tab yields to higher modal', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    const fmtSrc = fs.readFileSync(path.join(base, 'EditorFormatBar.tsx'), 'utf8');
    expect((fmtSrc.match(/data-qpw-escape-guard=""/g) ?? []).length).toBeGreaterThanOrEqual(2);
    const portalSrc = fs.readFileSync(path.join(base, 'elements/useElementSurfacePortal.ts'), 'utf8');
    expect(portalSrc).toContain('.qe-fmt-menu');
    expect(portalSrc).toContain('includeFloatingWindows');
    const qpwSrc = fs.readFileSync(path.resolve(base, '../../piece-window/src/PieceWindow.tsx'), 'utf8');
    expect(qpwSrc).toContain('if (ev.defaultPrevented || ev.key !== \'Tab\'');
    const { isSurfaceOverlayOccluded } = await import('../src/elements/useElementSurfacePortal.ts');
    const menu = document.createElement('div');
    menu.className = 'qe-fmt-menu qe-fmt-menu--portal';
    menu.setAttribute('data-qpw-escape-guard', '');
    menu.style.position = 'fixed';
    menu.style.zIndex = '10120';
    menu.style.width = '120px';
    menu.style.height = '80px';
    menu.getClientRects = () => [{ x: 0, y: 0, width: 120, height: 80, top: 0, left: 0, right: 120, bottom: 80, toJSON: () => ({}) }] as unknown as DOMRectList;
    document.body.appendChild(menu);
    expect(isSurfaceOverlayOccluded(null, 65)).toBe(true);
    expect(isSurfaceOverlayOccluded(null, 65, { ignoreTransientMenus: true })).toBe(false);
    menu.remove();
    const win = document.createElement('div');
    win.className = 'qpw-window';
    win.style.position = 'fixed';
    win.style.zIndex = '10040';
    win.style.width = '200px';
    win.style.height = '200px';
    win.getClientRects = () => [{ x: 0, y: 0, width: 200, height: 200, top: 0, left: 0, right: 200, bottom: 200, toJSON: () => ({}) }] as unknown as DOMRectList;
    document.body.appendChild(win);
    expect(isSurfaceOverlayOccluded(null, 65)).toBe(false);
    expect(isSurfaceOverlayOccluded(null, 65, { includeFloatingWindows: true })).toBe(true);
    win.remove();
  });

  test('R60: FormatBar menus expose aria-label, PdfReader print timer guards disposed, and markdown meta ignores __proto__', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    const fmtSrc = fs.readFileSync(path.join(base, 'EditorFormatBar.tsx'), 'utf8');
    expect(fmtSrc).toContain('aria-label={cfg.ariaLabel}');
    expect(fmtSrc).toContain('aria-label="表格与图表"');
    const pdfSrc = fs.readFileSync(path.join(base, 'PdfReader.tsx'), 'utf8');
    expect(pdfSrc).toContain('if (!disposed)');
    const portalSrc = fs.readFileSync(path.join(base, 'elements/useElementSurfacePortal.ts'), 'utf8');
    expect(portalSrc).toContain("cs.opacity === '0'");
    const { parsePipeTable } = await import('@qipao/markdown');
    const tbl = parsePipeTable(
      '| A | B |\n| --- | --- |\n| 1 | 2 |\n<!-- {"__proto__":{"injected":"yes"},"foo":"bar"} -->',
    );
    expect((tbl?.rawMetaExtra as Record<string, unknown> | undefined)?.injected).toBeUndefined();
    expect(tbl?.rawMetaExtra?.foo).toBe('bar');
  });

  test('R68: wiki-link listbox keyboard wiring, NoteInspector RTL tablist, DbTableGrid link guard, DbPieChartView donut button', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    const abcSrc = fs.readFileSync(path.join(base, 'editor/components/ActiveBlockContainer.tsx'), 'utf8');
    expect(abcSrc).toContain('ariaActiveDescendant=');
    expect(abcSrc).toContain("ev.key === 'ArrowDown'");
    expect(abcSrc).toContain('onClick={() => commitWikiSuggestion(item)}');
    const inspSrc = fs.readFileSync(path.join(base, 'NoteInspector.tsx'), 'utf8');
    expect(inspSrc).toContain("'--qe-tab-idx': activeIndex");
    expect(inspSrc).toContain('aria-controls=');
    expect(inspSrc).toContain('tabIndex={tab === ');
    const cssSrc = fs.readFileSync(path.join(base, 'editor.css'), 'utf8');
    expect(cssSrc).toContain('[dir="rtl"] .qe-inspector-tab-thumb');
    const gridSrc = fs.readFileSync(path.join(base, 'database/DbTableGrid.tsx'), 'utf8');
    expect(gridSrc).toContain("closest('a, button, [role=\"button\"], [role=\"link\"]')");
    const pieSrc = fs.readFileSync(path.join(base, 'database/DbPieChartView.tsx'), 'utf8');
    expect(pieSrc).toContain("aria-label={centerMode === 'sum'");
  });

  test('R69: ActiveBlockContainer single-commit wiki suggestion, RTL tab divider, CodeLanguageSelect useId+aria-controls, donut focus ring', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    const abcSrc = fs.readFileSync(path.join(base, 'editor/components/ActiveBlockContainer.tsx'), 'utf8');
    const mdIdx = abcSrc.indexOf('onMouseDown={(ev) => {');
    const mdSlice = abcSrc.slice(mdIdx, mdIdx + 120);
    expect(mdSlice).toContain('ev.preventDefault();');
    expect(mdSlice).not.toContain('commitWikiSuggestion');
    const cssSrc = fs.readFileSync(path.join(base, 'editor.css'), 'utf8');
    expect(cssSrc).toContain('.qe-inspector-tab + .qe-inspector-tab::before');
    expect(cssSrc).toContain('inset-inline-start: -0.5px;');
    const subSrc = fs.readFileSync(path.join(base, 'editor/components/BlockSubViews.tsx'), 'utf8');
    expect(subSrc).toContain('const listboxId = useId();');
    expect(subSrc).toContain('aria-controls={open && pos ? listboxId : undefined}');
    expect(subSrc).not.toContain('aria-activedescendant={`qe-code-lang-opt-');
    const tblCss = fs.readFileSync(path.join(base, 'elements/table.css'), 'utf8');
    expect(tblCss).toContain('.qe-pie-center-btn:focus-visible');
  });

  test('R70: wiki combobox/selection sync, db-table finiteness/sort/1-col, and live image_opt_core.wasm clear_out + header guards', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const base = path.resolve(import.meta.dir, '../src');
    const albSrc = fs.readFileSync(path.join(base, 'ActiveLiveBlock.tsx'), 'utf8');
    expect(albSrc).toContain("role={ariaControls ? 'combobox' : 'textbox'}");
    expect(albSrc).toContain('aria-expanded={ariaControls ? true : undefined}');
    expect(albSrc).toContain('onSelectionSync?.(liveSel.start, liveSel.end);');
    expect(albSrc.indexOf('onSelectionSync?.(liveSel.start, liveSel.end);')).toBeLessThan(
      albSrc.indexOf('if (onPreKeyDown?.(ev)) return;'),
    );
    const mdSrc = fs.readFileSync(path.join(base, 'MarkdownEditor.tsx'), 'utf8');
    expect(mdSrc).toContain('wikiQueryState');
    expect(mdSrc).toContain('updateWikiQueryFor');

    const { detectMarkdownDbFeatures, formatDbNumber } = await import('@qipao/markdown');
    expect(formatDbNumber(1e15)).not.toBe('1,000,000,000,000,000');
    expect(formatDbNumber(Number.POSITIVE_INFINITY)).toBe('—');
    expect(detectMarkdownDbFeatures('| A |\n| --- |\n| 1 |').hasTable).toBe(true);

    const wasmBytes = fs.readFileSync(path.resolve(import.meta.dir, '../wasm/image_opt_core.wasm'));
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const ex = instance.exports as {
      memory: WebAssembly.Memory;
      alloc: (n: number) => number;
      optimize_lossless: (ptr: number, len: number) => number;
      clear_out?: () => void;
    };
    expect(typeof ex.clear_out).toBe('function');
    const runBuf = (data: Uint8Array) => {
      const ptr = ex.alloc(data.length);
      new Uint8Array(ex.memory.buffer).set(data, ptr);
      return ex.optimize_lossless(ptr, data.length);
    };
    // Truncated PNG (signature + IHDR only, missing IDAT/IEND) must not return optimized status 1.
    const truncPng = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10,
      0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(runBuf(truncPng)).toBe(0);
    // Truncated JPEG (SOI + EOI only, missing SOF/SOS).
    expect(runBuf(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(0);
    // Truncated WebP header (missing VP8 / VP8L chunk).
    const truncWebp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
    ]);
    expect(runBuf(truncWebp)).toBe(0);
    ex.clear_out?.();
  });

  test('R71: image-opt MPF bailout & PNG CRC/dup-IHDR/non-zero IEND guards, db-table code/sort, radio/pdf/dbView/mermaid a11y', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const crc32 = (bytes: Uint8Array) => {
      let crc = 0xffffffff;
      for (const b of bytes) {
        crc ^= b;
        for (let k = 0; k < 8; k += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      return (crc ^ 0xffffffff) >>> 0;
    };
    const mkChunk = (type: string, data: Uint8Array, badCrc = false) => {
      const buf = new Uint8Array(12 + data.length);
      const dv = new DataView(buf.buffer);
      dv.setUint32(0, data.length, false);
      for (let i = 0; i < 4; i += 1) buf[4 + i] = type.charCodeAt(i);
      buf.set(data, 8);
      dv.setUint32(8 + data.length, badCrc ? 0 : crc32(buf.subarray(4, 8 + data.length)), false);
      return buf;
    };
    const wasmBytes = fs.readFileSync(path.resolve(import.meta.dir, '../wasm/image_opt_core.wasm'));
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const ex = instance.exports as {
      memory: WebAssembly.Memory;
      alloc: (n: number) => number;
      optimize_lossless: (p: number, l: number) => number;
      clear_out?: () => void;
    };
    const runBuf = (data: Uint8Array) => {
      const ptr = ex.alloc(data.length);
      new Uint8Array(ex.memory.buffer).set(data, ptr);
      return ex.optimize_lossless(ptr, data.length);
    };
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const join = (arr: Uint8Array[]) => {
      const out = new Uint8Array(arr.reduce((s, a) => s + a.length, 0));
      let o = 0;
      for (const a of arr) { out.set(a, o); o += a.length; }
      return out;
    };
    // Duplicate IHDR, non-zero IEND, and zero CRC must all return 0.
    expect(runBuf(join([sig, mkChunk('IHDR', new Uint8Array(13)), mkChunk('IHDR', new Uint8Array(13)), mkChunk('tEXt', new Uint8Array(256)), mkChunk('IDAT', new Uint8Array([1])), mkChunk('IEND', new Uint8Array(0))]))).toBe(0);
    expect(runBuf(join([sig, mkChunk('IHDR', new Uint8Array(13)), mkChunk('tEXt', new Uint8Array(256)), mkChunk('IDAT', new Uint8Array([1])), mkChunk('IEND', new Uint8Array([1, 2, 3, 4]))]))).toBe(0);
    expect(runBuf(join([sig, mkChunk('IHDR', new Uint8Array(13), true), mkChunk('tEXt', new Uint8Array(256)), mkChunk('IDAT', new Uint8Array([1])), mkChunk('IEND', new Uint8Array(0))]))).toBe(0);
    // JPEG with APP2 MPF\0 must bail out untouched (return 0) even with COM bloat.
    const mpfSeg = new Uint8Array([0xff, 0xe2, 0x00, 0x0a, 0x4d, 0x50, 0x46, 0x00, 0x49, 0x49, 0x2a, 0x00]);
    const comSeg = new Uint8Array([0xff, 0xfe, 0x00, 0x10, ...new Uint8Array(14).fill(0x42)]);
    const sof0 = new Uint8Array([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]);
    const sos = new Uint8Array([0xff, 0xda, 0x00, 0x04, 0xaa, 0xbb, 0xff, 0xd9]);
    expect(runBuf(join([new Uint8Array([0xff, 0xd8]), mpfSeg, comSeg, sof0, sos]))).toBe(0);
    ex.clear_out?.();

    const { applyFiltersAndSort, detectMarkdownDbFeatures } = await import('@qipao/markdown');
    expect(detectMarkdownDbFeatures('```md\n| a | b |\n| --- | --- |\n```').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('     | a | b |\n     | --- | --- |').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('| a \\|\n| --- |').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('||\n| --- |').hasTable).toBe(false);
    expect(detectMarkdownDbFeatures('| A |\n| --- |\n| 1 |').hasTable).toBe(true);
    const sorted = applyFiltersAndSort(
      { headers: ['val'], alignments: [null], rows: [['10'], ['N/A'], [''], ['20'], ['30'], ['40']] },
      { sort: { col: 0, dir: 'desc' } },
    );
    expect(sorted.rowIndices).toEqual([5, 4, 3, 0, 1, 2]);
  });

  test('R75: PdfReader resets exportingSrc on A->B->A reuse, restores focus on error dismiss, ExpandedBlockRadioGroup guards modifiers/IME', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const pdfSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../src/PdfReader.tsx'),
      'utf8',
    );
    expect(pdfSrc).toContain('if (prevSrc !== src)');
    expect(pdfSrc).toContain('setExportingSrc(null)');
    expect(pdfSrc).toContain("downloadBtnRef.current?.focus({ preventScroll: true });");
    const attachSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../src/AttachmentBlock.tsx'),
      'utf8',
    );
    expect(attachSrc).toContain('<Tier1PdfReader\n        key={effectiveHref}');
    const pdfCss = fs.readFileSync(
      path.resolve(import.meta.dir, '../src/elements/pdf.css'),
      'utf8',
    );
    expect(pdfCss).toMatch(/\.qe-pdf-export-error-close\s*\{[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;/);
    const rgSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../../../src/qipao/components/ExpandedBlockRadioGroup/ExpandedBlockRadioGroup.tsx'),
      'utf8',
    );
    expect(rgSrc).toContain('e.metaKey ||');
    expect(rgSrc).toContain('e.nativeEvent.isComposing');
    expect(rgSrc).toContain('e.keyCode === 229');
  });

  test('R76: ExpandedBlockRadioChoice/InputSingleChar/MermaidBlock guards, viewport pinch+kbd, 24px controls, PDF RTL chevrons & page reset', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const choiceSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../../../src/qipao/components/ExpandedBlockRadioChoice/ExpandedBlockRadioChoice.tsx'),
      'utf8',
    );
    expect(choiceSrc).toContain('e.metaKey ||');
    expect(choiceSrc).toContain('e.nativeEvent.isComposing');
    const iscSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../../../src/qipao/components/InputSingleChar/InputSingleChar.tsx'),
      'utf8',
    );
    expect(iscSrc).toContain('if (e.metaKey || e.ctrlKey || e.altKey) return;');
    const mmSrc = fs.readFileSync(path.resolve(import.meta.dir, '../src/MermaidBlock.tsx'), 'utf8');
    expect(mmSrc).toContain('ev.metaKey ||');
    const vpSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../../element-mermaid/src/viewport.ts'),
      'utf8',
    );
    expect(vpSrc).toContain('activePointers = new Map');
    expect(vpSrc).toContain("addEventListener('keydown', this.onKeyDown)");
    const pdfSrc = fs.readFileSync(path.resolve(import.meta.dir, '../src/PdfReader.tsx'), 'utf8');
    expect(pdfSrc).toContain('qe-pdf-nav-chevron');
    expect(pdfSrc).toContain('setCurrentPage(1);');
    expect(pdfSrc).toContain('cancellingPageInputRef.current = false;');
    const pdfCss = fs.readFileSync(path.resolve(import.meta.dir, '../src/elements/pdf.css'), 'utf8');
    expect(pdfCss).toContain('[dir="rtl"] .qe-pdf-nav-chevron');
    expect(pdfCss).not.toContain('height: 22px;');
  });

  test('R77: DbTableGrid/DbViewBar/DbCollectionViews/DbPieChartView/HeadingLevelBadge guard modifiers+IME and CSS hitboxes >=24px', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const gridSrc = fs.readFileSync(path.resolve(import.meta.dir, '../src/database/DbTableGrid.tsx'), 'utf8');
    expect(gridSrc.match(/ev\.metaKey \|\| ev\.ctrlKey \|\| ev\.altKey \|\| ev\.nativeEvent\.isComposing/g)?.length).toBeGreaterThanOrEqual(3);
    const barSrc = fs.readFileSync(path.resolve(import.meta.dir, '../src/database/DbViewBar.tsx'), 'utf8');
    expect(barSrc).toContain('renamingId !== null || ev.metaKey || ev.ctrlKey || ev.altKey');
    const colSrc = fs.readFileSync(path.resolve(import.meta.dir, '../src/database/DbCollectionViews.tsx'), 'utf8');
    expect(colSrc).toContain('ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing');
    const pieSrc = fs.readFileSync(path.resolve(import.meta.dir, '../src/database/DbPieChartView.tsx'), 'utf8');
    expect(pieSrc).toContain('ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing');
    const hbSrc = fs.readFileSync(path.resolve(import.meta.dir, '../src/HeadingLevelBadge.tsx'), 'utf8');
    expect(hbSrc).toContain('ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing');
    const edCss = fs.readFileSync(path.resolve(import.meta.dir, '../src/editor.css'), 'utf8');
    expect(edCss).toContain('.qe-fold-btn::after');
    expect(edCss).toMatch(/\.qe-wb-btn--sm\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;/);
    const tblCss = fs.readFileSync(path.resolve(import.meta.dir, '../src/elements/table.css'), 'utf8');
    expect(tblCss).toContain('.qe-table-row-grip::after');
    expect(tblCss).toContain('.qe-db-swatch-btn::after');
    expect(tblCss).toMatch(/\.qe-db-mini-del\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;/);
    expect(tblCss).toContain('.qe-db-mini-th-del::after');
    expect(tblCss).toContain('.qe-table-col-menu-btn::after');
  });

  test('R78: ActiveLiveBlock/HeadingLevelBadge/TagTreeRail/InlineNodeViews/BlockSubViews/PdfReader/WhiteboardBlock modifier+IME guards, RTL back chevron, and deploy IPv6 brackets', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const read = (rel: string) => fs.readFileSync(path.resolve(import.meta.dir, rel), 'utf8');

    expect(read('../src/ActiveLiveBlock.tsx')).toContain('!ev.metaKey && !ev.ctrlKey && !ev.altKey');
    expect(read('../src/database/DbSeriesInspector.tsx')).toContain('className="qe-db-back-chevron"');
    const edCss = read('../src/editor.css');
    expect(edCss).toContain('inset-inline-start: -6px;');
    expect(edCss).toContain('inset-inline-end: -2px;');
    expect(edCss).toContain('.qe-heading-badge');
    const tblCss = read('../src/elements/table.css');
    expect(tblCss).toContain('.qe-db-back-chevron');
    expect(tblCss).toContain('inset-inline-end: 9.5px;');
    expect(read('../src/WhiteboardBlock.tsx')).toMatch(/ev\.metaKey \|\| ev\.ctrlKey \|\| ev\.altKey/);
    expect(read('../src/PdfReader.tsx')).toMatch(/ev\.metaKey \|\| ev\.ctrlKey \|\| ev\.altKey/);
    expect(read('../src/TagTreeRail.tsx')).toMatch(/ev\.metaKey \|\| ev\.ctrlKey \|\| ev\.altKey/);
    expect(read('../src/editor/components/InlineNodeViews.tsx')).toMatch(/ev\.metaKey \|\| ev\.ctrlKey \|\| ev\.altKey/);
    expect(read('../src/editor/components/BlockSubViews.tsx')).toMatch(/ev\.metaKey \|\| ev\.ctrlKey \|\| ev\.altKey/);
    expect(read('../../../scripts/deploy.ts')).toContain("HOST_BIND.includes(':') ? `[${HOST_BIND}]` : HOST_BIND");

    // R79: RTL fold-caret via CSS class/data-folded, DbViewBar/TagTreeRail mod+IME guards, IPv6 compose bind.
    expect(read('../src/editor/components/EditorBlockRow.tsx')).toContain('data-folded');
    expect(read('../src/editor/components/EditorChrome.tsx')).toContain('data-folded');
    expect(read('../src/editor/components/EditorBlockRow.tsx')).not.toContain('rotate(-90deg)');
    expect(edCss).toContain('.qe-fold-caret');
    expect(edCss).toContain('[dir="rtl"] .qe-tree-chev-svg:not([data-open="true"])');
    expect(read('../src/database/DbViewBar.tsx')).toContain('if (ev.metaKey || ev.ctrlKey || ev.altKey) return;');
    expect(read('../src/TagTreeRail.tsx')).toContain('rect.right - estW');
    expect(read('../../../compose.yaml')).toContain('HOST_BIND_COMPOSE');

    // R80: MermaidBlock/DbTableGrid/DbViewBar/ScrollAssist/WhiteboardBlock mod guards, RTL chev rotation, storybook-dev compose bind.
    expect(read('../src/MermaidBlock.tsx')).toContain('if (ev.metaKey || ev.ctrlKey || ev.altKey) return;');
    expect(read('../src/database/DbTableGrid.tsx')).toContain('isRtlEl(btn) ? r.left : r.right - menuW');
    expect(edCss).toContain('transform: scaleX(-1) rotate(90deg);');
    expect(edCss).toContain('.qe-tree-chev-btn::after');
    expect(read('../../../compose.yaml')).not.toContain("'${HOST_BIND:-127.0.0.1}:${STORYBOOK_PORT:-9009}:9009'");
  });
});
