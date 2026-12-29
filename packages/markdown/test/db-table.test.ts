import { describe, expect, test } from 'bun:test';
import {
  addTableColumn,
  applyRectangularPaste,
  buildChartSeriesData,
  buildDefaultViewForType,
  createDbTableTemplate,
  detectMarkdownDbFeatures,
  extractDbSearchableText,
  findSmartQuickLogTarget,
  inferColumnType,
  insertTableColumnAt,
  insertTableRowAt,
  moveTableColumn,
  moveTableRow,
  normalizeDateSeriesToUnixSeconds,
  normalizeDateToUnixSeconds,
  normalizeEmptyPolicy,
  normalizeNumberCell,
  parseMarkdownDocument,
  parsePipeTable,
  removeTableColumn,
  removeTableRow,
  serializePipeTable,
  serializeTableToCsv,
  setTableDbMeta,
  updateTableCell,
  type DbTableMeta,
} from '../src/index.ts';

const BP_RAW_TABLE = [
  '| 日期 | 高压 | 低压 | 脉搏 |',
  '| --- | ---: | ---: | ---: |',
  '| 2026/12/28 | 139 | 96 | 92 |',
  '| 2026/12/29 | 110 | 79 | 82 |',
  '| 2026/12/30 |  |  |  |',
].join('\n');

describe('Inline Database Table metadata serialization & forward compatibility', () => {
  test('plain tables never emit a db key', () => {
    const table = parsePipeTable(BP_RAW_TABLE)!;
    expect(table.db).toBeUndefined();
    const serialized = serializePipeTable(table);
    expect(serialized).not.toContain('<!--');
    expect(serialized).not.toContain('"db"');
  });

  test('legacy colWidths-only comment round-trips cleanly without db key', () => {
    const raw = `${BP_RAW_TABLE}\n<!-- {"colWidths":[140,80,80,80]} -->`;
    const table = parsePipeTable(raw)!;
    expect(table.colWidths).toEqual([140, 80, 80, 80]);
    expect(table.db).toBeUndefined();
    expect(serializePipeTable(table)).toContain('<!-- {"colWidths":[140,80,80,80]} -->');
  });

  test('mixed colWidths + db comment uses canonical key order, escapes -->, and preserves unknown fields', () => {
    const db: DbTableMeta = {
      name: '血压 A --> B | 测试',
      activeViewId: 'v1',
      futureDbField: { nested: [1, 2] },
      columns: {
        '0': { type: 'date', header: '日期', futureColKey: 'keep' },
        '1': { type: 'number', header: '高压', unit: 'mmHg' },
      },
      views: [
        {
          id: 'v1',
          type: 'line',
          name: '走势 --> 图',
          title: '血压 | 脉搏',
          emptyPolicy: 'skip' as 'omit',
          series: [{ col: 1, header: '高压', label: '收缩压', futureSeriesProp: true }],
          refLines: [{ value: 140, label: '警戒 --> 140' }],
          futureViewProp: 42,
        },
      ],
    };
    const base = parsePipeTable(`${BP_RAW_TABLE}\n<!-- {"colWidths":[120,90,90,90],"futureTop":"v99"} -->`)!;
    const serialized = serializePipeTable(setTableDbMeta(base, db));
    // Must escape raw `-->` inside JSON payload so HTML comments never truncate
    const inner = serialized.split('\n').pop()!;
    expect(inner.startsWith('<!-- ')).toBe(true);
    expect(inner.endsWith(' -->')).toBe(true);
    const jsonBody = inner.slice(5, -4);
    expect(jsonBody).not.toContain('-->');
    expect(jsonBody).toContain('--\\u003e');
    // Canonical top keys: colWidths precedes db
    expect(jsonBody.indexOf('"colWidths"')).toBeLessThan(jsonBody.indexOf('"db"'));

    // Full block parser must NOT treat metadata comment containing `|` as a table row
    const doc = parseMarkdownDocument(serialized);
    expect(doc.blocks).toHaveLength(1);
    expect(doc.blocks[0]!.kind).toBe('table');

    const reparsed = parsePipeTable(serialized)!;
    expect(reparsed.rows).toHaveLength(3);
    expect(reparsed.db?.name).toBe('血压 A --> B | 测试');
    expect(reparsed.db?.views?.[0]?.name).toBe('走势 --> 图');
    expect(reparsed.db?.views?.[0]?.refLines?.[0]?.label).toBe('警戒 --> 140');
    expect(reparsed.db?.views?.[0]?.emptyPolicy).toBe('omit');
    expect(reparsed.rawMetaExtra?.futureTop).toBe('v99');
    expect(reparsed.db?.futureDbField).toEqual({ nested: [1, 2] });
    expect(reparsed.db?.columns?.['0']?.futureColKey).toBe('keep');
    expect(reparsed.db?.views?.[0]?.futureViewProp).toBe(42);
    expect(reparsed.db?.views?.[0]?.series?.[0]?.futureSeriesProp).toBe(true);
  });

  test('malformed db JSON salvages valid colWidths and safely degrades without swallowing body rows', () => {
    const raw = `${BP_RAW_TABLE}\n<!-- {"colWidths":[150,90,90,90],"db":{"broken": -->`;
    const doc = parseMarkdownDocument(raw);
    expect(doc.blocks).toHaveLength(1);
    const parsed = parsePipeTable(raw)!;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.colWidths).toEqual([150, 90, 90, 90]);
    expect(parsed.db).toBeUndefined();
  });

  test('normalizeEmptyPolicy supports legacy skip alias', () => {
    expect(normalizeEmptyPolicy('skip')).toBe('omit');
    expect(normalizeEmptyPolicy('omit')).toBe('omit');
    expect(normalizeEmptyPolicy('break')).toBe('break');
    expect(normalizeEmptyPolicy('bridge')).toBe('bridge');
    expect(normalizeEmptyPolicy('unknown')).toBeUndefined();
  });
});

describe('Atomic index remapping & header snapshot self-healing', () => {
  test('column insert, remove, move, and header edit keep all db references aligned', () => {
    const base = parsePipeTable(BP_RAW_TABLE)!;
    const withDb = setTableDbMeta(base, {
      columns: {
        '0': { type: 'date', header: '日期' },
        '1': { type: 'number', header: '高压', unit: 'mmHg' },
        '2': { type: 'number', header: '低压', unit: 'mmHg' },
        '3': { type: 'number', header: '脉搏', unit: 'bpm' },
      },
      activeViewId: 'v1',
      views: [
        {
          id: 'v1',
          type: 'scatter',
          xCol: 0,
          sizeCol: 3,
          valueCol: 1,
          groupByCol: 2,
          cardFields: [0, 1, 3],
          sort: { col: 1, dir: 'desc' },
          filters: [{ col: 2, op: 'gt', value: '70' }],
          series: [
            { col: 1, header: '高压', label: '收缩压' },
            { col: 3, header: '脉搏', axis: 'right' },
          ],
        },
      ],
    });

    // Insert column at index 1 -> old cols 1,2,3 shift to 2,3,4
    const inserted = insertTableColumnAt(withDb, 1, '备注');
    const vIns = inserted.db!.views![0]!;
    expect(vIns.xCol).toBe(0);
    expect(vIns.valueCol).toBe(2);
    expect(vIns.groupByCol).toBe(3);
    expect(vIns.sizeCol).toBe(4);
    expect(vIns.cardFields).toEqual([0, 2, 4]);
    expect(vIns.sort).toEqual({ col: 2, dir: 'desc' });
    expect(vIns.filters).toEqual([{ col: 3, op: 'gt', value: '70' }]);
    expect(vIns.series?.map((s) => s.col)).toEqual([2, 4]);
    expect(inserted.db?.columns?.['2']?.header).toBe('高压');

    // Move column 4 ('脉搏') to index 1
    const moved = moveTableColumn(inserted, 4, 1);
    const vMov = moved.db!.views![0]!;
    expect(moved.headers[1]).toBe('脉搏');
    expect(vMov.sizeCol).toBe(1);
    expect(vMov.valueCol).toBe(3);
    expect(vMov.series?.find((s) => s.axis === 'right')?.col).toBe(1);

    // Rename header at col 3 -> refreshes snapshot
    const renamed = updateTableCell(moved, -1, 3, '收缩压');
    expect(renamed.db?.columns?.['3']?.header).toBe('收缩压');
    expect(renamed.db?.views?.[0]?.series?.find((s) => s.label === '收缩压')?.header).toBe('收缩压');

    // Remove column 1 ('脉搏') -> sizeCol cleared, right-axis series removed, col 3 shifts to 2
    const removed = removeTableColumn(renamed, 1);
    const vRem = removed.db!.views![0]!;
    expect(vRem.sizeCol).toBeUndefined();
    expect(vRem.valueCol).toBe(2);
    expect(vRem.series?.map((s) => s.col)).toEqual([2]);

    // Add column preserves existing db cleanly
    const added = addTableColumn(removed, '额外');
    expect(added.headers).toHaveLength(5);
    expect(added.db?.views?.[0]?.valueCol).toBe(2);
  });

  test('row insert, remove, and move remap series[].col when orientation is rows', () => {
    const raw = [
      '| 指标 | 12/28 | 12/29 | 12/30 |',
      '| --- | ---: | ---: | ---: |',
      '| 高压 | 139 | 110 |  |',
      '| 低压 | 96 | 79 |  |',
      '| 脉搏 | 92 | 82 |  |',
    ].join('\n');
    const base = setTableDbMeta(parsePipeTable(raw)!, {
      activeViewId: 'v1',
      views: [
        {
          id: 'v1',
          type: 'line',
          orientation: 'rows',
          series: [
            { col: 0, header: '高压' },
            { col: 2, header: '脉搏', axis: 'right' },
          ],
        },
      ],
    });
    const inserted = insertTableRowAt(base, 0, ['备注', '早', '晚', '']);
    expect(inserted.db?.views?.[0]?.series?.map((s) => s.col)).toEqual([1, 3]);

    const moved = moveTableRow(inserted, 3, 0);
    expect(moved.db?.views?.[0]?.series?.find((s) => s.axis === 'right')?.col).toBe(0);

    const removed = removeTableRow(moved, 0);
    expect(removed.db?.views?.[0]?.series?.map((s) => s.header)).toEqual(['高压']);
  });

  test('source-mode manual column insertion self-heals shifted indices via header snapshot', () => {
    const metaComment = serializePipeTable(
      setTableDbMeta(parsePipeTable(BP_RAW_TABLE)!, {
        columns: { '1': { type: 'number', header: '高压', unit: 'mmHg' } },
        views: [
          {
            id: 'v1',
            type: 'line',
            series: [{ col: 1, header: '高压' }, { col: 3, header: '脉搏' }],
          },
        ],
      }),
    )
      .split('\n')
      .pop()!;

    const manuallyEdited = [
      '| 日期 | 时段 | 高压 | 低压 | 脉搏 |',
      '| --- | --- | ---: | ---: | ---: |',
      '| 2026/12/28 | 早 | 139 | 96 | 92 |',
      metaComment,
    ].join('\n');
    const healed = parsePipeTable(manuallyEdited)!;
    expect(healed.db?.columns?.['2']?.header).toBe('高压');
    expect(healed.db?.views?.[0]?.series?.map((s) => s.col)).toEqual([2, 4]);
  });
});

describe('Type inference, null safety, chart compilation & blood-pressure golden sample', () => {
  test('normalizeNumberCell strictly returns null for blanks, dashes, pure units, and non-numeric strings', () => {
    expect(normalizeNumberCell('')).toBeNull();
    expect(normalizeNumberCell('   ')).toBeNull();
    expect(normalizeNumberCell('—')).toBeNull();
    expect(normalizeNumberCell('mmHg')).toBeNull();
    expect(normalizeNumberCell('abc')).toBeNull();
    expect(normalizeNumberCell('0')).toBe(0);
    expect(normalizeNumberCell('1,234.5 mmHg')).toBe(1234.5);
    expect(normalizeNumberCell('¥88.5')).toBe(88.5);
    expect(normalizeNumberCell('-12.3%')).toBe(-12.3);
  });

  test('short dates roll over Dec -> Jan monotonically without jumping backward', () => {
    const res = normalizeDateSeriesToUnixSeconds(['12/28', '12/31', '01/01', '01/02'], 2026);
    expect(res.timestamps.every((t) => t !== null)).toBe(true);
    const ts = res.timestamps as number[];
    expect(ts[0]!).toBeLessThan(ts[1]!);
    expect(ts[1]!).toBeLessThan(ts[2]!);
    expect(ts[2]!).toBeLessThan(ts[3]!);
    expect(new Date(ts[2]! * 1000).getFullYear()).toBe(2027);
    expect(normalizeDateToUnixSeconds('')).toBeNull();
    expect(normalizeDateToUnixSeconds('2026/02/30')).toBeNull();
  });

  test('inferColumnType identifies date, number, checkbox, url, select, text', () => {
    expect(inferColumnType('日期', ['2026/12/28', '2026/12/29'])).toBe('date');
    expect(inferColumnType('高压', ['139 mmHg', '110 mmHg', ''])).toBe('number');
    expect(inferColumnType('完成', ['[x]', '[ ]', '是'])).toBe('checkbox');
    expect(inferColumnType('网址', ['https://qipao.world', 'https://example.com'])).toBe('url');
    expect(inferColumnType('状态', ['待办', '进行中', '待办', '已完成'])).toBe('select');
  });

  test('golden BP sample omits 2026/12/30 completely, computes delta Δ, trend, and dual Y-axis flag', () => {
    const table = parsePipeTable(BP_RAW_TABLE)!;
    const view = buildDefaultViewForType(table, 'line');
    view.series = [
      { col: 1, label: '高压', axis: 'left', trend: 'linear' },
      { col: 2, label: '低压', axis: 'left', trend: 'ma3' },
      { col: 3, label: '脉搏', axis: 'right' },
    ];
    const compiled = buildChartSeriesData(table, view);
    expect(compiled.omittedEmptyCount).toBe(1);
    expect(compiled.xLabels).toEqual(['2026/12/28', '2026/12/29']);
    expect(compiled.xScale).toBe('time');
    expect(compiled.hasRightAxis).toBe(true);
    expect(compiled.series[0]!.values).toEqual([139, 110]);
    expect(compiled.series[0]!.deltas).toEqual([null, -29]);
    expect(compiled.series[0]!.trendValues).toHaveLength(2);
    expect(compiled.series[1]!.values).toEqual([96, 79]);
    expect(compiled.series[1]!.trendValues).toEqual([96, 87.5]);
    expect(compiled.series[2]!.values).toEqual([92, 82]);
    // Full table view retains the blank row for quick entry
    expect(compiled.filteredRowIndices).toEqual([0, 1, 2]);
  });

  test('descending dates auto-sort ascending for time axis, and duplicate dates fall back to category', () => {
    const descRaw = [
      '| 日期 | 值 |',
      '| --- | ---: |',
      '| 2026/12/29 | 110 |',
      '| 2026/12/28 | 139 |',
    ].join('\n');
    const cDesc = buildChartSeriesData(parsePipeTable(descRaw)!, { id: 'v', type: 'line' });
    expect(cDesc.xScale).toBe('time');
    expect(cDesc.xLabels).toEqual(['2026/12/28', '2026/12/29']);
    expect(cDesc.series[0]!.values).toEqual([139, 110]);

    const dupRaw = [
      '| 日期 | 值 |',
      '| --- | ---: |',
      '| 2026/12/28 | 139 |',
      '| 2026/12/28 | 124 |',
    ].join('\n');
    const cDup = buildChartSeriesData(parsePipeTable(dupRaw)!, { id: 'v', type: 'line' });
    expect(cDup.xScale).toBe('category');
    expect(cDup.series[0]!.values).toEqual([139, 124]);
  });

  test('transposed orientation=rows omits all-null columns cleanly', () => {
    const raw = [
      '| 指标 | 12/28 | 12/29 | 12/30 |',
      '| --- | ---: | ---: | ---: |',
      '| 高压 | 139 | 110 |  |',
      '| 低压 | 96 | 79 |  |',
    ].join('\n');
    const c = buildChartSeriesData(parsePipeTable(raw)!, { id: 'v', type: 'line', orientation: 'rows' });
    expect(c.omittedEmptyCount).toBe(1);
    expect(c.xLabels).toEqual(['12/28', '12/29']);
    expect(c.series.map((s) => s.values)).toEqual([
      [139, 110],
      [96, 79],
    ]);
  });

  test('TSV rectangular paste expands rows/columns preserving metadata, and CSV export quotes RFC 4180', () => {
    const table = setTableDbMeta(parsePipeTable(BP_RAW_TABLE)!, { name: 'BP' });
    const pasted = applyRectangularPaste(table, 2, 1, '125\t84\t76\t好\n118\t78\t72\t稳')!;
    expect(pasted.headers).toHaveLength(5);
    expect(pasted.rows).toHaveLength(4);
    expect(pasted.rows[2]).toEqual(['2026/12/30', '125', '84', '76', '好']);
    expect(pasted.rows[3]).toEqual(['', '118', '78', '72', '稳']);
    expect(pasted.db?.name).toBe('BP');

    const withComma = updateTableCell(pasted, 3, 4, '稳, "优秀"');
    const csv = serializeTableToCsv(withComma);
    expect(csv).toContain('"稳, ""优秀"""');
  });

  test('findSmartQuickLogTarget focuses existing reserved blank row or prefills next date by order', () => {
    const table = parsePipeTable(BP_RAW_TABLE)!;
    const t1 = findSmartQuickLogTarget(table, { id: 'v', type: 'line', xCol: 0 });
    expect(t1).toEqual({ kind: 'focus-empty', rowIndex: 2, colIndex: 1 });

    const full = updateTableCell(
      updateTableCell(updateTableCell(table, 2, 1, '120'), 2, 2, '80'),
      2,
      3,
      '75',
    );
    const t2 = findSmartQuickLogTarget(full, { id: 'v', type: 'line', xCol: 0 });
    expect(t2).toEqual({ kind: 'append', insertAt: 3, prefillDate: '2026/12/31', xCol: 0, focusCol: 1 });
  });

  test('extractDbSearchableText & detectMarkdownDbFeatures surface semantic labels without JSON noise', () => {
    const md = createDbTableTemplate('line');
    const text = extractDbSearchableText(md);
    expect(text).toContain('每日血压与脉搏');
    expect(text).toContain('高压');
    expect(text).not.toContain('emptyPolicy');
    expect(text).not.toContain('colWidths');
    expect(detectMarkdownDbFeatures(md)).toEqual({ hasTable: true, hasChart: true, hasKanban: false });
    expect(detectMarkdownDbFeatures(createDbTableTemplate('kanban')).hasKanban).toBe(true);
  });
});
