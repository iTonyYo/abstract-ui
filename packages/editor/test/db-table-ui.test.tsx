import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import {
  DB_VIEW_TYPES,
  parseMarkdownDocument,
  parsePipeTable,
  serializePipeTable,
  setTableDbMeta,
  type DbViewType,
} from '@qipao/markdown';
import { MarkdownEditor, preloadAllTier1Elements } from '../src/index.ts';
import { TableBlockEditor } from '../src/TableBlockEditor.tsx';
import { measureVisualTextUnits } from '../src/database/DbTableGrid.tsx';
import { locateAnnotationTargets } from '../src/editor/dom/annotation-locator.ts';

beforeAll(async () => {
  await preloadAllTier1Elements();
});

afterEach(() => {
  cleanup();
});

const BP_WITH_VIEWS = serializePipeTable(
  setTableDbMeta(
    parsePipeTable(
      [
        '| 日期 | 高压 | 低压 | 脉搏 | 状态 |',
        '| --- | ---: | ---: | ---: | --- |',
        '| 2026/12/28 | 139 | 96 | 92 | 偏高 |',
        '| 2026/12/29 | 110 | 79 | 82 | 正常 |',
        '| 2026/12/30 |  |  |  |  |',
      ].join('\n'),
    )!,
    {
      name: '血压记录',
      activeViewId: 'v-kpi',
      columns: {
        '0': { type: 'date', header: '日期' },
        '1': { type: 'number', header: '高压', unit: 'mmHg', summary: 'avg' },
        '2': { type: 'number', header: '低压', unit: 'mmHg' },
        '3': { type: 'number', header: '脉搏', unit: 'bpm' },
        '4': {
          type: 'select',
          header: '状态',
          options: [
            { value: '偏高', color: '#ea514e' },
            { value: '正常', color: '#46c88a' },
          ],
        },
      },
      views: [
        { id: 'v-kpi', type: 'kpi', name: '指标卡', xCol: 0 },
        { id: 'v-table', type: 'table', name: '原始数据' },
      ],
    },
  ),
);

describe('DatabaseTableBlock 12-view rendering & Keynote inspector', () => {
  test('renders every one of the 12 view types and splitTable cleanly without crashing', () => {
    const base = parsePipeTable(BP_WITH_VIEWS)!;
    for (const viewType of DB_VIEW_TYPES) {
      const md = serializePipeTable(
        setTableDbMeta(base, {
          ...base.db,
          activeViewId: `test-${viewType}`,
          views: [
            {
              id: `test-${viewType}`,
              type: viewType as DbViewType,
              name: viewType,
              splitTable: viewType !== 'table',
              groupByCol: 4,
              valueCol: 1,
              series: [
                { col: 1, header: '高压', label: '高压' },
                { col: 2, header: '低压', label: '低压' },
                { col: 3, header: '脉搏', label: '脉搏', axis: 'right' },
              ],
            },
          ],
        }),
      );
      const { container, unmount } = render(
        <TableBlockEditor raw={md} onChange={() => {}} />,
      );
      expect(container.querySelector(`[data-db-view="${viewType}"]`)).not.toBeNull();
      if (viewType !== 'table') {
        expect(container.querySelector('.qe-db-split-table [data-md-table]')).not.toBeNull();
      }
      if (viewType === 'kpi') {
        // Golden sample omits blank row 2026/12/30 and displays skipped note
        expect(container.textContent).toContain('已自动跳过 1 条空记录');
        expect(container.textContent).toContain('110');
        expect(container.textContent).toContain('-29');
      }
      unmount();
    }
  });

  test('readOnly mode permits local view switching with strictly 0 onChange calls', () => {
    let calls = 0;
    const { getByRole, container } = render(
      <TableBlockEditor
        raw={BP_WITH_VIEWS}
        readOnly
        onChange={() => {
          calls += 1;
        }}
      />,
    );
    expect(container.querySelector('[data-db-view="kpi"]')).not.toBeNull();
    fireEvent.click(getByRole('button', { name: '原始数据' }));
    expect(container.querySelector('[data-db-view="table"]')).not.toBeNull();
    expect(calls).toBe(0);
  });

  test('hasLivePeers=true switches locally without overwriting db.activeViewId until pinned', () => {
    let latest = BP_WITH_VIEWS;
    const { getByRole, container, rerender } = render(
      <TableBlockEditor
        raw={latest}
        hasLivePeers
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.click(getByRole('button', { name: '原始数据' }));
    expect(container.querySelector('[data-db-view="table"]')).not.toBeNull();
    // Remote default view MUST remain v-kpi
    expect(parsePipeTable(latest)!.db?.activeViewId).toBe('v-kpi');
    // Pin button appears and explicitly writes db.activeViewId
    fireEvent.click(getByRole('button', { name: '设为默认视图' }));
    expect(parsePipeTable(latest)!.db?.activeViewId).toBe('v-table');
    rerender(
      <TableBlockEditor
        raw={latest}
        hasLivePeers
        onChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(container.querySelector('[data-db-view="table"]')).not.toBeNull();
  });

  test('Keynote inspector edits series alias/axis/refLines/emptyPolicy/orientation and data grid keeps zero-jitter DOM contract', () => {
    let latest = BP_WITH_VIEWS;
    const { getByRole, getByLabelText, container, rerender } = render(
      <TableBlockEditor
        raw={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    const rerenderLatest = () =>
      rerender(
        <TableBlockEditor
          raw={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    fireEvent.click(getByRole('button', { name: '字段与样式' }));
    fireEvent.click(getByRole('button', { name: /折线图/ }));
    rerenderLatest();
    expect(parsePipeTable(latest)!.db?.views?.[0]?.type).toBe('line');

    // Add blood pressure preset (refBand + refLine)
    fireEvent.click(getByRole('button', { name: '血压预设' }));
    rerenderLatest();
    const afterPreset = parsePipeTable(latest)!.db!.views![0]!;
    expect(afterPreset.refBands?.length).toBeGreaterThan(0);
    expect(afterPreset.refLines?.length).toBeGreaterThan(0);

    // Transpose orientation columns <-> rows
    fireEvent.click(getByRole('button', { name: /转置/ }));
    rerenderLatest();
    expect(parsePipeTable(latest)!.db?.views?.[0]?.orientation).toBe('rows');

    // Open series refinement drawer and edit alias + axis
    const firstSeriesBtn = container.querySelector<HTMLButtonElement>('.qe-db-series-name')!;
    fireEvent.click(firstSeriesBtn);
    fireEvent.change(getByLabelText('Y 轴归属'), { target: { value: 'right' } });
    rerenderLatest();
    expect(parsePipeTable(latest)!.db?.views?.[0]?.series?.[0]?.axis).toBe('right');
    fireEvent.click(getByRole('button', { name: '完成' }));

    // Inline database table holds sorting, column types, summaries, and zero-jitter editing directly
    fireEvent.click(getByRole('button', { name: '关闭检查器' }));
    fireEvent.click(getByRole('button', { name: '原始数据' }));
    rerenderLatest();
    fireEvent.click(getByRole('button', { name: '第 2 列选项' }));
    fireEvent.click(getByRole('menuitem', { name: '降序排列 ↓' }));
    rerenderLatest();
    const sortedView = parsePipeTable(latest)!.db!.views!.find((v) => v.id === 'v-table');
    expect(sortedView?.sort).toEqual({ col: 1, dir: 'desc' });

    // No bottom `.qe-table-controls` row; row menu on grip & `⋯` menu keep all table actions accessible
    expect(container.querySelector('.qe-table-controls')).toBeNull();
    const grip0 = container.querySelector<HTMLElement>('[data-table-row-grip="0"]')!;
    fireEvent.pointerDown(grip0, { button: 0, clientY: 50, pointerId: 9 });
    fireEvent.pointerUp(window, { clientY: 50, pointerId: 9 });
    fireEvent.click(getByRole('menuitem', { name: '在下方插入行' }));
    rerenderLatest();
    expect(parsePipeTable(latest)!.rows.length).toBe(4);

    fireEvent.click(getByRole('button', { name: '表格更多操作' }));
    fireEvent.click(getByRole('menuitem', { name: /筛选条件/ }));
    expect(container.querySelector('.qe-db-table-filterbar')).not.toBeNull();

    const emptyCell = getByRole('textbox', { name: '第 4 行第 2 列' });
    fireEvent.click(emptyCell);
    const wrap = container.querySelector('.qe-table-cell-edit-wrap');
    const sizer = wrap?.querySelector('.qe-table-cell-sizer');
    const ta = wrap?.querySelector('textarea');
    expect(wrap).not.toBeNull();
    expect(sizer).not.toBeNull();
    expect(ta?.getAttribute('cols')).toBe('1');

    // Typing into reserved row 2026/12/30 updates underlying Markdown immediately
    fireEvent.change(ta!, { target: { value: '122' } });
    rerenderLatest();
    expect(parsePipeTable(latest)!.rows[3]![1]).toBe('122');
  });

  test('coalesceKey merges consecutive table cell edits within 450ms into a single Undo frame and ignores ⌘Z inside data-db-local-input', () => {
    let latest = BP_WITH_VIEWS;
    const { getByRole, container, rerender } = render(
      <MarkdownEditor
        value={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    const rerenderDoc = () =>
      rerender(
        <MarkdownEditor
          value={latest}
          onChange={(next) => {
            latest = next;
          }}
        />,
      );

    // Switch to table view and edit one cell twice rapidly
    fireEvent.click(getByRole('button', { name: '原始数据' }));
    rerenderDoc();
    fireEvent.click(getByRole('textbox', { name: '第 1 行第 2 列' }));
    const ta = container.querySelector<HTMLTextAreaElement>('textarea.qe-table-textarea')!;
    expect(ta.getAttribute('cols')).toBe('1');
    fireEvent.change(ta, { target: { value: '14' } });
    rerenderDoc();
    fireEvent.change(container.querySelector('textarea.qe-table-textarea')!, {
      target: { value: '140' },
    });
    rerenderDoc();
    expect(parsePipeTable(latest)!.rows[0]![1]).toBe('140');

    // One document Cmd+Z must revert both rapid edits back to 139 in a single undo step
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    rerenderDoc();
    expect(parsePipeTable(latest)!.rows[0]![1]).toBe('139');

    // Inside [data-db-local-input], Cmd+Z must NOT trigger document-level undo
    const afterUndoSnapshot = latest;
    fireEvent.click(getByRole('button', { name: '指标卡' }));
    rerenderDoc();
    fireEvent.click(getByRole('button', { name: '字段与样式' }));
    const titleInput = container.querySelector<HTMLInputElement>('input[data-db-local-input]')!;
    fireEvent.change(titleInput, { target: { value: '新标题' } });
    rerenderDoc();
    const afterTitle = latest;
    const localEv = new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true });
    titleInput.dispatchEvent(localEv);
    expect(localEv.defaultPrevented).toBe(false);
    expect(latest).toBe(afterTitle);
    expect(afterUndoSnapshot).not.toBe(afterTitle);
  });

  test('locateAnnotationTargets resolves chart-mode table blocks without text leaf nodes', () => {
    const md = `# 标题\n\n${BP_WITH_VIEWS}`;
    const doc = parseMarkdownDocument(md);
    const tableStart = md.indexOf('| 日期');
    const tableBlock = doc.blocks[1]!;
    const blockOffsets = [0, tableStart];
    const root = document.createElement('div');
    const row = document.createElement('div');
    row.setAttribute('data-block-index', '1');
    row.setAttribute('data-kind', 'table');
    root.appendChild(row);

    const located = locateAnnotationTargets(root, md, doc.blocks, blockOffsets, [
      {
        id: 'ann-1',
        docId: 'd1',
        tags: ['指标'],
        kind: 'block',
        excerpt: '血压记录',
        selectors: [
          {
            kind: 'text',
            startOffset: tableStart,
            endOffset: tableStart + tableBlock.raw.length,
            exact: tableBlock.raw,
          },
        ],
        createdAt: '',
        updatedAt: '',
      },
    ]);
    expect(located.blockIndices).toEqual([1]);
  });

  test('R45: measureVisualTextUnits runs strictly linearly on unclosed bracket/comment floods and measures markdown accurately', () => {
    expect(measureVisualTextUnits('中文[链接](https://example.com/long)')).toBeCloseTo(7.4, 2);
    expect(measureVisualTextUnits('[[id:abc|Target|别名]]')).toBeCloseTo(3.7, 2);
    expect(measureVisualTextUnits('[[a|b|c]]')).toBeCloseTo(3, 2);
    expect(measureVisualTextUnits('[[id:x|a|b|c]]')).toBeCloseTo(3, 2);
    expect(measureVisualTextUnits('[[a|]]')).toBeCloseTo(6, 2);
    expect(measureVisualTextUnits('<!-- hidden -->**ok**')).toBeCloseTo(2, 2);
    expect(measureVisualTextUnits('==🟢  hi')).toBeCloseTo(2, 2);
    const t0 = performance.now();
    measureVisualTextUnits('[['.repeat(10_000));
    measureVisualTextUnits('<!--'.repeat(10_000));
    measureVisualTextUnits('['.repeat(40_000) + ']');
    measureVisualTextUnits('[[x|]'.repeat(10_000) + ']]');
    measureVisualTextUnits('!['.repeat(10_000));
    expect(performance.now() - t0).toBeLessThan(25);
  });
});
