/**
 * Zero-dependency Inline Database Table engine for Bear 2 / GFM pipe tables.
 * Single source of truth lives inside the Markdown pipe table plus an optional
 * single-line trailing HTML JSON comment `<!-- {"colWidths":[...],"db":{...}} -->`.
 */

import type { ParsedPipeTable } from './bear-syntax.ts';

export type DbColumnType = 'text' | 'number' | 'date' | 'select' | 'checkbox' | 'url';

export type DbViewType =
  | 'table'
  | 'line'
  | 'area'
  | 'bar'
  | 'barh'
  | 'scatter'
  | 'pie'
  | 'donut'
  | 'kpi'
  | 'cards'
  | 'kanban'
  | 'list';

export type DbEmptyPolicy = 'omit' | 'break' | 'bridge';
export type DbXScaleMode = 'auto' | 'time' | 'category';
export type DbTrendType = 'none' | 'ma3' | 'ma7' | 'linear';
export type DbSummaryType = 'none' | 'sum' | 'avg' | 'min' | 'max' | 'count' | 'latest';

export interface DbChartSeriesConfig {
  col: number;
  header?: string;
  label?: string;
  unit?: string;
  decimals?: number;
  color?: string;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  lineWidth?: number;
  fillAlpha?: number;
  axis?: 'left' | 'right';
  trend?: DbTrendType;
  showPoints?: boolean;
  showValueLabels?: boolean;
  hidden?: boolean;
  [extra: string]: unknown;
}

export interface DbRefLine {
  value: number;
  label?: string;
  color?: string;
  axis?: 'left' | 'right';
  lineStyle?: 'dashed' | 'solid';
  [extra: string]: unknown;
}

export interface DbRefBand {
  min: number;
  max: number;
  label?: string;
  color?: string;
  axis?: 'left' | 'right';
  [extra: string]: unknown;
}

export interface DbAxisConfig {
  label?: string;
  min?: number | null;
  max?: number | null;
  showZero?: boolean;
  showGrid?: boolean;
  [extra: string]: unknown;
}

export interface DbFilterRule {
  col: number;
  op: 'eq' | 'neq' | 'gt' | 'lt' | 'contains' | 'not_empty';
  value?: string;
}

export interface DbSortRule {
  col: number;
  dir: 'asc' | 'desc';
}

export interface DbTableViewConfig {
  id: string;
  type: DbViewType;
  name?: string;
  title?: string;
  subtitle?: string;
  splitTable?: boolean;
  wide?: boolean;
  orientation?: 'columns' | 'rows';
  xCol?: number;
  xScale?: DbXScaleMode;
  sizeCol?: number;
  valueCol?: number;
  series?: DbChartSeriesConfig[];
  stacked?: boolean;
  curve?: 'spline' | 'linear';
  emptyPolicy?: DbEmptyPolicy;
  legendPos?: 'top' | 'bottom' | 'right' | 'none';
  height?: number;
  yLeft?: DbAxisConfig;
  yRight?: DbAxisConfig;
  refLines?: DbRefLine[];
  refBands?: DbRefBand[];
  groupByCol?: number;
  cardFields?: number[];
  sort?: DbSortRule | null;
  filters?: DbFilterRule[];
  [extra: string]: unknown;
}

export interface DbColumnOption {
  value: string;
  color?: string;
}

export interface DbColumnMeta {
  type: DbColumnType;
  header?: string;
  label?: string;
  unit?: string;
  decimals?: number;
  format?: string;
  summary?: DbSummaryType;
  options?: DbColumnOption[];
  [extra: string]: unknown;
}

export interface DbTableMeta {
  name?: string;
  columns?: Record<string, DbColumnMeta>;
  activeViewId?: string;
  views?: DbTableViewConfig[];
  [extra: string]: unknown;
}

export const DB_VIEW_TYPES: ReadonlyArray<DbViewType> = [
  'table',
  'line',
  'area',
  'bar',
  'barh',
  'scatter',
  'pie',
  'donut',
  'kpi',
  'cards',
  'kanban',
  'list',
];

export const DB_COLUMN_TYPES: ReadonlyArray<DbColumnType> = [
  'text',
  'number',
  'date',
  'select',
  'checkbox',
  'url',
];

export const DB_VIEW_LABELS: Record<DbViewType, string> = {
  table: '表格',
  line: '折线图',
  area: '面积图',
  bar: '柱状图',
  barh: '条形图',
  scatter: '散点图',
  pie: '饼图',
  donut: '环形图',
  kpi: '指标卡',
  cards: '卡片',
  kanban: '看板',
  list: '清单',
};

const VALID_VIEW_TYPES = new Set<string>(DB_VIEW_TYPES);
const VALID_COL_TYPES = new Set<string>(DB_COLUMN_TYPES);
const VALID_SUMMARY_TYPES = new Set<string>(['none', 'sum', 'avg', 'min', 'max', 'count', 'latest']);
const VALID_FILTER_OPS = new Set<string>(['eq', 'neq', 'gt', 'lt', 'contains', 'not_empty']);
const VALID_TREND_TYPES = new Set<string>(['none', 'ma3', 'ma7', 'linear']);

const KNOWN_UNITS = [
  'mmHg',
  'mmhg',
  'bpm',
  'kcal',
  'Mbps',
  'Gbps',
  'kbps',
  'kHz',
  'MHz',
  'GHz',
  'mg/dL',
  'mmol/L',
  'ms',
  'kg',
  'cm',
  'mm',
  'km',
  'GB',
  'MB',
  'KB',
  'TB',
  '℃',
  '°C',
  '°F',
  '%',
  '‰',
  '元',
  '万',
  '亿',
  '秒',
  '分',
  '小时',
  '天',
  '次',
  '步',
  '克',
  'g',
  'm',
  's',
  'h',
] as const;

const KNOWN_PREFIX_SYMBOLS = new Set(['¥', '￥', '$', '€', '£', 'HK$', 'US$', 'NT$']);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function clampFinite(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.max(min, Math.min(max, val));
}

function collectUnknownKeys(
  rec: Record<string, unknown>,
  known: ReadonlySet<string>,
): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  for (const k of Object.keys(rec).sort()) {
    if (
      !known.has(k) &&
      k !== '__proto__' &&
      k !== 'constructor' &&
      k !== 'prototype' &&
      rec[k] !== undefined
    ) {
      extra[k] = rec[k];
    }
  }
  return extra;
}

const KNOWN_SERIES_KEYS = new Set([
  'col',
  'header',
  'label',
  'unit',
  'decimals',
  'color',
  'lineStyle',
  'lineWidth',
  'fillAlpha',
  'axis',
  'trend',
  'showPoints',
  'showValueLabels',
  'hidden',
]);

const KNOWN_AXIS_KEYS = new Set(['label', 'min', 'max', 'showZero', 'showGrid']);
const KNOWN_REFLINE_KEYS = new Set(['value', 'label', 'color', 'axis', 'lineStyle']);
const KNOWN_REFBAND_KEYS = new Set(['min', 'max', 'label', 'color', 'axis']);
const KNOWN_VIEW_KEYS = new Set([
  'id',
  'type',
  'name',
  'title',
  'subtitle',
  'splitTable',
  'wide',
  'orientation',
  'xCol',
  'xScale',
  'sizeCol',
  'valueCol',
  'series',
  'stacked',
  'curve',
  'emptyPolicy',
  'legendPos',
  'height',
  'yLeft',
  'yRight',
  'refLines',
  'refBands',
  'groupByCol',
  'cardFields',
  'sort',
  'filters',
]);
const KNOWN_COL_KEYS = new Set([
  'type',
  'header',
  'label',
  'unit',
  'decimals',
  'format',
  'summary',
  'options',
]);
const KNOWN_DB_KEYS = new Set(['name', 'columns', 'activeViewId', 'views']);

export function normalizeEmptyPolicy(raw: unknown): DbEmptyPolicy | undefined {
  if (raw === 'omit' || raw === 'skip') return 'omit';
  if (raw === 'break') return 'break';
  if (raw === 'bridge') return 'bridge';
  return undefined;
}

function sanitizeSeriesConfig(raw: unknown): DbChartSeriesConfig | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.col !== 'number' || !Number.isInteger(raw.col) || raw.col < 0) return null;
  const out: DbChartSeriesConfig = { col: raw.col };
  if (typeof raw.header === 'string' && raw.header.trim()) out.header = raw.header;
  if (typeof raw.label === 'string') out.label = raw.label;
  if (typeof raw.unit === 'string') out.unit = raw.unit;
  if (typeof raw.decimals === 'number' && Number.isInteger(raw.decimals)) {
    out.decimals = Math.max(0, Math.min(6, raw.decimals));
  }
  if (typeof raw.color === 'string' && raw.color.trim()) out.color = raw.color.trim();
  if (raw.lineStyle === 'solid' || raw.lineStyle === 'dashed' || raw.lineStyle === 'dotted') {
    out.lineStyle = raw.lineStyle;
  }
  const lw = clampFinite(raw.lineWidth, 0.5, 8);
  if (lw !== undefined) out.lineWidth = Math.round(lw * 100) / 100;
  const fa = clampFinite(raw.fillAlpha, 0, 0.5);
  if (fa !== undefined) out.fillAlpha = Math.round(fa * 100) / 100;
  if (raw.axis === 'left' || raw.axis === 'right') out.axis = raw.axis;
  if (typeof raw.trend === 'string' && VALID_TREND_TYPES.has(raw.trend)) {
    out.trend = raw.trend as DbTrendType;
  }
  if (typeof raw.showPoints === 'boolean') out.showPoints = raw.showPoints;
  if (typeof raw.showValueLabels === 'boolean') out.showValueLabels = raw.showValueLabels;
  if (typeof raw.hidden === 'boolean') out.hidden = raw.hidden;
  Object.assign(out, collectUnknownKeys(raw, KNOWN_SERIES_KEYS));
  return out;
}

function sanitizeAxisConfig(raw: unknown): DbAxisConfig | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const out: DbAxisConfig = {};
  if (typeof raw.label === 'string') out.label = raw.label;
  if (raw.min === null) out.min = null;
  else if (typeof raw.min === 'number' && Number.isFinite(raw.min)) out.min = raw.min;
  if (raw.max === null) out.max = null;
  else if (typeof raw.max === 'number' && Number.isFinite(raw.max)) out.max = raw.max;
  if (typeof raw.showZero === 'boolean') out.showZero = raw.showZero;
  if (typeof raw.showGrid === 'boolean') out.showGrid = raw.showGrid;
  Object.assign(out, collectUnknownKeys(raw, KNOWN_AXIS_KEYS));
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeRefLines(raw: unknown): DbRefLine[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: DbRefLine[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item) || typeof item.value !== 'number' || !Number.isFinite(item.value)) {
      continue;
    }
    const line: DbRefLine = { value: item.value };
    if (typeof item.label === 'string') line.label = item.label;
    if (typeof item.color === 'string' && item.color.trim()) line.color = item.color.trim();
    if (item.axis === 'left' || item.axis === 'right') line.axis = item.axis;
    if (item.lineStyle === 'dashed' || item.lineStyle === 'solid') line.lineStyle = item.lineStyle;
    Object.assign(line, collectUnknownKeys(item, KNOWN_REFLINE_KEYS));
    out.push(line);
  }
  return out;
}

function sanitizeRefBands(raw: unknown): DbRefBand[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: DbRefBand[] = [];
  for (const item of raw) {
    if (
      !isPlainRecord(item) ||
      typeof item.min !== 'number' ||
      !Number.isFinite(item.min) ||
      typeof item.max !== 'number' ||
      !Number.isFinite(item.max)
    ) {
      continue;
    }
    const band: DbRefBand = { min: item.min, max: item.max };
    if (typeof item.label === 'string') band.label = item.label;
    if (typeof item.color === 'string' && item.color.trim()) band.color = item.color.trim();
    if (item.axis === 'left' || item.axis === 'right') band.axis = item.axis;
    Object.assign(band, collectUnknownKeys(item, KNOWN_REFBAND_KEYS));
    out.push(band);
  }
  return out;
}

function sanitizeViewConfig(raw: unknown): DbTableViewConfig | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
  if (typeof raw.type !== 'string' || !VALID_VIEW_TYPES.has(raw.type)) return null;
  const view: DbTableViewConfig = {
    id: raw.id.trim(),
    type: raw.type as DbViewType,
  };
  if (typeof raw.name === 'string') view.name = raw.name;
  if (typeof raw.title === 'string') view.title = raw.title;
  if (typeof raw.subtitle === 'string') view.subtitle = raw.subtitle;
  if (typeof raw.splitTable === 'boolean') view.splitTable = raw.splitTable;
  if (typeof raw.wide === 'boolean') view.wide = raw.wide;
  if (raw.orientation === 'columns' || raw.orientation === 'rows') {
    view.orientation = raw.orientation;
  }
  if (typeof raw.xCol === 'number' && Number.isInteger(raw.xCol) && raw.xCol >= 0) {
    view.xCol = raw.xCol;
  }
  if (raw.xScale === 'auto' || raw.xScale === 'time' || raw.xScale === 'category') {
    view.xScale = raw.xScale;
  }
  if (typeof raw.sizeCol === 'number' && Number.isInteger(raw.sizeCol) && raw.sizeCol >= 0) {
    view.sizeCol = raw.sizeCol;
  }
  if (typeof raw.valueCol === 'number' && Number.isInteger(raw.valueCol) && raw.valueCol >= 0) {
    view.valueCol = raw.valueCol;
  }
  if (Array.isArray(raw.series)) {
    view.series = raw.series
      .map(sanitizeSeriesConfig)
      .filter((s): s is DbChartSeriesConfig => s !== null);
  }
  if (typeof raw.stacked === 'boolean') view.stacked = raw.stacked;
  if (raw.curve === 'spline' || raw.curve === 'linear') view.curve = raw.curve;
  const ep = normalizeEmptyPolicy(raw.emptyPolicy);
  if (ep !== undefined) view.emptyPolicy = ep;
  if (
    raw.legendPos === 'top' ||
    raw.legendPos === 'bottom' ||
    raw.legendPos === 'right' ||
    raw.legendPos === 'none'
  ) {
    view.legendPos = raw.legendPos;
  }
  const h = clampFinite(raw.height, 180, 640);
  if (h !== undefined) view.height = Math.round(h);
  const yl = sanitizeAxisConfig(raw.yLeft);
  if (yl) view.yLeft = yl;
  const yr = sanitizeAxisConfig(raw.yRight);
  if (yr) view.yRight = yr;
  const rl = sanitizeRefLines(raw.refLines);
  if (rl && rl.length > 0) view.refLines = rl;
  const rb = sanitizeRefBands(raw.refBands);
  if (rb && rb.length > 0) view.refBands = rb;
  if (typeof raw.groupByCol === 'number' && Number.isInteger(raw.groupByCol) && raw.groupByCol >= 0) {
    view.groupByCol = raw.groupByCol;
  }
  if (Array.isArray(raw.cardFields)) {
    view.cardFields = raw.cardFields.filter(
      (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0,
    );
  }
  if (raw.sort === null) {
    view.sort = null;
  } else if (
    isPlainRecord(raw.sort) &&
    typeof raw.sort.col === 'number' &&
    Number.isInteger(raw.sort.col) &&
    raw.sort.col >= 0 &&
    (raw.sort.dir === 'asc' || raw.sort.dir === 'desc')
  ) {
    view.sort = { col: raw.sort.col, dir: raw.sort.dir };
  }
  if (Array.isArray(raw.filters)) {
    const filters: DbFilterRule[] = [];
    for (const f of raw.filters) {
      if (
        !isPlainRecord(f) ||
        typeof f.col !== 'number' ||
        !Number.isInteger(f.col) ||
        f.col < 0 ||
        typeof f.op !== 'string' ||
        !VALID_FILTER_OPS.has(f.op)
      ) {
        continue;
      }
      const rule: DbFilterRule = { col: f.col, op: f.op as DbFilterRule['op'] };
      if (typeof f.value === 'string') rule.value = f.value;
      filters.push(rule);
    }
    if (filters.length > 0) view.filters = filters;
  }
  Object.assign(view, collectUnknownKeys(raw, KNOWN_VIEW_KEYS));
  return view;
}

function sanitizeColumnMeta(raw: unknown): DbColumnMeta | null {
  if (!isPlainRecord(raw) || typeof raw.type !== 'string' || !VALID_COL_TYPES.has(raw.type)) {
    return null;
  }
  const col: DbColumnMeta = { type: raw.type as DbColumnType };
  if (typeof raw.header === 'string' && raw.header.trim()) col.header = raw.header;
  if (typeof raw.label === 'string') col.label = raw.label;
  if (typeof raw.unit === 'string') col.unit = raw.unit;
  if (typeof raw.decimals === 'number' && Number.isInteger(raw.decimals)) {
    col.decimals = Math.max(0, Math.min(6, raw.decimals));
  }
  if (typeof raw.format === 'string') col.format = raw.format;
  if (typeof raw.summary === 'string' && VALID_SUMMARY_TYPES.has(raw.summary)) {
    col.summary = raw.summary as DbSummaryType;
  }
  if (Array.isArray(raw.options)) {
    const opts: DbColumnOption[] = [];
    for (const o of raw.options) {
      if (!isPlainRecord(o) || typeof o.value !== 'string') continue;
      const item: DbColumnOption = { value: o.value };
      if (typeof o.color === 'string' && o.color.trim()) item.color = o.color.trim();
      opts.push(item);
    }
    if (opts.length > 0) col.options = opts;
  }
  Object.assign(col, collectUnknownKeys(raw, KNOWN_COL_KEYS));
  return col;
}

/**
 * Validate and sanitize untrusted `db` metadata JSON while preserving unknown future fields.
 * Returns `undefined` when invalid so callers safely degrade to plain pipe tables.
 */
export function parseDbTableMeta(raw: unknown): DbTableMeta | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const hasAnyKnownField =
    typeof raw.name === 'string' ||
    isPlainRecord(raw.columns) ||
    typeof raw.activeViewId === 'string' ||
    Array.isArray(raw.views);
  const extra = collectUnknownKeys(raw, KNOWN_DB_KEYS);
  if (!hasAnyKnownField && Object.keys(extra).length === 0) return undefined;

  const out: DbTableMeta = {};
  if (typeof raw.name === 'string') out.name = raw.name;
  if (isPlainRecord(raw.columns)) {
    const cols: Record<string, DbColumnMeta> = {};
    for (const key of Object.keys(raw.columns).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const sanitized = sanitizeColumnMeta(raw.columns[key]);
      if (sanitized) cols[key] = sanitized;
    }
    if (Object.keys(cols).length > 0) out.columns = cols;
  }
  if (Array.isArray(raw.views)) {
    const views = raw.views
      .map(sanitizeViewConfig)
      .filter((v): v is DbTableViewConfig => v !== null);
    if (views.length > 0) out.views = views;
  }
  if (typeof raw.activeViewId === 'string' && raw.activeViewId.trim()) {
    out.activeViewId = raw.activeViewId.trim();
  }
  Object.assign(out, extra);
  return out;
}

/** Recursively serialize objects with deterministic canonical key order to minimize CRDT diffs. */
export function canonicalizeJsonValue(value: unknown, keyOrder?: ReadonlyArray<string>): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  if (!isPlainRecord(value)) return value;
  const ordered: Record<string, unknown> = {};
  const seen = new Set<string>();
  if (keyOrder) {
    for (const k of keyOrder) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (Object.prototype.hasOwnProperty.call(value, k) && value[k] !== undefined) {
        ordered[k] = canonicalizeJsonValue(value[k]);
        seen.add(k);
      }
    }
  }
  const rest = Object.keys(value)
    .filter(
      (k) =>
        k !== '__proto__' &&
        k !== 'constructor' &&
        k !== 'prototype' &&
        !seen.has(k) &&
        value[k] !== undefined,
    )
    .sort((a, b) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isInteger(na) && Number.isInteger(nb) && String(na) === a && String(nb) === b) {
        return na - nb;
      }
      return a.localeCompare(b);
    });
  for (const k of rest) {
    ordered[k] = canonicalizeJsonValue(value[k]);
  }
  return ordered;
}

const CANONICAL_TOP_KEYS = ['colWidths', 'db'] as const;
const CANONICAL_DB_KEYS = ['name', 'activeViewId', 'columns', 'views'] as const;

export function serializePipeTableMetaComment(params: {
  colWidths?: Array<number | null>;
  db?: DbTableMeta;
  extra?: Record<string, unknown>;
}): string | null {
  const payload: Record<string, unknown> = {};
  if (params.extra) {
    for (const k of Object.keys(params.extra).sort()) {
      if (
        k !== '__proto__' &&
        k !== 'constructor' &&
        k !== 'prototype' &&
        k !== 'colWidths' &&
        k !== 'db' &&
        params.extra[k] !== undefined
      ) {
        payload[k] = params.extra[k];
      }
    }
  }
  if (params.colWidths && params.colWidths.some((w) => w !== null)) {
    payload.colWidths = params.colWidths;
  }
  if (params.db && hasMeaningfulDbMeta(params.db)) {
    payload.db = canonicalizeJsonValue(params.db, CANONICAL_DB_KEYS);
  }
  if (Object.keys(payload).length === 0) return null;
  const canonical = canonicalizeJsonValue(payload, CANONICAL_TOP_KEYS);
  const encoded = JSON.stringify(canonical).replace(/-->/g, '--\\u003e');
  return `<!-- ${encoded} -->`;
}

export function hasMeaningfulDbMeta(db: DbTableMeta | undefined): boolean {
  if (!db) return false;
  if (typeof db.name === 'string' && db.name.length > 0) return true;
  if (db.columns && Object.keys(db.columns).length > 0) return true;
  if (db.views && db.views.length > 0) return true;
  if (typeof db.activeViewId === 'string' && db.activeViewId.length > 0) return true;
  return Object.keys(collectUnknownKeys(db, KNOWN_DB_KEYS)).length > 0;
}

/* -------------------------------------------------------------------------- */
/* Index remapping & header snapshot self-healing                              */
/* -------------------------------------------------------------------------- */

function mapSingleIndexOnRemove(idx: number, removed: number): number | null {
  if (idx === removed) return null;
  return idx > removed ? idx - 1 : idx;
}

function mapSingleIndexOnInsert(idx: number, insertedAt: number): number {
  return idx >= insertedAt ? idx + 1 : idx;
}

function mapSingleIndexOnMove(idx: number, from: number, to: number): number {
  if (idx === from) return to;
  if (from < to && idx > from && idx <= to) return idx - 1;
  if (from > to && idx >= to && idx < from) return idx + 1;
  return idx;
}

function remapViewColumns(
  view: DbTableViewConfig,
  mapCol: (idx: number) => number | null,
  nextHeaders: ReadonlyArray<string>,
  keepOrientationRowsSeries = true,
): DbTableViewConfig {
  const next: DbTableViewConfig = { ...view };
  if (view.xCol !== undefined) {
    const m = mapCol(view.xCol);
    if (m !== null && m >= 0 && m < nextHeaders.length) next.xCol = m;
    else delete next.xCol;
  }
  if (view.sizeCol !== undefined) {
    const m = mapCol(view.sizeCol);
    if (m !== null && m >= 0 && m < nextHeaders.length) next.sizeCol = m;
    else delete next.sizeCol;
  }
  if (view.valueCol !== undefined) {
    const m = mapCol(view.valueCol);
    if (m !== null && m >= 0 && m < nextHeaders.length) next.valueCol = m;
    else delete next.valueCol;
  }
  if (view.groupByCol !== undefined) {
    const m = mapCol(view.groupByCol);
    if (m !== null && m >= 0 && m < nextHeaders.length) next.groupByCol = m;
    else delete next.groupByCol;
  }
  if (view.cardFields) {
    const mapped = view.cardFields
      .map(mapCol)
      .filter((n): n is number => n !== null && n >= 0 && n < nextHeaders.length);
    if (mapped.length > 0) next.cardFields = mapped;
    else delete next.cardFields;
  }
  if (view.sort) {
    const m = mapCol(view.sort.col);
    if (m !== null && m >= 0 && m < nextHeaders.length) next.sort = { ...view.sort, col: m };
    else next.sort = null;
  }
  if (view.filters) {
    const mapped = view.filters
      .map((f) => {
        const m = mapCol(f.col);
        return m !== null && m >= 0 && m < nextHeaders.length ? { ...f, col: m } : null;
      })
      .filter((f): f is DbFilterRule => f !== null);
    if (mapped.length > 0) next.filters = mapped;
    else delete next.filters;
  }
  if (view.series && !(keepOrientationRowsSeries && view.orientation === 'rows')) {
    const mapped = view.series
      .map((s): DbChartSeriesConfig | null => {
        const m = mapCol(s.col);
        if (m === null || m < 0 || m >= nextHeaders.length) return null;
        const hdr = nextHeaders[m] ?? s.header;
        return { ...s, col: m, ...(hdr !== undefined ? { header: hdr } : {}) };
      })
      .filter((s): s is DbChartSeriesConfig => s !== null);
    next.series = mapped;
  }
  return next;
}

function remapColumnsRecord(
  columns: Record<string, DbColumnMeta> | undefined,
  mapCol: (idx: number) => number | null,
  nextHeaders: ReadonlyArray<string>,
): Record<string, DbColumnMeta> | undefined {
  if (!columns) return undefined;
  const next: Record<string, DbColumnMeta> = {};
  for (const [k, meta] of Object.entries(columns)) {
    const idx = Number(k);
    if (!Number.isInteger(idx) || idx < 0) continue;
    const mapped = mapCol(idx);
    if (mapped === null || mapped < 0 || mapped >= nextHeaders.length) continue;
    next[String(mapped)] = { ...meta, header: nextHeaders[mapped] ?? meta.header };
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

export function remapDbMetaForColumns(
  db: DbTableMeta | undefined,
  mapCol: (idx: number) => number | null,
  nextHeaders: ReadonlyArray<string>,
): DbTableMeta | undefined {
  if (!db) return undefined;
  const nextCols = remapColumnsRecord(db.columns, mapCol, nextHeaders);
  const nextViews = db.views?.map((v) => remapViewColumns(v, mapCol, nextHeaders, true));
  const out: DbTableMeta = { ...db };
  if (nextCols) out.columns = nextCols;
  else delete out.columns;
  if (nextViews) out.views = nextViews;
  return out;
}

export function remapDbMetaOnColumnInsert(
  db: DbTableMeta | undefined,
  insertedAt: number,
  nextHeaders: ReadonlyArray<string>,
): DbTableMeta | undefined {
  return remapDbMetaForColumns(db, (i) => mapSingleIndexOnInsert(i, insertedAt), nextHeaders);
}

export function remapDbMetaOnColumnRemove(
  db: DbTableMeta | undefined,
  removedIndex: number,
  nextHeaders: ReadonlyArray<string>,
): DbTableMeta | undefined {
  return remapDbMetaForColumns(db, (i) => mapSingleIndexOnRemove(i, removedIndex), nextHeaders);
}

export function remapDbMetaOnColumnMove(
  db: DbTableMeta | undefined,
  fromIndex: number,
  toIndex: number,
  nextHeaders: ReadonlyArray<string>,
): DbTableMeta | undefined {
  return remapDbMetaForColumns(db, (i) => mapSingleIndexOnMove(i, fromIndex, toIndex), nextHeaders);
}

export function remapDbMetaForRows(
  db: DbTableMeta | undefined,
  mapRow: (rowIdx: number) => number | null,
  nextRows: ReadonlyArray<ReadonlyArray<string>>,
): DbTableMeta | undefined {
  if (!db?.views?.some((v) => v.orientation === 'rows')) return db;
  const nextViews = db.views.map((v) => {
    if (v.orientation !== 'rows' || !v.series) return v;
    const mapped = v.series
      .map((s): DbChartSeriesConfig | null => {
        const m = mapRow(s.col);
        if (m === null || m < 0 || m >= nextRows.length) return null;
        const hdr = nextRows[m]?.[0] ?? s.header;
        return { ...s, col: m, ...(hdr !== undefined ? { header: hdr } : {}) };
      })
      .filter((s): s is DbChartSeriesConfig => s !== null);
    return { ...v, series: mapped };
  });
  return { ...db, views: nextViews };
}

export function remapDbMetaOnRowInsert(
  db: DbTableMeta | undefined,
  insertedAt: number,
  nextRows: ReadonlyArray<ReadonlyArray<string>>,
): DbTableMeta | undefined {
  return remapDbMetaForRows(db, (r) => mapSingleIndexOnInsert(r, insertedAt), nextRows);
}

export function remapDbMetaOnRowRemove(
  db: DbTableMeta | undefined,
  removedIndex: number,
  nextRows: ReadonlyArray<ReadonlyArray<string>>,
): DbTableMeta | undefined {
  return remapDbMetaForRows(db, (r) => mapSingleIndexOnRemove(r, removedIndex), nextRows);
}

export function remapDbMetaOnRowMove(
  db: DbTableMeta | undefined,
  fromIndex: number,
  toIndex: number,
  nextRows: ReadonlyArray<ReadonlyArray<string>>,
): DbTableMeta | undefined {
  return remapDbMetaForRows(db, (r) => mapSingleIndexOnMove(r, fromIndex, toIndex), nextRows);
}

function resolveHealedIndex(
  curIdx: number,
  snapshotHeader: string | undefined,
  labels: ReadonlyArray<string>,
  indexMapRef: { map: Map<string, number> | null },
): number | null {
  const normSnap = snapshotHeader?.trim();
  if (normSnap) {
    if (curIdx >= 0 && curIdx < labels.length && labels[curIdx]?.trim() === normSnap) {
      return curIdx;
    }
    let map = indexMapRef.map;
    if (!map) {
      map = new Map<string, number>();
      for (let i = 0; i < labels.length; i += 1) {
        const key = labels[i]?.trim();
        if (key && !map.has(key)) map.set(key, i);
      }
      indexMapRef.map = map;
    }
    const found = map.get(normSnap);
    if (found !== undefined) return found;
  }
  return curIdx >= 0 && curIdx < labels.length ? curIdx : null;
}

/**
 * Self-heal shifted or out-of-bounds indices using `header` snapshots (e.g. after manual edits in source mode).
 */
export function healDbMetaWithTable(
  db: DbTableMeta | undefined,
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): DbTableMeta | undefined {
  if (!db) return undefined;
  const colCount = headers.length;
  const headerIndexRef: { map: Map<string, number> | null } = { map: null };
  let nextColumns: Record<string, DbColumnMeta> | undefined;
  if (db.columns) {
    const healed: Record<string, DbColumnMeta> = {};
    for (const [k, meta] of Object.entries(db.columns)) {
      const idx = Number(k);
      if (!Number.isInteger(idx)) continue;
      const resolved = resolveHealedIndex(idx, meta.header, headers, headerIndexRef);
      if (resolved !== null) {
        healed[String(resolved)] = meta;
      }
    }
    if (Object.keys(healed).length > 0) nextColumns = healed;
  }
  let rowNames: string[] | null = null;
  const rowIndexRef: { map: Map<string, number> | null } = { map: null };
  const nextViews = db.views?.map((view) => {
    const next: DbTableViewConfig = { ...view };
    if (next.xCol !== undefined && next.xCol >= colCount) {
      next.xCol = Math.max(0, colCount - 1);
    }
    if (next.sizeCol !== undefined && next.sizeCol >= colCount) delete next.sizeCol;
    if (next.valueCol !== undefined && next.valueCol >= colCount) delete next.valueCol;
    if (next.groupByCol !== undefined && next.groupByCol >= colCount) delete next.groupByCol;
    if (next.cardFields) {
      next.cardFields = next.cardFields.filter((c) => c >= 0 && c < colCount);
    }
    if (next.sort && next.sort.col >= colCount) next.sort = null;
    if (next.filters) next.filters = next.filters.filter((f) => f.col >= 0 && f.col < colCount);
    if (next.series) {
      const isRowOriented = next.orientation === 'rows';
      if (isRowOriented && !rowNames) rowNames = rows.map((r) => r[0] ?? '');
      const labels = isRowOriented ? rowNames! : headers;
      const ref = isRowOriented ? rowIndexRef : headerIndexRef;
      const seen = new Set<number>();
      next.series = next.series
        .map((s) => {
          const resolved = resolveHealedIndex(s.col, s.header, labels, ref);
          if (resolved === null || seen.has(resolved)) return null;
          seen.add(resolved);
          return { ...s, col: resolved };
        })
        .filter((s): s is DbChartSeriesConfig => s !== null);
    }
    return next;
  });
  const out: DbTableMeta = { ...db };
  if (nextColumns) out.columns = nextColumns;
  else delete out.columns;
  if (nextViews) out.views = nextViews;
  return out;
}

/* -------------------------------------------------------------------------- */
/* Type inference & null-safe value normalization                              */
/* -------------------------------------------------------------------------- */

const DATE_FULL_RE =
  /^(\d{4})[./年-](\d{1,2})[./月-](\d{1,2})(?:日)?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const DATE_SHORT_RE = /^(\d{1,2})[./月-](\d{1,2})(?:日)?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const URL_CELL_RE = /^(?:https?:\/\/|mailto:)\S+$/i;
const CHECKBOX_TRUE_SET = new Set(['[x]', 'true', 'yes', '是', '✓', '✔', '☑', '已完成']);
const CHECKBOX_FALSE_SET = new Set(['[ ]', '[]', 'false', 'no', '否', '☐', '未完成']);

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Parse a cell string into Unix seconds (local wall clock converted via UTC-stable midday or exact HMS).
 * Strictly returns `null` for empty, whitespace, or invalid date text.
 */
export function normalizeDateToUnixSeconds(raw: string, contextYear?: number): number | null {
  const s = (raw ?? '').trim();
  if (!s) return null;

  const full = DATE_FULL_RE.exec(s);
  if (full) {
    const y = Number(full[1]);
    const mo = Number(full[2]);
    const d = Number(full[3]);
    if (!isValidCalendarDate(y, mo, d)) return null;
    const hh = full[4] !== undefined ? Number(full[4]) : 0;
    const mi = full[5] !== undefined ? Number(full[5]) : 0;
    const ss = full[6] !== undefined ? Number(full[6]) : 0;
    if (hh < 0 || hh > 23 || mi < 0 || mi > 59 || ss < 0 || ss > 59) return null;
    return Math.floor(new Date(y, mo - 1, d, hh, mi, ss).getTime() / 1000);
  }

  const short = DATE_SHORT_RE.exec(s);
  if (short) {
    const y = contextYear ?? new Date().getFullYear();
    const mo = Number(short[1]);
    const d = Number(short[2]);
    if (!isValidCalendarDate(y, mo, d)) return null;
    const hh = short[3] !== undefined ? Number(short[3]) : 0;
    const mi = short[4] !== undefined ? Number(short[4]) : 0;
    const ss = short[5] !== undefined ? Number(short[5]) : 0;
    if (hh < 0 || hh > 23 || mi < 0 || mi > 59 || ss < 0 || ss > 59) return null;
    return Math.floor(new Date(y, mo - 1, d, hh, mi, ss).getTime() / 1000);
  }

  return null;
}

export function cellHasTimePart(raw: string): boolean {
  const s = (raw ?? '').trim();
  const full = DATE_FULL_RE.exec(s);
  if (full) return full[4] !== undefined;
  const short = DATE_SHORT_RE.exec(s);
  if (short) return short[3] !== undefined;
  return false;
}

/**
 * Parse a column of date labels sequentially so short `MM/DD` labels roll across Dec -> Jan cleanly
 * (e.g. `12/28`, `12/31`, `01/01` stays strictly ascending across the new year).
 */
export function normalizeDateSeriesToUnixSeconds(
  rawValues: ReadonlyArray<string>,
  baseYear?: number,
): { timestamps: Array<number | null>; hasTime: boolean } {
  let detectedYear = baseYear;
  let hasTime = false;
  for (const raw of rawValues) {
    const s = (raw ?? '').trim();
    const fm = DATE_FULL_RE.exec(s);
    if (fm && detectedYear === undefined) detectedYear = Number(fm[1]);
    if (cellHasTimePart(s)) hasTime = true;
  }
  let curYear = detectedYear ?? new Date().getFullYear();
  let prevMonth = -1;
  let prevDay = -1;
  const timestamps: Array<number | null> = rawValues.map((raw) => {
    const s = (raw ?? '').trim();
    if (!s) return null;
    const full = DATE_FULL_RE.exec(s);
    if (full) {
      const ts = normalizeDateToUnixSeconds(s, curYear);
      if (ts !== null) {
        curYear = Number(full[1]);
        prevMonth = Number(full[2]);
        prevDay = Number(full[3]);
      }
      return ts;
    }
    const short = DATE_SHORT_RE.exec(s);
    if (short) {
      const mo = Number(short[1]);
      const d = Number(short[2]);
      if (prevMonth >= 10 && mo <= 3 && !(mo === prevMonth && d >= prevDay)) {
        curYear += 1;
      }
      const ts = normalizeDateToUnixSeconds(s, curYear);
      if (ts !== null) {
        prevMonth = mo;
        prevDay = d;
      }
      return ts;
    }
    return null;
  });
  return { timestamps, hasTime };
}

/**
 * Parse a cell string into a finite number, stripping thousands commas and common prefixes/units.
 * Strictly returns `null` for empty, whitespace, pure unit, or non-numeric strings (NEVER `0`).
 */
function stripInlineHtmlTagsLinear(raw: string): string {
  if (raw.length > 256) return raw;
  let lt = raw.indexOf('<');
  if (lt === -1) return raw;
  let out = '';
  let pos = 0;
  while (lt !== -1) {
    const gt = raw.indexOf('>', lt + 1);
    if (gt === -1) break;
    out += raw.slice(pos, lt);
    pos = gt + 1;
    lt = raw.indexOf('<', pos);
  }
  out += raw.slice(pos);
  return out;
}

export function normalizeNumberCell(raw: string): number | null {
  const input = raw ?? '';
  if (input.length > 256) return null;
  let s = stripInlineHtmlTagsLinear(input).trim();
  if (!s || s === '-' || s === '—' || s === '--' || s === 'N/A' || s === 'n/a') return null;

  // Strip known currency prefixes
  for (const sym of KNOWN_PREFIX_SYMBOLS) {
    if (s.startsWith(sym)) {
      s = s.slice(sym.length).trim();
      break;
    }
  }
  // Support leading sign followed by currency prefix, e.g. `-¥1,200`
  const negSym = /^([+-])\s*(?:HK\$|US\$|NT\$|[¥￥$€£])\s*/.exec(s);
  if (negSym) {
    s = negSym[1]! + s.slice(negSym[0].length);
  }

  // Strip trailing known units (longest match first)
  for (const unit of KNOWN_UNITS) {
    if (s.endsWith(unit)) {
      const stem = s.slice(0, -unit.length).trim();
      if (stem.length > 0 && /^[+-]?(?:[\d,]+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(stem)) {
        s = stem;
        break;
      }
    }
  }

  if (!s) return null;
  const compact = s.replace(/,/g, '');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(compact)) return null;
  const num = Number(compact);
  return Number.isFinite(num) ? num : null;
}

export function normalizeCheckboxCell(raw: string): boolean | null {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (CHECKBOX_TRUE_SET.has(s) || /^-\s*\[x\]$/.test(s)) return true;
  if (CHECKBOX_FALSE_SET.has(s) || /^-\s*\[\s\]$/.test(s)) return false;
  return null;
}

export function extractUnitFromHeaderOrValues(
  header: string,
  values: ReadonlyArray<string>,
): string | undefined {
  const paren = /[（(]\s*([^()（）\s]{1,12})\s*[)）]\s*$/.exec(header ?? '');
  if (paren?.[1] && !/^\d+$/.test(paren[1])) return paren[1];
  const counts = new Map<string, number>();
  for (const raw of values) {
    const s = (raw ?? '').trim();
    if (!s) continue;
    for (const sym of KNOWN_PREFIX_SYMBOLS) {
      if (s.startsWith(sym)) {
        counts.set(sym, (counts.get(sym) ?? 0) + 1);
      }
    }
    for (const unit of KNOWN_UNITS) {
      if (s.endsWith(unit) && normalizeNumberCell(s) !== null) {
        counts.set(unit, (counts.get(unit) ?? 0) + 1);
        break;
      }
    }
  }
  let bestUnit: string | undefined;
  let bestCount = 0;
  for (const [u, c] of counts) {
    if (c > bestCount) {
      bestUnit = u;
      bestCount = c;
    }
  }
  return bestUnit;
}

export function inferColumnType(header: string, values: ReadonlyArray<string>): DbColumnType {
  const nonEmpty = values.map((v) => (v ?? '').trim()).filter((v) => v.length > 0);
  if (nonEmpty.length === 0) {
    const h = (header ?? '').toLowerCase();
    if (/日期|时间|date|time|月份|week|day/.test(h)) return 'date';
    if (/链接|网址|url|link/.test(h)) return 'url';
    if (/完成|状态|done|check/.test(h)) return 'checkbox';
    if (/压|率|脉搏|值|价|额|数|量|重|高|分|%|price|cost|count|score|bpm|mmhg/.test(h)) {
      return 'number';
    }
    return 'text';
  }
  const n = nonEmpty.length;
  let dateHits = 0;
  let numHits = 0;
  let boolHits = 0;
  let urlHits = 0;
  const distinct = new Set<string>();
  for (const v of nonEmpty) {
    distinct.add(v);
    if (normalizeDateToUnixSeconds(v) !== null) dateHits += 1;
    if (normalizeNumberCell(v) !== null) numHits += 1;
    if (normalizeCheckboxCell(v) !== null) boolHits += 1;
    if (URL_CELL_RE.test(v)) urlHits += 1;
  }
  if (boolHits / n >= 0.8) return 'checkbox';
  if (urlHits / n >= 0.8) return 'url';
  if (dateHits / n >= 0.75) return 'date';
  if (numHits / n >= 0.75) return 'number';
  if (n >= 3 && distinct.size >= 2 && distinct.size <= Math.min(8, Math.ceil(n * 0.6))) {
    return 'select';
  }
  return 'text';
}

export function resolveColumnTypes(table: ParsedPipeTable): DbColumnType[] {
  return table.headers.map((h, ci) => {
    const explicit = table.db?.columns?.[String(ci)]?.type;
    if (explicit) return explicit;
    return inferColumnType(
      h,
      table.rows.map((r) => r[ci] ?? ''),
    );
  });
}

export function formatDbNumber(
  value: number | null | undefined,
  opts?: { unit?: string; decimals?: number },
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  let formatted: string;
  if (opts?.decimals !== undefined && Number.isInteger(opts.decimals)) {
    formatted = value.toFixed(Math.max(0, Math.min(6, opts.decimals)));
  } else if (Math.abs(value) >= 1e15) {
    formatted = String(value);
  } else if (Math.abs(value) >= 100) {
    const r = Math.round(value * 10) / 10;
    formatted = Number.isFinite(r) ? String(r) : String(value);
  } else if (Math.abs(value) >= 10) {
    const r = Math.round(value * 10) / 10;
    formatted = Number.isFinite(r) ? String(r) : String(value);
  } else {
    const r = Math.round(value * 100) / 100;
    formatted = Number.isFinite(r) ? String(r) : String(value);
  }
  const unit = opts?.unit?.trim();
  if (!unit) return formatted;
  if (KNOWN_PREFIX_SYMBOLS.has(unit)) return `${unit}${formatted}`;
  if (unit === '%' || unit === '‰' || unit === '°C' || unit === '℃' || unit === '°F') {
    return `${formatted}${unit}`;
  }
  return `${formatted} ${unit}`;
}

export function formatUnixDateLabel(sec: number, hasTime: boolean, short = true): string {
  const d = new Date(sec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const mo = pad(d.getMonth() + 1);
  const da = pad(d.getDate());
  if (!hasTime) {
    return short ? `${mo}/${da}` : `${d.getFullYear()}/${mo}/${da}`;
  }
  const hh = pad(d.getHours());
  const mi = pad(d.getMinutes());
  return short ? `${mo}/${da} ${hh}:${mi}` : `${d.getFullYear()}/${mo}/${da} ${hh}:${mi}`;
}

/* -------------------------------------------------------------------------- */
/* Filters, sorting, statistics & chart data compilation                       */
/* -------------------------------------------------------------------------- */

export interface ColumnStats {
  count: number;
  nonEmptyCount: number;
  sum: number | null;
  avg: number | null;
  min: number | null;
  max: number | null;
  latest: number | null;
  prev: number | null;
  delta: number | null;
  checkedCount: number;
}

export function computeColumnStats(
  rawValues: ReadonlyArray<string>,
  type: DbColumnType,
): ColumnStats {
  let nonEmptyCount = 0;
  let checkedCount = 0;
  let sum = 0;
  let numCount = 0;
  let min = Infinity;
  let max = -Infinity;
  let latest: number | null = null;
  let prev: number | null = null;

  for (const raw of rawValues) {
    const trimmed = (raw ?? '').trim();
    if (trimmed) nonEmptyCount += 1;
    if (type === 'checkbox') {
      if (normalizeCheckboxCell(trimmed) === true) checkedCount += 1;
      continue;
    }
    const n = normalizeNumberCell(trimmed);
    if (n !== null) {
      sum += n;
      numCount += 1;
      if (n < min) min = n;
      if (n > max) max = n;
      prev = latest;
      latest = n;
    }
  }
  const safeSum = numCount > 0 && Number.isFinite(sum) ? sum : null;
  const safeAvg = safeSum !== null ? safeSum / numCount : null;
  const safeDelta =
    latest !== null && prev !== null && Number.isFinite(latest - prev) ? latest - prev : null;
  return {
    count: numCount,
    nonEmptyCount,
    sum: safeSum,
    avg: safeAvg !== null && Number.isFinite(safeAvg) ? safeAvg : null,
    min: numCount > 0 ? min : null,
    max: numCount > 0 ? max : null,
    latest,
    prev,
    delta: safeDelta,
    checkedCount,
  };
}

export function computeSummaryLabel(
  rawValues: ReadonlyArray<string>,
  type: DbColumnType,
  summary: DbSummaryType,
  opts?: { unit?: string; decimals?: number },
): string {
  if (summary === 'none') return '';
  const st = computeColumnStats(rawValues, type);
  switch (summary) {
    case 'count':
      return `${type === 'checkbox' ? st.checkedCount : st.nonEmptyCount}`;
    case 'sum':
      return formatDbNumber(st.sum, opts);
    case 'avg':
      return formatDbNumber(st.avg, opts);
    case 'min':
      return formatDbNumber(st.min, opts);
    case 'max':
      return formatDbNumber(st.max, opts);
    case 'latest':
      return formatDbNumber(st.latest, opts);
    default:
      return '';
  }
}

export function applyFiltersAndSort(
  table: ParsedPipeTable,
  view: Pick<DbTableViewConfig, 'filters' | 'sort'>,
): { rowIndices: number[] } {
  const filters = view.filters ?? [];
  const colTypes = resolveColumnTypes(table);
  let indices = table.rows.map((_, i) => i);

  if (filters.length > 0) {
    indices = indices.filter((ri) => {
      const row = table.rows[ri]!;
      return filters.every((f) => {
        if (f.col < 0 || f.col >= table.headers.length) return true;
        const raw = (row[f.col] ?? '').trim();
        const fv = (f.value ?? '').trim();
        if (f.op === 'not_empty') return raw.length > 0;
        if (f.op === 'contains') return raw.toLowerCase().includes(fv.toLowerCase());
        if (f.op === 'eq') {
          const nCell = normalizeNumberCell(raw);
          const nFilter = normalizeNumberCell(fv);
          if (nCell !== null && nFilter !== null) return nCell === nFilter;
          return raw.toLowerCase() === fv.toLowerCase();
        }
        if (f.op === 'neq') {
          const nCell = normalizeNumberCell(raw);
          const nFilter = normalizeNumberCell(fv);
          if (nCell !== null && nFilter !== null) return nCell !== nFilter;
          return raw.toLowerCase() !== fv.toLowerCase();
        }
        const nCell = normalizeNumberCell(raw);
        const nFilter = normalizeNumberCell(fv);
        if (nCell === null || nFilter === null) return false;
        return f.op === 'gt' ? nCell > nFilter : nCell < nFilter;
      });
    });
  }

  const sort = view.sort;
  if (sort && sort.col >= 0 && sort.col < table.headers.length) {
    const dir = sort.dir === 'desc' ? -1 : 1;
    const type = colTypes[sort.col] ?? 'text';
    indices = [...indices].sort((a, b) => {
      const va = (table.rows[a]?.[sort.col] ?? '').trim();
      const vb = (table.rows[b]?.[sort.col] ?? '').trim();
      if (!va && !vb) return a - b;
      if (!va) return 1;
      if (!vb) return -1;
      if (type === 'number') {
        const na = normalizeNumberCell(va);
        const nb = normalizeNumberCell(vb);
        if (na !== null && nb !== null) return (na - nb) * dir;
        if (na !== null) return -1;
        if (nb !== null) return 1;
      }
      if (type === 'date') {
        const da = normalizeDateToUnixSeconds(va);
        const db = normalizeDateToUnixSeconds(vb);
        if (da !== null && db !== null) return (da - db) * dir;
        if (da !== null) return -1;
        if (db !== null) return 1;
      }
      return va.localeCompare(vb, 'zh-CN') * dir;
    });
  }

  return { rowIndices: indices };
}

function computeTrendArray(
  values: ReadonlyArray<number | null>,
  trend: DbTrendType | undefined,
): Array<number | null> | null {
  if (!trend || trend === 'none') return null;
  const n = values.length;
  if (n < 2) return null;
  if (trend === 'ma3' || trend === 'ma7') {
    const win = trend === 'ma3' ? 3 : 7;
    const out: Array<number | null> = Array.from<number | null>({ length: n }).fill(null);
    for (let i = 0; i < n; i += 1) {
      let sum = 0;
      let cnt = 0;
      for (let j = Math.max(0, i - win + 1); j <= i; j += 1) {
        const v = values[j];
        if (v !== null && v !== undefined && Number.isFinite(v)) {
          sum += v;
          cnt += 1;
        }
      }
      out[i] = cnt > 0 ? sum / cnt : null;
    }
    return out;
  }
  // Linear regression over valid indices
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  let cnt = 0;
  for (let i = 0; i < n; i += 1) {
    const v = values[i];
    if (v !== null && v !== undefined && Number.isFinite(v)) {
      sumX += i;
      sumY += v;
      sumXX += i * i;
      sumXY += i * v;
      cnt += 1;
    }
  }
  if (cnt < 2) return null;
  const denom = cnt * sumXX - sumX * sumX;
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-12) return null;
  const slope = (cnt * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / cnt;
  if (!Number.isFinite(slope) || !Number.isFinite(intercept)) return null;
  return Array.from({ length: n }, (_, i) => {
    const val = slope * i + intercept;
    return Number.isFinite(val) ? val : null;
  });
}

export interface CompiledChartSeries {
  config: DbChartSeriesConfig;
  col: number;
  label: string;
  unit: string;
  decimals?: number;
  color?: string;
  axis: 'left' | 'right';
  lineStyle: 'solid' | 'dashed' | 'dotted';
  lineWidth?: number;
  fillAlpha?: number;
  trend: DbTrendType;
  showPoints?: boolean;
  showValueLabels?: boolean;
  hidden: boolean;
  values: Array<number | null>;
  deltas: Array<number | null>;
  trendValues: Array<number | null> | null;
  stats: ColumnStats;
}

export interface CompiledChartData {
  orientation: 'columns' | 'rows';
  xScale: 'time' | 'category';
  hasTime: boolean;
  emptyPolicy: DbEmptyPolicy;
  xValues: number[];
  xLabels: string[];
  /** Original table row index (columns mode) or column index `1..C-1` (rows mode). */
  sourceIndices: number[];
  filteredRowIndices: number[];
  series: CompiledChartSeries[];
  omittedEmptyCount: number;
  hasRightAxis: boolean;
}

export function resolveEffectiveSeriesConfigs(
  table: ParsedPipeTable,
  view: DbTableViewConfig,
): DbChartSeriesConfig[] {
  const orientation = view.orientation ?? 'columns';
  if (view.series && view.series.length > 0) {
    const maxIdx = orientation === 'rows' ? table.rows.length : table.headers.length;
    const valid = view.series.filter((s) => s.col >= 0 && s.col < maxIdx);
    if (valid.length > 0) return valid;
  }
  if (orientation === 'rows') {
    const out: DbChartSeriesConfig[] = [];
    for (let r = 0; r < table.rows.length; r += 1) {
      const cells = table.rows[r]!.slice(1);
      if (cells.some((c) => normalizeNumberCell(c) !== null)) {
        out.push({ col: r, header: table.rows[r]?.[0] ?? `系列 ${r + 1}` });
      }
    }
    return out;
  }
  const colTypes = resolveColumnTypes(table);
  const xCol = view.xCol ?? 0;
  const out: DbChartSeriesConfig[] = [];
  for (let c = 0; c < table.headers.length; c += 1) {
    if (c === xCol) continue;
    if (colTypes[c] === 'number') {
      const meta = table.db?.columns?.[String(c)];
      out.push({
        col: c,
        header: table.headers[c],
        ...(meta?.unit ? { unit: meta.unit } : {}),
        ...(meta?.decimals !== undefined ? { decimals: meta.decimals } : {}),
      });
    }
  }
  return out;
}

/**
 * Compile table + view config into strictly cleaned, uPlot-ready series arrays.
 * - Empty / invalid cells strictly become `null` (never `0`).
 * - Samples where EVERY active (non-hidden) series is `null` are completely omitted.
 * - Monotonic ascending order is enforced automatically for `xScale: 'time'`.
 * - Duplicate timestamps or non-date labels gracefully fall back to `xScale: 'category'` under `'auto'`.
 */
export function buildChartSeriesData(
  table: ParsedPipeTable,
  view: DbTableViewConfig,
): CompiledChartData {
  const orientation = view.orientation ?? 'columns';
  const emptyPolicy: DbEmptyPolicy = normalizeEmptyPolicy(view.emptyPolicy) ?? 'omit';
  const { rowIndices: filteredRowIndices } = applyFiltersAndSort(table, view);
  const seriesConfigs = resolveEffectiveSeriesConfigs(table, view);
  const activeForEmptyCheck = seriesConfigs.filter((s) => !s.hidden);
  const checkSet = activeForEmptyCheck.length > 0 ? activeForEmptyCheck : seriesConfigs;

  let rawLabels: string[];
  let sourceIndices: number[];
  let seriesRawValues: Array<Array<number | null>>;

  if (orientation === 'rows') {
    const colIndices = Array.from({ length: Math.max(0, table.headers.length - 1) }, (_, i) => i + 1);
    rawLabels = colIndices.map((ci) => table.headers[ci] ?? '');
    sourceIndices = colIndices;
    seriesRawValues = seriesConfigs.map((sc) =>
      colIndices.map((ci) => normalizeNumberCell(table.rows[sc.col]?.[ci] ?? '')),
    );
  } else {
    const xCol = Math.max(0, Math.min(table.headers.length - 1, view.xCol ?? 0));
    sourceIndices = filteredRowIndices;
    rawLabels = sourceIndices.map((ri) => table.rows[ri]?.[xCol] ?? '');
    seriesRawValues = seriesConfigs.map((sc) =>
      sourceIndices.map((ri) => normalizeNumberCell(table.rows[ri]?.[sc.col] ?? '')),
    );
  }

  // Layer 1 empty filtering: omit samples where ALL active series values are null.
  const checkSetLookup = new Set(checkSet);
  const activeCheckIndices = seriesConfigs
    .map((sc, idx) => (checkSetLookup.has(sc) ? idx : -1))
    .filter((i) => i >= 0);

  const keptPositions: number[] = [];
  let omittedEmptyCount = 0;
  for (let i = 0; i < rawLabels.length; i += 1) {
    const hasAnyValue = activeCheckIndices.some((si) => seriesRawValues[si]![i] !== null);
    if (hasAnyValue) {
      keptPositions.push(i);
    } else {
      omittedEmptyCount += 1;
    }
  }

  let keptLabels = keptPositions.map((p) => rawLabels[p]!);
  let keptSourceIndices = keptPositions.map((p) => sourceIndices[p]!);
  let keptSeriesVals = seriesRawValues.map((arr) => keptPositions.map((p) => arr[p]!));

  // Determine xScale ('time' vs 'category') on the cleaned valid samples only.
  const reqScale: DbXScaleMode = view.xScale ?? 'auto';
  const dateParsed = normalizeDateSeriesToUnixSeconds(keptLabels);
  const allDatesValid =
    keptLabels.length > 0 && dateParsed.timestamps.every((ts) => ts !== null);
  const uniqueDates = allDatesValid
    ? new Set(dateParsed.timestamps as number[]).size === keptLabels.length
    : false;

  let xScale: 'time' | 'category';
  if (reqScale === 'category') xScale = 'category';
  else if (reqScale === 'time') xScale = allDatesValid && uniqueDates ? 'time' : 'category';
  else xScale = allDatesValid && uniqueDates && view.type !== 'bar' && view.type !== 'barh' ? 'time' : 'category';

  let xValues: number[];
  if (xScale === 'time') {
    const tsArr = dateParsed.timestamps as number[];
    // Sort ascending so uPlot Mode 1 binary search & monotonic constraint always hold.
    const order = tsArr
      .map((ts, idx) => ({ ts, idx }))
      .sort((a, b) => a.ts - b.ts || a.idx - b.idx);
    xValues = order.map((o) => o.ts);
    keptLabels = order.map((o) => keptLabels[o.idx]!);
    keptSourceIndices = order.map((o) => keptSourceIndices[o.idx]!);
    keptSeriesVals = keptSeriesVals.map((arr) => order.map((o) => arr[o.idx]!));
  } else {
    xValues = keptLabels.map((_, idx) => idx);
  }

  const colTypes = resolveColumnTypes(table);
  const compiledSeries: CompiledChartSeries[] = seriesConfigs.map((sc, si) => {
    const vals = keptSeriesVals[si]!;
    const rawColMeta = orientation === 'columns' ? table.db?.columns?.[String(sc.col)] : undefined;
    const rawLabel =
      orientation === 'rows'
        ? (table.rows[sc.col]?.[0] ?? sc.header ?? `系列 ${sc.col + 1}`)
        : (table.headers[sc.col] ?? sc.header ?? `列 ${sc.col + 1}`);
    const inferredUnit =
      orientation === 'rows'
        ? extractUnitFromHeaderOrValues(rawLabel, (table.rows[sc.col] ?? []).slice(1))
        : extractUnitFromHeaderOrValues(rawLabel, table.rows.map((r) => r[sc.col] ?? ''));
    const unit = sc.unit ?? rawColMeta?.unit ?? inferredUnit ?? '';
    const decimals = sc.decimals ?? rawColMeta?.decimals;
    const deltas: Array<number | null> = Array.from<number | null>({ length: vals.length }).fill(null);
    let lastValid: number | null = null;
    let sum = 0;
    let count = 0;
    let min = Infinity;
    let max = -Infinity;
    let prevValid: number | null = null;
    for (let i = 0; i < vals.length; i += 1) {
      const v = vals[i]!;
      if (v !== null && Number.isFinite(v)) {
        const d = lastValid !== null ? v - lastValid : null;
        deltas[i] = d !== null && Number.isFinite(d) ? d : null;
        prevValid = lastValid;
        lastValid = v;
        sum += v;
        count += 1;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    const rawAvg = count > 0 ? sum / count : null;
    const rawDelta = lastValid !== null && prevValid !== null ? lastValid - prevValid : null;
    const stats: ColumnStats = {
      count,
      nonEmptyCount: count,
      sum: count > 0 && Number.isFinite(sum) ? sum : null,
      avg: rawAvg !== null && Number.isFinite(rawAvg) ? rawAvg : null,
      min: count > 0 ? min : null,
      max: count > 0 ? max : null,
      latest: lastValid,
      prev: prevValid,
      delta: rawDelta !== null && Number.isFinite(rawDelta) ? rawDelta : null,
      checkedCount: 0,
    };
    const label = sc.label?.trim() || rawColMeta?.label?.trim() || rawLabel;
    // Note: keep colTypes reference meaningful for explicit number vs text formatting
    void colTypes;
    return {
      config: sc,
      col: sc.col,
      label,
      unit,
      decimals,
      color: sc.color,
      axis: sc.axis ?? 'left',
      lineStyle: sc.lineStyle ?? 'solid',
      lineWidth: sc.lineWidth,
      fillAlpha: sc.fillAlpha,
      trend: sc.trend ?? 'none',
      showPoints: sc.showPoints,
      showValueLabels: sc.showValueLabels,
      hidden: Boolean(sc.hidden),
      values: vals,
      deltas,
      trendValues: computeTrendArray(vals, sc.trend),
      stats,
    };
  });

  const hasRightAxis = compiledSeries.some((s) => !s.hidden && s.axis === 'right');
  return {
    orientation,
    xScale,
    hasTime: dateParsed.hasTime,
    emptyPolicy,
    xValues,
    xLabels: keptLabels,
    sourceIndices: keptSourceIndices,
    filteredRowIndices,
    series: compiledSeries,
    omittedEmptyCount,
    hasRightAxis,
  };
}

/* -------------------------------------------------------------------------- */
/* Rectangular TSV/CSV paste & RFC 4180 CSV export                             */
/* -------------------------------------------------------------------------- */

function parseDelimitedGrid(text: string, delimiter: '\t' | ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const src = text.replace(/\r\n?/g, '\n');

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
      continue;
    }
    if (ch === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }
    cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  while (rows.length > 0 && rows[rows.length - 1]!.every((c) => c === '')) {
    rows.pop();
  }
  return rows;
}

/**
 * Paste rectangular TSV (Excel/Numbers/Sheets) or CSV grid starting at `(startRow, startCol)`,
 * automatically expanding columns and rows as needed while preserving `colWidths` and `db` metadata.
 */
export function applyRectangularPaste(
  table: ParsedPipeTable,
  startRow: number,
  startCol: number,
  clipboardText: string,
): ParsedPipeTable | null {
  const raw = (clipboardText ?? '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return null;
  const hasTab = raw.includes('\t');
  const hasNewline = raw.includes('\n');
  if (!hasTab && !hasNewline) return null;

  const grid = parseDelimitedGrid(raw, hasTab ? '\t' : ',');
  if (grid.length === 0) return null;
  if (grid.length === 1 && grid[0]!.length <= 1) return null;

  const safeStartRow = Math.max(-1, Math.min(table.rows.length, startRow));
  const safeStartCol = Math.max(0, startCol);
  const maxPasteCols = grid.reduce((m, r) => Math.max(m, r.length), 0);
  const targetColCount = Math.max(table.headers.length, safeStartCol + maxPasteCols);

  const headers = [...table.headers];
  const alignments = [...table.alignments];
  const colWidths = table.colWidths ? [...table.colWidths] : undefined;
  while (headers.length < targetColCount) {
    headers.push(`列 ${headers.length + 1}`);
    alignments.push(null);
    if (colWidths) colWidths.push(null);
  }

  const rows = table.rows.map((r) => {
    const padded = [...r];
    while (padded.length < targetColCount) padded.push('');
    return padded;
  });

  for (let dr = 0; dr < grid.length; dr += 1) {
    const pasteRow = grid[dr]!;
    const targetRow = safeStartRow + dr;
    if (targetRow === -1) {
      for (let dc = 0; dc < pasteRow.length; dc += 1) {
        headers[safeStartCol + dc] = pasteRow[dc]!;
      }
      continue;
    }
    while (rows.length <= targetRow) {
      rows.push(Array.from({ length: targetColCount }, () => ''));
    }
    for (let dc = 0; dc < pasteRow.length; dc += 1) {
      rows[targetRow]![safeStartCol + dc] = pasteRow[dc]!;
    }
  }

  return {
    headers,
    alignments,
    rows,
    ...(colWidths ? { colWidths } : {}),
    ...(table.db ? { db: table.db } : {}),
    ...(table.rawMetaExtra ? { rawMetaExtra: table.rawMetaExtra } : {}),
  };
}

function escapeCsvCell(val: string): string {
  const clean = (val ?? '').replace(/<br\s*\/?>/gi, '\n');
  if (/[",\r\n]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

export function serializeTableToCsv(table: ParsedPipeTable): string {
  const lines = [
    table.headers.map(escapeCsvCell).join(','),
    ...table.rows.map((row) =>
      Array.from({ length: table.headers.length }, (_, ci) => escapeCsvCell(row[ci] ?? '')).join(','),
    ),
  ];
  return lines.join('\r\n');
}

/* -------------------------------------------------------------------------- */
/* Default view synthesis, quick-log smart target, search & templates          */
/* -------------------------------------------------------------------------- */

export function generateDbViewId(existing?: ReadonlyArray<DbTableViewConfig>): string {
  const used = new Set((existing ?? []).map((v) => v.id));
  for (let i = 1; i < 1000; i += 1) {
    const id = `v${i}`;
    if (!used.has(id)) return id;
  }
  return `v-${Date.now().toString(36)}`;
}

export function buildDefaultViewForType(
  table: ParsedPipeTable,
  type: DbViewType,
  existingView?: DbTableViewConfig,
): DbTableViewConfig {
  const colTypes = resolveColumnTypes(table);
  const dateCol = colTypes.findIndex((t) => t === 'date');
  const numCols = colTypes
    .map((t, i) => (t === 'number' ? i : -1))
    .filter((i) => i >= 0);
  const selectCol = colTypes.findIndex((t) => t === 'select' || t === 'checkbox');
  const defaultXCol =
    existingView?.xCol !== undefined && existingView.xCol < table.headers.length
      ? existingView.xCol
      : dateCol >= 0
        ? dateCol
        : 0;
  const fallbackNumCols =
    numCols.length > 0
      ? numCols.filter((c) => c !== defaultXCol)
      : table.headers.map((_, i) => i).filter((i) => i !== defaultXCol);

  const series: DbChartSeriesConfig[] =
    existingView?.series && existingView.series.length > 0
      ? existingView.series.map((s) => ({ ...s }))
      : fallbackNumCols.slice(0, 6).map((ci) => {
          const meta = table.db?.columns?.[String(ci)];
          const inferredUnit = extractUnitFromHeaderOrValues(
            table.headers[ci] ?? '',
            table.rows.map((r) => r[ci] ?? ''),
          );
          return {
            col: ci,
            header: table.headers[ci],
            ...(meta?.unit || inferredUnit ? { unit: meta?.unit ?? inferredUnit } : {}),
            ...(meta?.decimals !== undefined ? { decimals: meta.decimals } : {}),
          };
        });

  const base: DbTableViewConfig = {
    ...(existingView ? { ...existingView } : { id: generateDbViewId(table.db?.views) }),
    type,
    name: existingView?.name ?? DB_VIEW_LABELS[type],
    xCol: defaultXCol,
    emptyPolicy: existingView?.emptyPolicy ?? 'omit',
    legendPos: existingView?.legendPos ?? 'top',
    height: existingView?.height ?? 280,
    ...(series.length > 0 ? { series } : {}),
  };

  if (type === 'pie' || type === 'donut' || type === 'barh') {
    if (base.valueCol === undefined || base.valueCol >= table.headers.length) {
      base.valueCol = series[0]?.col ?? fallbackNumCols[0] ?? Math.min(1, table.headers.length - 1);
    }
  }
  if (type === 'kanban') {
    if (base.groupByCol === undefined || base.groupByCol >= table.headers.length) {
      base.groupByCol = selectCol >= 0 ? selectCol : Math.min(1, table.headers.length - 1);
    }
  }
  if (type === 'cards' || type === 'list') {
    if (!base.cardFields || base.cardFields.length === 0) {
      base.cardFields = table.headers.map((_, i) => i);
    }
  }
  if (type === 'scatter' && base.series && base.series.length > 0 && base.xCol === base.series[0]?.col) {
    if (fallbackNumCols.length > 0) base.xCol = fallbackNumCols[0];
  }
  return base;
}

export function getActiveDbView(table: ParsedPipeTable, localViewId?: string | null): DbTableViewConfig {
  const views = table.db?.views ?? [];
  if (localViewId) {
    const localHit = views.find((v) => v.id === localViewId);
    if (localHit) return localHit;
  }
  if (table.db?.activeViewId) {
    const persisted = views.find((v) => v.id === table.db!.activeViewId);
    if (persisted) return persisted;
  }
  if (views.length > 0) return views[0]!;
  return { id: 'default-table', type: 'table', name: '表格' };
}

function formatDateMatchingSample(sample: string, date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  if (/^\d{4}\//.test(sample)) return `${y}/${m}/${d}`;
  if (/^\d{4}-/.test(sample)) return `${y}-${m}-${d}`;
  if (/^\d{4}年/.test(sample)) return `${y}年${m}月${d}日`;
  if (/^\d{1,2}\//.test(sample)) return `${m}/${d}`;
  if (/^\d{1,2}-/.test(sample)) return `${m}-${d}`;
  return `${y}/${m}/${d}`;
}

export type SmartQuickLogTarget =
  | { kind: 'focus-empty'; rowIndex: number; colIndex: number }
  | { kind: 'append'; insertAt: number; prefillDate?: string; xCol: number; focusCol: number };

export function findSmartQuickLogTarget(
  table: ParsedPipeTable,
  view: DbTableViewConfig,
): SmartQuickLogTarget {
  const colTypes = resolveColumnTypes(table);
  const xCol = view.xCol ?? (colTypes.findIndex((t) => t === 'date') >= 0 ? colTypes.findIndex((t) => t === 'date') : 0);
  const numCols = colTypes.map((t, i) => (t === 'number' ? i : -1)).filter((i) => i >= 0 && i !== xCol);
  const focusCol = numCols[0] ?? (xCol === 0 && table.headers.length > 1 ? 1 : 0);
  const checkCols = numCols.length > 0 ? numCols : table.headers.map((_, i) => i).filter((i) => i !== xCol);

  // Prefer focusing an existing reserved blank-value row (e.g. `2026/12/30 | | |`).
  for (let r = table.rows.length - 1; r >= 0; r -= 1) {
    const row = table.rows[r]!;
    const allBlank =
      checkCols.length > 0 &&
      checkCols.every((c) => normalizeNumberCell(row[c] ?? '') === null && (row[c] ?? '').trim() === '');
    if (allBlank && (row[xCol] ?? '').trim().length > 0) {
      return { kind: 'focus-empty', rowIndex: r, colIndex: focusCol };
    }
  }
  for (let r = 0; r < table.rows.length; r += 1) {
    if (table.rows[r]!.every((c) => !c.trim())) {
      return { kind: 'focus-empty', rowIndex: r, colIndex: xCol };
    }
  }

  // Otherwise compute next date following existing ascending/descending direction.
  if (colTypes[xCol] === 'date') {
    const rawDates = table.rows.map((r) => (r[xCol] ?? '').trim());
    const parsed = normalizeDateSeriesToUnixSeconds(rawDates);
    const valid = parsed.timestamps
      .map((ts, idx) => ({ ts, idx, raw: rawDates[idx]! }))
      .filter((x): x is { ts: number; idx: number; raw: string } => x.ts !== null);
    if (valid.length >= 2) {
      const first = valid[0]!;
      const last = valid[valid.length - 1]!;
      const isDesc = first.ts > last.ts;
      const anchor = isDesc ? first : last;
      const dt = new Date(anchor.ts * 1000);
      dt.setDate(dt.getDate() + 1);
      return {
        kind: 'append',
        insertAt: isDesc ? 0 : table.rows.length,
        prefillDate: formatDateMatchingSample(anchor.raw, dt),
        xCol,
        focusCol,
      };
    }
    if (valid.length === 1) {
      const only = valid[0]!;
      const dt = new Date(only.ts * 1000);
      dt.setDate(dt.getDate() + 1);
      return {
        kind: 'append',
        insertAt: table.rows.length,
        prefillDate: formatDateMatchingSample(only.raw, dt),
        xCol,
        focusCol,
      };
    }
    return {
      kind: 'append',
      insertAt: table.rows.length,
      prefillDate: formatDateMatchingSample('2026/01/01', new Date()),
      xCol,
      focusCol,
    };
  }
  return { kind: 'append', insertAt: table.rows.length, xCol, focusCol };
}

/**
 * Extract human-authored semantic labels from embedded `<!-- {...} -->` database comments
 * so full-text search hits chart titles/series/reference labels without indexing JSON key noise.
 */
function forEachSingleLineJsonComment(src: string, cb: (jsonBody: string) => void): void {
  const lines = src.split(/\r\n|\r|\n/);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inComment = false;
  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li]!;
    const trimmed = line.replace(/^ {0,3}/, '');
    if (!inComment && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
      const ch = trimmed[0]!;
      let run = 0;
      while (run < trimmed.length && trimmed[run] === ch) run += 1;
      if (!inFence) {
        if (ch !== '`' || !trimmed.slice(run).includes('`')) {
          inFence = true;
          fenceChar = ch;
          fenceLen = run;
          continue;
        }
      } else if (ch === fenceChar && run >= fenceLen && trimmed.slice(run).trim() === '') {
        inFence = false;
        continue;
      }
    }
    if (inFence) continue;
    if (!inComment && /^(?: {4}| {0,3}\t)/.test(line)) continue;
    const scanInlineJsonComments = (text: string): void => {
      let runIndex: Map<number, number[]> | null = null;
      let maxRunSeen = 0;
      let sawMiss = false;
      const ensureRunIndex = (): Map<number, number[]> => {
        if (runIndex) return runIndex;
        runIndex = new Map<number, number[]>();
        let k = 0;
        while (k < text.length) {
          if (text.charCodeAt(k) !== 0x60) {
            k += 1;
            continue;
          }
          let r = 1;
          while (k + r < text.length && text.charCodeAt(k + r) === 0x60) r += 1;
          if (r > maxRunSeen) maxRunSeen = r;
          let list = runIndex.get(r);
          if (!list) {
            list = [];
            runIndex.set(r, list);
          }
          list.push(k);
          k += r;
        }
        return runIndex;
      };
      let pos = 0;
      while (pos < text.length) {
        const ch = text.charCodeAt(pos);
        if (ch === 0x5c && pos + 1 < text.length) {
          pos += 2;
          continue;
        }
        if (ch === 0x60) {
          let ticks = 1;
          while (pos + ticks < text.length && text.charCodeAt(pos + ticks) === 0x60) ticks += 1;
          let found = -1;
          if (sawMiss) {
            const idx = ensureRunIndex();
            const list = ticks <= maxRunSeen ? idx.get(ticks) : undefined;
            if (list) {
              const target = pos + ticks;
              let lo = 0;
              let hi = list.length;
              while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (list[mid]! < target) lo = mid + 1;
                else hi = mid;
              }
              if (lo < list.length) found = list[lo]! + ticks;
            }
          } else {
            let j = pos + ticks;
            while (j < text.length) {
              if (text.charCodeAt(j) === 0x60) {
                let run = 1;
                while (j + run < text.length && text.charCodeAt(j + run) === 0x60) run += 1;
                if (run === ticks) {
                  found = j + run;
                  break;
                }
                j += run;
                continue;
              }
              j += 1;
            }
            if (found < 0) sawMiss = true;
          }
          if (found >= 0) {
            pos = found;
            continue;
          }
          pos += ticks;
          continue;
        }
        if (ch === 0x3c && text.startsWith('<!--', pos)) {
          if (text.startsWith('<!-->', pos)) {
            pos += 5;
            continue;
          }
          if (text.startsWith('<!--->', pos)) {
            pos += 6;
            continue;
          }
          const close = text.indexOf('-->', pos + 4);
          if (close === -1) break;
          const inner = text.slice(pos + 4, close).trim();
          if (inner.startsWith('{') && inner.endsWith('}')) {
            cb(inner);
          }
          pos = close + 3;
          continue;
        }
        pos += 1;
      }
    };
    if (inComment) {
      const close = line.indexOf('-->');
      if (close === -1) continue;
      inComment = false;
      scanInlineJsonComments(line.slice(close + 3));
      continue;
    }
    const leadStripped = line.replace(/^ {0,3}/, '');
    if (leadStripped.startsWith('<!--')) {
      let tail: string;
      if (leadStripped.startsWith('<!-->')) {
        tail = leadStripped.slice(5);
      } else if (leadStripped.startsWith('<!--->')) {
        tail = leadStripped.slice(6);
      } else {
        const firstClose = leadStripped.indexOf('-->', 4);
        if (firstClose === -1) {
          inComment = true;
          continue;
        }
        const firstInner = leadStripped.slice(4, firstClose).trim();
        if (firstInner.startsWith('{') && firstInner.endsWith('}')) cb(firstInner);
        tail = leadStripped.slice(firstClose + 3);
      }
      scanInlineJsonComments(tail);
      // If tail ends inside an unclosed standalone comment, track inComment.
      let tPos = 0;
      let tInComment = false;
      let hasNonComment = false;
      while (tPos < tail.length) {
        if (tInComment) {
          const c = tail.indexOf('-->', tPos);
          if (c === -1) break;
          tInComment = false;
          tPos = c + 3;
        } else {
          const o = tail.indexOf('<!--', tPos);
          if (o === -1) {
            if (tail.slice(tPos).trim() !== '') hasNonComment = true;
            break;
          }
          if (tail.slice(tPos, o).trim() !== '') hasNonComment = true;
          if (tail.startsWith('<!-->', o)) {
            tPos = o + 5;
            continue;
          }
          if (tail.startsWith('<!--->', o)) {
            tPos = o + 6;
            continue;
          }
          const c = tail.indexOf('-->', o + 4);
          if (c === -1) {
            tInComment = true;
            break;
          }
          tPos = c + 3;
        }
      }
      if (tInComment && !hasNonComment) inComment = true;
      continue;
    }
    scanInlineJsonComments(line);
  }
}

export function extractDbSearchableText(markdown: string): string {
  const parts: string[] = [];
  forEachSingleLineJsonComment(markdown ?? '', (rawJson) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return;
    }
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.db)) return;
    const db = parseDbTableMeta(parsed.db);
    if (!db) return;
    if (db.name) parts.push(db.name);
    if (db.columns) {
      for (const col of Object.values(db.columns)) {
        if (col.label) parts.push(col.label);
      }
    }
    if (db.views) {
      for (const v of db.views) {
        if (v.name) parts.push(v.name);
        if (v.title) parts.push(v.title);
        if (v.subtitle) parts.push(v.subtitle);
        for (const s of v.series ?? []) {
          if (s.label) parts.push(s.label);
        }
        for (const rl of v.refLines ?? []) {
          if (rl.label) parts.push(rl.label);
        }
        for (const rb of v.refBands ?? []) {
          if (rb.label) parts.push(rb.label);
        }
      }
    }
  });
  return parts.join(' ');
}

function countTableSeparatorCells(
  line: string,
): { cells: number; hasOuterPipes: boolean } | null {
  let start = 0;
  let end = line.length;
  if (end > start && line.charCodeAt(end - 1) === 0x0d) end -= 1;
  let leadingSpaces = 0;
  while (start < end && line.charCodeAt(start) === 0x20) {
    leadingSpaces += 1;
    start += 1;
    if (leadingSpaces > 3) return null;
  }
  if (start < end && line.charCodeAt(start) === 0x09) return null;
  while (end > start && (line.charCodeAt(end - 1) === 0x20 || line.charCodeAt(end - 1) === 0x09)) {
    end -= 1;
  }
  if (end - start < 3) return null;
  const hasStartPipe = line.charCodeAt(start) === 0x7c;
  const hasEndPipe = line.charCodeAt(end - 1) === 0x7c;
  if (hasStartPipe) start += 1;
  if (end > start && hasEndPipe) end -= 1;
  if (end <= start) return null;
  let cells = 0;
  let pos = start;
  while (pos <= end) {
    let sep = line.indexOf('|', pos);
    if (sep < 0 || sep > end) sep = end;
    let cs = pos;
    let ce = sep;
    while (cs < ce && (line.charCodeAt(cs) === 0x20 || line.charCodeAt(cs) === 0x09)) cs += 1;
    while (ce > cs && (line.charCodeAt(ce - 1) === 0x20 || line.charCodeAt(ce - 1) === 0x09)) {
      ce -= 1;
    }
    if (cs < ce && line.charCodeAt(cs) === 0x3a) cs += 1;
    if (ce > cs && line.charCodeAt(ce - 1) === 0x3a) ce -= 1;
    if (ce <= cs) return null;
    for (let i = cs; i < ce; i += 1) {
      if (line.charCodeAt(i) !== 0x2d) return null;
    }
    cells += 1;
    if (sep === end) break;
    pos = sep + 1;
  }
  return { cells, hasOuterPipes: hasStartPipe && hasEndPipe };
}

function countPipeTableHeaderCells(
  line: string,
): { cells: number; hasOuterPipes: boolean } | null {
  let start = 0;
  let end = line.length;
  if (end > start && line.charCodeAt(end - 1) === 0x0d) end -= 1;
  let leadingSpaces = 0;
  while (start < end && line.charCodeAt(start) === 0x20) {
    leadingSpaces += 1;
    start += 1;
    if (leadingSpaces > 3) return null;
  }
  if (start < end && line.charCodeAt(start) === 0x09) return null;
  while (end > start && (line.charCodeAt(end - 1) === 0x20 || line.charCodeAt(end - 1) === 0x09)) {
    end -= 1;
  }
  if (end <= start) return null;
  const hasStartPipe = line.charCodeAt(start) === 0x7c;
  let hasEndPipe = false;
  if (end - start >= 2 && line.charCodeAt(end - 1) === 0x7c) {
    let bs = 0;
    for (let k = end - 2; k >= start && line.charCodeAt(k) === 0x5c; k -= 1) bs += 1;
    hasEndPipe = (bs & 1) === 0;
  }
  let innerStart = hasStartPipe ? start + 1 : start;
  let innerEnd = hasEndPipe ? end - 1 : end;
  if (innerEnd < innerStart) return null;
  let hasAnyUnescapedPipe = hasStartPipe || hasEndPipe;
  let sepCount = 0;
  let bs = 0;
  for (let i = innerStart; i < innerEnd; i += 1) {
    const cc = line.charCodeAt(i);
    if (cc === 0x5c) bs += 1;
    else {
      if (cc === 0x7c && (bs & 1) === 0) {
        hasAnyUnescapedPipe = true;
        sepCount += 1;
      }
      bs = 0;
    }
  }
  if (!hasAnyUnescapedPipe) return null;
  const cells = sepCount + 1;
  // Match bear-syntax `isPipeTableStart` and R71 contract: reject unpiped / escaped-trailing-pipe
  // or empty `||` 1-column headers.
  if (cells === 1 && !(hasStartPipe && hasEndPipe)) return null;
  if (cells === 1 && innerEnd === innerStart) return null;
  return { cells, hasOuterPipes: hasStartPipe && hasEndPipe };
}

function stripHtmlCommentsFromLine(
  body: string,
  startInComment: boolean,
): { kept: string; inComment: boolean } {
  if (!startInComment && !body.includes('<!--')) {
    return { kept: body, inComment: false };
  }
  let lp = 0;
  let inComment = startInComment;
  let kept = '';
  while (lp < body.length) {
    if (inComment) {
      const cl = body.indexOf('-->', lp);
      if (cl === -1) break;
      inComment = false;
      lp = cl + 3;
    } else {
      const op = body.indexOf('<!--', lp);
      if (op === -1) {
        kept += body.slice(lp);
        break;
      }
      kept += body.slice(lp, op);
      if (body.startsWith('<!-->', op)) {
        lp = op + 5;
        continue;
      }
      if (body.startsWith('<!--->', op)) {
        lp = op + 6;
        continue;
      }
      const cl = body.indexOf('-->', op + 4);
      if (cl === -1) {
        inComment = true;
        break;
      }
      lp = cl + 3;
    }
  }
  return { kept, inComment };
}

export function hasMarkdownTableSeparatorLineLinear(src: string): boolean {
  if (!src.includes('|') || !src.includes('-')) return false;
  let pos = 0;
  let openChar = 0;
  let openLen = 0;
  let inComment = false;
  let inList = false;
  let prevHeader: { cells: number; hasOuterPipes: boolean } | null = null;
  while (pos < src.length) {
    const nlRaw = src.indexOf('\n', pos);
    const crRaw = src.indexOf('\r', pos);
    let nl = -1;
    let eolLen = 0;
    if (crRaw >= 0 && (nlRaw < 0 || crRaw < nlRaw)) {
      nl = crRaw;
      eolLen = src.charCodeAt(crRaw + 1) === 0x0a ? 2 : 1;
    } else if (nlRaw >= 0) {
      nl = nlRaw;
      eolLen = 1;
    }
    const end = nl < 0 ? src.length : nl;
    const body = src.slice(pos, end);
    const cEnd = body.length;
    let i = 0;
    while (i < cEnd && body.charCodeAt(i) === 0x20 && i < 4) i += 1;
    if (openChar === 0) {
      if (!inComment && i <= 3 && i < cEnd && (body.charCodeAt(i) === 0x60 || body.charCodeAt(i) === 0x7e)) {
        const fc = body.charCodeAt(i);
        let j = i;
        while (j < cEnd && body.charCodeAt(j) === fc) j += 1;
        if (j - i >= 3 && (fc !== 0x60 || !body.slice(j, cEnd).includes('`'))) {
          openChar = fc;
          openLen = j - i;
          inList = false;
          prevHeader = null;
          if (nl < 0) break;
          pos = nl + eolLen;
          continue;
        }
      }
      if (!inComment) {
        if (body.trim() === '') {
          inList = false;
        } else if (inList && i >= 2 && (cEnd === 0 || body.charCodeAt(0) !== 0x09) && !/^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(body)) {
          prevHeader = null;
          if (nl < 0) break;
          pos = nl + eolLen;
          continue;
        } else if (i <= 3 && /^(?:[-*+][ \t]+|\d+[.)][ \t]+)/.test(body.slice(i))) {
          inList = true;
        } else {
          inList = false;
          if (/^(?: {4}| {0,3}\t)/.test(body)) {
            prevHeader = null;
            if (nl < 0) break;
            pos = nl + eolLen;
            continue;
          }
        }
      }
      // Match GFM / parseMarkdownDocument standalone comment semantics:
      // only enter/continue comment state from standalone comment-start lines.
      if (inComment) {
        inComment = stripHtmlCommentsFromLine(body, true).inComment;
        prevHeader = null;
        if (nl < 0) break;
        pos = nl + eolLen;
        continue;
      }
      if (i <= 3 && body.startsWith('<!--', i)) {
        const stripped = stripHtmlCommentsFromLine(body, false);
        if (stripped.kept.trim() === '') {
          inComment = stripped.inComment;
          prevHeader = null;
          if (nl < 0) break;
          pos = nl + eolLen;
          continue;
        }
      }
      const sep = countTableSeparatorCells(body);
      if (
        prevHeader !== null &&
        sep !== null &&
        sep.cells === prevHeader.cells &&
        (sep.cells >= 2 || (sep.hasOuterPipes && prevHeader.hasOuterPipes))
      ) {
        return true;
      }
      prevHeader = countPipeTableHeaderCells(body);
    } else if (i <= 3 && i < cEnd && body.charCodeAt(i) === openChar) {
      let j = i;
      while (j < cEnd && body.charCodeAt(j) === openChar) j += 1;
      if (j - i >= openLen && body.slice(j, cEnd).trim() === '') {
        openChar = 0;
        openLen = 0;
      }
      prevHeader = null;
    } else {
      prevHeader = null;
    }
    if (nl < 0) break;
    pos = nl + eolLen;
  }
  return false;
}

export function detectMarkdownDbFeatures(markdown: string): {
  hasTable: boolean;
  hasChart: boolean;
  hasKanban: boolean;
} {
  const src = markdown ?? '';
  const hasTable = hasMarkdownTableSeparatorLineLinear(src);
  let hasChart = false;
  let hasKanban = false;
  forEachSingleLineJsonComment(src, (rawJson) => {
    if (!rawJson.includes('"db"')) return;
    try {
      const parsed = JSON.parse(rawJson) as { db?: unknown };
      const db = parseDbTableMeta(parsed?.db);
      if (!db?.views) return;
      for (const v of db.views) {
        if (v.type !== 'table') hasChart = true;
        if (v.type === 'kanban') hasKanban = true;
      }
    } catch {
      // ignore malformed comments
    }
  });
  return { hasTable, hasChart, hasKanban };
}

export function createDbTableTemplate(preset: 'line' | 'kpi' | 'kanban' | 'blank'): string {
  if (preset === 'line') {
    const db: DbTableMeta = {
      name: '每日指标走势',
      activeViewId: 'v1',
      columns: {
        '0': { type: 'date', header: '日期' },
        '1': { type: 'number', header: '高压', unit: 'mmHg', summary: 'avg' },
        '2': { type: 'number', header: '低压', unit: 'mmHg', summary: 'avg' },
        '3': { type: 'number', header: '脉搏', unit: 'bpm', summary: 'avg' },
      },
      views: [
        {
          id: 'v1',
          type: 'line',
          name: '走势图',
          title: '每日血压与脉搏',
          xCol: 0,
          emptyPolicy: 'omit',
          splitTable: true,
          legendPos: 'top',
          height: 280,
          series: [
            { col: 1, header: '高压', label: '高压', unit: 'mmHg', axis: 'left', showPoints: true },
            { col: 2, header: '低压', label: '低压', unit: 'mmHg', axis: 'left', showPoints: true },
            { col: 3, header: '脉搏', label: '脉搏', unit: 'bpm', axis: 'right', lineStyle: 'dashed', showPoints: true },
          ],
          yLeft: { label: 'mmHg', showZero: false, showGrid: true },
          yRight: { label: 'bpm', showZero: false },
        },
        { id: 'v2', type: 'table', name: '原始数据' },
      ],
    };
    const comment = serializePipeTableMetaComment({ db });
    return [
      '| 日期 | 高压 | 低压 | 脉搏 |',
      '| --- | ---: | ---: | ---: |',
      '| 2026/12/28 | 139 | 96 | 92 |',
      '| 2026/12/29 | 110 | 79 | 82 |',
      '| 2026/12/30 |  |  |  |',
      comment!,
    ].join('\n');
  }
  if (preset === 'kpi') {
    const db: DbTableMeta = {
      name: '核心指标卡',
      activeViewId: 'v1',
      columns: {
        '0': { type: 'date', header: '周期' },
        '1': { type: 'number', header: '活跃用户', summary: 'latest' },
        '2': { type: 'number', header: '留存率', unit: '%', summary: 'avg' },
        '3': { type: 'number', header: '营收', unit: '元', summary: 'sum' },
      },
      views: [
        {
          id: 'v1',
          type: 'kpi',
          name: '指标卡',
          xCol: 0,
          emptyPolicy: 'omit',
          series: [
            { col: 1, header: '活跃用户', label: '活跃用户' },
            { col: 2, header: '留存率', label: '留存率', unit: '%' },
            { col: 3, header: '营收', label: '营收', unit: '元' },
          ],
        },
        { id: 'v2', type: 'table', name: '明细表' },
      ],
    };
    return [
      '| 周期 | 活跃用户 | 留存率 | 营收 |',
      '| --- | ---: | ---: | ---: |',
      '| 2026/12/22 | 1240 | 64 | 18600 |',
      '| 2026/12/29 | 1480 | 68 | 22400 |',
      serializePipeTableMetaComment({ db })!,
    ].join('\n');
  }
  if (preset === 'kanban') {
    const db: DbTableMeta = {
      name: '任务看板',
      activeViewId: 'v1',
      columns: {
        '0': { type: 'text', header: '任务' },
        '1': {
          type: 'select',
          header: '状态',
          options: [
            { value: '待办', color: '#8e8e93' },
            { value: '进行中', color: '#0a84ff' },
            { value: '已完成', color: '#30d158' },
          ],
        },
        '2': { type: 'text', header: '备注' },
      },
      views: [
        { id: 'v1', type: 'kanban', name: '看板', groupByCol: 1, cardFields: [0, 2] },
        { id: 'v2', type: 'table', name: '列表' },
      ],
    };
    return [
      '| 任务 | 状态 | 备注 |',
      '| --- | --- | --- |',
      '| 整理周报 | 待办 | 周五前完成 |',
      '| 上线图表视图 | 进行中 | 验证暗色与手绘主题 |',
      '| 文档归档 | 已完成 | 已同步 |',
      serializePipeTableMetaComment({ db })!,
    ].join('\n');
  }
  return '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |';
}
