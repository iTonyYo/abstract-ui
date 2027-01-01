/**
 * Single Grammar Spec for Bear 2 / CommonMark block & line prefixes.
 * Shared across `markdown-blocks.ts`, `markdown-editor.ts`, `markdown-inline-live.ts`,
 * `markdown-preview.ts`, and `bear-syntax.ts` so block parsing, live rendering,
 * and keyboard commands never diverge.
 */

/* -------------------------------------------------------------------------- */
/* Canonical Block & Line Prefix Regular Expressions                           */
/* -------------------------------------------------------------------------- */

/** CommonMark allows 0-3 leading ASCII spaces (never tabs) for top-level block syntax. */
export const BACKTICK_FENCE_OPEN_RE = /^ {0,3}(`{3,})([^`\n]*)$/;
export const TILDE_FENCE_OPEN_RE = /^ {0,3}(~{3,})([^\n]*)$/;
export const INDENTED_CODE_RE = /^(?: {4}| {0,3}\t)/;

/** CommonMark §2.2 column-4 indented code line (tabs advance to next multiple of 4). */
export function isIndentedCodeLine(line: string): boolean {
  let col = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charCodeAt(i);
    if (ch === 0x20) {
      col += 1;
      if (col >= 4) return true;
    } else if (ch === 0x09) {
      col += 4 - (col % 4);
      if (col >= 4) return true;
    } else {
      return false;
    }
  }
  return false;
}

export const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
export const HEADING_PREFIX_RE = /^( {0,3}(#{1,6})[ \t]+)/;
export const HEADING_EMPTY_RE = /^ {0,3}(#{1,6})[ \t]*$/;

export const HR_RE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/;

/** Top-level (`0-3` leading spaces) list markers used by the block tokenizer. */
export const TODO_TOP_RE = /^ {0,3}[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)/;
export const UL_TOP_RE = /^ {0,3}[-*+][ \t]+/;
export const OL_TOP_RE = /^ {0,3}\d+[.)][ \t]+/;
export const LIST_TOP_PREFIX_RE = /^( {0,3}(?:[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)|(?:[-*+]|\d+[.)])[ \t]+))/;

/** Arbitrary-indent list markers used for nested items, editing commands, and continuation grouping. */
export const TODO_LINE_RE = /^([ \t]*[-*+][ \t]+\[)([ xX])(\])([ \t]*.*)$/;
export const TODO_ANY_RE = /^[ \t]*[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)/;
export const UL_ANY_RE = /^[ \t]*[-*+][ \t]+/;
export const OL_ANY_RE = /^[ \t]*\d+[.)][ \t]+/;
export const LIST_ANY_PREFIX_RE = /^([ \t]*)([-*+][ \t]+\[[ xX]\]|[-*+]|\d+[.)])(?:[ \t]+|(?<=\])(?=$))/;

export const QUOTE_PREFIX_RE = /^( {0,3}>[ \t]?)/;
export const QUOTE_ANY_PREFIX_RE = /^([ \t]*)>[ \t]?/;
export const QUOTE_EMPTY_RE = /^ {0,3}>[ \t]?$/;

export const MATH_FENCE_RE = /^ {0,3}\$\$[ \t]*$/;
export const MATH_SINGLE_LINE_RE = /^ {0,3}\$\$(.+?)\$\$[ \t]*$/;

export const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/;
export const FOOTNOTE_DEF_PREFIX_RE = /^( {0,3}\[\^([^\]\s]+)\]:[ \t]*)/;

export const HTML_COMMENT_START_RE = /^ {0,3}<!--/;

/* -------------------------------------------------------------------------- */
/* Fence Inspection, Auto-Close InputRule & Dynamic Fence Escalation           */
/* -------------------------------------------------------------------------- */

export interface ParsedFenceOpen {
  indent: string;
  marker: string;
  char: '`' | '~';
  lang: string;
  info: string;
}

/** Parse a CommonMark fenced code opener (` ```lang ` or ` ~~~lang `). Backtick info strings cannot contain `` ` ``. */
export function parseFenceOpenLine(line: string): ParsedFenceOpen | null {
  const src = line ?? '';
  const leadSpaces = /^ {0,3}/.exec(src)?.[0] ?? '';
  const bt = BACKTICK_FENCE_OPEN_RE.exec(src);
  if (bt) {
    const marker = bt[1]!;
    const info = (bt[2] ?? '').trim();
    const lang = info.split(/\s+/)[0] ?? '';
    return { indent: leadSpaces, marker, char: '`', lang, info };
  }
  const tl = TILDE_FENCE_OPEN_RE.exec(src);
  if (tl) {
    const marker = tl[1]!;
    const info = (tl[2] ?? '').trim();
    const lang = info.split(/\s+/)[0] ?? '';
    return { indent: leadSpaces, marker, char: '~', lang, info };
  }
  return null;
}

export function isFenceCloseLine(line: string, openMarker: string): boolean {
  if (!openMarker) return false;
  const ch = openMarker[0] === '~' ? '~' : '`';
  const re = new RegExp(`^ {0,3}${ch}{${openMarker.length},}[ \\t]*$`);
  return re.test(line ?? '');
}

/** True when a single line looks like an unclosed code or math fence opener. */
export function isOpeningFenceDraftLine(line: string): boolean {
  return parseFenceOpenLine(line) !== null || MATH_FENCE_RE.test(line ?? '');
}

/** Return a fence marker strictly longer than any contiguous run of `char` inside `content`. */
export function buildSafeFenceMarker(
  content: string,
  preferredChar: '`' | '~' = '`',
  minLen = 3,
): string {
  const src = content ?? '';
  let maxRun = 0;
  let run = 0;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === preferredChar) {
      run += 1;
      if (run > maxRun) maxRun = run;
    } else {
      run = 0;
    }
  }
  return preferredChar.repeat(Math.max(minLen, maxRun + 1));
}

export interface EscalatedFenceResult {
  raw: string;
  marker: string;
  deltaStart: number;
  changed: boolean;
}

/**
 * Escalate opening (and matching closing, if present) fence markers inside a fenced code block
 * when `bodyText` contains runs of the fence character at least as long as the current marker.
 */
export function escalateFencedBlock(
  raw: string,
  extraBodyText = '',
): EscalatedFenceResult {
  const src = raw ?? '';
  const firstNl = src.indexOf('\n');
  const firstLine = firstNl < 0 ? src : src.slice(0, firstNl);
  const open = parseFenceOpenLine(firstLine);
  if (!open) {
    return { raw: src, marker: '', deltaStart: 0, changed: false };
  }

  const hasMultiLine = firstNl >= 0;
  let body = '';
  let lastNl = -1;
  let hasClosing = false;
  if (hasMultiLine) {
    lastNl = src.lastIndexOf('\n');
    const lastLine = src.slice(lastNl + 1);
    if (lastNl >= firstNl && isFenceCloseLine(lastLine, open.marker)) {
      hasClosing = true;
      body = lastNl === firstNl ? '' : src.slice(firstNl + 1, lastNl);
    } else {
      body = src.slice(firstNl + 1);
    }
  }

  const needed = buildSafeFenceMarker(`${body}\n${extraBodyText}`, open.char, open.marker.length);
  if (needed.length <= open.marker.length) {
    return { raw: src, marker: open.marker, deltaStart: 0, changed: false };
  }

  const deltaStart = needed.length - open.marker.length;
  const openMarkerStart = open.indent.length;
  const nextFirstLine =
    firstLine.slice(0, openMarkerStart) + needed + firstLine.slice(openMarkerStart + open.marker.length);

  if (!hasMultiLine) {
    return { raw: nextFirstLine, marker: needed, deltaStart, changed: true };
  }
  if (!hasClosing) {
    return {
      raw: `${nextFirstLine}${src.slice(firstNl)}`,
      marker: needed,
      deltaStart,
      changed: true,
    };
  }
  const closeLine = src.slice(lastNl + 1);
  const closeIndent = /^ {0,3}/.exec(closeLine)?.[0] ?? '';
  const nextCloseLine = `${closeIndent}${needed}`;
  const middle = lastNl === firstNl ? '\n' : src.slice(firstNl, lastNl + 1);
  return {
    raw: `${nextFirstLine}${middle}${nextCloseLine}`,
    marker: needed,
    deltaStart,
    changed: true,
  };
}

/** Seal an unclosed fenced code block or multi-line display math block. */
export function sealFenceBlockRaw(raw: string): string {
  const src = raw ?? '';
  const firstNl = src.indexOf('\n');
  const firstLine = firstNl < 0 ? src : src.slice(0, firstNl);
  const open = parseFenceOpenLine(firstLine);
  if (open) {
    if (firstNl < 0) {
      return `${src}\n\n${open.marker}`;
    }
    const lastNl = src.lastIndexOf('\n');
    const lastLine = src.slice(lastNl + 1);
    if (isFenceCloseLine(lastLine, open.marker)) return src;
    return `${src}\n${open.marker}`;
  }
  if (MATH_FENCE_RE.test(firstLine) && !MATH_SINGLE_LINE_RE.test(firstLine)) {
    if (firstNl < 0) {
      return `${src}\n\n$$`;
    }
    const lastNl = src.lastIndexOf('\n');
    const lastLine = src.slice(lastNl + 1);
    if (MATH_FENCE_RE.test(lastLine)) return src;
    return `${src}\n$$`;
  }
  return src;
}

export interface FenceInputRuleResult {
  handled: true;
  beforeRaw: string;
  fenceRaw: string;
  afterRaw: string;
  caretInFence: number;
}

/**
 * InputRule triggered on Enter when the current line is an unclosed code or math fence opener.
 * Generates a self-closed block (` ```lang\n\n``` ` or `$$\n\n$$`) without swallowing lines below.
 */
export function tryApplyFenceInputRule(
  raw: string,
  caretPos: number,
): FenceInputRuleResult | null {
  const src = raw ?? '';
  const p = Math.max(0, Math.min(caretPos, src.length));
  const lineStart = src.lastIndexOf('\n', p - 1) + 1;
  let lineEnd = src.indexOf('\n', p);
  if (lineEnd < 0) lineEnd = src.length;
  if (p !== lineEnd) return null;

  const line = src.slice(lineStart, lineEnd);
  const open = parseFenceOpenLine(line);
  if (open) {
    const close = open.marker;
    const fenceRaw = `${line}\n\n${close}`;
    return {
      handled: true,
      beforeRaw: src.slice(0, lineStart).replace(/\n+$/, ''),
      fenceRaw,
      afterRaw: src.slice(lineEnd).replace(/^\n+/, ''),
      caretInFence: line.length + 1,
    };
  }
  if (MATH_FENCE_RE.test(line)) {
    const fenceRaw = `${line}\n\n$$`;
    return {
      handled: true,
      beforeRaw: src.slice(0, lineStart).replace(/\n+$/, ''),
      fenceRaw,
      afterRaw: src.slice(lineEnd).replace(/^\n+/, ''),
      caretInFence: line.length + 1,
    };
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Indentation & Paste Helpers                                                 */
/* -------------------------------------------------------------------------- */

export function getLineLeadingIndent(raw: string, pos: number): string {
  const src = raw ?? '';
  const p = Math.max(0, Math.min(pos, src.length));
  const lineStart = src.lastIndexOf('\n', p - 1) + 1;
  let lineEnd = src.indexOf('\n', p);
  if (lineEnd < 0) lineEnd = src.length;
  const beforeCaret = src.slice(lineStart, lineEnd);
  return /^[ \t]*/.exec(beforeCaret)?.[0] ?? '';
}

export function getIndentedCodeLineIndent(raw: string, pos: number): string {
  const lead = getLineLeadingIndent(raw, pos);
  return lead.length >= 4 || lead.startsWith('\t') ? lead : '    ';
}

/**
 * Normalize multiline pasted text for an indented code block so every non-empty continuation line
 * carries at least 4 leading spaces.
 */
export function formatPasteForIndentedCode(text: string, lineBeforeCaret: string): string {
  const normalized = (text ?? '').replace(/\r\n?/g, '\n');
  const firstPad =
    INDENTED_CODE_RE.test(lineBeforeCaret)
      ? ''
      : lineBeforeCaret.startsWith(' ')
        ? ' '.repeat(Math.max(0, 4 - lineBeforeCaret.length))
        : '    ';
  if (!normalized.includes('\n')) {
    return normalized.trim().length > 0 && !INDENTED_CODE_RE.test(lineBeforeCaret + normalized)
      ? `${firstPad}${normalized}`
      : normalized;
  }
  const lines = normalized.split('\n');
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  const allAlreadyIndented =
    lineBeforeCaret.length === 0 &&
    nonEmptyLines.length > 0 &&
    nonEmptyLines.every((l) => INDENTED_CODE_RE.test(l));
  if (allAlreadyIndented) {
    return lines.map((l) => (l.trim().length === 0 ? '' : l)).join('\n');
  }
  return lines
    .map((line, i) => {
      if (i === 0) {
        return line.trim().length > 0 && !INDENTED_CODE_RE.test(lineBeforeCaret + line)
          ? `${firstPad}${line}`
          : line;
      }
      if (line.trim().length === 0) return '';
      return `    ${line}`;
    })
    .join('\n');
}

/** Compute the aligned continuation indent for `Shift+Enter` inside a list item. */
export function computeListContinuationIndent(itemLine: string): string {
  const m = LIST_ANY_PREFIX_RE.exec(itemLine ?? '');
  if (!m) return '  ';
  const indent = m[1] ?? '';
  const marker = m[2] ?? '-';
  if (/^[-*+][ \t]+\[[ xX]\]$/.test(marker)) {
    return `${indent}  `;
  }
  return `${indent}${' '.repeat(Math.max(2, marker.length + 1))}`;
}

export function isEmptyHeadingLine(line: string): boolean {
  return HEADING_EMPTY_RE.test(line ?? '');
}

export function isEmptyQuoteLine(line: string): boolean {
  return QUOTE_EMPTY_RE.test(line ?? '');
}

export function isEmptyListItemLine(line: string): boolean {
  const m = LIST_ANY_PREFIX_RE.exec(line ?? '');
  if (!m) return false;
  return (line ?? '').slice(m[0].length).trim().length === 0;
}

/* -------------------------------------------------------------------------- */
/* List Continuation Grouping (prevents fake bullets/numbers on Shift+Enter)   */
/* -------------------------------------------------------------------------- */

export interface ListContinuationLine {
  text: string;
  startOffset: number;
  endOffset: number;
  strippedIndent: number;
}

export interface GroupedListItem {
  lineIndex: number;
  indent: string;
  markerPrefixLen: number;
  body: string;
  startOffset: number;
  endOffset: number;
  bodyStartOffset: number;
  isTodo: boolean;
  checked: boolean;
  isOrdered: boolean;
  continuations: ListContinuationLine[];
}

/**
 * Group indented soft-break continuation lines under their owning list item
 * so renderers emit `<br>` inside the same `<li>` instead of spawning fake `•` or `2.` items.
 */
export function parseListContinuationGroups(raw: string): GroupedListItem[] {
  const lines = (raw ?? '').split('\n');
  const groups: GroupedListItem[] = [];
  let cursor = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const lineStart = cursor;
    const lineEnd = lineStart + line.length;
    cursor = lineEnd + 1;

    const listMatch = LIST_ANY_PREFIX_RE.exec(line);
    if (listMatch) {
      const indent = listMatch[1] ?? '';
      const marker = listMatch[2] ?? '';
      const markerPrefixLen = listMatch[0].length;
      const isTodo = /^[-*+][ \t]+\[[ xX]\]$/.test(marker);
      const checked = isTodo && /\[[xX]\]/.test(marker);
      const isOrdered = /^\d+[.)]$/.test(marker);
      groups.push({
        lineIndex: i,
        indent,
        markerPrefixLen,
        body: line.slice(markerPrefixLen),
        startOffset: lineStart,
        endOffset: lineEnd,
        bodyStartOffset: lineStart + markerPrefixLen,
        isTodo,
        checked,
        isOrdered,
        continuations: [],
      });
      continue;
    }

    const prev = groups[groups.length - 1];
    if (prev && /^[ \t]+/.test(line)) {
      const leadLen = /^[ \t]+/.exec(line)?.[0].length ?? 0;
      const expectedStrip = Math.min(leadLen, prev.markerPrefixLen);
      prev.continuations.push({
        text: line.slice(expectedStrip),
        startOffset: lineStart + expectedStrip,
        endOffset: lineEnd,
        strippedIndent: expectedStrip,
      });
      continue;
    }

    // Fallback standalone line if block starts with non-list text
    groups.push({
      lineIndex: i,
      indent: '',
      markerPrefixLen: 0,
      body: line,
      startOffset: lineStart,
      endOffset: lineEnd,
      bodyStartOffset: lineStart,
      isTodo: false,
      checked: false,
      isOrdered: false,
      continuations: [],
    });
  }

  return groups;
}
