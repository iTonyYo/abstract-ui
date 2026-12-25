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

import { parseInlineTags } from './hashtags.ts';

export type HighlightColor = 'green' | 'red' | 'blue' | 'yellow' | 'purple';

const BEAR_HIGHLIGHT_COLOR_PREFIXES: ReadonlyArray<readonly [string, HighlightColor]> = [
  ['🟢', 'green'],
  ['🔴', 'red'],
  ['🔵', 'blue'],
  ['🟡', 'yellow'],
  ['🟣', 'purple'],
];

function matchBearHighlightColorPrefix(
  src: string,
  pos: number,
  limit: number,
): { color: HighlightColor; emojiLen: number } | null {
  for (const [emoji, color] of BEAR_HIGHLIGHT_COLOR_PREFIXES) {
    if (pos + emoji.length <= limit && src.startsWith(emoji, pos)) {
      return { color, emojiLen: emoji.length };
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
      type: 'code';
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
  | 'todoBox'
  | 'todoBoxChecked'
  | 'code'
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
}

export interface ActiveDomWrapNode {
  type: 'wrap';
  tag: 'em' | 'strong' | 'u' | 'del' | 'mark' | 'a' | 'code' | 'span';
  href?: string;
  title?: string;
  className?: string;
  highlightColor?: HighlightColor;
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
const HEADING_PREFIX_RE = /^( {0,3}(#{1,6})[ \t]+)/;
const FENCE_OPEN_RE = /^\s{0,3}(`{3,}|~{3,})([^\n]*)$/;
const LIST_LINE_PREFIX_RE = /^(\s{0,3}(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])[ \t]+)/;
const QUOTE_LINE_PREFIX_RE = /^(\s{0,3}>[ \t]?)/;
const TODO_PREFIX_RE = /^\s{0,3}[-*+]\s+\[[ xX]\][ \t]+/;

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

/** Match GitHub / Bear heading anchor slug rules (preserving CJK & unit symbols like `㎡`). */
export function slugifyHeading(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/[*_~=[\]]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[:：、,，.。;；!！?？"'“”‘’()（）/\\|·—–]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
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
  const m = QUOTE_LINE_PREFIX_RE.exec(line);
  if (!m) return null;
  return { prefixLen: m[1]!.length };
}

/**
 * Detect the list marker prefix (`* `, `- `, `+ `, `1. `, `- [ ] `, `- [x] `) at a line start.
 */
export function inspectActiveListLinePrefix(
  raw: string,
  lineStart = 0,
): { prefixLen: number; kind: 'bullet' | 'ordered' | 'todo'; checked?: boolean } | null {
  const src = raw ?? '';
  if (lineStart < 0 || lineStart > src.length) return null;
  const nl = src.indexOf('\n', lineStart);
  const line = nl < 0 ? src.slice(lineStart) : src.slice(lineStart, nl);
  const m = LIST_LINE_PREFIX_RE.exec(line);
  if (!m) return null;
  const prefix = m[1]!;
  if (TODO_PREFIX_RE.test(line)) {
    return { prefixLen: prefix.length, kind: 'todo', checked: /\[[xX]\]/.test(prefix) };
  }
  if (/^\s{0,3}\d+[.)][ \t]+/.test(line)) {
    return { prefixLen: prefix.length, kind: 'ordered' };
  }
  return { prefixLen: prefix.length, kind: 'bullet' };
}

function isWhitespaceChar(ch: string): boolean {
  return ch === '' || /\s/.test(ch);
}

function isPunctChar(ch: string): boolean {
  if (!ch || isWhitespaceChar(ch)) return false;
  return ASCII_PUNCT_RE.test(ch) || UNICODE_PUNCT_RE.test(ch);
}

function findClosingBracket(src: string, from: number): number {
  let depth = 0;
  for (let i = from; i < src.length; i += 1) {
    const ch = src[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '\n') return -1;
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingParen(src: string, openParenIdx: number): number {
  let depth = 1;
  for (let i = openParenIdx + 1; i < src.length; i += 1) {
    const ch = src[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '\n') return -1;
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingBacktickRun(
  src: string,
  from: number,
  runLen: number,
): number {
  for (let i = from; i < src.length; i += 1) {
    if (src[i] !== '`') continue;
    let count = 1;
    while (src[i + count] === '`') count += 1;
    if (count === runLen) return i;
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
  const slice = src.slice(afterUrlCloseIdx, rangeEnd);
  const m = /^(\s*<!--\s*(\{[^}]*\})\s*-->)/.exec(slice);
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

function parseInlineSpanRange(
  fullSrc: string,
  rangeStart: number,
  rangeEnd: number,
  baseOffset: number,
): LiveInlineNode[] {
  const items: ScanItem[] = [];
  let textStart = rangeStart;
  let i = rangeStart;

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

    // Bear 2 HTML comment (`<!-- ... -->`)
    if (ch === '<' && fullSrc.slice(i, rangeEnd).startsWith('<!--')) {
      const close = fullSrc.indexOf('-->', i + 4);
      if (close !== -1 && close + 3 <= rangeEnd) {
        flushText(i);
        items.push({
          kind: 'node',
          node: {
            type: 'comment',
            start: baseOffset + i,
            end: baseOffset + close + 3,
          },
        });
        i = close + 3;
        textStart = i;
        continue;
      }
    }

    // Inline code span
    if (ch === '`') {
      let run = 1;
      while (i + run < rangeEnd && fullSrc[i + run] === '`') run += 1;
      const close = findClosingBacktickRun(fullSrc.slice(0, rangeEnd), i + run, run);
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

    // Inline image `![alt](url)` (+ optional Bear 2 trailing width comment)
    if (ch === '!' && i + 1 < rangeEnd && fullSrc[i + 1] === '[') {
      const altEnd = findClosingBracket(fullSrc.slice(0, rangeEnd), i + 1);
      if (altEnd > 0 && altEnd + 1 < rangeEnd && fullSrc[altEnd + 1] === '(') {
        const urlEnd = findClosingParen(fullSrc.slice(0, rangeEnd), altEnd + 1);
        if (urlEnd > altEnd + 1) {
          flushText(i);
          const alt = fullSrc.slice(i + 2, altEnd);
          const srcUrl = fullSrc.slice(altEnd + 2, urlEnd).trim();
          const meta = parseTrailingImageMeta(fullSrc, urlEnd + 1, rangeEnd);
          items.push({
            kind: 'node',
            node: {
              type: 'imageRef',
              start: baseOffset + i,
              end: baseOffset + meta.endIdx,
              altStart: baseOffset + i + 2,
              altEnd: baseOffset + altEnd,
              src: srcUrl,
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

    // Bear 2 wiki link `[[Note Title]]` / `[[Note/Heading|Alias]]`
    if (ch === '[' && i + 1 < rangeEnd && fullSrc[i + 1] === '[') {
      const close = fullSrc.indexOf(']]', i + 2);
      const nl = fullSrc.indexOf('\n', i + 2);
      if (close !== -1 && close + 2 <= rangeEnd && (nl === -1 || close < nl)) {
        const inner = fullSrc.slice(i + 2, close);
        if (inner.trim().length > 0 && !inner.includes('[')) {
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

    // Bear 2 footnote reference `[^1]` (not followed by `:` definition marker)
    if (ch === '[' && i + 1 < rangeEnd && fullSrc[i + 1] === '^') {
      const close = fullSrc.indexOf(']', i + 2);
      const nl = fullSrc.indexOf('\n', i + 2);
      if (
        close > i + 2 &&
        close + 1 <= rangeEnd &&
        (nl === -1 || close < nl) &&
        fullSrc[close + 1] !== ':'
      ) {
        const id = fullSrc.slice(i + 2, close).trim();
        if (id && !/\s/.test(id)) {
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

    // Link `[label](url)`
    if (ch === '[') {
      const labelEnd = findClosingBracket(fullSrc.slice(0, rangeEnd), i);
      if (labelEnd > i && labelEnd + 1 < rangeEnd && fullSrc[labelEnd + 1] === '(') {
        const urlEnd = findClosingParen(fullSrc.slice(0, rangeEnd), labelEnd + 1);
        if (urlEnd > labelEnd + 1) {
          const urlRaw = fullSrc.slice(labelEnd + 2, urlEnd).trim();
          if (isSafeLiveUrl(urlRaw) || isSafeAnchorUrl(urlRaw)) {
            flushText(i);
            const children = parseInlineSpanRange(fullSrc, i + 1, labelEnd, baseOffset);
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
      const prevChar = i > 0 ? fullSrc[i - 1]! : '';
      const highlightColorPrefix =
        ch === '=' && run === 2
          ? matchBearHighlightColorPrefix(fullSrc, i + run, rangeEnd)
          : null;
      const nextChar = highlightColorPrefix
        ? fullSrc[i + run + highlightColorPrefix.emojiLen] ?? ''
        : i + run < rangeEnd
          ? fullSrc[i + run]!
          : '';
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

  // CommonMark + Bear 2 delimiter matching
  const stack: ScanItem[] = [...items];
  for (let cIdx = 0; cIdx < stack.length; cIdx += 1) {
    const closer = stack[cIdx];
    if (
      !closer ||
      closer.kind !== 'delim' ||
      !closer.canClose ||
      closer.end <= closer.start
    ) {
      continue;
    }
    let matched = false;
    for (let oIdx = cIdx - 1; oIdx >= 0; oIdx -= 1) {
      const opener = stack[oIdx];
      if (
        !opener ||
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

      const innerNodes = stack
        .slice(oIdx + 1, cIdx)
        .map((it): LiveInlineNode =>
          it.kind === 'node'
            ? it.node
            : { type: 'text', start: it.start, end: it.end },
        );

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
        const colorMatch = matchBearHighlightColorPrefix(
          fullSrc,
          innerRawStart,
          innerRawEnd,
        );
        if (colorMatch && innerRawStart + colorMatch.emojiLen < innerRawEnd) {
          const first = mergedInner[0];
          const prefixRawStart = spanStart + use;
          const prefixRawEnd = prefixRawStart + colorMatch.emojiLen;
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
            openLen = use + colorMatch.emojiLen;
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
      const replaceStart = removeOpener ? oIdx : oIdx + 1;
      const replaceDeleteCount = (removeCloser ? cIdx : cIdx - 1) - replaceStart + 1;
      stack.splice(replaceStart, replaceDeleteCount, {
        kind: 'node',
        node: wrapped,
      });
      cIdx = replaceStart;
      matched = true;
      break;
    }
    if (matched && stack[cIdx]?.kind === 'delim') {
      cIdx -= 1;
    }
  }

  const out: LiveInlineNode[] = [];
  for (const item of stack) {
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
): LiveInlineNode[] {
  if (pills.length === 0) return nodes;
  const out: LiveInlineNode[] = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      const overlapping = pills.filter(
        (p) => p.start >= node.start && p.end <= node.end,
      );
      if (overlapping.length === 0) {
        out.push(node);
        continue;
      }
      let cursor = node.start;
      for (const pill of overlapping) {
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
      }
      if (cursor < node.end) {
        out.push({ type: 'text', start: cursor, end: node.end });
      }
    } else if (
      node.type === 'strong' ||
      node.type === 'em' ||
      node.type === 'u' ||
      node.type === 'del' ||
      node.type === 'mark'
    ) {
      out.push({ ...node, children: splitTextByTagPills(node.children, pills) });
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
  },
): LiveInlineNode[] {
  const start = options?.rangeStart ?? 0;
  const end = options?.rangeEnd ?? src.length;
  const rawNodes = parseInlineSpanRange(src, start, end, baseOffset);
  if (!options?.tagPills) {
    return splitTextByTagPills(rawNodes, buildVisualTagPills(src, baseOffset, start, end));
  }
  return splitTextByTagPills(rawNodes, options.tagPills);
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
          forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd);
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
      case 'mark': {
        const revealed = !revealMarkSyntax
          ? false
          : forceRevealed || isTokenRevealed(node.start, node.end, selStart, selEnd);
        const openEnd = node.start + node.openLen;
        const closeStart = node.end - node.closeLen;
        const soleChild = node.children.length === 1 ? node.children[0] : undefined;
        const contiguousSameRunChild =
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
          tag: node.type,
          ...(node.type === 'mark' && node.color ? { highlightColor: node.color } : {}),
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
      case 'footnoteRef':
        out.push({
          type: 'leaf',
          kind: 'footnoteRef',
          rawStart: node.start,
          rawEnd: node.end,
          text: raw.slice(node.start, node.end),
          target: node.id,
        });
        break;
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
        }
        out.push({
          type: 'leaf',
          kind: 'imageRef',
          rawStart: node.altStart,
          rawEnd: node.altEnd,
          text: raw.slice(node.altStart, node.altEnd),
        });
        if (revealed) {
          out.push({
            type: 'leaf',
            kind: 'syntax',
            rawStart: node.altEnd,
            rawEnd: node.end,
            text: raw.slice(node.altEnd, node.end),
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
      childForced || isTokenRevealed(node.start, node.end, selStart, selEnd);

    const isFoldedHiddenWrap =
      (node.type === 'strong' ||
        node.type === 'em' ||
        node.type === 'u' ||
        node.type === 'del' ||
        node.type === 'mark' ||
        node.type === 'code' ||
        node.type === 'link' ||
        node.type === 'wikilink' ||
        node.type === 'imageRef' ||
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
        parts.push(`<${n.tag}:${n.rawStart}-${n.rawEnd}:${n.href ?? ''}:${n.highlightColor ?? ''}:${n.className ?? ''}>`);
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
  const fenceOpen = FENCE_OPEN_RE.exec(firstLine);
  if (fenceOpen) {
    const marker = fenceOpen[1]!;
    const closeRe = new RegExp(
      `^\\s{0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`,
    );
    const lines = splitLineRecords(raw);
    const nodes: ActiveDomNode[] = [];
    for (let li = 0; li < lines.length; li += 1) {
      const rec = lines[li]!;
      const lineStr = raw.slice(rec.start, rec.end);
      const isFence = li === 0 || (li === lines.length - 1 && closeRe.test(lineStr));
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
    return { kind: 'code', nodes, signature: serializeSignature(nodes, 'code') };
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
      tagPills: allPills.filter(
        (p) => p.start >= heading.prefixLen && p.end <= firstLineEnd,
      ),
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
          tagPills: allPills.filter((p) => p.start >= nl + 1),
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
  const isQuote = QUOTE_LINE_PREFIX_RE.test(firstLine);
  const isTodo = TODO_PREFIX_RE.test(firstLine);
  const olMatch = /^\s{0,3}\d+[.)][ \t]+/.test(firstLine);
  const isList = isTodo || olMatch || LIST_LINE_PREFIX_RE.test(firstLine);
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
      const m = QUOTE_LINE_PREFIX_RE.exec(lineStr);
      if (m) {
        // Bear-style live blockquote: hide `>` even in active edit mode, keeping only the straight vertical bar.
        bodyStart = rec.start + m[1]!.length;
      }
    } else if (isList) {
      const m = LIST_LINE_PREFIX_RE.exec(lineStr);
      if (m) {
        const prefix = m[1]!;
        const isLineTodo = TODO_PREFIX_RE.test(lineStr);
        isLineTodoChecked = isLineTodo && /\[[xX]\]/.test(prefix);
        if (!revealMarkSyntax) {
          const isLineOrdered = /^\s{0,3}\d+[.)][ \t]+/.test(lineStr);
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
              kind: 'syntax',
              rawStart: rec.start,
              rawEnd: rec.start + prefix.length,
              text: prefix,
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
        tagPills: allPills.filter(
          (p) => p.start >= bodyStart && p.end <= rec.end,
        ),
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

export function applyLiveBackspace(
  raw: string,
  selStart: number,
  selEnd: number,
): LiveSelectionState {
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
    if (listLine && listLine.kind !== 'ordered' && s === lineStart + listLine.prefixLen) {
      return {
        raw: raw.slice(0, lineStart) + raw.slice(s),
        selStart: lineStart,
        selEnd: lineStart,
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
): LiveSelectionState {
  const s = Math.max(0, Math.min(Math.min(selStart, selEnd), raw.length));
  const e = Math.max(0, Math.min(Math.max(selStart, selEnd), raw.length));
  if (s < e) {
    return { raw: raw.slice(0, s) + raw.slice(e), selStart: s, selEnd: s };
  }
  if (s >= raw.length) return { raw, selStart: raw.length, selEnd: raw.length };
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

export function applyLiveDeleteWordBackward(
  raw: string,
  selStart: number,
  selEnd: number,
): LiveSelectionState {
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
  const isQuoteBlock = Boolean(inspectActiveQuoteLinePrefix(raw, 0));
  const rawLineStart = raw.lastIndexOf('\n', s - 1) + 1;
  const quoteLine = isQuoteBlock ? inspectActiveQuoteLinePrefix(raw, rawLineStart) : null;
  if (quoteLine && s === rawLineStart + quoteLine.prefixLen) {
    return {
      raw: raw.slice(0, rawLineStart) + raw.slice(s),
      selStart: rawLineStart,
      selEnd: rawLineStart,
    };
  }
  const minBound =
    heading && s > heading.prefixLen
      ? heading.prefixLen
      : quoteLine && s > rawLineStart + quoteLine.prefixLen
        ? rawLineStart + quoteLine.prefixLen
        : 0;
  if (s > minBound && raw[s - 1] === '\n') {
    return {
      raw: raw.slice(0, s - 1) + raw.slice(s),
      selStart: s - 1,
      selEnd: s - 1,
    };
  }
  const lineStart = Math.max(minBound, rawLineStart);
  if (s <= lineStart) return { raw, selStart: s, selEnd: s };
  const cursor = stepWordBoundary(raw, s, lineStart, -1);
  return {
    raw: raw.slice(0, cursor) + raw.slice(s),
    selStart: cursor,
    selEnd: cursor,
  };
}

export function applyLiveDeleteLineBackward(
  raw: string,
  selStart: number,
  selEnd: number,
): LiveSelectionState {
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
  const rawLineStart = raw.lastIndexOf('\n', s - 1) + 1;
  const isQuoteBlock = Boolean(inspectActiveQuoteLinePrefix(raw, 0));
  const quoteLine = isQuoteBlock ? inspectActiveQuoteLinePrefix(raw, rawLineStart) : null;
  if (quoteLine && s === rawLineStart + quoteLine.prefixLen) {
    return {
      raw: raw.slice(0, rawLineStart) + raw.slice(s),
      selStart: rawLineStart,
      selEnd: rawLineStart,
    };
  }
  const minTarget =
    heading && rawLineStart === 0 && s > heading.prefixLen
      ? heading.prefixLen
      : quoteLine && s > rawLineStart + quoteLine.prefixLen
        ? rawLineStart + quoteLine.prefixLen
        : rawLineStart;
  if (s > minTarget) {
    return {
      raw: raw.slice(0, minTarget) + raw.slice(s),
      selStart: minTarget,
      selEnd: minTarget,
    };
  }
  return {
    raw: raw.slice(0, s - 1) + raw.slice(s),
    selStart: s - 1,
    selEnd: s - 1,
  };
}

export function applyLiveDeleteWordForward(
  raw: string,
  selStart: number,
  selEnd: number,
): LiveSelectionState {
  const s = Math.max(0, Math.min(Math.min(selStart, selEnd), raw.length));
  const e = Math.max(0, Math.min(Math.max(selStart, selEnd), raw.length));
  if (s < e) {
    return { raw: raw.slice(0, s) + raw.slice(e), selStart: s, selEnd: s };
  }
  if (s >= raw.length) return { raw, selStart: raw.length, selEnd: raw.length };
  if (raw[s] === '\n') {
    return { raw: raw.slice(0, s) + raw.slice(s + 1), selStart: s, selEnd: s };
  }
  const nl = raw.indexOf('\n', s);
  const lineEnd = nl < 0 ? raw.length : nl;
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
        n.type === 'mark'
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

export function stepRawHorizontalArrow(
  raw: string,
  selStart: number,
  selEnd: number,
  delta: -1 | 1,
  shift: boolean,
  anchorPos?: number,
): { handled: boolean; selStart: number; selEnd: number } {
  const s = Math.max(0, Math.min(selStart, raw.length));
  const e = Math.max(0, Math.min(selEnd, raw.length));
  if (!shift && s !== e) {
    const collapsed = delta < 0 ? Math.min(s, e) : Math.max(s, e);
    return { handled: true, selStart: collapsed, selEnd: collapsed };
  }
  const focus = shift ? (anchorPos !== undefined && anchorPos === s ? e : s) : s;
  const anchor = shift ? (anchorPos ?? s) : s;
  const heading = inspectActiveHeadingPrefix(raw);
  const isQuoteBlock = Boolean(inspectActiveQuoteLinePrefix(raw, 0));
  if (isQuoteBlock) {
    const lineStart = focus > 0 ? raw.lastIndexOf('\n', focus - 1) + 1 : 0;
    const quoteLine = inspectActiveQuoteLinePrefix(raw, lineStart);
    if (quoteLine) {
      const bodyStart = lineStart + quoteLine.prefixLen;
      if (delta < 0 && focus <= bodyStart) {
        const target = lineStart > 0 ? lineStart - 1 : bodyStart;
        return shift
          ? { handled: true, selStart: Math.min(anchor, target), selEnd: Math.max(anchor, target) }
          : { handled: true, selStart: target, selEnd: target };
      }
      if (delta > 0 && focus < bodyStart) {
        return shift
          ? { handled: true, selStart: Math.min(anchor, bodyStart), selEnd: Math.max(anchor, bodyStart) }
          : { handled: true, selStart: bodyStart, selEnd: bodyStart };
      }
    }
    if (delta > 0 && raw[focus] === '\n') {
      const nextQuote = inspectActiveQuoteLinePrefix(raw, focus + 1);
      if (nextQuote) {
        const target = focus + 1 + nextQuote.prefixLen;
        return shift
          ? { handled: true, selStart: Math.min(anchor, target), selEnd: Math.max(anchor, target) }
          : { handled: true, selStart: target, selEnd: target };
      }
    }
  }
  const tokens = parseInlineLiveTokens(raw, 0);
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
  if (shift) {
    return {
      handled: true,
      selStart: Math.min(anchor, stepTarget),
      selEnd: Math.max(anchor, stepTarget),
    };
  }
  return { handled: true, selStart: stepTarget, selEnd: stepTarget };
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
