/**
 * Bear 2 pure syntax helpers:
 * - Image resize width trailing comments: `![alt](url)<!-- {"width":562} -->`
 * - Interactive todo checklists: `- [ ]` / `- [x]`
 * - Pipe tables: parse / align / cell & row/column mutations
 * - Footnote definitions: `[^1]: text`
 * - Heading fold ranges (UI state only; never mutates Markdown)
 * - Lightweight zero-dependency syntax highlighting tokenizer (safe React spans, zero innerHTML)
 */

import {
  FOOTNOTE_DEF_RE,
  HTML_COMMENT_START_RE,
  MATH_FENCE_RE,
  MATH_SINGLE_LINE_RE,
  TODO_LINE_RE,
} from './grammar.ts';
import {
  healDbMetaWithTable,
  parseDbTableMeta,
  remapDbMetaOnColumnInsert,
  remapDbMetaOnColumnMove,
  remapDbMetaOnColumnRemove,
  remapDbMetaOnRowInsert,
  remapDbMetaOnRowMove,
  remapDbMetaOnRowRemove,
  serializePipeTableMetaComment,
  type DbTableMeta,
} from './db-table.ts';

/* -------------------------------------------------------------------------- */
/* Image resize metadata (`<!-- {"width":562} -->`)                            */
/* -------------------------------------------------------------------------- */

const IMAGE_LINE_WITH_META_RE =
  /^(\s*)(!\[[^\]]*\]\([^)\s]+\))(\s*<!--\s*\{[^}]*\}\s*-->)?\s*$/;
const IMAGE_ROW_ITEM_SRC = '!\\[[^\\]]*\\]\\([^)\\s]+\\)(?:[ \\t]*<!--\\s*\\{[^}]*\\}\\s*-->)?';
const IMAGE_ROW_LINE_RE = new RegExp(
  `^[ \\t]*${IMAGE_ROW_ITEM_SRC}(?:[ \\t]*${IMAGE_ROW_ITEM_SRC})+[ \\t]*$`,
);
const IMAGE_META_COMMENT_RE = /<!--\s*(\{[^}]*\})\s*-->/;

export type BearImageAlign = 'left' | 'center' | 'right';

export interface ParsedImageLine {
  indent: string;
  alt: string;
  src: string;
  /** Exact `![alt](url)` markdown slice. */
  imageMarkdown: string;
  /** Parsed width in CSS pixels (integer > 0) when trailing JSON comment carries `"width"`. */
  width?: number;
  /** Horizontal alignment inside the note column (`left` is implicit default and omitted from JSON). */
  align?: BearImageAlign;
  /** Stretch image cleanly to 100% of the note width even when natural width is smaller. */
  fullWidth?: boolean;
  /** Exact trailing comment substring if present. */
  rawComment?: string;
}

function copySafePlainRecord(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = obj[k];
  }
  return out;
}

function readImageMeta(rawComment?: string): Record<string, unknown> {
  if (!rawComment) return {};
  const jsonMatch = IMAGE_META_COMMENT_RE.exec(rawComment);
  if (!jsonMatch?.[1]) return {};
  try {
    const obj = JSON.parse(jsonMatch[1]) as unknown;
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      return copySafePlainRecord(obj as Record<string, unknown>);
    }
  } catch {
    // Ignore malformed metadata comment without breaking image rendering.
  }
  return {};
}

function writeImageMeta(parsed: ParsedImageLine, extra: Record<string, unknown>): string {
  const keys = Object.keys(extra);
  if (keys.length === 0) {
    return `${parsed.indent}${parsed.imageMarkdown}`;
  }
  return `${parsed.indent}${parsed.imageMarkdown}<!-- ${JSON.stringify(extra)} -->`;
}

export function parseBearImageLine(line: string): ParsedImageLine | null {
  const m = IMAGE_LINE_WITH_META_RE.exec(line ?? '');
  if (!m) return null;
  const indent = m[1] ?? '';
  const imageMarkdown = m[2]!;
  const innerMatch = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(imageMarkdown);
  if (!innerMatch) return null;
  const alt = innerMatch[1] ?? '';
  const src = innerMatch[2] ?? '';
  const rawComment = m[3]?.trim();
  const meta = readImageMeta(rawComment);
  let width: number | undefined;
  let align: BearImageAlign | undefined;
  let fullWidth: boolean | undefined;
  if (
    typeof meta.width === 'number' &&
    Number.isFinite(meta.width) &&
    meta.width >= 32 &&
    meta.width <= 4096
  ) {
    width = Math.round(meta.width);
  }
  if (meta.align === 'left' || meta.align === 'center' || meta.align === 'right') {
    align = meta.align;
  }
  if (meta.fullWidth === true) {
    fullWidth = true;
  }
  return {
    indent,
    alt,
    src,
    imageMarkdown,
    ...(width !== undefined ? { width } : {}),
    ...(align !== undefined ? { align } : {}),
    ...(fullWidth !== undefined ? { fullWidth } : {}),
    ...(rawComment ? { rawComment } : {}),
  };
}

export function isBearImageLine(line: string): boolean {
  return IMAGE_LINE_WITH_META_RE.test(line ?? '');
}

/** Matches a line containing 2+ Bear images (with optional trailing JSON metadata) separated only by spaces/tabs. */
export function isBearImageRowLine(line: string): boolean {
  return IMAGE_ROW_LINE_RE.test(line ?? '');
}

const ATTACHMENT_LINE_RE =
  /^(\s*)\[([^\]\r\n]+)\]\(([^)\s]+)\)(\s*<!--\s*\{[^\r\n]*\}\s*-->)?\s*$/;
const ATTACHMENT_META_COMMENT_RE = /<!--\s*(\{[^\r\n]*\})\s*-->/;
const RAW_PHOTO_EXT_RE = /\.(?:dng|heic|heif|raw|cr2|nef|arw)$/i;
const AUDIO_EXT_RE = /\.(?:mp3|m4a|wav|flac|aac|ogg)$/i;

export type PdfAnnotationBg = 'none' | 'paper' | 'amber' | 'dark';

export interface PdfTextAnnotation {
  id: string;
  page: number;
  /** Normalized top-left coordinates on the displayed (rotated) page (`0..1`). */
  x: number;
  y: number;
  text: string;
  /** Readable font size in CSS px normalized to a 700px-wide reading page (`10..64`). */
  fontSize: number;
  /** Safe hex color (`#rrggbb`). */
  color: string;
  bg?: PdfAnnotationBg;
}

export interface ParsedAttachmentLine {
  indent: string;
  name: string;
  href: string;
  preview: boolean;
  embed: boolean;
  pdfNotes?: PdfTextAnnotation[];
  rawComment?: string;
}

const PDF_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function readAttachmentMeta(rawComment?: string): Record<string, unknown> {
  if (!rawComment) return {};
  const jsonMatch = ATTACHMENT_META_COMMENT_RE.exec(rawComment);
  if (!jsonMatch?.[1]) return {};
  try {
    const obj = JSON.parse(jsonMatch[1]) as unknown;
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      return copySafePlainRecord(obj as Record<string, unknown>);
    }
  } catch {
    // Ignore malformed metadata comment without breaking attachment rendering.
  }
  return {};
}

function normalizePdfAnnotations(raw: unknown): PdfTextAnnotation[] {
  if (!Array.isArray(raw)) return [];
  const out: PdfTextAnnotation[] = [];
  for (const item of raw) {
    if (out.length >= 500 || !item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 48) : '';
    const page = typeof rec.page === 'number' && Number.isInteger(rec.page) && rec.page >= 1 ? rec.page : 0;
    const x = typeof rec.x === 'number' && Number.isFinite(rec.x) ? Math.max(0, Math.min(0.98, rec.x)) : -1;
    const y = typeof rec.y === 'number' && Number.isFinite(rec.y) ? Math.max(0, Math.min(0.98, rec.y)) : -1;
    const text = typeof rec.text === 'string' ? rec.text.slice(0, 1000) : '';
    const fontSize =
      typeof rec.fontSize === 'number' && Number.isFinite(rec.fontSize)
        ? Math.max(10, Math.min(64, Math.round(rec.fontSize)))
        : 18;
    const color = typeof rec.color === 'string' && PDF_HEX_COLOR_RE.test(rec.color) ? rec.color : '#dc2626';
    const bg: PdfAnnotationBg | undefined =
      rec.bg === 'none' || rec.bg === 'paper' || rec.bg === 'amber' || rec.bg === 'dark'
        ? rec.bg
        : undefined;
    if (!id || !page || x < 0 || y < 0) continue;
    out.push({
      id,
      page,
      x: Math.round(x * 10000) / 10000,
      y: Math.round(y * 10000) / 10000,
      text,
      fontSize,
      color,
      ...(bg ? { bg } : {}),
    });
  }
  return out;
}

export function isRawPhotoUrl(url: string): boolean {
  const clean = (url || '').split(/[?#]/)[0] ?? '';
  return RAW_PHOTO_EXT_RE.test(clean);
}

export function isAudioMediaUrl(url: string): boolean {
  const clean = (url || '').split(/[?#]/)[0] ?? '';
  return AUDIO_EXT_RE.test(clean);
}

/**
 * Parse Bear 2 embedded attachment link lines such as:
 * `[report.pdf](/api/uploads/files/abc.pdf)<!-- {"embed":"true", "preview":"true"} -->`
 * `[clip.mp4](/api/uploads/files/abc.mp4)<!-- {"embed":"true"} -->`
 */
export function parseBearAttachmentLine(line: string): ParsedAttachmentLine | null {
  const m = ATTACHMENT_LINE_RE.exec(line ?? '');
  if (!m) return null;
  const rawComment = m[4]?.trim();
  if (!rawComment) return null;
  const meta = readAttachmentMeta(rawComment);
  const embed = meta.embed === true || meta.embed === 'true';
  if (!embed) return null;
  const preview = meta.preview === true || meta.preview === 'true';
  const pdfNotes = normalizePdfAnnotations(meta.pdfNotes);
  return {
    indent: m[1] ?? '',
    name: m[2] ?? '',
    href: m[3] ?? '',
    preview,
    embed: true,
    ...(pdfNotes.length > 0 ? { pdfNotes } : {}),
    rawComment,
  };
}

export function buildBearAttachmentLine(
  name: string,
  href: string,
  opts?: { preview?: boolean; pdfNotes?: ReadonlyArray<PdfTextAnnotation> },
): string {
  const safeName = (name || '附件').replace(/[[\]\r\n]/g, '').slice(0, 120) || '附件';
  const meta: Record<string, unknown> = { embed: 'true' };
  if (opts?.preview) meta.preview = 'true';
  const normalizedNotes = normalizePdfAnnotations(opts?.pdfNotes);
  if (normalizedNotes.length > 0) meta.pdfNotes = normalizedNotes;
  const encoded = JSON.stringify(meta).replace(/-->/g, '--\\u003e');
  return `[${safeName}](${href})<!-- ${encoded} -->`;
}

/** Update `pdfNotes` inside an existing Bear attachment line while preserving all sibling metadata keys. */
export function setBearAttachmentPdfNotes(
  rawLine: string,
  pdfNotes: ReadonlyArray<PdfTextAnnotation>,
): string {
  const m = ATTACHMENT_LINE_RE.exec(rawLine ?? '');
  if (!m) return rawLine;
  const indent = m[1] ?? '';
  const name = m[2] ?? '';
  const href = m[3] ?? '';
  const meta = readAttachmentMeta(m[4]?.trim());
  meta.embed = 'true';
  const normalized = normalizePdfAnnotations(pdfNotes);
  if (normalized.length > 0) meta.pdfNotes = normalized;
  else delete meta.pdfNotes;
  const encoded = JSON.stringify(meta).replace(/-->/g, '--\\u003e');
  return `${indent}[${name}](${href})<!-- ${encoded} -->`;
}

/** Update or clear the Bear 2 trailing width comment `<!-- {"width":N} -->` while preserving sibling keys. */
export function setBearImageWidth(rawLine: string, width: number | null): string {
  const parsed = parseBearImageLine(rawLine);
  if (!parsed) return rawLine;
  const extra = readImageMeta(parsed.rawComment);
  if (width === null || !Number.isFinite(width) || width <= 0) {
    delete extra.width;
  } else {
    extra.width = Math.max(48, Math.min(4096, Math.round(width)));
    delete extra.fullWidth;
  }
  return writeImageMeta(parsed, extra);
}

/** Set horizontal alignment (`center` is default and omitted from JSON to keep clean Bear Markdown). */
export function setBearImageAlign(rawLine: string, align: BearImageAlign | null): string {
  const parsed = parseBearImageLine(rawLine);
  if (!parsed) return rawLine;
  const extra = readImageMeta(parsed.rawComment);
  if (!align || align === 'center') {
    delete extra.align;
  } else {
    extra.align = align;
  }
  if (align !== null) {
    delete extra.fullWidth;
  }
  return writeImageMeta(parsed, extra);
}

/** Toggle full-width mode (`fullWidth: true`) clearing explicit pixel width and alignment. */
export function setBearImageFullWidth(rawLine: string, fullWidth: boolean): string {
  const parsed = parseBearImageLine(rawLine);
  if (!parsed) return rawLine;
  const extra = readImageMeta(parsed.rawComment);
  if (fullWidth) {
    extra.fullWidth = true;
    delete extra.width;
    delete extra.align;
  } else {
    delete extra.fullWidth;
  }
  return writeImageMeta(parsed, extra);
}

/* -------------------------------------------------------------------------- */
/* Bear 2 Todo Checklists (`- [ ]`, `- [x]`)                                   */
/* -------------------------------------------------------------------------- */

export interface ParsedTodoLine {
  checked: boolean;
  prefix: string;
  body: string;
}

export function parseTodoLine(line: string): ParsedTodoLine | null {
  const m = TODO_LINE_RE.exec(line ?? '');
  if (!m) return null;
  return {
    checked: m[2]!.toLowerCase() === 'x',
    prefix: m[1]!,
    body: m[4] ?? '',
  };
}

/** Toggle the checkbox state on a specific line index inside a list block raw string. */
export function toggleTodoLineInBlock(raw: string, lineIndex: number): string {
  const parts = (raw ?? '').split(/(\r\n|\n|\r)/);
  const linePos = lineIndex * 2;
  if (lineIndex < 0 || linePos >= parts.length) return raw;
  const line = parts[linePos]!;
  const m = TODO_LINE_RE.exec(line);
  if (!m) return raw;
  const nextMark = m[2]!.toLowerCase() === 'x' ? ' ' : 'x';
  parts[linePos] = `${m[1]}${nextMark}${m[3]}${m[4]}`;
  return parts.join('');
}

/* -------------------------------------------------------------------------- */
/* Bear 2 Pipe Tables                                                          */
/* -------------------------------------------------------------------------- */

export type TableAlign = 'left' | 'center' | 'right' | null;

export interface ParsedPipeTable {
  headers: string[];
  alignments: TableAlign[];
  rows: string[][];
  /** Optional explicit column widths in CSS pixels (`48..1600`), or `null` for auto-sized columns. */
  colWidths?: Array<number | null>;
  /** Optional inline database metadata (column types, views, chart configs). */
  db?: DbTableMeta;
  /** Preserved unknown top-level metadata keys for forward compatibility. */
  rawMetaExtra?: Record<string, unknown>;
}

function extractTableMetaCommentJson(line: string): string | null {
  const clean = (line ?? '').replace(/\r$/, '').trim();
  if (!clean.startsWith('<!--') || !clean.endsWith('-->')) return null;
  if (clean.indexOf('-->', 4) !== clean.length - 3) return null;
  const inner = clean.slice(4, -3).trim();
  return inner.startsWith('{') ? inner : null;
}

export function isPipeTableMetaCommentLine(line: string): boolean {
  const jsonText = extractTableMetaCommentJson(line);
  if (!jsonText) return false;
  if (jsonText.endsWith('}')) {
    try {
      const parsed = JSON.parse(jsonText) as unknown;
      return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
    } catch {
      return jsonText.includes('"colWidths"') || jsonText.includes('"db"');
    }
  }
  return jsonText.includes('"colWidths"') || jsonText.includes('"db"');
}

function parseTableMetaComment(
  line: string,
  colCount: number,
): {
  colWidths?: Array<number | null>;
  db?: DbTableMeta;
  rawMetaExtra?: Record<string, unknown>;
} {
  const jsonText = extractTableMetaCommentJson(line);
  if (!jsonText) return {};
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const rec = parsed as Record<string, unknown>;
    const colWidths = Array.isArray(rec.colWidths)
      ? normalizeColWidths(
          rec.colWidths as ReadonlyArray<number | null | undefined>,
          colCount,
        )
      : undefined;
    const db = rec.db !== undefined ? parseDbTableMeta(rec.db) : undefined;
    const rawMetaExtra: Record<string, unknown> = {};
    for (const k of Object.keys(rec).sort()) {
      if (
        k !== 'colWidths' &&
        k !== 'db' &&
        k !== '__proto__' &&
        k !== 'constructor' &&
        k !== 'prototype' &&
        rec[k] !== undefined
      ) {
        rawMetaExtra[k] = rec[k];
      }
    }
    return {
      ...(colWidths ? { colWidths } : {}),
      ...(db ? { db } : {}),
      ...(Object.keys(rawMetaExtra).length > 0 ? { rawMetaExtra } : {}),
    };
  } catch {
    // Safe degradation: salvage valid `"colWidths":[...]` even when `"db"` JSON is corrupted.
    const cwMatch = /"colWidths"\s*:\s*(\[[^\]]*\])/.exec(jsonText);
    if (cwMatch?.[1]) {
      try {
        const arr = JSON.parse(cwMatch[1]) as unknown;
        if (Array.isArray(arr)) {
          const colWidths = normalizeColWidths(
            arr as ReadonlyArray<number | null | undefined>,
            colCount,
          );
          if (colWidths) return { colWidths };
        }
      } catch {
        // fall through to plain table degradation
      }
    }
    return {};
  }
}

function splitPipeRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) {
    let bs = 0;
    let k = trimmed.length - 2;
    while (k >= 0 && trimmed[k] === '\\') {
      bs += 1;
      k -= 1;
    }
    if ((bs & 1) === 0) trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let buf = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (ch === '\\' && i + 1 < trimmed.length) {
      if (trimmed[i + 1] === '|') {
        buf += '|';
        i += 1;
        continue;
      }
      if (trimmed[i + 1] === '\\') {
        buf += '\\\\';
        i += 1;
        continue;
      }
    }
    if (ch === '|') {
      cells.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

const TABLE_SEP_CELL_RE = /^:?-{1,}:?$/;

function hasValidTableIndent(line: string): boolean {
  let spaces = 0;
  for (let i = 0; i < line.length; i += 1) {
    const cc = line.charCodeAt(i);
    if (cc === 0x20) {
      spaces += 1;
      if (spaces > 3) return false;
      continue;
    }
    if (cc === 0x09) return false;
    return true;
  }
  return true;
}

function isPipeTableDelimiterLine(line: string): boolean {
  if (!hasValidTableIndent(line ?? '')) return false;
  const trimmed = (line ?? '').trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitPipeRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((c) => c.length > 0 && TABLE_SEP_CELL_RE.test(c));
}

export function isPipeTableStart(lines: ReadonlyArray<string>, index: number): boolean {
  const header = lines[index];
  const sep = lines[index + 1];
  if (!header || !sep) return false;
  if (!hasValidTableIndent(header) || !hasValidTableIndent(sep)) return false;
  if (!hasUnescapedPipe(header)) return false;
  if (!isPipeTableDelimiterLine(sep)) return false;
  const hCells = splitPipeRow(header);
  const sCells = splitPipeRow(sep);
  if (hCells.length !== sCells.length) return false;
  if (hCells.length === 1) {
    const ht = header.trim();
    const st = sep.trim();
    const hasOuterPipe = (s: string) => {
      if (!s.startsWith('|') || !s.endsWith('|') || s.length < 2) return false;
      let bs = 0;
      for (let k = s.length - 2; k >= 0 && s[k] === '\\'; k -= 1) bs += 1;
      return (bs & 1) === 0;
    };
    if (!hasOuterPipe(st) || !hasOuterPipe(ht)) return false;
    if (ht.length <= 2) return false;
  }
  return true;
}

function hasUnescapedPipe(line: string): boolean {
  let bs = 0;
  for (let i = 0; i < line.length; i += 1) {
    const c = line.charCodeAt(i);
    if (c === 0x5c) bs += 1;
    else {
      if (c === 0x7c && (bs & 1) === 0) return true;
      bs = 0;
    }
  }
  return false;
}

export function parsePipeTable(raw: string): ParsedPipeTable | null {
  const lines = (raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;
  let trailingMetaLine: string | null = null;
  if (lines.length >= 3 && isPipeTableMetaCommentLine(lines[lines.length - 1]!)) {
    trailingMetaLine = lines.pop()!;
  }
  if (lines.length < 2 || !isPipeTableStart(lines, 0)) return null;
  const headers = splitPipeRow(lines[0]!);
  const sepCells = splitPipeRow(lines[1]!);
  const alignments: TableAlign[] = sepCells.map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return null;
  });
  const colCount = headers.length;
  const rows = lines.slice(2).map((line) => {
    const cells = splitPipeRow(line);
    while (cells.length < colCount) cells.push('');
    return cells.slice(0, colCount);
  });
  const parsedMeta = trailingMetaLine
    ? parseTableMetaComment(trailingMetaLine, colCount)
    : {};
  const healedDb = parsedMeta.db
    ? healDbMetaWithTable(parsedMeta.db, headers, rows)
    : undefined;
  return {
    headers,
    alignments,
    rows,
    ...(parsedMeta.colWidths ? { colWidths: parsedMeta.colWidths } : {}),
    ...(healedDb ? { db: healedDb } : {}),
    ...(parsedMeta.rawMetaExtra ? { rawMetaExtra: parsedMeta.rawMetaExtra } : {}),
  };
}

function escapeCell(value: string): string {
  // Preserve inline `<br>` soft breaks while normalizing raw newlines and backslash-parity pipes in O(N) time.
  const norm = value.replace(/\r?\n/g, '<br>');
  if (!norm.includes('|')) return norm.trim();
  let out = '';
  let bs = 0;
  for (let i = 0; i < norm.length; i += 1) {
    const ch = norm[i]!;
    if (ch === '\\') {
      bs += 1;
      out += ch;
      continue;
    }
    if (ch === '|') {
      if ((bs & 1) === 0) out += '\\';
      out += '|';
      bs = 0;
      continue;
    }
    bs = 0;
    out += ch;
  }
  return out.trim();
}

function normalizeColWidths(
  colWidths: ReadonlyArray<number | null | undefined> | undefined,
  colCount: number,
): Array<number | null> | undefined {
  if (!colWidths || colWidths.length === 0) return undefined;
  const out = Array.from({ length: colCount }, (_, idx) => {
    const w = colWidths[idx];
    if (typeof w === 'number' && Number.isFinite(w) && w >= 48) {
      return Math.round(Math.min(1600, w));
    }
    return null;
  });
  return out.some((w) => w !== null) ? out : undefined;
}

export function serializePipeTable(table: ParsedPipeTable): string {
  const colCount = Math.max(1, table.headers.length);
  const normRow = (cells: ReadonlyArray<string>) => {
    const padded = [...cells];
    while (padded.length < colCount) padded.push('');
    return `| ${padded.slice(0, colCount).map(escapeCell).join(' | ')} |`;
  };
  const sepRow = `| ${Array.from({ length: colCount }, (_, idx) => {
    const align = table.alignments[idx] ?? null;
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    if (align === 'left') return ':---';
    return '---';
  }).join(' | ')} |`;
  const lines = [normRow(table.headers), sepRow, ...table.rows.map(normRow)];
  const widths = normalizeColWidths(table.colWidths, colCount);
  const metaComment = serializePipeTableMetaComment({
    colWidths: widths,
    db: table.db,
    extra: table.rawMetaExtra,
  });
  if (metaComment) {
    lines.push(metaComment);
  }
  return lines.join('\n');
}

export function updateTableCell(
  table: ParsedPipeTable,
  rowIndex: number,
  colIndex: number,
  value: string,
): ParsedPipeTable {
  if (colIndex < 0 || colIndex >= table.headers.length) return table;
  if (rowIndex === -1) {
    const headers = table.headers.map((h, i) => (i === colIndex ? value : h));
    let nextDb = table.db;
    if (nextDb) {
      const nextCols = nextDb.columns
        ? {
            ...nextDb.columns,
            ...(nextDb.columns[String(colIndex)]
              ? { [String(colIndex)]: { ...nextDb.columns[String(colIndex)]!, header: value } }
              : {}),
          }
        : undefined;
      const nextViews = nextDb.views?.map((v) =>
        v.orientation === 'rows' || !v.series
          ? v
          : {
              ...v,
              series: v.series.map((s) => (s.col === colIndex ? { ...s, header: value } : s)),
            },
      );
      nextDb = {
        ...nextDb,
        ...(nextCols ? { columns: nextCols } : {}),
        ...(nextViews ? { views: nextViews } : {}),
      };
    }
    return {
      ...table,
      headers,
      ...(nextDb ? { db: nextDb } : {}),
    };
  }
  if (rowIndex < 0 || rowIndex >= table.rows.length) return table;
  const rows = table.rows.map((row, r) =>
    r === rowIndex ? row.map((c, ci) => (ci === colIndex ? value : c)) : row,
  );
  let nextDb = table.db;
  if (colIndex === 0 && nextDb?.views?.some((v) => v.orientation === 'rows')) {
    nextDb = {
      ...nextDb,
      views: nextDb.views.map((v) =>
        v.orientation !== 'rows' || !v.series
          ? v
          : {
              ...v,
              series: v.series.map((s) => (s.col === rowIndex ? { ...s, header: value } : s)),
            },
      ),
    };
  }
  return {
    ...table,
    rows,
    ...(nextDb ? { db: nextDb } : {}),
  };
}

export function insertTableRowAt(
  table: ParsedPipeTable,
  insertAt: number,
  rowValues?: ReadonlyArray<string>,
): ParsedPipeTable {
  const at = Math.max(0, Math.min(table.rows.length, insertAt));
  const newRow = Array.from({ length: table.headers.length }, (_, ci) => rowValues?.[ci] ?? '');
  const nextRows = [...table.rows.slice(0, at), newRow, ...table.rows.slice(at)];
  const nextDb = remapDbMetaOnRowInsert(table.db, at, nextRows);
  return {
    ...table,
    rows: nextRows,
    ...(nextDb ? { db: nextDb } : {}),
  };
}

export function addTableRow(table: ParsedPipeTable): ParsedPipeTable {
  return insertTableRowAt(table, table.rows.length);
}

export function removeTableRow(table: ParsedPipeTable, rowIndex: number): ParsedPipeTable {
  if (rowIndex < 0 || rowIndex >= table.rows.length) return table;
  const nextRows = table.rows.filter((_, idx) => idx !== rowIndex);
  const nextDb = remapDbMetaOnRowRemove(table.db, rowIndex, nextRows);
  return {
    ...table,
    rows: nextRows,
    ...(nextDb ? { db: nextDb } : {}),
  };
}

export function insertTableColumnAt(
  table: ParsedPipeTable,
  insertAt: number,
  title = '列',
): ParsedPipeTable {
  const at = Math.max(0, Math.min(table.headers.length, insertAt));
  const nextHeaders = [...table.headers.slice(0, at), title, ...table.headers.slice(at)];
  const nextAligns = [...table.alignments.slice(0, at), null, ...table.alignments.slice(at)];
  const nextRows = table.rows.map((r) => [...r.slice(0, at), '', ...r.slice(at)]);
  const nextWidths = normalizeColWidths(
    table.colWidths
      ? [...table.colWidths.slice(0, at), null, ...table.colWidths.slice(at)]
      : undefined,
    nextHeaders.length,
  );
  const nextDb = remapDbMetaOnColumnInsert(table.db, at, nextHeaders);
  return {
    headers: nextHeaders,
    alignments: nextAligns,
    rows: nextRows,
    ...(nextWidths ? { colWidths: nextWidths } : {}),
    ...(nextDb ? { db: nextDb } : {}),
    ...(table.rawMetaExtra ? { rawMetaExtra: table.rawMetaExtra } : {}),
  };
}

export function addTableColumn(table: ParsedPipeTable, title = '列'): ParsedPipeTable {
  return insertTableColumnAt(table, table.headers.length, title);
}

export function removeTableColumn(table: ParsedPipeTable, colIndex: number): ParsedPipeTable {
  if (table.headers.length <= 1 || colIndex < 0 || colIndex >= table.headers.length) {
    return table;
  }
  const nextHeaders = table.headers.filter((_, i) => i !== colIndex);
  const nextAligns = table.alignments.filter((_, i) => i !== colIndex);
  const nextRows = table.rows.map((r) => r.filter((_, i) => i !== colIndex));
  const nextWidths = normalizeColWidths(
    table.colWidths ? table.colWidths.filter((_, i) => i !== colIndex) : undefined,
    nextHeaders.length,
  );
  const nextDb = remapDbMetaOnColumnRemove(table.db, colIndex, nextHeaders);
  return {
    headers: nextHeaders,
    alignments: nextAligns,
    rows: nextRows,
    ...(nextWidths ? { colWidths: nextWidths } : {}),
    ...(nextDb ? { db: nextDb } : {}),
    ...(table.rawMetaExtra ? { rawMetaExtra: table.rawMetaExtra } : {}),
  };
}

export function setTableColumnWidths(
  table: ParsedPipeTable,
  colWidths: ReadonlyArray<number | null> | null,
): ParsedPipeTable {
  const nextWidths = colWidths ? normalizeColWidths(colWidths, table.headers.length) : undefined;
  const copy: ParsedPipeTable = {
    headers: [...table.headers],
    alignments: [...table.alignments],
    rows: table.rows.map((r) => [...r]),
    ...(table.db ? { db: table.db } : {}),
    ...(table.rawMetaExtra ? { rawMetaExtra: table.rawMetaExtra } : {}),
  };
  if (nextWidths) copy.colWidths = nextWidths;
  return copy;
}

export function setTableDbMeta(
  table: ParsedPipeTable,
  db: DbTableMeta | undefined,
): ParsedPipeTable {
  const copy: ParsedPipeTable = {
    headers: [...table.headers],
    alignments: [...table.alignments],
    rows: table.rows.map((r) => [...r]),
    ...(table.colWidths ? { colWidths: [...table.colWidths] } : {}),
    ...(table.rawMetaExtra ? { rawMetaExtra: table.rawMetaExtra } : {}),
  };
  if (db) copy.db = db;
  return copy;
}

function reorderItem<T>(arr: ReadonlyArray<T>, fromIndex: number, toIndex: number): T[] {
  const copy = [...arr];
  const [picked] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, picked!);
  return copy;
}

export function moveTableColumn(
  table: ParsedPipeTable,
  fromColIndex: number,
  toColIndex: number,
): ParsedPipeTable {
  const colCount = table.headers.length;
  if (
    colCount <= 1 ||
    fromColIndex < 0 ||
    fromColIndex >= colCount ||
    toColIndex < 0 ||
    toColIndex >= colCount ||
    fromColIndex === toColIndex
  ) {
    return table;
  }
  const baseAligns = Array.from({ length: colCount }, (_, i) => table.alignments[i] ?? null);
  const nextHeaders = reorderItem(table.headers, fromColIndex, toColIndex);
  const nextAligns = reorderItem(baseAligns, fromColIndex, toColIndex);
  const nextRows = table.rows.map((row) => {
    const padded = Array.from({ length: colCount }, (_, i) => row[i] ?? '');
    return reorderItem(padded, fromColIndex, toColIndex);
  });
  const nextWidths = table.colWidths
    ? normalizeColWidths(
        reorderItem(
          Array.from({ length: colCount }, (_, i) => table.colWidths?.[i] ?? null),
          fromColIndex,
          toColIndex,
        ),
        colCount,
      )
    : undefined;
  const nextDb = remapDbMetaOnColumnMove(table.db, fromColIndex, toColIndex, nextHeaders);
  return {
    headers: nextHeaders,
    alignments: nextAligns,
    rows: nextRows,
    ...(nextWidths ? { colWidths: nextWidths } : {}),
    ...(nextDb ? { db: nextDb } : {}),
    ...(table.rawMetaExtra ? { rawMetaExtra: table.rawMetaExtra } : {}),
  };
}

export function moveTableRow(
  table: ParsedPipeTable,
  fromRowIndex: number,
  toRowIndex: number,
): ParsedPipeTable {
  const rowCount = table.rows.length;
  if (
    rowCount <= 1 ||
    fromRowIndex < 0 ||
    fromRowIndex >= rowCount ||
    toRowIndex < 0 ||
    toRowIndex >= rowCount ||
    fromRowIndex === toRowIndex
  ) {
    return table;
  }
  const nextRows = reorderItem(table.rows, fromRowIndex, toRowIndex);
  const nextDb = remapDbMetaOnRowMove(table.db, fromRowIndex, toRowIndex, nextRows);
  return {
    ...table,
    rows: nextRows,
    ...(nextDb ? { db: nextDb } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* Bear 2 Footnote Definitions (`[^1]: text`)                                  */
/* -------------------------------------------------------------------------- */

export interface ParsedFootnoteDef {
  id: string;
  body: string;
}

export function parseFootnoteDefLine(line: string): ParsedFootnoteDef | null {
  const m = FOOTNOTE_DEF_RE.exec(line ?? '');
  if (!m) return null;
  return { id: m[1]!, body: m[2] ?? '' };
}

export function isFootnoteDefStart(line: string): boolean {
  return FOOTNOTE_DEF_RE.test(line ?? '');
}

/* -------------------------------------------------------------------------- */
/* Bear 2 HTML comment line check (`<!-- ... -->`)                             */
/* -------------------------------------------------------------------------- */

export function isHtmlCommentBlockStart(line: string): boolean {
  return HTML_COMMENT_START_RE.test(line ?? '');
}

/* -------------------------------------------------------------------------- */
/* Heading fold ranges (UI-only state, never modifies Markdown)                */
/* -------------------------------------------------------------------------- */

export interface HeadingFoldRange {
  headingIndex: number;
  endIndex: number;
  level: number;
}

export function computeHeadingFoldRanges(
  blocks: ReadonlyArray<{ kind: string; level?: number }>,
): HeadingFoldRange[] {
  const ranges: HeadingFoldRange[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i]!;
    if (b.kind !== 'heading' || !b.level) continue;
    let end = blocks.length - 1;
    for (let j = i + 1; j < blocks.length; j += 1) {
      const next = blocks[j]!;
      if (next.kind === 'heading' && next.level && next.level <= b.level) {
        end = j - 1;
        break;
      }
    }
    if (end > i) {
      ranges.push({ headingIndex: i, endIndex: end, level: b.level });
    }
  }
  return ranges;
}

/* -------------------------------------------------------------------------- */
/* Lightweight Syntax Highlighter (zero deps, zero raw HTML)                   */
/* -------------------------------------------------------------------------- */

export type CodeTokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'type';

export interface CodeToken {
  kind: CodeTokenKind;
  text: string;
}

const JS_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch',
  'case', 'break', 'continue', 'import', 'export', 'from', 'default', 'async', 'await',
  'try', 'catch', 'finally', 'throw', 'new', 'class', 'extends', 'interface', 'type',
  'readonly', 'true', 'false', 'null', 'undefined', 'typeof', 'instanceof', 'in', 'of',
  'void', 'as', 'enum', 'implements', 'private', 'public', 'protected',
]);

const RUST_KEYWORDS = new Set([
  'fn', 'let', 'mut', 'pub', 'struct', 'enum', 'impl', 'trait', 'match', 'if', 'else',
  'for', 'while', 'loop', 'return', 'use', 'mod', 'where', 'const', 'static', 'unsafe',
  'true', 'false', 'Some', 'None', 'Ok', 'Err', 'self', 'Self', 'crate', 'super', 'as',
  'ref', 'move', 'async', 'await', 'type',
]);

const PY_KEYWORDS = new Set([
  'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'import', 'from',
  'as', 'try', 'except', 'finally', 'raise', 'with', 'pass', 'break', 'continue',
  'lambda', 'True', 'False', 'None', 'and', 'or', 'not', 'in', 'is', 'async', 'await',
]);

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
  'CREATE', 'TABLE', 'INDEX', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON', 'AND', 'OR',
  'NOT', 'NULL', 'ORDER', 'BY', 'GROUP', 'LIMIT', 'AS', 'DISTINCT', 'PRIMARY', 'KEY',
]);

const SH_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'do', 'done', 'while', 'case', 'esac',
  'export', 'local', 'readonly', 'return', 'exit', 'echo', 'cd', 'set', 'function',
]);

const MERMAID_LINE_KEYWORDS = new Set([
  'flowchart', 'graph', 'sequenceDiagram', 'classDiagram', 'stateDiagram',
  'stateDiagram-v2', 'erDiagram', 'journey', 'gantt', 'pie', 'gitGraph',
  'mindmap', 'timeline', 'quadrantChart', 'requirementDiagram', 'xychart-beta',
  'block-beta', 'subgraph', 'end', 'direction', 'participant', 'actor', 'as',
  'Note', 'note', 'over', 'left', 'right', 'of', 'activate', 'deactivate',
  'loop', 'alt', 'else', 'opt', 'par', 'and', 'critical', 'option', 'break',
  'rect', 'autonumber', 'classDef', 'class', 'style', 'linkStyle', 'click',
  'title', 'section', 'accTitle', 'accDescr', 'state', 'TB', 'TD', 'BT', 'RL', 'LR',
]);

const JSON_KEYWORDS = new Set(['true', 'false', 'null']);

function isAsciiDigitCode(c: number): boolean {
  return c >= 48 && c <= 57;
}

function isAsciiAlphaCode(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function isAsciiIdentStartCode(c: number): boolean {
  return isAsciiAlphaCode(c) || c === 95;
}

function isAsciiIdentContCode(c: number, allowDash = false): boolean {
  return isAsciiIdentStartCode(c) || isAsciiDigitCode(c) || (allowDash && c === 45);
}

function isAsciiNumContCode(c: number): boolean {
  return (
    isAsciiDigitCode(c) ||
    (c >= 65 && c <= 70) ||
    (c >= 97 && c <= 102) ||
    c === 46 ||
    c === 95 ||
    c === 88 ||
    c === 120
  );
}

function isPascalTypeWord(line: string, start: number, end: number): boolean {
  if (end - start < 2) return false;
  const first = line.charCodeAt(start);
  if (first < 65 || first > 90) return false;
  let hasLower = false;
  for (let k = start + 1; k < end; k += 1) {
    const c = line.charCodeAt(k);
    if (!isAsciiIdentContCode(c, false)) return false;
    if (c >= 97 && c <= 122) hasLower = true;
  }
  return hasLower;
}

export function tokenizeCodeLine(line: string, lang = ''): CodeToken[] {
  const norm = lang.trim().toLowerCase();
  const isPy = norm === 'py' || norm === 'python';
  const isSh = norm === 'sh' || norm === 'bash' || norm === 'zsh' || norm === 'shell';
  const isRust = norm === 'rs' || norm === 'rust';
  const isSql = norm === 'sql';
  const isJson = norm === 'json' || norm === 'jsonc';
  const isMermaid = norm === 'mermaid' || norm === 'mmd';
  const keywords = isMermaid
    ? MERMAID_LINE_KEYWORDS
    : isRust
      ? RUST_KEYWORDS
      : isPy
        ? PY_KEYWORDS
        : isSql
          ? SQL_KEYWORDS
          : isSh
            ? SH_KEYWORDS
            : isJson
              ? JSON_KEYWORDS
              : JS_KEYWORDS;

  const tokens: CodeToken[] = [];
  let i = 0;
  const len = line.length;
  const push = (kind: CodeTokenKind, text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) prev.text += text;
    else tokens.push({ kind, text });
  };

  while (i < len) {
    const cc = line.charCodeAt(i);
    const nextCc = i + 1 < len ? line.charCodeAt(i + 1) : 0;

    // Comments & Mermaid directives
    if (isMermaid && cc === 37 && nextCc === 37) {
      if (i + 2 < len && line.charCodeAt(i + 2) === 123) {
        const endDir = line.indexOf('}%%', i + 3);
        if (endDir >= 0) {
          push('keyword', line.slice(i, endDir + 3));
          i = endDir + 3;
          continue;
        }
        push('keyword', line.slice(i));
        break;
      }
      push('comment', line.slice(i));
      break;
    }
    if (
      (!isMermaid && cc === 47 && nextCc === 47) ||
      ((isPy || isSh) && cc === 35) ||
      (isSql && cc === 45 && nextCc === 45)
    ) {
      push('comment', line.slice(i));
      break;
    }

    // Strings (skip bare single quotes in Mermaid so labels like `It's ok` never break)
    if (cc === 34 || (!isMermaid && (cc === 39 || cc === 96))) {
      const quoteCc = cc;
      let j = i + 1;
      while (j < len) {
        const jc = line.charCodeAt(j);
        if (jc === 92) {
          j += 2;
          continue;
        }
        if (jc === quoteCc) {
          j += 1;
          break;
        }
        j += 1;
      }
      push('string', line.slice(i, j));
      i = j;
      continue;
    }

    // Numbers
    if (isAsciiDigitCode(cc) && (i === 0 || !isAsciiIdentContCode(line.charCodeAt(i - 1), false))) {
      let j = i + 1;
      while (j < len && isAsciiNumContCode(line.charCodeAt(j))) j += 1;
      push('number', line.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers, keywords & PascalCase types
    if (isAsciiIdentStartCode(cc)) {
      let j = i + 1;
      while (j < len && isAsciiIdentContCode(line.charCodeAt(j), isMermaid)) {
        if (
          isMermaid &&
          line.charCodeAt(j) === 45 &&
          j + 1 < len &&
          (line.charCodeAt(j + 1) === 45 || line.charCodeAt(j + 1) === 62 || line.charCodeAt(j + 1) === 46)
        ) {
          break;
        }
        j += 1;
      }
      const word = line.slice(i, j);
      if (keywords.has(word) || (isSql && keywords.has(word.toUpperCase()))) {
        push('keyword', word);
      } else if (!isSh && isPascalTypeWord(line, i, j)) {
        push('type', word);
      } else {
        push('plain', word);
      }
      i = j;
      continue;
    }

    push('plain', line[i]!);
    i += 1;
  }

  return tokens;
}

/* -------------------------------------------------------------------------- */
/* LaTeX Display Math Blocks (`$$...$$`)                                      */
/* -------------------------------------------------------------------------- */

export function isMathBlockFence(line: string): boolean {
  return MATH_FENCE_RE.test(line ?? '');
}

export function isSingleLineMathBlock(line: string): boolean {
  return MATH_SINGLE_LINE_RE.test(line ?? '');
}

/** Extract inner LaTeX source from single-line `$$x$$` or multi-line `$$\nx\n$$` blocks. */
export function parseMathBlockContent(raw: string): string {
  const normalized = (raw ?? '').replace(/\r\n?/g, '\n');
  const trimmed = normalized.trim();
  const single = /^\$\$([\s\S]*?)\$\$$/.exec(trimmed);
  if (single) return (single[1] ?? '').trim();
  const lines = normalized.split('\n');
  if (lines.length > 0 && MATH_FENCE_RE.test(lines[0]!)) {
    const endIdx =
      lines.length > 1 && MATH_FENCE_RE.test(lines[lines.length - 1]!)
        ? lines.length - 1
        : lines.length;
    return lines.slice(1, endIdx).join('\n').trim();
  }
  return trimmed;
}
