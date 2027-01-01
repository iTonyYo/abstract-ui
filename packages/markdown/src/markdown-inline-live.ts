/**
 * Bear 2 100%-compatible inline live-preview engine.
 * Supports:
 * - `**bold**` / `__bold__`, `*italic*` / `_italic_`
 * - Bear 2 single tilde `~underline~` (`<u>`) vs double tilde `~~strikethrough~~` (`<del>`)
 * - Bear 2 highlight `==text==` (`<mark>`)
 * - Nested inline styles (`**~==...==~**`)
 * - `` `inline code` ``, backslash escapes `\*`
 * - `[label](url)` (safe protocol whitelist), `![alt](url)` (with optional `<!-- {"width":N} -->`)
 * - Bear 2 wiki links `[[Note Title]]`, `[[Note/Heading]]`, `[[Note|Alias]]`
 * - Bear 2 footnotes `[^1]`
 * - Bear 2 HTML comments `<!-- ... -->` (hidden when caret outside, revealed when inside)
 * - Bear 2 hashtags `#tag` & closing-hash `#multi word#`
 */

import {
  FOOTNOTE_DEF_PREFIX_RE,
  HEADING_PREFIX_RE,
  LIST_TOP_PREFIX_RE,
  MATH_FENCE_RE,
  OL_TOP_RE,
  QUOTE_PREFIX_RE,
  TODO_TOP_RE,
  isFenceCloseLine,
  parseFenceOpenLine,
} from './grammar.ts';
import { tokenizeCodeLine } from './bear-syntax.ts';
import { parseInlineTags } from './hashtags.ts';

export type HighlightColor =
  | 'gray'
  | 'brown'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'red';

export type TextColor = HighlightColor;

export const INLINE_COLOR_ORDER: ReadonlyArray<TextColor> = [
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
];

const BEAR_HIGHLIGHT_COLOR_PREFIXES: ReadonlyArray<readonly [string, HighlightColor]> = [
  ['🟢', 'green'],
  ['🔴', 'red'],
  ['🔵', 'blue'],
  ['🟡', 'yellow'],
  ['🟣', 'purple'],
  ['{gray}', 'gray'],
  ['{brown}', 'brown'],
  ['{orange}', 'orange'],
  ['{pink}', 'pink'],
];

const CANONICAL_HIGHLIGHT_PREFIX: Record<HighlightColor, string> = {
  gray: '{gray}',
  brown: '{brown}',
  orange: '{orange}',
  yellow: '',
  green: '🟢',
  blue: '🔵',
  purple: '🟣',
  pink: '{pink}',
  red: '🔴',
};

const VALID_INLINE_COLORS: ReadonlySet<string> = new Set(INLINE_COLOR_ORDER);

export function isInlineColor(raw: string | null | undefined): raw is HighlightColor {
  return typeof raw === 'string' && VALID_INLINE_COLORS.has(raw);
}

/** Return the canonical Markdown prefix inside `==<prefix>text==` (`''` for yellow). */
export function getHighlightColorPrefix(color: HighlightColor): string {
  return CANONICAL_HIGHLIGHT_PREFIX[color];
}

/** Match a Bear 2 emoji prefix or `{color}` prefix at `pos` inside `==...==`. */
export function matchHighlightColorPrefix(
  src: string,
  pos: number,
  limit = src.length,
): { color: HighlightColor; prefixLen: number } | null {
  for (const [prefix, color] of BEAR_HIGHLIGHT_COLOR_PREFIXES) {
    if (pos + prefix.length <= limit && src.startsWith(prefix, pos)) {
      return { color, prefixLen: prefix.length };
    }
  }
  return null;
}

/** Strip a leading highlight color prefix only when non-empty inner text follows it. */
export function stripHighlightColorPrefix(inner: string): {
  color: HighlightColor | null;
  text: string;
} {
  const match = matchHighlightColorPrefix(inner, 0, inner.length);
  if (match && inner.length > match.prefixLen) {
    return { color: match.color, text: inner.slice(match.prefixLen) };
  }
  return { color: null, text: inner };
}

function matchTextColorAttr(
  src: string,
  pos: number,
  limit: number,
): { color: TextColor; attrLen: number } | null {
  if (!src.startsWith('color=', pos)) return null;
  const valStart = pos + 6;
  for (const color of INLINE_COLOR_ORDER) {
    const endIdx = valStart + color.length;
    if (endIdx < limit && src.startsWith(color, valStart) && src[endIdx] === '}') {
      return { color, attrLen: 6 + color.length };
    }
  }
  return null;
}

export type LiveInlineNode =
  | { type: 'text'; start: number; end: number }
  | {
      type: 'escape';
      start: number;
      end: number;
      charStart: number;
      charEnd: number;
    }
  | {
      type: 'strong' | 'em' | 'u' | 'del' | 'mark';
      start: number;
      end: number;
      openLen: number;
      closeLen: number;
      color?: HighlightColor;
      children: LiveInlineNode[];
    }
  | {
      type: 'color';
      start: number;
      end: number;
      openLen: number;
      closeLen: number;
      color: TextColor;
      children: LiveInlineNode[];
    }
  | {
      type: 'code';
      start: number;
      end: number;
      openLen: number;
      closeLen: number;
      innerStart: number;
      innerEnd: number;
    }
  | {
      type: 'math';
      start: number;
      end: number;
      openLen: number;
      closeLen: number;
      innerStart: number;
      innerEnd: number;
    }
  | {
      type: 'link';
      start: number;
      end: number;
      href: string;
      labelStart: number;
      labelEnd: number;
      children: LiveInlineNode[];
    }
  | {
      type: 'wikilink';
      start: number;
      end: number;
      target: string;
      alias: string;
      innerStart: number;
      innerEnd: number;
    }
  | {
      type: 'footnoteRef';
      start: number;
      end: number;
      id: string;
    }
  | {
      type: 'comment';
      start: number;
      end: number;
    }
  | {
      type: 'imageRef';
      start: number;
      end: number;
      altStart: number;
      altEnd: number;
      src: string;
      alt: string;
      width?: number;
      align?: 'left' | 'center' | 'right';
      fullWidth?: boolean;
    }
  | { type: 'hashtag'; start: number; end: number; path: string }
  | { type: 'unclosed'; start: number; end: number };

export type ActiveDomLeafKind =
  | 'text'
  | 'syntax'
  | 'zwsp'
  | 'bullet'
  | 'orderedMarker'
  | 'todoBox'
  | 'todoBoxChecked'
  | 'footnoteDefPrefix'
  | 'code'
  | 'math'
  | 'hashtag'
  | 'imageRef'
  | 'wikilink'
  | 'footnoteRef'
  | 'comment';

export interface ActiveDomTextLeaf {
  type: 'leaf';
  kind: ActiveDomLeafKind;
  rawStart: number;
  rawEnd: number;
  text: string;
  target?: string;
  extraClass?: string;
  atomic?: boolean;
  imageSrc?: string;
  imageAlt?: string;
  imageWidth?: number;
  mathTex?: string;
}

export interface ActiveDomWrapNode {
  type: 'wrap';
  tag: 'em' | 'strong' | 'u' | 'del' | 'mark' | 'a' | 'code' | 'span';
  href?: string;
  title?: string;
  className?: string;
  highlightColor?: HighlightColor;
  textColor?: TextColor;
  rawStart: number;
  rawEnd: number;
  children: ActiveDomNode[];
}

export type ActiveDomNode = ActiveDomTextLeaf | ActiveDomWrapNode;

export interface ActiveBlockRenderModel {
  kind:
    | 'heading'
    | 'paragraph'
    | 'quote'
    | 'list'
    | 'code'
    | 'math'
    | 'hr'
    | 'image'
    | 'table'
    | 'footnote'
    | 'comment';
  headingLevel?: number;
  headingPrefixLen?: number;
  emptyHeading?: boolean;
  ordered?: boolean;
  todo?: boolean;
  nodes: ActiveDomNode[];
  signature: string;
}

export interface LiveSelectionState {
  raw: string;
  selStart: number;
  selEnd: number;
}

const ASCII_PUNCT_RE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;
const UNICODE_PUNCT_RE = /^[\p{P}\p{S}]$/u;
const ASCII_ALNUM_RE = /^[A-Za-z0-9]$/;

export function isTokenRevealed(
  start: number,
  end: number,
  selStart: number,
  selEnd: number,
): boolean {
  const s = Math.min(selStart, selEnd);
  const e = Math.max(selStart, selEnd);
  if (s === e) return s > start && s < end;
  return Math.max(s, start) < Math.min(e, end);
}

export function isSafeLiveUrl(raw: string): boolean {
  const url = raw.trim();
  if (!url) return false;
  if (url.includes('\\')) return false;
  for (let i = 0; i < url.length; i += 1) {
    const code = url.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  const lower = url.toLowerCase();
  if (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('mailto:')
  ) {
    return true;
  }
  if (lower.startsWith('/') && !lower.startsWith('//')) return true;
  return false;
}

/** Allow same-document Markdown heading anchor links (`#section-slug`) safely. */
export function isSafeAnchorUrl(raw: string): boolean {
  const url = raw.trim();
  if (!url.startsWith('#') || url.length < 2) return false;
  for (let i = 0; i < url.length; i += 1) {
    const code = url.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x20) return false;
  }
  return true;
}

function findHtmlCommentCloseEnd(src: string, openIdx: number): number {
  if (src.startsWith('<!-->', openIdx)) return openIdx + 5;
  if (src.startsWith('<!--->', openIdx)) return openIdx + 6;
  const ce = src.indexOf('-->', openIdx + 4);
  return ce < 0 ? -1 : ce + 3;
}

function isAsciiPunctChar(cc: number): boolean {
  return (
    (cc >= 0x21 && cc <= 0x2f) ||
    (cc >= 0x3a && cc <= 0x40) ||
    (cc >= 0x5b && cc <= 0x60) ||
    (cc >= 0x7b && cc <= 0x7e)
  );
}

function stripHtmlCommentsLinear(raw: string): string {
  if (!raw.includes('<!--')) return raw;
  let out = '';
  let emitted = 0;
  let pos = 0;
  while (pos < raw.length) {
    const s = raw.indexOf('<!--', pos);
    if (s < 0) break;
    const eEnd = findHtmlCommentCloseEnd(raw, s);
    if (eEnd < 0) break;
    out += raw.slice(emitted, s);
    emitted = eEnd;
    pos = emitted;
  }
  return emitted === 0 ? raw : out + raw.slice(emitted);
}

/** Match GitHub / Bear heading anchor slug rules (preserving CJK & unit symbols like `㎡`). */
export function slugifyHeading(raw: string): string {
  return stripHtmlCommentsLinear(raw)
    .replace(/`([^`]*)`/g, '$1')
    .replace(/[*_~=[\]]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[:：、,，.。;；!！?？"'“”‘’()（）/\\|·—–]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export interface ActiveCodeFenceBounds {
  isFenced: boolean;
  marker: string;
  lang: string;
  bodyStart: number;
  bodyEnd: number;
  hasClosingFence: boolean;
  closeNeedsLeadingNewline: boolean;
}

/**
 * Inspect fenced code block boundaries (` ```lang\n...\n``` ` or ` ~~~ `) so live mode
 * can hide opening/closing fence lines while preserving exact raw character offsets.
 */
export function inspectActiveCodeFenceBounds(raw: string): ActiveCodeFenceBounds | null {
  const src = raw ?? '';
  const firstNl = src.indexOf('\n');
  const firstLine = (firstNl < 0 ? src : src.slice(0, firstNl)).replace(/\r$/, '');
  const open = parseFenceOpenLine(firstLine);
  if (!open) return null;
  const { marker, lang } = open;
  if (firstNl < 0) {
    return {
      isFenced: true,
      marker,
      lang,
      bodyStart: src.length,
      bodyEnd: src.length,
      hasClosingFence: false,
      closeNeedsLeadingNewline: false,
    };
  }
  const bodyStart = firstNl + 1;
  const lineStarts: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  while (cursor <= src.length) {
    const nl = src.indexOf('\n', cursor);
    if (nl < 0) {
      lineStarts.push({ start: cursor, end: src.length });
      break;
    }
    lineStarts.push({ start: cursor, end: nl });
    cursor = nl + 1;
    if (cursor === src.length) {
      lineStarts.push({ start: cursor, end: cursor });
      break;
    }
  }
  let closeLineIdx = lineStarts.length - 1;
  while (
    closeLineIdx > 0 &&
    src.slice(lineStarts[closeLineIdx]!.start, lineStarts[closeLineIdx]!.end).replace(/\r$/, '') === ''
  ) {
    closeLineIdx -= 1;
  }
  const closeRec = lineStarts[closeLineIdx]!;
  const closeLine = src.slice(closeRec.start, closeRec.end).replace(/\r$/, '');
  if (closeLineIdx > 0 && isFenceCloseLine(closeLine, marker)) {
    const prevLineNl = closeRec.start - 1;
    if (prevLineNl === firstNl) {
      return {
        isFenced: true,
        marker,
        lang,
        bodyStart,
        bodyEnd: bodyStart,
        hasClosingFence: true,
        closeNeedsLeadingNewline: true,
      };
    }
    return {
      isFenced: true,
      marker,
      lang,
      bodyStart,
      bodyEnd: prevLineNl,
      hasClosingFence: true,
      closeNeedsLeadingNewline: false,
    };
  }
  return {
    isFenced: true,
    marker,
    lang,
    bodyStart,
    bodyEnd: src.length,
    hasClosingFence: false,
    closeNeedsLeadingNewline: false,
  };
}

export interface ActiveMathFenceBounds {
  isSingleLine: boolean;
  bodyStart: number;
  bodyEnd: number;
  hasClosingFence: boolean;
  closeNeedsLeadingNewline: boolean;
}

/**
 * Inspect display math block boundaries (`$$\n...\n$$`, unclosed `$$\n...`, or single-line `$$expr$$`)
 * so live mode can hide `$$` fences while preserving exact raw UTF-16 offsets.
 */
export function inspectActiveMathFenceBounds(raw: string): ActiveMathFenceBounds | null {
  const src = raw ?? '';
  const firstNl = src.indexOf('\n');
  if (firstNl < 0) {
    const cleanSingle = src.replace(/\r$/, '');
    const single = /^(\s{0,3}\$\$)([\s\S]*?)(\$\$\s*)$/.exec(cleanSingle);
    if (single && cleanSingle.trim().length >= 4) {
      const bodyStart = single[1]!.length;
      const bodyEnd = cleanSingle.length - single[3]!.length;
      if (bodyEnd >= bodyStart) {
        return {
          isSingleLine: true,
          bodyStart,
          bodyEnd,
          hasClosingFence: true,
          closeNeedsLeadingNewline: false,
        };
      }
    }
    if (MATH_FENCE_RE.test(cleanSingle)) {
      return {
        isSingleLine: false,
        bodyStart: src.length,
        bodyEnd: src.length,
        hasClosingFence: false,
        closeNeedsLeadingNewline: false,
      };
    }
    return null;
  }
  const firstLine = src.slice(0, firstNl).replace(/\r$/, '');
  if (!MATH_FENCE_RE.test(firstLine)) return null;
  const bodyStart = firstNl + 1;
  const lastNl = src.lastIndexOf('\n');
  const lastLine = src.slice(lastNl + 1).replace(/\r$/, '');
  if (MATH_FENCE_RE.test(lastLine)) {
    if (lastNl === firstNl) {
      return {
        isSingleLine: false,
        bodyStart,
        bodyEnd: bodyStart,
        hasClosingFence: true,
        closeNeedsLeadingNewline: true,
      };
    }
    return {
      isSingleLine: false,
      bodyStart,
      bodyEnd: lastNl,
      hasClosingFence: true,
      closeNeedsLeadingNewline: false,
    };
  }
  return {
    isSingleLine: false,
    bodyStart,
    bodyEnd: src.length,
    hasClosingFence: false,
    closeNeedsLeadingNewline: false,
  };
}

export function inspectActiveHeadingPrefix(
  raw: string,
): { level: number; prefixLen: number } | null {
  const firstLine = (raw ?? '').split('\n')[0] ?? '';
  const m = HEADING_PREFIX_RE.exec(firstLine);
  if (!m) return null;
  return { level: m[2]!.length, prefixLen: m[1]!.length };
}

/**
 * Detect the blockquote marker prefix (`> `) at the start of a line inside a quote block.
 * Bear hides `>` even while editing, rendering only the straight vertical bar.
 */
export function inspectActiveQuoteLinePrefix(
  raw: string,
  lineStart = 0,
): { prefixLen: number } | null {
  const src = raw ?? '';
  if (lineStart < 0 || lineStart > src.length) return null;
  const nl = src.indexOf('\n', lineStart);
  const line = nl < 0 ? src.slice(lineStart) : src.slice(lineStart, nl);
  const m = QUOTE_PREFIX_RE.exec(line);
  if (!m) return null;
  return { prefixLen: m[1]!.length };
}

/**
 * Detect the list marker prefix (`* `, `- `, `+ `, `1. `, `- [ ] `, `- [x] `) at a line start.
 */
function inspectActiveListLinePrefix(
  raw: string,
  lineStart = 0,
): { prefixLen: number; kind: 'bullet' | 'ordered' | 'todo'; checked?: boolean } | null {
  const src = raw ?? '';
  if (lineStart < 0 || lineStart > src.length) return null;
  const nl = src.indexOf('\n', lineStart);
  const line = nl < 0 ? src.slice(lineStart) : src.slice(lineStart, nl);
  const m = LIST_TOP_PREFIX_RE.exec(line);
  if (!m) return null;
  const prefix = m[1]!;
  if (TODO_TOP_RE.test(line)) {
    return { prefixLen: prefix.length, kind: 'todo', checked: /\[[xX]\]/.test(prefix) };
  }
  if (OL_TOP_RE.test(line)) {
    return { prefixLen: prefix.length, kind: 'ordered' };
  }
  return { prefixLen: prefix.length, kind: 'bullet' };
}

function charBeforeCodePoint(src: string, idx: number): string {
  if (idx <= 0) return '';
  const code = src.charCodeAt(idx - 1);
  if (code >= 0xdc00 && code <= 0xdfff && idx >= 2) {
    const hi = src.charCodeAt(idx - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) return src.slice(idx - 2, idx);
  }
  return src[idx - 1]!;
}

function charAtCodePoint(src: string, idx: number, end: number): string {
  if (idx >= end) return '';
  const code = src.charCodeAt(idx);
  if (code >= 0xd800 && code <= 0xdbff && idx + 1 < end) {
    const lo = src.charCodeAt(idx + 1);
    if (lo >= 0xdc00 && lo <= 0xdfff) return src.slice(idx, idx + 2);
  }
  return src[idx]!;
}

function sliceSortedPills<T extends { start: number; end: number }>(
  allPills: ReadonlyArray<T>,
  start: number,
  end: number,
): T[] {
  if (allPills.length === 0) return [];
  let lo = 0;
  let hi = allPills.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (allPills[mid]!.start < start) lo = mid + 1;
    else hi = mid;
  }
  const out: T[] = [];
  for (let i = lo; i < allPills.length; i += 1) {
    const p = allPills[i]!;
    if (p.start >= end) break;
    if (p.end <= end) out.push(p);
  }
  return out;
}

function isWhitespaceChar(ch: string): boolean {
  return ch === '' || /\s/.test(ch);
}

function isPunctChar(ch: string): boolean {
  if (!ch || isWhitespaceChar(ch)) return false;
  return ASCII_PUNCT_RE.test(ch) || UNICODE_PUNCT_RE.test(ch);
}

function findClosingBracket(
  src: string,
  from: number,
  rangeEnd: number,
  failedOpens?: Set<number>,
  matchedEnds?: Map<number, number>,
): { idx: number; sawClose: boolean } {
  if (failedOpens?.has(from)) return { idx: -1, sawClose: true };
  const cached = matchedEnds?.get(from);
  if (cached !== undefined) return { idx: cached, sawClose: true };
  const openStack: number[] = [];
  let sawClose = false;
  for (let i = from; i < rangeEnd; i += 1) {
    const ch = src[i]!;
    if (ch === '\\') {
      if (i + 1 < rangeEnd && src[i + 1] !== '\n' && src[i + 1] !== '\r') {
        i += 1;
      }
      continue;
    }
    if (ch === '\n') {
      if (failedOpens) {
        for (const o of openStack) failedOpens.add(o);
      }
      return { idx: -1, sawClose };
    }
    if (ch === '[') openStack.push(i);
    else if (ch === ']') {
      sawClose = true;
      const popped = openStack.pop();
      if (popped !== undefined) matchedEnds?.set(popped, i);
      if (openStack.length === 0) return { idx: i, sawClose };
    }
  }
  if (failedOpens) {
    for (const o of openStack) failedOpens.add(o);
  }
  return { idx: -1, sawClose };
}

const plainParenLineScannedBySet = new WeakMap<Set<number>, Set<number>>();

function findClosingParen(
  src: string,
  openParenIdx: number,
  rangeEnd: number,
  failedOpens?: Set<number>,
  matchedEnds?: Map<number, number>,
): { idx: number; sawClose: boolean } {
  if (failedOpens?.has(openParenIdx)) return { idx: -1, sawClose: true };
  const cached = matchedEnds?.get(openParenIdx);
  if (cached !== undefined) return { idx: cached, sawClose: true };
  if (failedOpens && matchedEnds) {
    let scanned = plainParenLineScannedBySet.get(failedOpens);
    if (!scanned) {
      scanned = new Set<number>();
      plainParenLineScannedBySet.set(failedOpens, scanned);
    }
    if (!scanned.has(rangeEnd)) {
      scanned.add(rangeEnd);
      // Scan each line inside [0, rangeEnd) at most once (O(N) total across all RTL lookups).
      let pos = 0;
      while (pos < rangeEnd) {
        let lineEnd = pos;
        let hasSpecial = false;
        while (lineEnd < rangeEnd) {
          const cc = src.charCodeAt(lineEnd);
          if (cc === 0x0a || cc === 0x0d) break;
          if (cc === 0x22 || cc === 0x27 || cc === 0x3c || cc === 0x3e) hasSpecial = true;
          lineEnd += 1;
        }
        if (!hasSpecial) {
          const st: number[] = [];
          for (let k = pos; k < lineEnd; k += 1) {
            const ch = src[k]!;
            if (ch === '\\') {
              if (k + 1 < lineEnd) k += 1;
              continue;
            }
            if (ch === '(') st.push(k);
            else if (ch === ')') {
              const o = st.pop();
              if (o !== undefined) matchedEnds.set(o, k);
            }
          }
          for (const o of st) failedOpens.add(o);
        }
        pos = lineEnd + 1;
      }
      if (failedOpens.has(openParenIdx)) return { idx: -1, sawClose: true };
      const hit = matchedEnds.get(openParenIdx);
      if (hit !== undefined) return { idx: hit, sawClose: true };
    }
  }
  const openStack: number[] = [openParenIdx];
  let sawClose = false;
  let inAngle = false;
  let seenNonWsInDest = false;
  let inTitleSlot = false;
  let quoteChar = '';
  for (let i = openParenIdx + 1; i < rangeEnd; i += 1) {
    const ch = src[i]!;
    if (ch === '\\') {
      if (i + 1 < rangeEnd && src[i + 1] !== '\n' && src[i + 1] !== '\r') {
        i += 1;
      }
      continue;
    }
    if (ch === '\n') {
      if (failedOpens) {
        for (const o of openStack) failedOpens.add(o);
      }
      return { idx: -1, sawClose };
    }
    if (quoteChar) {
      if (ch === quoteChar) quoteChar = '';
      continue;
    }
    if (inAngle) {
      if (ch === '>') {
        inAngle = false;
        seenNonWsInDest = true;
      } else if (ch === '<') {
        inAngle = false;
      }
      continue;
    }
    if (openStack.length === 1) {
      if (!seenNonWsInDest && (ch === ' ' || ch === '\t')) continue;
      if (!seenNonWsInDest && ch === '<') {
        inAngle = true;
        continue;
      }
      if (seenNonWsInDest && !inTitleSlot && (ch === ' ' || ch === '\t')) {
        inTitleSlot = true;
        continue;
      }
      if (inTitleSlot && (ch === '"' || ch === "'")) {
        quoteChar = ch;
        continue;
      }
      if (inTitleSlot && (ch === ' ' || ch === '\t')) continue;
      if (inTitleSlot && ch === '(') {
        openStack.push(i);
        continue;
      }
      if (!inTitleSlot && ch !== '(' && ch !== ')') seenNonWsInDest = true;
    }
    if (ch === '(') openStack.push(i);
    else if (ch === ')') {
      sawClose = true;
      const popped = openStack.pop();
      if (popped !== undefined) matchedEnds?.set(popped, i);
      if (openStack.length === 0) return { idx: i, sawClose };
    }
  }
  if (failedOpens) {
    for (const o of openStack) failedOpens.add(o);
  }
  return { idx: -1, sawClose };
}

function findClosingBacktickRun(
  src: string,
  from: number,
  rangeEnd: number,
  runLen: number,
): number {
  for (let i = from; i < rangeEnd; i += 1) {
    if (src[i] !== '`') continue;
    let count = 1;
    while (i + count < src.length && src[i + count] === '`') count += 1;
    if (count === runLen && i + count <= rangeEnd) return i;
    i += count - 1;
  }
  return -1;
}

type DelimChar = '*' | '_' | '~' | '=';

type ScanItem =
  | { kind: 'node'; node: LiveInlineNode }
  | {
      kind: 'delim';
      ch: DelimChar;
      start: number;
      end: number;
      origLen: number;
      canOpen: boolean;
      canClose: boolean;
      prevAlnum: boolean;
    };

function mergeAdjacentText(nodes: LiveInlineNode[]): LiveInlineNode[] {
  const out: LiveInlineNode[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (n.type === 'text' && prev?.type === 'text' && prev.end === n.start) {
      prev.end = n.end;
    } else {
      out.push(n);
    }
  }
  return out;
}

function parseTrailingImageMeta(
  src: string,
  afterUrlCloseIdx: number,
  rangeEnd: number,
): { width?: number; align?: 'left' | 'center' | 'right'; fullWidth?: boolean; endIdx: number } {
  const slice = src.slice(afterUrlCloseIdx, Math.min(rangeEnd, afterUrlCloseIdx + 512));
  const m = /^([ \t]*<!--\s*(\{[^}]*\})\s*-->)/.exec(slice);
  if (!m?.[1] || !m[2]) return { endIdx: afterUrlCloseIdx };
  try {
    const parsed = JSON.parse(m[2]) as {
      width?: unknown;
      align?: unknown;
      fullWidth?: unknown;
    };
    const out: {
      width?: number;
      align?: 'left' | 'center' | 'right';
      fullWidth?: boolean;
      endIdx: number;
    } = { endIdx: afterUrlCloseIdx + m[1].length };
    if (
      typeof parsed.width === 'number' &&
      Number.isFinite(parsed.width) &&
      parsed.width >= 32 &&
      parsed.width <= 4096
    ) {
      out.width = Math.round(parsed.width);
    }
    if (parsed.align === 'left' || parsed.align === 'center' || parsed.align === 'right') {
      out.align = parsed.align;
    }
    if (parsed.fullWidth === true) {
      out.fullWidth = true;
    }
    return out;
  } catch {
    // Keep comment separate if invalid JSON.
  }
  return { endIdx: afterUrlCloseIdx };
}

interface InlineScanMemo {
  noMoreCommentClose: boolean;
  cachedCommentCloseIdx?: number;
  noCloseBracketBefore: number;
  noMoreWikiCloseBefore: number;
  noMoreFootnoteCloseBefore: number;
  cachedNextNl?: number;
  cachedWikiCloseIdx?: number;
  cachedWikiLastOpenBracket?: number;
  cachedWikiLastOpenBracketFor?: number;
  cachedFootnoteCloseIdx?: number;
  cachedFootnoteLastWs?: number;
  cachedFootnoteLastWsFor?: number;
  failedBracketOpens: Set<number> | null;
  failedParenOpens: Set<number> | null;
  matchedBracketEnds: Map<number, number> | null;
  matchedParenEnds: Map<number, number> | null;
  backtickRunFailSet: Set<number> | null;
  maxBacktickRunSeen: number;
  backtickRunsByLen: Map<number, number[]> | null;
}

function createInlineScanMemo(): InlineScanMemo {
  return {
    noMoreCommentClose: false,
    noCloseBracketBefore: -1,
    noMoreWikiCloseBefore: -1,
    noMoreFootnoteCloseBefore: -1,
    failedBracketOpens: null,
    failedParenOpens: null,
    matchedBracketEnds: null,
    matchedParenEnds: null,
    backtickRunFailSet: null,
    maxBacktickRunSeen: -1,
    backtickRunsByLen: null,
  };
}

const MAX_INLINE_NESTING_DEPTH = 32;

function computeInlineNodeSubtreeDepth(node: LiveInlineNode): number {
  if (!('children' in node) || node.children.length === 0) return 0;
  let maxChild = 0;
  for (const child of node.children) {
    const d = computeInlineNodeSubtreeDepth(child);
    if (d > maxChild) maxChild = d;
  }
  return maxChild + 1;
}

function getBacktickRunIndex(
  fullSrc: string,
  rangeEnd: number,
  memo: InlineScanMemo,
): Map<number, number[]> {
  if (memo.backtickRunsByLen) return memo.backtickRunsByLen;
  const map = new Map<number, number[]>();
  let maxLen = 0;
  let scan = 0;
  while (scan < rangeEnd) {
    if (fullSrc[scan] === '`') {
      let sr = 1;
      while (scan + sr < rangeEnd && fullSrc[scan + sr] === '`') sr += 1;
      if (sr > maxLen) maxLen = sr;
      let arr = map.get(sr);
      if (!arr) {
        arr = [];
        map.set(sr, arr);
      }
      arr.push(scan);
      scan += sr;
    } else {
      scan += 1;
    }
  }
  memo.maxBacktickRunSeen = maxLen;
  memo.backtickRunsByLen = map;
  return map;
}

function parseValidatedMarkdownUrlTail(
  src: string,
  uStart: number,
  urlEnd: number,
  checkSafePrefix: boolean,
): string | null {
  let s = uStart;
  while (s < urlEnd) {
    const c = src.charCodeAt(s);
    if (c !== 32 && c !== 9 && c !== 13 && c !== 10) break;
    s += 1;
  }
  if (s >= urlEnd) return null;
  const hasAngle = src[s] === '<';
  const prefixStart = hasAngle ? s + 1 : s;
  if (checkSafePrefix) {
    const u0 = prefixStart < urlEnd ? src[prefixStart] : '';
    const schemePrefix =
      u0 === 'h' || u0 === 'H' || u0 === 'm' || u0 === 'M'
        ? src.slice(prefixStart, prefixStart + 8).toLowerCase()
        : '';
    const looksLikeSafePrefix =
      u0 === '#' ||
      (u0 === '/' && src[prefixStart + 1] !== '/') ||
      schemePrefix.startsWith('https://') ||
      schemePrefix.startsWith('http://') ||
      schemePrefix.startsWith('mailto:');
    if (!looksLikeSafePrefix) return null;
  }
  let dest = '';
  let afterDest = -1;
  if (hasAngle) {
    let gt = -1;
    let p = prefixStart;
    while (p < urlEnd) {
      const cc = src.charCodeAt(p);
      if (cc === 92 && p + 1 < urlEnd && isAsciiPunctChar(src.charCodeAt(p + 1))) {
        p += 2;
        continue;
      }
      if (cc === 60 || cc === 10 || cc === 13) return null;
      if (cc === 62) {
        gt = p;
        break;
      }
      p += 1;
    }
    if (gt < 0) return null;
    dest = src.slice(prefixStart, gt).trim();
    afterDest = gt + 1;
  } else {
    let p = s;
    let pDepth = 0;
    let uEnd = urlEnd;
    while (p < urlEnd) {
      const cc = src.charCodeAt(p);
      if (cc === 92 && p + 1 < urlEnd && isAsciiPunctChar(src.charCodeAt(p + 1))) {
        p += 2;
        continue;
      }
      if (cc === 32 || cc === 9 || cc === 13 || cc === 10) {
        uEnd = p;
        break;
      }
      if (cc === 40) pDepth += 1;
      else if (cc === 41) {
        if (pDepth === 0) return null;
        pDepth -= 1;
      }
      p += 1;
    }
    if (pDepth !== 0) return null;
    dest = src.slice(s, uEnd).trim();
    afterDest = uEnd;
  }
  if (!dest) return null;
  let tail = afterDest;
  while (tail < urlEnd) {
    const cc = src.charCodeAt(tail);
    if (cc !== 32 && cc !== 9 && cc !== 13 && cc !== 10) break;
    tail += 1;
  }
  if (tail === urlEnd) return dest;
  if (tail === afterDest) return null;
  const openCh = src.charCodeAt(tail);
  const closeCh = openCh === 34 ? 34 : openCh === 39 ? 39 : openCh === 40 ? 41 : 0;
  if (closeCh === 0) return null;
  let tp = tail + 1;
  let tEnd = -1;
  while (tp < urlEnd) {
    const cc = src.charCodeAt(tp);
    if (cc === 92 && tp + 1 < urlEnd) {
      tp += 2;
      continue;
    }
    if (openCh === 40 && cc === 40) return null;
    if (cc === closeCh) {
      tEnd = tp;
      break;
    }
    tp += 1;
  }
  if (tEnd < 0) return null;
  let rest = tEnd + 1;
  while (rest < urlEnd) {
    const cc = src.charCodeAt(rest);
    if (cc !== 32 && cc !== 9 && cc !== 13 && cc !== 10) return null;
    rest += 1;
  }
  return dest;
}

function parseInlineSpanRange(
  fullSrc: string,
  rangeStart: number,
  rangeEnd: number,
  baseOffset: number,
  sharedMemo?: InlineScanMemo,
  depth = 0,
): LiveInlineNode[] {
  if (depth > MAX_INLINE_NESTING_DEPTH) {
    return rangeEnd > rangeStart
      ? [{ type: 'text', start: baseOffset + rangeStart, end: baseOffset + rangeEnd }]
      : [];
  }
  const memo: InlineScanMemo = sharedMemo ?? createInlineScanMemo();
  const items: ScanItem[] = [];
  let textStart = rangeStart;
  let i = rangeStart;
  let noMoreCommentClose = memo.noMoreCommentClose;
  let noCloseBracketBefore = memo.noCloseBracketBefore;
  let noMoreWikiCloseBefore = memo.noMoreWikiCloseBefore;
  let noMoreFootnoteCloseBefore = memo.noMoreFootnoteCloseBefore;
  let failedBracketOpens = memo.failedBracketOpens;
  let failedParenOpens = memo.failedParenOpens;
  let matchedBracketEnds = memo.matchedBracketEnds;
  let matchedParenEnds = memo.matchedParenEnds;
  let backtickRunFailSet = memo.backtickRunFailSet;
  let maxBacktickRunSeen = memo.maxBacktickRunSeen;

  const flushText = (end: number) => {
    if (end > textStart) {
      items.push({
        kind: 'node',
        node: {
          type: 'text',
          start: baseOffset + textStart,
          end: baseOffset + end,
        },
      });
    }
  };

  while (i < rangeEnd) {
    const ch = fullSrc[i]!;

    // Backslash escape
    if (ch === '\\' && i + 1 < rangeEnd && ASCII_PUNCT_RE.test(fullSrc[i + 1]!)) {
      flushText(i);
      items.push({
        kind: 'node',
        node: {
          type: 'escape',
          start: baseOffset + i,
          end: baseOffset + i + 2,
          charStart: baseOffset + i + 1,
          charEnd: baseOffset + i + 2,
        },
      });
      i += 2;
      textStart = i;
      continue;
    }

    // Bear 2 HTML comment (`<!-- ... -->`, including CommonMark §4.6 abrupt closes `<!-->` / `<!--->`)
    if (!noMoreCommentClose && ch === '<' && fullSrc.startsWith('<!--', i)) {
      let closeEnd = -1;
      if (fullSrc.startsWith('<!-->', i)) {
        closeEnd = i + 5;
      } else if (fullSrc.startsWith('<!--->', i)) {
        closeEnd = i + 6;
      } else {
        let close =
          memo.cachedCommentCloseIdx !== undefined && memo.cachedCommentCloseIdx >= i + 4
            ? memo.cachedCommentCloseIdx
            : -1;
        if (close === -1) {
          close = fullSrc.indexOf('-->', i + 4);
          if (close === -1) {
            noMoreCommentClose = true;
            memo.noMoreCommentClose = true;
          } else {
            memo.cachedCommentCloseIdx = close;
          }
        }
        if (close !== -1) closeEnd = close + 3;
      }
      if (closeEnd !== -1 && closeEnd <= rangeEnd) {
        flushText(i);
        items.push({
          kind: 'node',
          node: {
            type: 'comment',
            start: baseOffset + i,
            end: baseOffset + closeEnd,
          },
        });
        i = closeEnd;
        textStart = i;
        continue;
      }
      noMoreCommentClose = true;
    }

    // Inline code span
    if (ch === '`') {
      let run = 1;
      while (i + run < rangeEnd && fullSrc[i + run] === '`') run += 1;
      let close = -1;
      if (backtickRunFailSet?.has(run) || (maxBacktickRunSeen >= 0 && run > maxBacktickRunSeen)) {
        close = -1;
      } else if (memo.backtickRunsByLen) {
        const positions = memo.backtickRunsByLen.get(run);
        if (positions) {
          let lo = 0;
          let hi = positions.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (positions[mid]! < i + run) lo = mid + 1;
            else hi = mid;
          }
          if (lo < positions.length && positions[lo]! + run <= rangeEnd) close = positions[lo]!;
        }
      } else {
        close = findClosingBacktickRun(fullSrc, i + run, rangeEnd, run);
      }
      if (close >= 0) {
        flushText(i);
        items.push({
          kind: 'node',
          node: {
            type: 'code',
            start: baseOffset + i,
            end: baseOffset + close + run,
            openLen: run,
            closeLen: run,
            innerStart: baseOffset + i + run,
            innerEnd: baseOffset + close,
          },
        });
        i = close + run;
        textStart = i;
        continue;
      }
      if (!memo.backtickRunsByLen) {
        getBacktickRunIndex(fullSrc, fullSrc.length, memo);
        maxBacktickRunSeen = memo.maxBacktickRunSeen;
      }
      if (rangeEnd === fullSrc.length) {
        if (!backtickRunFailSet) {
          backtickRunFailSet = new Set<number>();
          memo.backtickRunFailSet = backtickRunFailSet;
        }
        backtickRunFailSet.add(run);
      }
      flushText(i);
      items.push({
        kind: 'node',
        node: {
          type: 'unclosed',
          start: baseOffset + i,
          end: baseOffset + i + run,
        },
      });
      i += run;
      textStart = i;
      continue;
    }

    // Inline LaTeX math span (`$expr$`, skipping currency like `$10 and $20` and `$$` display fences)
    if (ch === '$') {
      if (i + 1 < rangeEnd && fullSrc[i + 1] === '$') {
        i += 2;
        continue;
      }
      const nextCh = i + 1 < rangeEnd ? fullSrc[i + 1]! : '';
      if (nextCh && !isWhitespaceChar(nextCh) && nextCh !== '\n') {
        let close = -1;
        for (let j = i + 1; j < rangeEnd; j += 1) {
          const cj = fullSrc[j]!;
          if (cj === '\n') break;
          if (cj === '\\' && j + 1 < rangeEnd && fullSrc[j + 1] !== '\n' && fullSrc[j + 1] !== '\r') {
            j += 1;
            continue;
          }
          if (cj === '$') {
            const prevCh = fullSrc[j - 1]!;
            const afterCh = j + 1 < rangeEnd ? fullSrc[j + 1]! : '';
            if (
              j > i + 1 &&
              !isWhitespaceChar(prevCh) &&
              !/[0-9]/.test(afterCh) &&
              afterCh !== '$'
            ) {
              close = j;
            }
            break;
          }
        }
        if (close > i + 1) {
          flushText(i);
          items.push({
            kind: 'node',
            node: {
              type: 'math',
              start: baseOffset + i,
              end: baseOffset + close + 1,
              openLen: 1,
              closeLen: 1,
              innerStart: baseOffset + i + 1,
              innerEnd: baseOffset + close,
            },
          });
          i = close + 1;
          textStart = i;
          continue;
        }
      }
    }

    const getLineEnd = (pos: number): number => {
      if (memo.cachedNextNl === undefined || pos > memo.cachedNextNl) {
        const nl = fullSrc.indexOf('\n', pos);
        memo.cachedNextNl = nl >= 0 ? nl : fullSrc.length;
      }
      return memo.cachedNextNl < rangeEnd ? memo.cachedNextNl : rangeEnd;
    };

    // Inline image `![alt](url)` (+ optional Bear 2 trailing width comment)
    if (ch === '!' && i + 1 < rangeEnd && fullSrc[i + 1] === '[') {
      if (!failedBracketOpens) failedBracketOpens = new Set<number>();
      if (!matchedBracketEnds) matchedBracketEnds = new Map<number, number>();
      const altRes =
        i + 1 < noCloseBracketBefore
          ? { idx: -1, sawClose: true }
          : findClosingBracket(fullSrc, i + 1, rangeEnd, failedBracketOpens, matchedBracketEnds);
      if (altRes.idx < 0 && !altRes.sawClose) {
        noCloseBracketBefore = getLineEnd(i + 1);
      }
      const altEnd = altRes.idx;
      if (altEnd > 0 && altEnd + 1 < rangeEnd && fullSrc[altEnd + 1] === '(') {
        if (!failedParenOpens) failedParenOpens = new Set<number>();
        if (!matchedParenEnds) matchedParenEnds = new Map<number, number>();
        const urlRes = findClosingParen(
          fullSrc,
          altEnd + 1,
          rangeEnd,
          failedParenOpens,
          matchedParenEnds,
        );
        const urlEnd = urlRes.idx;
        if (urlEnd > altEnd + 1) {
          const parsedSrc = parseValidatedMarkdownUrlTail(fullSrc, altEnd + 2, urlEnd, false);
          if (parsedSrc !== null) {
            flushText(i);
            const alt = fullSrc.slice(i + 2, altEnd);
            const meta = parseTrailingImageMeta(fullSrc, urlEnd + 1, rangeEnd);
            items.push({
              kind: 'node',
              node: {
                type: 'imageRef',
                start: baseOffset + i,
                end: baseOffset + meta.endIdx,
                altStart: baseOffset + i + 2,
                altEnd: baseOffset + altEnd,
                src: parsedSrc,
                alt,
                ...(meta.width !== undefined ? { width: meta.width } : {}),
                ...(meta.align !== undefined ? { align: meta.align } : {}),
                ...(meta.fullWidth !== undefined ? { fullWidth: meta.fullWidth } : {}),
              },
            });
            i = meta.endIdx;
            textStart = i;
            continue;
          }
        }
      }
    }

    // Bear 2 wiki link `[[Note Title]]` / `[[Note/Heading|Alias]]`
    if (ch === '[' && i + 1 < rangeEnd && fullSrc[i + 1] === '[' && i >= noMoreWikiCloseBefore) {
      let close =
        memo.cachedWikiCloseIdx !== undefined && memo.cachedWikiCloseIdx >= i + 2
          ? memo.cachedWikiCloseIdx
          : -1;
      if (close === -1) {
        close = fullSrc.indexOf(']]', i + 2);
        if (close !== -1) memo.cachedWikiCloseIdx = close;
      }
      if (close === -1) {
        noMoreWikiCloseBefore = rangeEnd;
        memo.noMoreWikiCloseBefore = fullSrc.length;
      } else {
        const wikiNl = getLineEnd(i + 2);
        if (close + 2 > rangeEnd || close >= wikiNl) {
          noMoreWikiCloseBefore = wikiNl < rangeEnd ? wikiNl : rangeEnd;
        } else {
          if (memo.cachedWikiLastOpenBracketFor !== close) {
            memo.cachedWikiLastOpenBracket = fullSrc.lastIndexOf('[', close - 1);
            memo.cachedWikiLastOpenBracketFor = close;
          }
          if ((memo.cachedWikiLastOpenBracket ?? -1) < i + 2) {
            const inner = fullSrc.slice(i + 2, close);
            if (inner.trim().length > 0) {
              flushText(i);
              const pipe = inner.indexOf('|');
              const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
              const alias = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim();
              items.push({
                kind: 'node',
                node: {
                  type: 'wikilink',
                  start: baseOffset + i,
                  end: baseOffset + close + 2,
                  target,
                  alias: alias || target,
                  innerStart: baseOffset + i + 2,
                  innerEnd: baseOffset + close,
                },
              });
              i = close + 2;
              textStart = i;
              continue;
            }
          }
        }
      }
    }

    // Bear 2 footnote reference `[^1]` (not followed by `:` definition marker)
    if (ch === '[' && i + 1 < rangeEnd && fullSrc[i + 1] === '^' && i >= noMoreFootnoteCloseBefore) {
      let close =
        memo.cachedFootnoteCloseIdx !== undefined && memo.cachedFootnoteCloseIdx >= i + 2
          ? memo.cachedFootnoteCloseIdx
          : -1;
      if (close === -1) {
        close = fullSrc.indexOf(']', i + 2);
        if (close !== -1) memo.cachedFootnoteCloseIdx = close;
      }
      if (close === -1) {
        noMoreFootnoteCloseBefore = rangeEnd;
        memo.noMoreFootnoteCloseBefore = fullSrc.length;
      } else {
        const fnNl = getLineEnd(i + 2);
        if (close + 1 > rangeEnd || close >= fnNl) {
          noMoreFootnoteCloseBefore = fnNl < rangeEnd ? fnNl : rangeEnd;
        } else if (close > i + 2 && fullSrc[close + 1] !== ':') {
          if (memo.cachedFootnoteLastWsFor !== close) {
            let lastWs = -1;
            for (let k = close - 1; k >= i + 2; k -= 1) {
              const c = fullSrc.charCodeAt(k);
              if (c === 32 || c === 9 || c === 13 || c === 10 || c === 160) {
                lastWs = k;
                break;
              }
            }
            memo.cachedFootnoteLastWs = lastWs;
            memo.cachedFootnoteLastWsFor = close;
          }
          const lastWs = memo.cachedFootnoteLastWs ?? -1;
          if (lastWs < i + 2) {
            const id = fullSrc.slice(i + 2, close);
            if (id) {
              flushText(i);
              items.push({
                kind: 'node',
                node: {
                  type: 'footnoteRef',
                  start: baseOffset + i,
                  end: baseOffset + close + 1,
                  id,
                },
              });
              i = close + 1;
              textStart = i;
              continue;
            }
          }
        }
      }
    }

    // Link `[label](url)` and inline text color `[text]{color=<name>}`
    if (ch === '[') {
      if (!failedBracketOpens) failedBracketOpens = new Set<number>();
      if (!matchedBracketEnds) matchedBracketEnds = new Map<number, number>();
      const labelRes =
        i < noCloseBracketBefore
          ? { idx: -1, sawClose: true }
          : findClosingBracket(fullSrc, i, rangeEnd, failedBracketOpens, matchedBracketEnds);
      if (labelRes.idx < 0 && !labelRes.sawClose) {
        noCloseBracketBefore = getLineEnd(i);
      }
      const labelEnd = labelRes.idx;
      if (labelEnd > i && labelEnd + 1 < rangeEnd && fullSrc[labelEnd + 1] === '(') {
        if (!failedParenOpens) failedParenOpens = new Set<number>();
        if (!matchedParenEnds) matchedParenEnds = new Map<number, number>();
        const urlRes = findClosingParen(
          fullSrc,
          labelEnd + 1,
          rangeEnd,
          failedParenOpens,
          matchedParenEnds,
        );
        const urlEnd = urlRes.idx;
        if (urlEnd > labelEnd + 1) {
          const urlRaw =
            parseValidatedMarkdownUrlTail(fullSrc, labelEnd + 2, urlEnd, true) ?? '';
          if (urlRaw && (isSafeLiveUrl(urlRaw) || isSafeAnchorUrl(urlRaw))) {
            flushText(i);
            memo.failedBracketOpens = failedBracketOpens;
            memo.failedParenOpens = failedParenOpens;
            memo.matchedBracketEnds = matchedBracketEnds;
            memo.matchedParenEnds = matchedParenEnds;
            memo.backtickRunFailSet = backtickRunFailSet;
            memo.maxBacktickRunSeen = maxBacktickRunSeen;
            const children =
              depth + 1 >= MAX_INLINE_NESTING_DEPTH
                ? [{ type: 'text' as const, start: baseOffset + i + 1, end: baseOffset + labelEnd }]
                : parseInlineSpanRange(
                    fullSrc,
                    i + 1,
                    labelEnd,
                    baseOffset,
                    memo,
                    depth + 1,
                  );
            failedBracketOpens = memo.failedBracketOpens;
            failedParenOpens = memo.failedParenOpens;
            matchedBracketEnds = memo.matchedBracketEnds;
            matchedParenEnds = memo.matchedParenEnds;
            backtickRunFailSet = memo.backtickRunFailSet;
            maxBacktickRunSeen = memo.maxBacktickRunSeen;
            items.push({
              kind: 'node',
              node: {
                type: 'link',
                start: baseOffset + i,
                end: baseOffset + urlEnd + 1,
                href: urlRaw,
                labelStart: baseOffset + i + 1,
                labelEnd: baseOffset + labelEnd,
                children,
              },
            });
            i = urlEnd + 1;
            textStart = i;
            continue;
          }
        }
      }
      if (labelEnd > i + 1 && labelEnd + 1 < rangeEnd && fullSrc[labelEnd + 1] === '{') {
        const colorMatch = matchTextColorAttr(fullSrc, labelEnd + 2, rangeEnd);
        if (colorMatch) {
          flushText(i);
          const closeLen = 2 + colorMatch.attrLen + 1; // `]{color=<name>}`
          memo.failedBracketOpens = failedBracketOpens;
          memo.failedParenOpens = failedParenOpens;
          memo.matchedBracketEnds = matchedBracketEnds;
          memo.matchedParenEnds = matchedParenEnds;
          memo.backtickRunFailSet = backtickRunFailSet;
          memo.maxBacktickRunSeen = maxBacktickRunSeen;
          const children =
            depth + 1 >= MAX_INLINE_NESTING_DEPTH
              ? [{ type: 'text' as const, start: baseOffset + i + 1, end: baseOffset + labelEnd }]
              : parseInlineSpanRange(
                  fullSrc,
                  i + 1,
                  labelEnd,
                  baseOffset,
                  memo,
                  depth + 1,
                );
          failedBracketOpens = memo.failedBracketOpens;
          failedParenOpens = memo.failedParenOpens;
          matchedBracketEnds = memo.matchedBracketEnds;
          matchedParenEnds = memo.matchedParenEnds;
          backtickRunFailSet = memo.backtickRunFailSet;
          maxBacktickRunSeen = memo.maxBacktickRunSeen;
          items.push({
            kind: 'node',
            node: {
              type: 'color',
              start: baseOffset + i,
              end: baseOffset + labelEnd + closeLen,
              openLen: 1,
              closeLen,
              color: colorMatch.color,
              children,
            },
          });
          i = labelEnd + closeLen;
          textStart = i;
          continue;
        }
      }
    }

    // Delimiter runs: `*`, `_`, `~` (Bear 2: 1=`<u>`, 2=`<del>`), `=` (Bear 2: 2=`<mark>`)
    if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
      let run = 1;
      while (i + run < rangeEnd && fullSrc[i + run] === ch) run += 1;
      if (ch === '=' && run !== 2) {
        i += run;
        continue;
      }
      if (ch === '~' && run > 3) {
        i += run;
        continue;
      }
      const prevChar = charBeforeCodePoint(fullSrc, i);
      const highlightColorPrefix =
        ch === '=' && run === 2
          ? matchHighlightColorPrefix(fullSrc, i + run, rangeEnd)
          : null;
      const nextChar = highlightColorPrefix
        ? charAtCodePoint(fullSrc, i + run + highlightColorPrefix.prefixLen, rangeEnd)
        : charAtCodePoint(fullSrc, i + run, rangeEnd);
      const prevWs = isWhitespaceChar(prevChar);
      const nextWs = isWhitespaceChar(nextChar);
      const prevPunct = isPunctChar(prevChar);
      const nextPunct = isPunctChar(nextChar);
      // Bear 2 marker-pen highlights (`==...==`) accept punctuation boundaries (e.g. `==182km/3h/==铺装路` or `==（重点）==字`)
      // while still ignoring spaced `a == b` comparisons.
      const leftFlanking =
        ch === '='
          ? !nextWs && nextChar !== ''
          : !nextWs && (!nextPunct || prevWs || prevPunct);
      const rightFlanking =
        ch === '='
          ? !prevWs && prevChar !== ''
          : !prevWs && (!prevPunct || nextWs || nextPunct);
      let canOpen = false;
      let canClose = false;
      if (ch === '_') {
        canOpen = leftFlanking && (!rightFlanking || prevPunct);
        canClose = rightFlanking && (!leftFlanking || nextPunct);
      } else {
        canOpen = leftFlanking;
        canClose = rightFlanking;
      }
      if (canOpen || canClose) {
        flushText(i);
        items.push({
          kind: 'delim',
          ch,
          start: baseOffset + i,
          end: baseOffset + i + run,
          origLen: run,
          canOpen,
          canClose,
          prevAlnum: ASCII_ALNUM_RE.test(prevChar),
        });
        i += run;
        textStart = i;
        continue;
      }
      i += run;
      continue;
    }

    i += 1;
  }
  flushText(rangeEnd);

  // CommonMark + Bear 2 delimiter matching with doubly-linked stack (O(1) replacement) and openerBottom memoization.
  interface StackNode {
    item: ScanItem;
    prev: StackNode | null;
    next: StackNode | null;
    ord: number;
    depth: number;
  }
  let head: StackNode | null = null;
  let tail: StackNode | null = null;
  for (let idx = 0; idx < items.length; idx += 1) {
    const it = items[idx]!;
    const node: StackNode = {
      item: it,
      prev: tail,
      next: null,
      ord: idx,
      depth: it.kind === 'node' ? computeInlineNodeSubtreeDepth(it.node) : 0,
    };
    if (tail) tail.next = node;
    else head = node;
    tail = node;
  }
  const openerBottom = new Map<string, number>();
  for (let cNode: StackNode | null = head; cNode !== null; cNode = cNode.next) {
    const closer = cNode.item;
    if (
      closer.kind !== 'delim' ||
      !closer.canClose ||
      closer.end <= closer.start
    ) {
      continue;
    }
    const cLenNow = closer.end - closer.start;
    const bottomKey =
      closer.ch === '~'
        ? `~:${Math.min(cLenNow, 3)}`
        : `${closer.ch}:${closer.origLen % 3}:${closer.canOpen ? 1 : 0}`;
    const minOpenerOrd = openerBottom.get(bottomKey) ?? -1;
    let matched = false;
    for (let oNode: StackNode | null = cNode.prev; oNode !== null && oNode.ord > minOpenerOrd; oNode = oNode.prev) {
      const opener = oNode.item;
      if (
        opener.kind !== 'delim' ||
        opener.ch !== closer.ch ||
        !opener.canOpen ||
        opener.end <= opener.start
      ) {
        continue;
      }
      const oLen = opener.end - opener.start;
      const cLen = closer.end - closer.start;
      if (closer.ch === '=' && (oLen !== 2 || cLen !== 2)) continue;
      if (
        closer.ch === '~' &&
        ((oLen === 1 && cLen === 2) || (oLen === 2 && cLen === 1))
      ) {
        continue;
      }
      if (
        (closer.ch === '*' || closer.ch === '_') &&
        (opener.canClose || closer.canOpen) &&
        (opener.origLen + closer.origLen) % 3 === 0 &&
        (opener.origLen % 3 !== 0 || closer.origLen % 3 !== 0)
      ) {
        continue;
      }

      const use =
        closer.ch === '='
          ? 2
          : oLen >= 2 && cLen >= 2
            ? 2
            : 1;

      const innerNodes: LiveInlineNode[] = [];
      let maxInnerDepth = 0;
      for (let k = oNode.next; k !== null && k !== cNode; k = k.next) {
        if (k.depth > maxInnerDepth) maxInnerDepth = k.depth;
        const it = k.item;
        innerNodes.push(
          it.kind === 'node' ? it.node : { type: 'text', start: it.start, end: it.end },
        );
      }
      if (depth + maxInnerDepth + 1 > MAX_INLINE_NESTING_DEPTH) {
        break;
      }

      const spanStart = opener.end - use;
      const spanEnd = closer.start + use;
      const tagType: 'strong' | 'em' | 'u' | 'del' | 'mark' =
        closer.ch === '='
          ? 'mark'
          : closer.ch === '~'
            ? use === 2
              ? 'del'
              : 'u'
            : use === 2
              ? 'strong'
              : 'em';

      const mergedInner = mergeAdjacentText(innerNodes);
      let openLen = use;
      let highlightColor: HighlightColor | undefined;
      if (tagType === 'mark') {
        const innerRawStart = spanStart + use - baseOffset;
        const innerRawEnd = closer.start - baseOffset;
        const colorMatch = matchHighlightColorPrefix(
          fullSrc,
          innerRawStart,
          innerRawEnd,
        );
        if (colorMatch && innerRawStart + colorMatch.prefixLen < innerRawEnd) {
          const first = mergedInner[0];
          const prefixRawStart = spanStart + use;
          const prefixRawEnd = prefixRawStart + colorMatch.prefixLen;
          if (
            first?.type === 'text' &&
            first.start === prefixRawStart &&
            first.end >= prefixRawEnd
          ) {
            if (first.end === prefixRawEnd) {
              mergedInner.shift();
            } else {
              mergedInner[0] = { ...first, start: prefixRawEnd };
            }
            openLen = use + colorMatch.prefixLen;
            highlightColor = colorMatch.color;
          }
        }
      }

      const wrapped: LiveInlineNode = {
        type: tagType,
        start: spanStart,
        end: spanEnd,
        openLen,
        closeLen: use,
        ...(highlightColor ? { color: highlightColor } : {}),
        children: mergedInner,
      };

      opener.end -= use;
      closer.start += use;
      const removeOpener = opener.end <= opener.start;
      const removeCloser = closer.start >= closer.end;
      const leftN = removeOpener ? oNode.prev : oNode;
      const rightN = removeCloser ? cNode.next : cNode;
      const wNode: StackNode = {
        item: { kind: 'node', node: wrapped },
        prev: leftN,
        next: rightN,
        ord: oNode.ord,
        depth: maxInnerDepth + 1,
      };
      if (leftN) leftN.next = wNode;
      else head = wNode;
      if (rightN) rightN.prev = wNode;
      else tail = wNode;
      cNode = wNode;
      const leftBound = removeOpener ? oNode.ord : oNode.ord + 1;
      if (openerBottom.size > 0) {
        for (const [k, v] of openerBottom) {
          if (v >= leftBound) openerBottom.set(k, Math.max(-1, leftBound - 1));
        }
      }
      matched = true;
      break;
    }
    if (!matched) {
      openerBottom.set(bottomKey, cNode.prev ? cNode.prev.ord : -1);
    }
  }

  const out: LiveInlineNode[] = [];
  for (let n: StackNode | null = head; n !== null; n = n.next) {
    const item = n.item;
    if (item.kind === 'node') {
      out.push(item.node);
    } else if (item.end > item.start) {
      if (item.canOpen && !item.canClose && !item.prevAlnum) {
        out.push({ type: 'unclosed', start: item.start, end: item.end });
      } else {
        out.push({ type: 'text', start: item.start, end: item.end });
      }
    }
  }
  return mergeAdjacentText(out);
}

interface TagPillSpan {
  start: number;
  end: number;
  path: string;
}

function splitTextByTagPills(
  nodes: LiveInlineNode[],
  pills: ReadonlyArray<TagPillSpan>,
  cursorState: { idx: number } = { idx: 0 },
): LiveInlineNode[] {
  if (pills.length === 0 || cursorState.idx >= pills.length) return nodes;
  const out: LiveInlineNode[] = [];
  for (const node of nodes) {
    if (cursorState.idx >= pills.length) {
      out.push(node);
      continue;
    }
    if (node.type === 'text') {
      while (cursorState.idx < pills.length && pills[cursorState.idx]!.end <= node.start) {
        cursorState.idx += 1;
      }
      let cursor = node.start;
      let emitted = false;
      while (cursorState.idx < pills.length) {
        const pill = pills[cursorState.idx]!;
        if (pill.start >= node.end) break;
        if (pill.start >= cursor && pill.end <= node.end) {
          if (pill.start > cursor) {
            out.push({ type: 'text', start: cursor, end: pill.start });
          }
          out.push({
            type: 'hashtag',
            start: pill.start,
            end: pill.end,
            path: pill.path,
          });
          cursor = pill.end;
          emitted = true;
          cursorState.idx += 1;
        } else if (pill.end <= node.end) {
          cursorState.idx += 1;
        } else {
          break;
        }
      }
      if (!emitted) {
        out.push(node);
      } else if (cursor < node.end) {
        out.push({ type: 'text', start: cursor, end: node.end });
      }
    } else if (
      node.type === 'strong' ||
      node.type === 'em' ||
      node.type === 'u' ||
      node.type === 'del' ||
      node.type === 'mark' ||
      node.type === 'color'
    ) {
      out.push({ ...node, children: splitTextByTagPills(node.children, pills, cursorState) });
    } else {
      out.push(node);
    }
  }
  return out;
}

function buildVisualTagPills(
  src: string,
  baseOffset: number,
  rangeStart: number,
  rangeEnd: number,
): TagPillSpan[] {
  const parsed = parseInlineTags(src);
  const valid = new Set(parsed.tags);
  return parsed.spans
    .filter((s) => valid.has(s.path) && s.start >= rangeStart && s.end <= rangeEnd)
    .map((s) => {
      let visualEnd = s.end;
      // Keep trailing `/` or `／` inside the live pill while typing nested tags (`#123/`).
      if (!s.closed) {
        while (
          visualEnd < rangeEnd &&
          (src[visualEnd] === '/' || src[visualEnd] === '／')
        ) {
          visualEnd += 1;
        }
      }
      return {
        start: baseOffset + s.start,
        end: baseOffset + visualEnd,
        path: s.path,
      };
    });
}

export function parseInlineLiveTokens(
  src: string,
  baseOffset = 0,
  options?: {
    rangeStart?: number;
    rangeEnd?: number;
    tagPills?: ReadonlyArray<TagPillSpan>;
    memo?: InlineScanMemo;
  },
): LiveInlineNode[] {
  const start = options?.rangeStart ?? 0;
  const end = options?.rangeEnd ?? src.length;
  const rawNodes = parseInlineSpanRange(src, start, end, baseOffset, options?.memo);
  if (!options?.tagPills) {
    return splitTextByTagPills(rawNodes, buildVisualTagPills(src, baseOffset, start, end));
  }
  const rawPills = options.tagPills;
  let sorted = true;
  for (let i = 1; i < rawPills.length; i += 1) {
    const prev = rawPills[i - 1]!;
    const cur = rawPills[i]!;
    if (cur.start < prev.start || (cur.start === prev.start && cur.end < prev.end)) {
      sorted = false;
      break;
    }
  }
  const orderedPills = sorted
    ? rawPills
    : [...rawPills].sort((a, b) => a.start - b.start || a.end - b.end);
  return splitTextByTagPills(rawNodes, orderedPills);
}

function compileInlineNodesToDom(
  nodes: LiveInlineNode[],
  raw: string,
  selStart: number,
  selEnd: number,
  forceRevealed = false,
  revealMarkSyntax = true,
): ActiveDomNode[] {
  const out: ActiveDomNode[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out.push({
          type: 'leaf',
          kind: 'text',
          rawStart: node.start,
          rawEnd: node.end,
          text: raw.slice(node.start, node.end),
        });
        break;
      case 'unclosed':
        out.push({
          type: 'leaf',
          kind: 'syntax',
          rawStart: node.start,
          rawEnd: node.end,
          text: raw.slice(node.start, node.end),
        });
        break;
      case 'hashtag':
        out.push({
          type: 'leaf',
          kind: 'hashtag',
          rawStart: node.start,
          rawEnd: node.end,
          text: raw.slice(node.start, node.end),
          target: node.path,
        });
        break;
      case 'comment': {
        const revealed =
          revealMarkSyntax &&
          (forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd));
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'comment',
            rawStart: node.start,
            rawEnd: node.end,
            text: raw.slice(node.start, node.end),
          });
        }
        break;
      }
      case 'escape': {
        const revealed =
          revealMarkSyntax &&
          (forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd));
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.start,
            rawEnd: node.charStart,
            text: raw.slice(node.start, node.charStart),
          });
        }
        out.push({
          type: 'leaf',
          kind: 'text',
          rawStart: node.charStart,
          rawEnd: node.charEnd,
          text: raw.slice(node.charStart, node.charEnd),
        });
        break;
      }
      case 'math': {
        const revealed =
          revealMarkSyntax &&
          (forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd));
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.start,
            rawEnd: node.innerStart,
            text: raw.slice(node.start, node.innerStart),
          });
          out.push({
            type: 'leaf',
            kind: 'text',
            rawStart: node.innerStart,
            rawEnd: node.innerEnd,
            text: raw.slice(node.innerStart, node.innerEnd),
          });
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.innerEnd,
            rawEnd: node.end,
            text: raw.slice(node.innerEnd, node.end),
          });
        } else {
          out.push({
            type: 'leaf',
            kind: 'math',
            rawStart: node.start,
            rawEnd: node.end,
            text: raw.slice(node.innerStart, node.innerEnd),
            mathTex: raw.slice(node.innerStart, node.innerEnd),
            atomic: true,
          });
        }
        break;
      }
      case 'code': {
        const revealed =
          revealMarkSyntax &&
          (forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd));
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.start,
            rawEnd: node.innerStart,
            text: raw.slice(node.start, node.innerStart),
          });
        }
        out.push({
          type: 'wrap',
          tag: 'code',
          rawStart: node.innerStart,
          rawEnd: node.innerEnd,
          children: [
            {
              type: 'leaf',
              kind: 'code',
              rawStart: node.innerStart,
              rawEnd: node.innerEnd,
              text: raw.slice(node.innerStart, node.innerEnd),
            },
          ],
        });
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.innerEnd,
            rawEnd: node.end,
            text: raw.slice(node.innerEnd, node.end),
          });
        }
        break;
      }
      case 'strong':
      case 'em':
      case 'u':
      case 'del':
      case 'mark':
      case 'color': {
        const revealed = !revealMarkSyntax
          ? false
          : forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd);
        const openEnd = node.start + node.openLen;
        const closeStart = node.end - node.closeLen;
        const soleChild = node.children.length === 1 ? node.children[0] : undefined;
        const contiguousSameRunChild =
          node.type !== 'color' &&
          Boolean(soleChild) &&
          (soleChild!.type === 'strong' ||
            soleChild!.type === 'em' ||
            soleChild!.type === 'u' ||
            soleChild!.type === 'del' ||
            soleChild!.type === 'mark') &&
          soleChild!.start === openEnd &&
          soleChild!.end === closeStart &&
          raw[node.start] === raw[soleChild!.start];
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.start,
            rawEnd: openEnd,
            text: raw.slice(node.start, openEnd),
          });
        }
        out.push({
          type: 'wrap',
          tag: node.type === 'color' ? 'span' : node.type,
          ...(node.type === 'mark' && node.color ? { highlightColor: node.color } : {}),
          ...(node.type === 'color' ? { textColor: node.color } : {}),
          rawStart: openEnd,
          rawEnd: closeStart,
          children: revealed
            ? compileInlineWithAnchors(
                node.children,
                raw,
                selStart,
                selEnd,
                openEnd,
                closeStart,
                { forceRevealed: contiguousSameRunChild, isNested: true, revealMarkSyntax },
              )
            : compileInlineNodesToDom(node.children, raw, selStart, selEnd, false, revealMarkSyntax),
        });
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: closeStart,
            rawEnd: node.end,
            text: raw.slice(closeStart, node.end),
          });
        }
        break;
      }
      case 'link': {
        const revealed =
          revealMarkSyntax &&
          (forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd));
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.start,
            rawEnd: node.labelStart,
            text: raw.slice(node.start, node.labelStart),
          });
        }
        out.push({
          type: 'wrap',
          tag: 'a',
          href: node.href,
          title: node.href,
          rawStart: node.labelStart,
          rawEnd: node.labelEnd,
          children: revealed
            ? compileInlineWithAnchors(
                node.children,
                raw,
                selStart,
                selEnd,
                node.labelStart,
                node.labelEnd,
                { isNested: true, revealMarkSyntax },
              )
            : compileInlineNodesToDom(node.children, raw, selStart, selEnd, false, revealMarkSyntax),
        });
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.labelEnd,
            rawEnd: node.end,
            text: raw.slice(node.labelEnd, node.end),
          });
        }
        break;
      }
      case 'wikilink': {
        const revealed =
          revealMarkSyntax &&
          (forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd));
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.start,
            rawEnd: node.innerStart,
            text: raw.slice(node.start, node.innerStart),
          });
        }
        out.push({
          type: 'leaf',
          kind: 'wikilink',
          rawStart: node.innerStart,
          rawEnd: node.innerEnd,
          text: revealed ? raw.slice(node.innerStart, node.innerEnd) : node.alias,
          target: node.target,
        });
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.innerEnd,
            rawEnd: node.end,
            text: raw.slice(node.innerEnd, node.end),
          });
        }
        break;
      }
      case 'footnoteRef': {
        const revealed =
          revealMarkSyntax &&
          (forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd));
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'footnoteRef',
            rawStart: node.start,
            rawEnd: node.end,
            text: raw.slice(node.start, node.end),
            target: node.id,
          });
        } else {
          out.push({
            type: 'leaf',
            kind: 'footnoteRef',
            rawStart: node.start,
            rawEnd: node.end,
            text: `[${node.id}]`,
            target: node.id,
            atomic: true,
          });
        }
        break;
      }
      case 'imageRef': {
        const revealed =
          revealMarkSyntax &&
          (forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd));
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.start,
            rawEnd: node.altStart,
            text: raw.slice(node.start, node.altStart),
          });
          out.push({
            type: 'leaf',
            kind: 'imageRef',
            rawStart: node.altStart,
            rawEnd: node.altEnd,
            text: raw.slice(node.altStart, node.altEnd),
          });
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.altEnd,
            rawEnd: node.end,
            text: raw.slice(node.altEnd, node.end),
          });
        } else if (isSafeLiveUrl(node.src)) {
          out.push({
            type: 'leaf',
            kind: 'imageRef',
            rawStart: node.start,
            rawEnd: node.end,
            text: '',
            atomic: true,
            imageSrc: node.src,
            imageAlt: node.alt,
            imageWidth: node.width,
          });
        } else {
          out.push({
            type: 'leaf',
            kind: 'imageRef',
            rawStart: node.altStart,
            rawEnd: node.altEnd,
            text: raw.slice(node.altStart, node.altEnd),
          });
        }
        break;
      }
    }
  }
  return out;
}

function compileInlineWithAnchors(
  nodes: LiveInlineNode[],
  raw: string,
  selStart: number,
  selEnd: number,
  segStart: number,
  segEnd: number,
  options?: { forceRevealed?: boolean; isNested?: boolean; revealMarkSyntax?: boolean },
): ActiveDomNode[] {
  const out: ActiveDomNode[] = [];
  const childForced = Boolean(options?.forceRevealed && nodes.length === 1);
  const revealMarkSyntax = options?.revealMarkSyntax ?? true;

  const appendTrailingZwspIfNeeded = (
    pos: number,
    hasNextPlainTextAtPos: boolean,
  ) => {
    if (hasNextPlainTextAtPos) return;
    const last = out[out.length - 1];
    if (last?.type === 'leaf' && last.kind === 'zwsp' && last.rawStart === pos)
      return;
    out.push({
      type: 'leaf',
      kind: 'zwsp',
      rawStart: pos,
      rawEnd: pos,
      text: '\u200B',
    });
  };

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    const next = nodes[i + 1];
    const hasPlainBefore = (() => {
      const prev = out[out.length - 1];
      return (
        prev?.type === 'leaf' &&
        prev.kind === 'text' &&
        prev.rawEnd === node.start
      );
    })();
    const hasPlainAfter = next?.type === 'text' && next.start === node.end;
    const nodeRevealed =
      revealMarkSyntax &&
      (childForced || isTokenRevealed(node.start, node.end, selStart, selEnd));

    const isFoldedHiddenWrap =
      (node.type === 'strong' ||
        node.type === 'em' ||
        node.type === 'u' ||
        node.type === 'del' ||
        node.type === 'mark' ||
        node.type === 'color' ||
        node.type === 'code' ||
        node.type === 'math' ||
        node.type === 'link' ||
        node.type === 'wikilink' ||
        node.type === 'imageRef' ||
        node.type === 'footnoteRef' ||
        node.type === 'comment') &&
      !nodeRevealed;

    const isFoldedEscape = node.type === 'escape' && !nodeRevealed;

    if ((isFoldedHiddenWrap || isFoldedEscape) && !hasPlainBefore) {
      const prev = out[out.length - 1];
      if (
        !(
          prev?.type === 'leaf' &&
          prev.kind === 'zwsp' &&
          prev.rawStart === node.start
        )
      ) {
        out.push({
          type: 'leaf',
          kind: 'zwsp',
          rawStart: node.start,
          rawEnd: node.start,
          text: '\u200B',
        });
      }
    }

    out.push(
      ...compileInlineNodesToDom([node], raw, selStart, selEnd, childForced, revealMarkSyntax),
    );

    if (isFoldedHiddenWrap) {
      appendTrailingZwspIfNeeded(node.end, hasPlainAfter);
    }
  }

  if (!options?.isNested) {
    if (out.length === 0) {
      out.push({
        type: 'leaf',
        kind: 'zwsp',
        rawStart: segStart,
        rawEnd: segStart,
        text: '\u200B',
      });
    } else if (segEnd > segStart && raw.slice(segStart, segEnd).endsWith('\n')) {
      const last = out[out.length - 1];
      if (
        !(
          last?.type === 'leaf' &&
          last.kind === 'zwsp' &&
          last.rawStart === segEnd
        )
      ) {
        out.push({
          type: 'leaf',
          kind: 'zwsp',
          rawStart: segEnd,
          rawEnd: segEnd,
          text: '\u200B',
        });
      }
    }
  }

  return out;
}

function serializeSignature(nodes: ActiveDomNode[], extra: string): string {
  const parts: string[] = [extra];
  const walk = (list: ActiveDomNode[]) => {
    for (const n of list) {
      if (n.type === 'leaf') {
        parts.push(`${n.kind}:${n.rawStart}-${n.rawEnd}:${n.text}`);
      } else {
        parts.push(`<${n.tag}:${n.rawStart}-${n.rawEnd}:${n.href ?? ''}:${n.highlightColor ?? ''}:${n.textColor ?? ''}:${n.className ?? ''}>`);
        walk(n.children);
        parts.push(`</${n.tag}>`);
      }
    }
  };
  walk(nodes);
  return parts.join('|');
}

function splitLineRecords(
  raw: string,
): Array<{ start: number; end: number; hasNewline: boolean }> {
  const lines: Array<{ start: number; end: number; hasNewline: boolean }> = [];
  let cursor = 0;
  while (cursor <= raw.length) {
    const nl = raw.indexOf('\n', cursor);
    if (nl < 0) {
      lines.push({ start: cursor, end: raw.length, hasNewline: false });
      break;
    }
    lines.push({ start: cursor, end: nl, hasNewline: true });
    cursor = nl + 1;
    if (cursor === raw.length) {
      lines.push({ start: cursor, end: cursor, hasNewline: false });
      break;
    }
  }
  return lines;
}

export function compileActiveBlockSegments(
  raw: string,
  selStart: number,
  selEnd: number,
  options?: { revealMarkSyntax?: boolean; revealInlineSyntax?: boolean },
): ActiveBlockRenderModel {
  const s = Math.max(0, Math.min(selStart, raw.length));
  const e = Math.max(0, Math.min(selEnd, raw.length));
  const revealMarkSyntax = options?.revealInlineSyntax ?? options?.revealMarkSyntax ?? true;
  const allPills = buildVisualTagPills(raw, 0, 0, raw.length);

  const firstLine = raw.split('\n')[0] ?? '';

  // 1. Fenced or indented code block
  const fenceBounds = inspectActiveCodeFenceBounds(raw);
  if (fenceBounds) {
    const nodes: ActiveDomNode[] = [];
    if (!revealMarkSyntax) {
      const bodyRaw = raw.slice(fenceBounds.bodyStart, fenceBounds.bodyEnd);
      const bodyLines = splitLineRecords(bodyRaw);
      for (let li = 0; li < bodyLines.length; li += 1) {
        const rec = bodyLines[li]!;
        const absStart = fenceBounds.bodyStart + rec.start;
        const absEnd = fenceBounds.bodyStart + rec.end;
        const lineStr = bodyRaw.slice(rec.start, rec.end);
        if (rec.end > rec.start) {
          const toks = tokenizeCodeLine(lineStr, fenceBounds.lang);
          let cursor = absStart;
          for (const tok of toks) {
            if (!tok.text) continue;
            const tokEnd = cursor + tok.text.length;
            nodes.push({
              type: 'leaf',
              kind: 'text',
              rawStart: cursor,
              rawEnd: tokEnd,
              text: tok.text,
              ...(tok.kind !== 'plain' ? { extraClass: `qe-tok-${tok.kind}` } : {}),
            });
            cursor = tokEnd;
          }
        } else {
          nodes.push({
            type: 'leaf',
            kind: 'zwsp',
            rawStart: absStart,
            rawEnd: absEnd,
            text: '\u200B',
          });
        }
        if (rec.hasNewline) {
          nodes.push({
            type: 'leaf',
            kind: 'text',
            rawStart: absEnd,
            rawEnd: absEnd + 1,
            text: '\n',
          });
        }
      }
      if (nodes.length === 0) {
        nodes.push({
          type: 'leaf',
          kind: 'zwsp',
          rawStart: fenceBounds.bodyStart,
          rawEnd: fenceBounds.bodyStart,
          text: '\u200B',
        });
      }
      return {
        kind: 'code',
        nodes,
        signature: serializeSignature(nodes, `code:clean:${fenceBounds.lang}`),
      };
    }

    const marker = fenceBounds.marker;
    const lines = splitLineRecords(raw);
    let lastNonEmptyIdx = lines.length - 1;
    while (
      lastNonEmptyIdx > 0 &&
      raw.slice(lines[lastNonEmptyIdx]!.start, lines[lastNonEmptyIdx]!.end).replace(/\r$/, '') === ''
    ) {
      lastNonEmptyIdx -= 1;
    }
    for (let li = 0; li < lines.length; li += 1) {
      const rec = lines[li]!;
      const lineStr = raw.slice(rec.start, rec.end);
      const isFence =
        li === 0 || (li === lastNonEmptyIdx && isFenceCloseLine(lineStr.replace(/\r$/, ''), marker));
      if (rec.end > rec.start) {
        nodes.push({
          type: 'leaf',
          kind: isFence ? 'syntax' : 'text',
          rawStart: rec.start,
          rawEnd: rec.end,
          text: lineStr,
        });
      }
      if (rec.hasNewline) {
        nodes.push({
          type: 'leaf',
          kind: 'text',
          rawStart: rec.end,
          rawEnd: rec.end + 1,
          text: '\n',
        });
      } else if (rec.start === rec.end) {
        nodes.push({
          type: 'leaf',
          kind: 'zwsp',
          rawStart: rec.start,
          rawEnd: rec.start,
          text: '\u200B',
        });
      }
    }
    return { kind: 'code', nodes, signature: serializeSignature(nodes, 'code:sym') };
  }

  // 1a. Display math block (`$$...$$` or fenced `$$\n...\n$$`)
  const mathBounds = inspectActiveMathFenceBounds(raw);
  if (mathBounds) {
    const nodes: ActiveDomNode[] = [];
    if (!revealMarkSyntax) {
      const bodyRaw = raw.slice(mathBounds.bodyStart, mathBounds.bodyEnd);
      const bodyLines = splitLineRecords(bodyRaw);
      for (let li = 0; li < bodyLines.length; li += 1) {
        const rec = bodyLines[li]!;
        const absStart = mathBounds.bodyStart + rec.start;
        const absEnd = mathBounds.bodyStart + rec.end;
        const lineStr = bodyRaw.slice(rec.start, rec.end);
        if (rec.end > rec.start) {
          nodes.push({
            type: 'leaf',
            kind: 'text',
            rawStart: absStart,
            rawEnd: absEnd,
            text: lineStr,
          });
        } else {
          nodes.push({
            type: 'leaf',
            kind: 'zwsp',
            rawStart: absStart,
            rawEnd: absEnd,
            text: '\u200B',
          });
        }
        if (rec.hasNewline) {
          nodes.push({
            type: 'leaf',
            kind: 'text',
            rawStart: absEnd,
            rawEnd: absEnd + 1,
            text: '\n',
          });
        }
      }
      if (nodes.length === 0) {
        nodes.push({
          type: 'leaf',
          kind: 'zwsp',
          rawStart: mathBounds.bodyStart,
          rawEnd: mathBounds.bodyStart,
          text: '\u200B',
        });
      }
      return {
        kind: 'math',
        nodes,
        signature: serializeSignature(nodes, 'math:clean'),
      };
    }
    const lines = splitLineRecords(raw);
    for (let li = 0; li < lines.length; li += 1) {
      const rec = lines[li]!;
      const lineStr = raw.slice(rec.start, rec.end);
      const isFence =
        !mathBounds.isSingleLine &&
        (li === 0 || (li === lines.length - 1 && MATH_FENCE_RE.test(lineStr)));
      if (rec.end > rec.start) {
        nodes.push({
          type: 'leaf',
          kind: isFence ? 'syntax' : 'text',
          rawStart: rec.start,
          rawEnd: rec.end,
          text: lineStr,
        });
      }
      if (rec.hasNewline) {
        nodes.push({
          type: 'leaf',
          kind: 'text',
          rawStart: rec.end,
          rawEnd: rec.end + 1,
          text: '\n',
        });
      } else if (rec.start === rec.end) {
        nodes.push({
          type: 'leaf',
          kind: 'zwsp',
          rawStart: rec.start,
          rawEnd: rec.start,
          text: '\u200B',
        });
      }
    }
    return { kind: 'math', nodes, signature: serializeSignature(nodes, 'math:sym') };
  }

  // 1b. Indented 4-space / tab code block
  const allIndentedLines = splitLineRecords(raw);
  const isIndentedCode =
    allIndentedLines.some((r) => r.end > r.start && raw.slice(r.start, r.end).trim().length > 0) &&
    allIndentedLines.every((r) => {
      const ls = raw.slice(r.start, r.end);
      return ls.trim().length === 0 || /^(?: {4}|\t)/.test(ls);
    });
  if (isIndentedCode) {
    const nodes: ActiveDomNode[] = [];
    for (let li = 0; li < allIndentedLines.length; li += 1) {
      const rec = allIndentedLines[li]!;
      const lineStr = raw.slice(rec.start, rec.end);
      const indentMatch = /^(?: {4}|\t)/.exec(lineStr);
      const indentLen = !revealMarkSyntax && indentMatch ? indentMatch[0].length : 0;
      if (revealMarkSyntax && indentMatch) {
        nodes.push({
          type: 'leaf',
          kind: 'syntax',
          rawStart: rec.start,
          rawEnd: rec.start + indentMatch[0].length,
          text: indentMatch[0],
        });
      }
      const bodyStart = rec.start + (indentMatch ? indentMatch[0].length : 0);
      const bodyStr = lineStr.slice(indentMatch ? indentMatch[0].length : 0);
      if (bodyStr.length > 0) {
        const toks = tokenizeCodeLine(bodyStr, '');
        let cursor = bodyStart;
        for (const tok of toks) {
          if (!tok.text) continue;
          const tokEnd = cursor + tok.text.length;
          nodes.push({
            type: 'leaf',
            kind: 'text',
            rawStart: cursor,
            rawEnd: tokEnd,
            text: tok.text,
            ...(!revealMarkSyntax && tok.kind !== 'plain' ? { extraClass: `qe-tok-${tok.kind}` } : {}),
          });
          cursor = tokEnd;
        }
      } else if (indentLen > 0 || rec.start === rec.end) {
        nodes.push({
          type: 'leaf',
          kind: 'zwsp',
          rawStart: bodyStart,
          rawEnd: bodyStart,
          text: '\u200B',
        });
      }
      if (rec.hasNewline) {
        nodes.push({
          type: 'leaf',
          kind: 'text',
          rawStart: rec.end,
          rawEnd: rec.end + 1,
          text: '\n',
        });
      }
    }
    return {
      kind: 'code',
      nodes,
      signature: serializeSignature(nodes, `code-indented:${revealMarkSyntax ? 'sym' : 'clean'}`),
    };
  }

  // 1c. Footnote definition block (`[^id]: body`)
  const scanMemo = createInlineScanMemo();
  const fnDefMatch = FOOTNOTE_DEF_PREFIX_RE.exec(firstLine);
  if (fnDefMatch && !revealMarkSyntax) {
    const prefixLen = fnDefMatch[1]!.length;
    const fnId = fnDefMatch[2]!;
    const nodes: ActiveDomNode[] = [
      {
        type: 'leaf',
        kind: 'footnoteDefPrefix',
        rawStart: 0,
        rawEnd: prefixLen,
        text: `[^${fnId}]`,
        target: fnId,
        atomic: true,
      },
    ];
    if (prefixLen < raw.length) {
      const bodyTokens = parseInlineLiveTokens(raw, 0, {
        rangeStart: prefixLen,
        rangeEnd: raw.length,
        tagPills: sliceSortedPills(allPills, prefixLen, raw.length),
        memo: scanMemo,
      });
      nodes.push(
        ...compileInlineWithAnchors(bodyTokens, raw, s, e, prefixLen, raw.length, {
          revealMarkSyntax: false,
        }),
      );
    } else {
      nodes.push({
        type: 'leaf',
        kind: 'zwsp',
        rawStart: prefixLen,
        rawEnd: prefixLen,
        text: '\u200B',
      });
    }
    return {
      kind: 'footnote',
      nodes,
      signature: serializeSignature(nodes, `footnote:clean:${fnId}`),
    };
  }

  // 2. Heading block
  const heading = inspectActiveHeadingPrefix(raw);
  if (heading) {
    const nl = raw.indexOf('\n');
    const firstLineEnd = nl < 0 ? raw.length : nl;
    const minSel = Math.min(s, e);
    const prefixHidden = !revealMarkSyntax || minSel >= heading.prefixLen;
    const emptyHeading = prefixHidden && raw.length === heading.prefixLen;
    const nodes: ActiveDomNode[] = [];

    if (!prefixHidden) {
      nodes.push({
        type: 'leaf',
        kind: 'syntax',
        rawStart: 0,
        rawEnd: heading.prefixLen,
        text: raw.slice(0, heading.prefixLen),
      });
    }

    const bodyTokens = parseInlineLiveTokens(raw, 0, {
      rangeStart: heading.prefixLen,
      rangeEnd: firstLineEnd,
      tagPills: sliceSortedPills(allPills, heading.prefixLen, firstLineEnd),
      memo: scanMemo,
    });
    nodes.push(
      ...compileInlineWithAnchors(
        bodyTokens,
        raw,
        s,
        e,
        heading.prefixLen,
        firstLineEnd,
        { revealMarkSyntax },
      ),
    );

    if (nl >= 0) {
      nodes.push({
        type: 'leaf',
        kind: 'text',
        rawStart: nl,
        rawEnd: nl + 1,
        text: '\n',
      });
      if (nl + 1 < raw.length) {
        const restTokens = parseInlineLiveTokens(raw, 0, {
          rangeStart: nl + 1,
          rangeEnd: raw.length,
          tagPills: sliceSortedPills(allPills, nl + 1, raw.length),
          memo: scanMemo,
        });
        nodes.push(
          ...compileInlineWithAnchors(restTokens, raw, s, e, nl + 1, raw.length, { revealMarkSyntax }),
        );
      } else {
        nodes.push({
          type: 'leaf',
          kind: 'zwsp',
          rawStart: raw.length,
          rawEnd: raw.length,
          text: '\u200B',
        });
      }
    }

    return {
      kind: 'heading',
      headingLevel: heading.level,
      headingPrefixLen: heading.prefixLen,
      emptyHeading,
      nodes,
      signature: serializeSignature(
        nodes,
        `h${heading.level}:${prefixHidden ? 'hide' : 'show'}:${emptyHeading ? 'empty' : 'body'}`,
      ),
    };
  }

  // 3. Quote / List (bullet, ordered, todo) / Paragraph
  const isQuote = QUOTE_PREFIX_RE.test(firstLine);
  const isTodo = TODO_TOP_RE.test(firstLine);
  const olMatch = OL_TOP_RE.test(firstLine);
  const isList = isTodo || olMatch || LIST_TOP_PREFIX_RE.test(firstLine);
  const kind: ActiveBlockRenderModel['kind'] = isQuote
    ? 'quote'
    : isList
      ? 'list'
      : 'paragraph';

  const lines = splitLineRecords(raw);
  const nodes: ActiveDomNode[] = [];
  for (let li = 0; li < lines.length; li += 1) {
    const rec = lines[li]!;
    const lineStr = raw.slice(rec.start, rec.end);
    let bodyStart = rec.start;
    let isLineTodoChecked = false;
    if (isQuote) {
      const m = QUOTE_PREFIX_RE.exec(lineStr);
      if (m) {
        // Bear-style live blockquote: hide `>` even in active edit mode, keeping only the straight vertical bar.
        bodyStart = rec.start + m[1]!.length;
      }
    } else if (isList) {
      const m = LIST_TOP_PREFIX_RE.exec(lineStr);
      if (m) {
        const prefix = m[1]!;
        const isLineTodo = TODO_TOP_RE.test(lineStr);
        isLineTodoChecked = isLineTodo && /\[[xX]\]/.test(prefix);
        if (!revealMarkSyntax) {
          const isLineOrdered = OL_TOP_RE.test(lineStr);
          if (isLineTodo) {
            nodes.push({
              type: 'leaf',
              kind: isLineTodoChecked ? 'todoBoxChecked' : 'todoBox',
              rawStart: rec.start,
              rawEnd: rec.start + prefix.length,
              text: '',
            });
          } else if (isLineOrdered) {
            nodes.push({
              type: 'leaf',
              kind: 'orderedMarker',
              rawStart: rec.start,
              rawEnd: rec.start + prefix.length,
              text: prefix,
              atomic: true,
            });
          } else {
            nodes.push({
              type: 'leaf',
              kind: 'bullet',
              rawStart: rec.start,
              rawEnd: rec.start + prefix.length,
              text: '',
            });
          }
        } else {
          nodes.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: rec.start,
            rawEnd: rec.start + prefix.length,
            text: prefix,
          });
        }
        bodyStart = rec.start + prefix.length;
      }
    }

    if (bodyStart < rec.end) {
      const lineTokens = parseInlineLiveTokens(raw, 0, {
        rangeStart: bodyStart,
        rangeEnd: rec.end,
        tagPills: sliceSortedPills(allPills, bodyStart, rec.end),
        memo: scanMemo,
      });
      const lineNodes = compileInlineWithAnchors(
        lineTokens,
        raw,
        s,
        e,
        bodyStart,
        rec.end,
        { revealMarkSyntax },
      );
      if (isLineTodoChecked && lineNodes.length > 0) {
        nodes.push({
          type: 'wrap',
          tag: 'span',
          className: 'qe-active-todo-checked',
          rawStart: bodyStart,
          rawEnd: rec.end,
          children: lineNodes,
        });
      } else {
        nodes.push(...lineNodes);
      }
    } else if (rec.start === rec.end || bodyStart === rec.end) {
      nodes.push({
        type: 'leaf',
        kind: 'zwsp',
        rawStart: bodyStart,
        rawEnd: bodyStart,
        text: '\u200B',
      });
    }

    if (rec.hasNewline) {
      nodes.push({
        type: 'leaf',
        kind: 'text',
        rawStart: rec.end,
        rawEnd: rec.end + 1,
        text: '\n',
      });
    }
  }

  return {
    kind,
    ordered: olMatch || undefined,
    todo: isTodo || undefined,
    nodes,
    signature: serializeSignature(nodes, `${isTodo ? 'todo' : kind}:${revealMarkSyntax ? 'sym' : 'clean'}`),
  };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function prevCharOffset(str: string, pos: number): number {
  if (pos <= 0) return 0;
  let next = pos - 1;
  if (
    next > 0 &&
    isLowSurrogate(str.charCodeAt(next)) &&
    isHighSurrogate(str.charCodeAt(next - 1))
  ) {
    next -= 1;
  }
  return next;
}

function nextCharOffset(str: string, pos: number): number {
  if (pos >= str.length) return str.length;
  let next = pos + 1;
  if (
    next < str.length &&
    isHighSurrogate(str.charCodeAt(pos)) &&
    isLowSurrogate(str.charCodeAt(next))
  ) {
    next += 1;
  }
  return next;
}

function findAtomicTokenAt(
  raw: string,
  pos: number,
  edge: 'start' | 'end',
): { start: number; end: number } | null {
  const lineStart = pos > 0 ? raw.lastIndexOf('\n', pos - 1) + 1 : 0;
  const nl = raw.indexOf('\n', lineStart);
  const lineEnd = nl < 0 ? raw.length : nl;
  const tokens = parseInlineLiveTokens(raw, 0, { rangeStart: lineStart, rangeEnd: lineEnd });
  let hit: { start: number; end: number } | null = null;
  const walk = (list: LiveInlineNode[]) => {
    for (const n of list) {
      if (
        (n.type === 'footnoteRef' || n.type === 'imageRef' || n.type === 'comment' || n.type === 'math') &&
        (edge === 'end' ? n.end === pos : n.start === pos)
      ) {
        hit = { start: n.start, end: n.end };
        return;
      }
      if ('children' in n) walk(n.children);
    }
  };
  walk(tokens);
  return hit;
}

export function applyLiveBackspace(
  raw: string,
  selStart: number,
  selEnd: number,
  options?: { revealMarkSyntax?: boolean },
): LiveSelectionState {
  const revealMarkSyntax = options?.revealMarkSyntax ?? true;
  const fence = !revealMarkSyntax
    ? inspectActiveCodeFenceBounds(raw) ?? inspectActiveMathFenceBounds(raw)
    : null;
  if (fence) {
    const s = Math.max(fence.bodyStart, Math.min(Math.min(selStart, selEnd), fence.bodyEnd));
    const e = Math.max(fence.bodyStart, Math.min(Math.max(selStart, selEnd), fence.bodyEnd));
    if (s < e) {
      return { raw: raw.slice(0, s) + raw.slice(e), selStart: s, selEnd: s };
    }
    if (s <= fence.bodyStart) {
      if (fence.bodyStart >= fence.bodyEnd) {
        return { raw: '', selStart: 0, selEnd: 0 };
      }
      const unwrapped = raw.slice(fence.bodyStart, fence.bodyEnd);
      return { raw: unwrapped, selStart: 0, selEnd: 0 };
    }
    const prev = Math.max(fence.bodyStart, prevCharOffset(raw, s));
    return { raw: raw.slice(0, prev) + raw.slice(s), selStart: prev, selEnd: prev };
  }

  const s = Math.max(0, Math.min(Math.min(selStart, selEnd), raw.length));
  const e = Math.max(0, Math.min(Math.max(selStart, selEnd), raw.length));
  if (s < e) {
    return { raw: raw.slice(0, s) + raw.slice(e), selStart: s, selEnd: s };
  }
  if (s === 0) return { raw, selStart: 0, selEnd: 0 };
  const heading = inspectActiveHeadingPrefix(raw);
  if (heading && s === heading.prefixLen) {
    return { raw: raw.slice(heading.prefixLen), selStart: 0, selEnd: 0 };
  }
  if (!revealMarkSyntax) {
    const fnDef = FOOTNOTE_DEF_PREFIX_RE.exec(raw.split('\n')[0] ?? '');
    if (fnDef && s <= fnDef[1]!.length) {
      return { raw: raw.slice(fnDef[1]!.length), selStart: 0, selEnd: 0 };
    }
  }
  if (inspectActiveQuoteLinePrefix(raw, 0)) {
    const lineStart = raw.lastIndexOf('\n', s - 1) + 1;
    const quoteLine = inspectActiveQuoteLinePrefix(raw, lineStart);
    if (quoteLine && s === lineStart + quoteLine.prefixLen) {
      return {
        raw: raw.slice(0, lineStart) + raw.slice(s),
        selStart: lineStart,
        selEnd: lineStart,
      };
    }
  }
  if (inspectActiveListLinePrefix(raw, 0)) {
    const lineStart = raw.lastIndexOf('\n', s - 1) + 1;
    const listLine = inspectActiveListLinePrefix(raw, lineStart);
    if (
      listLine &&
      (!revealMarkSyntax || listLine.kind !== 'ordered') &&
      s === lineStart + listLine.prefixLen
    ) {
      return {
        raw: raw.slice(0, lineStart) + raw.slice(s),
        selStart: lineStart,
        selEnd: lineStart,
      };
    }
  }
  if (!revealMarkSyntax) {
    const atomic = findAtomicTokenAt(raw, s, 'end');
    if (atomic) {
      return {
        raw: raw.slice(0, atomic.start) + raw.slice(atomic.end),
        selStart: atomic.start,
        selEnd: atomic.start,
      };
    }
  }
  const prev = prevCharOffset(raw, s);
  return { raw: raw.slice(0, prev) + raw.slice(s), selStart: prev, selEnd: prev };
}

export function applyLiveDeleteForward(
  raw: string,
  selStart: number,
  selEnd: number,
  options?: { revealMarkSyntax?: boolean },
): LiveSelectionState {
  const revealMarkSyntax = options?.revealMarkSyntax ?? true;
  const fence = !revealMarkSyntax
    ? inspectActiveCodeFenceBounds(raw) ?? inspectActiveMathFenceBounds(raw)
    : null;
  if (fence) {
    const s = Math.max(fence.bodyStart, Math.min(Math.min(selStart, selEnd), fence.bodyEnd));
    const e = Math.max(fence.bodyStart, Math.min(Math.max(selStart, selEnd), fence.bodyEnd));
    if (s < e) {
      return { raw: raw.slice(0, s) + raw.slice(e), selStart: s, selEnd: s };
    }
    if (fence.bodyStart >= fence.bodyEnd) {
      return { raw: '', selStart: 0, selEnd: 0 };
    }
    if (s >= fence.bodyEnd) {
      return { raw, selStart: fence.bodyEnd, selEnd: fence.bodyEnd };
    }
    const next = Math.min(fence.bodyEnd, nextCharOffset(raw, s));
    return { raw: raw.slice(0, s) + raw.slice(next), selStart: s, selEnd: s };
  }

  const s = Math.max(0, Math.min(Math.min(selStart, selEnd), raw.length));
  const e = Math.max(0, Math.min(Math.max(selStart, selEnd), raw.length));
  if (s < e) {
    return { raw: raw.slice(0, s) + raw.slice(e), selStart: s, selEnd: s };
  }
  if (s >= raw.length) return { raw, selStart: raw.length, selEnd: raw.length };
  if (!revealMarkSyntax) {
    const atomic = findAtomicTokenAt(raw, s, 'start');
    if (atomic) {
      return {
        raw: raw.slice(0, atomic.start) + raw.slice(atomic.end),
        selStart: atomic.start,
        selEnd: atomic.start,
      };
    }
  }
  const next = nextCharOffset(raw, s);
  return { raw: raw.slice(0, s) + raw.slice(next), selStart: s, selEnd: s };
}

function isHorizSpaceUnit(ch: string): boolean {
  return ch === ' ' || ch === '\t';
}
function isWordUnit(ch: string): boolean {
  return /^[\p{L}\p{N}_]$/u.test(ch);
}

function stepWordBoundary(
  raw: string,
  start: number,
  bound: number,
  dir: -1 | 1,
): number {
  const step = (pos: number) =>
    dir < 0 ? prevCharOffset(raw, pos) : nextCharOffset(raw, pos);
  const peek = (pos: number) =>
    dir < 0
      ? raw.slice(prevCharOffset(raw, pos), pos)
      : raw.slice(pos, nextCharOffset(raw, pos));
  const hasMore = (pos: number) => (dir < 0 ? pos > bound : pos < bound);
  let cursor = start;
  while (hasMore(cursor) && isHorizSpaceUnit(peek(cursor))) cursor = step(cursor);
  if (!hasMore(cursor)) return cursor;
  if (!isWordUnit(peek(cursor))) {
    while (hasMore(cursor)) {
      const ch = peek(cursor);
      if (isHorizSpaceUnit(ch) || isWordUnit(ch)) break;
      cursor = step(cursor);
    }
  }
  while (hasMore(cursor) && isWordUnit(peek(cursor))) cursor = step(cursor);
  return cursor;
}

function prepareBackwardBlockDelete(
  raw: string,
  selStart: number,
  selEnd: number,
  revealMarkSyntax: boolean,
):
  | { early: LiveSelectionState }
  | {
      s: number;
      minClamp: number;
      rawLineStart: number;
      heading: { prefixLen: number } | null;
      quoteLine: { prefixLen: number } | null;
    } {
  const fence = !revealMarkSyntax
    ? inspectActiveCodeFenceBounds(raw) ?? inspectActiveMathFenceBounds(raw)
    : null;
  const minClamp = fence ? fence.bodyStart : 0;
  const maxClamp = fence ? fence.bodyEnd : raw.length;
  const s = Math.max(minClamp, Math.min(Math.min(selStart, selEnd), maxClamp));
  const e = Math.max(minClamp, Math.min(Math.max(selStart, selEnd), maxClamp));
  if (s < e) {
    return { early: { raw: raw.slice(0, s) + raw.slice(e), selStart: s, selEnd: s } };
  }
  if (s <= minClamp) {
    if (fence && fence.bodyStart >= fence.bodyEnd) {
      return { early: { raw: '', selStart: 0, selEnd: 0 } };
    }
    return { early: { raw, selStart: minClamp, selEnd: minClamp } };
  }
  const heading = inspectActiveHeadingPrefix(raw);
  if (heading && s === heading.prefixLen) {
    return { early: { raw: raw.slice(heading.prefixLen), selStart: 0, selEnd: 0 } };
  }
  const rawLineStart = Math.max(minClamp, raw.lastIndexOf('\n', s - 1) + 1);
  const quoteLine = inspectActiveQuoteLinePrefix(raw, 0)
    ? inspectActiveQuoteLinePrefix(raw, rawLineStart)
    : null;
  if (quoteLine && s === rawLineStart + quoteLine.prefixLen) {
    return {
      early: {
        raw: raw.slice(0, rawLineStart) + raw.slice(s),
        selStart: rawLineStart,
        selEnd: rawLineStart,
      },
    };
  }
  return { s, minClamp, rawLineStart, heading, quoteLine };
}

export function applyLiveDeleteWordBackward(
  raw: string,
  selStart: number,
  selEnd: number,
  options?: { revealMarkSyntax?: boolean },
): LiveSelectionState {
  const prep = prepareBackwardBlockDelete(raw, selStart, selEnd, options?.revealMarkSyntax ?? true);
  if ('early' in prep) return prep.early;
  const { s, minClamp, rawLineStart, heading, quoteLine } = prep;
  const minBound =
    heading && s > heading.prefixLen
      ? heading.prefixLen
      : quoteLine && s > rawLineStart + quoteLine.prefixLen
        ? rawLineStart + quoteLine.prefixLen
        : minClamp;
  if (s > minBound && raw[s - 1] === '\n') {
    return { raw: raw.slice(0, s - 1) + raw.slice(s), selStart: s - 1, selEnd: s - 1 };
  }
  const lineStart = Math.max(minBound, rawLineStart);
  if (s <= lineStart) return { raw, selStart: s, selEnd: s };
  const cursor = stepWordBoundary(raw, s, lineStart, -1);
  return { raw: raw.slice(0, cursor) + raw.slice(s), selStart: cursor, selEnd: cursor };
}

export function applyLiveDeleteLineBackward(
  raw: string,
  selStart: number,
  selEnd: number,
  options?: { revealMarkSyntax?: boolean },
): LiveSelectionState {
  const prep = prepareBackwardBlockDelete(raw, selStart, selEnd, options?.revealMarkSyntax ?? true);
  if ('early' in prep) return prep.early;
  const { s, rawLineStart, heading, quoteLine } = prep;
  const target =
    s >
    (heading && rawLineStart === 0 && s > heading.prefixLen
      ? heading.prefixLen
      : quoteLine && s > rawLineStart + quoteLine.prefixLen
        ? rawLineStart + quoteLine.prefixLen
        : rawLineStart)
      ? heading && rawLineStart === 0 && s > heading.prefixLen
        ? heading.prefixLen
        : quoteLine && s > rawLineStart + quoteLine.prefixLen
          ? rawLineStart + quoteLine.prefixLen
          : rawLineStart
      : s - 1;
  return { raw: raw.slice(0, target) + raw.slice(s), selStart: target, selEnd: target };
}

export function applyLiveDeleteWordForward(
  raw: string,
  selStart: number,
  selEnd: number,
  options?: { revealMarkSyntax?: boolean },
): LiveSelectionState {
  const revealMarkSyntax = options?.revealMarkSyntax ?? true;
  const fence = !revealMarkSyntax
    ? inspectActiveCodeFenceBounds(raw) ?? inspectActiveMathFenceBounds(raw)
    : null;
  const minClamp = fence ? fence.bodyStart : 0;
  const maxClamp = fence ? fence.bodyEnd : raw.length;
  const s = Math.max(minClamp, Math.min(Math.min(selStart, selEnd), maxClamp));
  const e = Math.max(minClamp, Math.min(Math.max(selStart, selEnd), maxClamp));
  if (s < e) {
    return { raw: raw.slice(0, s) + raw.slice(e), selStart: s, selEnd: s };
  }
  if (fence && fence.bodyStart >= fence.bodyEnd) {
    return { raw: '', selStart: 0, selEnd: 0 };
  }
  if (s >= maxClamp) return { raw, selStart: maxClamp, selEnd: maxClamp };
  if (raw[s] === '\n') {
    return { raw: raw.slice(0, s) + raw.slice(s + 1), selStart: s, selEnd: s };
  }
  const nl = raw.indexOf('\n', s);
  const lineEnd = nl < 0 ? maxClamp : Math.min(maxClamp, nl);
  const cursor = stepWordBoundary(raw, s, lineEnd, 1);
  return { raw: raw.slice(0, s) + raw.slice(cursor), selStart: s, selEnd: s };
}

function isStylableInline(n: LiveInlineNode): boolean {
  return (
    n.type === 'strong' ||
    n.type === 'em' ||
    n.type === 'u' ||
    n.type === 'del' ||
    n.type === 'mark' ||
    n.type === 'color' ||
    n.type === 'code' ||
    n.type === 'link' ||
    n.type === 'wikilink' ||
    n.type === 'imageRef' ||
    n.type === 'escape' ||
    n.type === 'comment'
  );
}

function collectFoldedIntervals(
  nodes: LiveInlineNode[],
  selStart: number,
  selEnd: number,
  out: Array<{ start: number; end: number }> = [],
): Array<{ start: number; end: number }> {
  for (const n of nodes) {
    if (isStylableInline(n)) {
      if (!isTokenRevealed(n.start, n.end, selStart, selEnd)) {
        out.push({ start: n.start, end: n.end });
      }
      if ('children' in n) {
        collectFoldedIntervals(n.children, selStart, selEnd, out);
      }
    }
  }
  return out;
}

function collectRevealedDelimiterPositions(
  nodes: LiveInlineNode[],
  selStart: number,
  selEnd: number,
  out: Set<number> = new Set(),
): Set<number> {
  for (const n of nodes) {
    if (isStylableInline(n) && isTokenRevealed(n.start, n.end, selStart, selEnd)) {
      let openEnd = n.start;
      let closeStart = n.end;
      if (
        n.type === 'strong' ||
        n.type === 'em' ||
        n.type === 'u' ||
        n.type === 'del' ||
        n.type === 'mark' ||
        n.type === 'color'
      ) {
        openEnd = n.start + n.openLen;
        closeStart = n.end - n.closeLen;
      } else if (n.type === 'code' || n.type === 'wikilink') {
        openEnd = n.innerStart;
        closeStart = n.innerEnd;
      } else if (n.type === 'link') {
        openEnd = n.labelStart;
        closeStart = n.labelEnd;
      } else if (n.type === 'imageRef') {
        openEnd = n.altStart;
        closeStart = n.altEnd;
      } else if (n.type === 'escape') {
        openEnd = n.charStart;
        closeStart = n.charEnd;
      }
      for (let p = n.start; p <= openEnd; p += 1) out.add(p);
      for (let p = closeStart; p <= n.end; p += 1) out.add(p);
      if ('children' in n) {
        collectRevealedDelimiterPositions(n.children, selStart, selEnd, out);
      }
    }
  }
  return out;
}

function collectHiddenSyntaxSpans(
  nodes: LiveInlineNode[],
  out: Array<{ start: number; end: number }> = [],
): Array<{ start: number; end: number }> {
  for (const n of nodes) {
    if (
      n.type === 'strong' ||
      n.type === 'em' ||
      n.type === 'u' ||
      n.type === 'del' ||
      n.type === 'mark' ||
      n.type === 'color'
    ) {
      out.push({ start: n.start, end: n.start + n.openLen });
      out.push({ start: n.end - n.closeLen, end: n.end });
      collectHiddenSyntaxSpans(n.children, out);
    } else if (n.type === 'code') {
      out.push({ start: n.start, end: n.innerStart });
      out.push({ start: n.innerEnd, end: n.end });
    } else if (n.type === 'link') {
      out.push({ start: n.start, end: n.labelStart });
      out.push({ start: n.labelEnd, end: n.end });
      collectHiddenSyntaxSpans(n.children, out);
    } else if (n.type === 'wikilink') {
      const aliasStart = n.end - 2 - n.alias.length;
      out.push({ start: n.start, end: Math.max(n.innerStart, aliasStart) });
      out.push({ start: n.innerEnd, end: n.end });
    } else if (n.type === 'escape') {
      out.push({ start: n.start, end: n.charStart });
    } else if (n.type === 'comment' || n.type === 'footnoteRef' || n.type === 'imageRef' || n.type === 'math') {
      out.push({ start: n.start, end: n.end });
    }
  }
  return out;
}

export function stepRawHorizontalArrow(
  raw: string,
  selStart: number,
  selEnd: number,
  delta: -1 | 1,
  shift: boolean,
  anchorPos?: number,
  options?: { revealMarkSyntax?: boolean },
): { handled: boolean; selStart: number; selEnd: number } {
  const revealMarkSyntax = options?.revealMarkSyntax ?? true;
  const fence = !revealMarkSyntax
    ? inspectActiveCodeFenceBounds(raw) ?? inspectActiveMathFenceBounds(raw)
    : null;
  if (fence) {
    const s = Math.max(fence.bodyStart, Math.min(selStart, fence.bodyEnd));
    const e = Math.max(fence.bodyStart, Math.min(selEnd, fence.bodyEnd));
    if (!shift && s !== e) {
      const collapsed = delta < 0 ? Math.min(s, e) : Math.max(s, e);
      return { handled: true, selStart: collapsed, selEnd: collapsed };
    }
    const focus = shift ? (anchorPos !== undefined && anchorPos === s ? e : s) : s;
    if ((delta < 0 && focus <= fence.bodyStart) || (delta > 0 && focus >= fence.bodyEnd)) {
      return { handled: true, selStart: s, selEnd: e };
    }
    return { handled: false, selStart: s, selEnd: e };
  }

  const s = Math.max(0, Math.min(selStart, raw.length));
  const e = Math.max(0, Math.min(selEnd, raw.length));
  if (!shift && s !== e) {
    const collapsed = delta < 0 ? Math.min(s, e) : Math.max(s, e);
    return { handled: true, selStart: collapsed, selEnd: collapsed };
  }
  const focus = shift ? (anchorPos !== undefined && anchorPos === s ? e : s) : s;
  const anchor = shift ? (anchorPos ?? s) : s;
  const selectTo = (target: number) =>
    shift
      ? { handled: true, selStart: Math.min(anchor, target), selEnd: Math.max(anchor, target) }
      : { handled: true, selStart: target, selEnd: target };

  const heading = inspectActiveHeadingPrefix(raw);
  if (!revealMarkSyntax && heading) {
    if ((delta < 0 && focus <= heading.prefixLen) || (delta > 0 && focus < heading.prefixLen)) {
      return selectTo(heading.prefixLen);
    }
  }
  const inspectGuardedPrefix = inspectActiveQuoteLinePrefix(raw, 0)
    ? (pos: number) => inspectActiveQuoteLinePrefix(raw, pos)
    : !revealMarkSyntax && inspectActiveListLinePrefix(raw, 0)
      ? (pos: number) => inspectActiveListLinePrefix(raw, pos)
      : null;
  if (inspectGuardedPrefix) {
    const lineStart = focus > 0 ? raw.lastIndexOf('\n', focus - 1) + 1 : 0;
    const linePrefix = inspectGuardedPrefix(lineStart);
    if (linePrefix) {
      const bodyStart = lineStart + linePrefix.prefixLen;
      if (delta < 0 && focus <= bodyStart) {
        return selectTo(lineStart > 0 ? lineStart - 1 : bodyStart);
      }
      if (delta > 0 && focus < bodyStart) {
        return selectTo(bodyStart);
      }
    }
    if (delta > 0 && raw[focus] === '\n') {
      const nextPrefix = inspectGuardedPrefix(focus + 1);
      if (nextPrefix) return selectTo(focus + 1 + nextPrefix.prefixLen);
    }
  }

  const tokens = parseInlineLiveTokens(raw, 0);
  if (!revealMarkSyntax) {
    const hiddenSpans = collectHiddenSyntaxSpans(tokens).filter((sp) => sp.end > sp.start);
    if (hiddenSpans.length === 0) {
      return { handled: false, selStart: s, selEnd: e };
    }
    let pos = focus;
    let moved = false;
    const skipHidden = (inclusiveEdge: boolean) => {
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const sp of hiddenSpans) {
          const hit =
            delta > 0
              ? (inclusiveEdge ? pos >= sp.start : pos > sp.start) && pos < sp.end
              : pos > sp.start && (inclusiveEdge ? pos <= sp.end : pos < sp.end);
          if (hit) {
            pos = delta > 0 ? sp.end : sp.start;
            moved = true;
            progressed = true;
          }
        }
      }
    };
    skipHidden(true);
    if (!moved) {
      pos = delta > 0 ? nextCharOffset(raw, pos) : prevCharOffset(raw, pos);
    }
    skipHidden(false);
    const touchesHidden = hiddenSpans.some(
      (sp) =>
        (focus >= sp.start && focus <= sp.end) ||
        pos === sp.start ||
        pos === sp.end,
    );
    if (!moved && !touchesHidden) {
      return { handled: false, selStart: s, selEnd: e };
    }
    return selectTo(pos);
  }

  const folded = collectFoldedIntervals(tokens, s, e);
  const revealedEdges = collectRevealedDelimiterPositions(tokens, s, e);
  const stepTarget =
    delta < 0 ? prevCharOffset(raw, focus) : nextCharOffset(raw, focus);
  const touchesFolded = folded.some(
    (iv) =>
      focus === iv.start ||
      focus === iv.end ||
      (stepTarget >= iv.start && stepTarget <= iv.end),
  );
  const touchesRevealedBoundary =
    revealedEdges.has(focus) || revealedEdges.has(stepTarget);
  const touchesHeadingPrefix =
    Boolean(heading) &&
    ((delta < 0 && focus <= heading!.prefixLen && focus > 0) ||
      (delta > 0 && focus < heading!.prefixLen));
  if (!touchesFolded && !touchesRevealedBoundary && !touchesHeadingPrefix) {
    return { handled: false, selStart: s, selEnd: e };
  }
  return selectTo(stepTarget);
}

export type LiveUndoKind = 'typing' | 'boundary';

export interface LiveUndoFrame {
  raw: string;
  selStart: number;
  selEnd: number;
  ts: number;
  kind: LiveUndoKind;
}

export class LiveUndoHistory {
  private stack: LiveUndoFrame[] = [];
  private cursor = -1;
  private readonly maxEntries: number;
  private readonly coalesceMs: number;

  constructor(
    initial: { raw: string; selStart: number; selEnd: number },
    maxEntries = 200,
    coalesceMs = 400,
  ) {
    this.maxEntries = maxEntries;
    this.coalesceMs = coalesceMs;
    this.reset(initial);
  }

  reset(
    initial: { raw: string; selStart: number; selEnd: number },
    now = Date.now(),
  ): void {
    this.stack = [
      {
        raw: initial.raw,
        selStart: initial.selStart,
        selEnd: initial.selEnd,
        ts: now,
        kind: 'boundary',
      },
    ];
    this.cursor = 0;
  }

  push(
    next: { raw: string; selStart: number; selEnd: number },
    kind: LiveUndoKind,
    now = Date.now(),
  ): void {
    const current = this.stack[this.cursor];
    if (
      current &&
      current.raw === next.raw &&
      current.selStart === next.selStart &&
      current.selEnd === next.selEnd
    ) {
      return;
    }
    if (this.cursor < this.stack.length - 1) {
      this.stack = this.stack.slice(0, this.cursor + 1);
    }
    if (
      kind === 'typing' &&
      current &&
      current.kind === 'typing' &&
      this.cursor > 0 &&
      now - current.ts <= this.coalesceMs &&
      next.raw.length > current.raw.length &&
      next.selStart === next.selEnd &&
      current.selStart === current.selEnd &&
      next.selStart === current.selStart + (next.raw.length - current.raw.length)
    ) {
      this.stack[this.cursor] = {
        raw: next.raw,
        selStart: next.selStart,
        selEnd: next.selEnd,
        ts: now,
        kind: 'typing',
      };
      return;
    }
    this.stack.push({
      raw: next.raw,
      selStart: next.selStart,
      selEnd: next.selEnd,
      ts: now,
      kind,
    });
    if (this.stack.length > this.maxEntries) {
      this.stack = this.stack.slice(this.stack.length - this.maxEntries);
    }
    this.cursor = this.stack.length - 1;
  }

  canUndo(): boolean {
    return this.cursor > 0;
  }
  canRedo(): boolean {
    return this.cursor < this.stack.length - 1;
  }
  undo(): LiveSelectionState | null {
    if (!this.canUndo()) return null;
    this.cursor -= 1;
    const f = this.stack[this.cursor]!;
    return { raw: f.raw, selStart: f.selStart, selEnd: f.selEnd };
  }
  redo(): LiveSelectionState | null {
    if (!this.canRedo()) return null;
    this.cursor += 1;
    const f = this.stack[this.cursor]!;
    return { raw: f.raw, selStart: f.selStart, selEnd: f.selEnd };
  }
}
