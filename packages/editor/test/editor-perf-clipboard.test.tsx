import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import * as mdPkg from '@qipao/markdown';
import { MarkdownEditor } from '../src/MarkdownEditor.tsx';
import { EditorBlockRow, type EditorRowCallbacks } from '../src/editor/components/EditorBlockRow.tsx';
import * as widgetRowMod from '../src/editor/components/EditorWidgetRow.tsx';
import * as shortcutsMod from '../src/editor/hooks/useGlobalEditorShortcuts.ts';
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
