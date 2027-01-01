/**
 * Bear 2 compatible inline hashtag parser & AST-span rewriter.
 * Pure, zero-dependency, browser-safe.
 *
 * Rules (100% Bear 2 parity):
 * - `#tag`, `#2026`, `#a/b/c`, full-width `＃` and `／`.
 * - Closing-hash multi-word tags: `#project plan#`, `#work/client name/sub#`.
 * - Headings (`# Title`, `## Title`), `##tag`, URLs, fenced/indented code, inline code,
 *   links, images, HTML tags/comments, and backslash escapes are never parsed as tags.
 * - `replaceTagInMarkdown` performs AST-span-safe atomic tag rename across matching exact
 *   and descendant tag tokens (auto-adding closing `#` when new label contains whitespace).
 */

import {
  formatBearInlineTag,
  normalizeTagPath,
  splitTagPath,
  tagPathKey,
  TAXONOMY_MAX_TAGS_PER_GUIDE,
  type TagPathError,
} from './tag-paths.ts';
import { extractRawLeadingH1Body } from './markdown-title.ts';

export interface MarkdownTagToken {
  raw: string;
  start: number;
  end: number;
}

export interface MarkdownTagInvalid {
  raw: string;
  error: TagPathError;
  code: TagPathError;
}

export interface MarkdownTagSpan {
  path: string;
  raw: string;
  start: number;
  end: number;
  /** True when the source token uses Bear 2 closing hash syntax (`#multi word#`). */
  closed?: boolean;
}

export interface ParsedMarkdownTags {
  tags: string[];
  invalid: MarkdownTagInvalid[];
  truncated: boolean;
  spans: MarkdownTagSpan[];
  tokens: MarkdownTagToken[];
}

const MAX_TAG_LENGTH = 160;
// oxlint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;
const PURE_DIGITS_RE = /^\d+$/;
// Unclosed 6/8-char hex color codes (e.g. `#12151A`, `#E73737`, `#EDEDEB`) without falsely
// rejecting lowercase English words like `#facade` or `#decade`.
const HEX_COLOR_RE =
  /^(?:(?=.*\d)[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?|[0-9A-F]{6}(?:[0-9A-F]{2})?)$/;

function isIgnoredUnclosedTag(normalizedPath: string, closed: boolean): boolean {
  if (closed) return false;
  return PURE_DIGITS_RE.test(normalizedPath) || HEX_COLOR_RE.test(normalizedPath);
}

function isWhitespace(ch: string): boolean {
  return /\s/.test(ch);
}

const TAG_BASE_CHAR_RE = /[\p{L}\p{N}_\-+./／\p{Extended_Pictographic}]/u;
const UNICODE_ALNUM_RE = /[\p{L}\p{N}]/u;

function isAsciiAlnumCp(cp: number): boolean {
  return (
    (cp >= 48 && cp <= 57) ||
    (cp >= 65 && cp <= 90) ||
    (cp >= 97 && cp <= 122)
  );
}

function isTagCharCp(cp: number): boolean {
  if (cp < 128) {
    return (
      isAsciiAlnumCp(cp) ||
      cp === 95 ||
      cp === 45 ||
      cp === 43 ||
      cp === 46 ||
      cp === 47
    );
  }
  if ((cp >= 0x4e00 && cp <= 0x9fff) || cp === 0xff0f) return true;
  if (cp === 0x200d || cp === 0xfe0f || (cp >= 0x1f3fb && cp <= 0x1f3ff)) {
    return true;
  }
  return TAG_BASE_CHAR_RE.test(String.fromCodePoint(cp));
}

function isExcludedBoundaryCp(cp: number): boolean {
  if (cp < 128) {
    return (
      isAsciiAlnumCp(cp) ||
      cp === 95 ||
      cp === 47 ||
      cp === 92 ||
      cp === 35
    );
  }
  if ((cp >= 0x4e00 && cp <= 0x9fff) || cp === 0xff03) return true;
  return UNICODE_ALNUM_RE.test(String.fromCodePoint(cp));
}

function isExcludedBoundaryChar(ch: string): boolean {
  return ch.length > 0 && isExcludedBoundaryCp(ch.codePointAt(0)!);
}

function isAsciiAlnum(ch: string): boolean {
  return /[A-Za-z0-9]/.test(ch);
}

function runLength(md: string, idx: number, ch: string): number {
  let n = 0;
  while (idx + n < md.length && md[idx + n] === ch) n += 1;
  return n;
}

function findClosingBackticks(md: string, from: number, len: number): number {
  let i = from;
  while (i < md.length) {
    if (md[i] === '`') {
      const run = runLength(md, i, '`');
      if (run === len) return i;
      i += run;
    } else {
      i += 1;
    }
  }
  return -1;
}

interface SkipScanMemo {
  cachedLineEnd: number;
  cachedGtPos: number;
  cachedWikiClosePos: number;
  noCloseBracketBefore: number;
  noCloseParenBefore: number;
  noMoreWikiCloseBefore: number;
  noMoreGtBefore: number;
  failedBracketOpens: Set<number>;
  failedParenOpens: Set<number>;
  matchedBracketEnds: Map<number, number>;
  matchedParenEnds: Map<number, number>;
  scannedParenLineEnds: Set<number>;
  backtickFailSet: Set<number>;
  maxBacktickRun: number;
  backtickRunsByLen: Map<number, number[]> | null;
}

function createSkipScanMemo(): SkipScanMemo {
  return {
    cachedLineEnd: -1,
    cachedGtPos: -2,
    cachedWikiClosePos: -2,
    noCloseBracketBefore: -1,
    noCloseParenBefore: -1,
    noMoreWikiCloseBefore: -1,
    noMoreGtBefore: -1,
    failedBracketOpens: new Set<number>(),
    failedParenOpens: new Set<number>(),
    matchedBracketEnds: new Map<number, number>(),
    matchedParenEnds: new Map<number, number>(),
    scannedParenLineEnds: new Set<number>(),
    backtickFailSet: new Set<number>(),
    maxBacktickRun: -1,
    backtickRunsByLen: null,
  };
}

function findNextLineBreak(md: string, from: number): { idx: number; eolLen: number } {
  const lf = md.indexOf('\n', from);
  const cr = md.indexOf('\r', from);
  if (lf === -1 && cr === -1) return { idx: md.length, eolLen: 0 };
  if (cr !== -1 && (lf === -1 || cr < lf)) {
    return { idx: cr, eolLen: cr + 1 < md.length && md[cr + 1] === '\n' ? 2 : 1 };
  }
  return { idx: lf, eolLen: 1 };
}

function getSkipLineEnd(md: string, pos: number, memo: SkipScanMemo): number {
  if (pos <= memo.cachedLineEnd) return memo.cachedLineEnd;
  const le = findNextLineBreak(md, pos).idx;
  memo.cachedLineEnd = le;
  return le;
}

function ensureBacktickRunIndex(md: string, memo: SkipScanMemo): Map<number, number[]> {
  if (memo.backtickRunsByLen) return memo.backtickRunsByLen;
  const map = new Map<number, number[]>();
  let maxLen = 0;
  let scan = 0;
  while (scan < md.length) {
    if (md[scan] === '`') {
      const sr = runLength(md, scan, '`');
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
  memo.maxBacktickRun = maxLen;
  memo.backtickRunsByLen = map;
  return map;
}

function findClosingBackticksMemo(md: string, from: number, len: number, memo: SkipScanMemo): number {
  if (memo.backtickFailSet.has(len) || (memo.maxBacktickRun >= 0 && len > memo.maxBacktickRun)) {
    return -1;
  }
  if (memo.backtickRunsByLen) {
    const positions = memo.backtickRunsByLen.get(len);
    if (!positions) {
      memo.backtickFailSet.add(len);
      return -1;
    }
    let lo = 0;
    let hi = positions.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (positions[mid]! < from) lo = mid + 1;
      else hi = mid;
    }
    if (lo < positions.length) return positions[lo]!;
    memo.backtickFailSet.add(len);
    return -1;
  }
  const close = findClosingBackticks(md, from, len);
  if (close === -1) {
    memo.backtickFailSet.add(len);
    ensureBacktickRunIndex(md, memo);
  }
  return close;
}

function skipWikiLink(md: string, idx: number, memo?: SkipScanMemo): number {
  if (memo && idx < memo.noMoreWikiCloseBefore) return -1;
  const lineEnd = memo ? getSkipLineEnd(md, idx + 2, memo) : (() => {
    const nl = md.indexOf('\n', idx + 2);
    return nl === -1 ? md.length : nl;
  })();
  let close: number;
  if (memo) {
    close =
      memo.cachedWikiClosePos >= idx + 2
        ? memo.cachedWikiClosePos
        : (memo.cachedWikiClosePos = md.indexOf(']]', idx + 2));
  } else {
    close = md.indexOf(']]', idx + 2);
  }
  if (close !== -1 && close < lineEnd) {
    return close + 2;
  }
  if (memo) {
    memo.noMoreWikiCloseBefore = close === -1 ? md.length : lineEnd;
  }
  return -1;
}

function skipLinkOrImageParts(
  md: string,
  idx: number,
  memo?: SkipScanMemo,
): { end: number; closeBracket: number; closeParen: number } | null {
  if (memo && (idx < memo.noCloseBracketBefore || memo.failedBracketOpens.has(idx))) return null;
  let closeBracket = memo?.matchedBracketEnds.get(idx) ?? -1;
  if (closeBracket === -1) {
    const openBrackets: number[] = [];
    let sawCloseBracket = false;
    let i = idx;
    while (i < md.length) {
      const c = md[i]!;
      if (c === '\\') {
        if (i + 1 < md.length && md[i + 1] !== '\n' && md[i + 1] !== '\r') i += 1;
        i += 1;
        continue;
      }
      if (c === '\n' || c === '\r') {
        if (memo) {
          if (!sawCloseBracket) memo.noCloseBracketBefore = i;
          for (const o of openBrackets) memo.failedBracketOpens.add(o);
        }
        return null;
      }
      if (c === '[') openBrackets.push(i);
      else if (c === ']') {
        sawCloseBracket = true;
        const opener = openBrackets.pop();
        if (opener !== undefined && memo) memo.matchedBracketEnds.set(opener, i);
        if (openBrackets.length === 0) {
          closeBracket = i;
          break;
        }
      }
      i += 1;
    }
    if (openBrackets.length !== 0 || closeBracket === -1) {
      if (memo) {
        if (!sawCloseBracket) memo.noCloseBracketBefore = md.length;
        for (const o of openBrackets) memo.failedBracketOpens.add(o);
      }
      return null;
    }
  }
  const pStart = closeBracket + 1;
  if (md[pStart] !== '(') return null;
  if (memo) {
    if (pStart < memo.noCloseParenBefore || memo.failedParenOpens.has(pStart)) return null;
    const cachedParenEnd = memo.matchedParenEnds.get(pStart);
    if (cachedParenEnd !== undefined) {
      return { end: cachedParenEnd + 1, closeBracket, closeParen: cachedParenEnd };
    }
    const lineEnd = getSkipLineEnd(md, pStart, memo);
    if (!memo.scannedParenLineEnds.has(lineEnd)) {
      memo.scannedParenLineEnds.add(lineEnd);
      let lineStart = pStart;
      while (lineStart > 0 && md[lineStart - 1] !== '\n' && md[lineStart - 1] !== '\r') {
        lineStart -= 1;
      }
      const openParens: number[] = [];
      for (let i = lineStart; i < lineEnd; i += 1) {
        const c = md[i]!;
        if (c === '\\') {
          if (i + 1 < lineEnd) i += 1;
          continue;
        }
        if (c === '(') openParens.push(i);
        else if (c === ')') {
          const opener = openParens.pop();
          if (opener !== undefined) memo.matchedParenEnds.set(opener, i);
        }
      }
      for (const o of openParens) memo.failedParenOpens.add(o);
    }
    const resolvedEnd = memo.matchedParenEnds.get(pStart);
    if (resolvedEnd === undefined) return null;
    return { end: resolvedEnd + 1, closeBracket, closeParen: resolvedEnd };
  }
  const openParens: number[] = [];
  let i = pStart;
  while (i < md.length) {
    const c = md[i]!;
    if (c === '\\') {
      if (i + 1 < md.length && md[i + 1] !== '\n' && md[i + 1] !== '\r') i += 1;
      i += 1;
      continue;
    }
    if (c === '\n' || c === '\r') return null;
    if (c === '(') openParens.push(i);
    else if (c === ')') {
      openParens.pop();
      if (openParens.length === 0) return { end: i + 1, closeBracket, closeParen: i };
    }
    i += 1;
  }
  return null;
}

function skipLinkOrImage(md: string, idx: number, memo?: SkipScanMemo): number {
  return skipLinkOrImageParts(md, idx, memo)?.end ?? -1;
}

function skipBareUrl(md: string, idx: number): number {
  let i = idx;
  while (i < md.length) {
    const c = md[i]!;
    if (
      isWhitespace(c) ||
      c === ')' ||
      c === ']' ||
      c === '>' ||
      c === '»' ||
      c === '」' ||
      c === '】'
    ) {
      break;
    }
    i += 1;
  }
  return i;
}

function normalizeTagToken(rawBody: string): string {
  let body = rawBody.replace(/／/g, '/');
  while (
    body.length > 0 &&
    (body.endsWith('.') || body.endsWith('。') || body.endsWith('/'))
  ) {
    body = body.slice(0, -1);
  }
  return body;
}

function normalizedBodyWithRawLength(body: string): number {
  let len = body.length;
  while (len > 0) {
    const last = body[len - 1]!;
    if (last === '.' || last === '。' || last === '/' || last === '／') {
      len -= 1;
    } else {
      break;
    }
  }
  return len;
}

/**
 * Look ahead on the current line for a Bear 2 closing-hash multi-word tag (`#project plan#`).
 * Returns the exclusive end offset right after the closing `#`/`＃`, or -1 when no valid
 * multi-word closing hash exists on this line.
 */
function findBearClosingHashEnd(md: string, openIdx: number, memo?: SkipScanMemo): number {
  const lineEnd = memo
    ? getSkipLineEnd(md, openIdx + 1, memo)
    : (() => {
        const nl = md.indexOf('\n', openIdx + 1);
        return nl === -1 ? md.length : nl;
      })();
  let hasSpace = false;
  let i = openIdx + 1;
  while (i < lineEnd) {
    const cp = md.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    if (cp === 35 || cp === 0xff03) {
      // Closing hash is only valid if we saw at least one space and the inner body doesn't end with space.
      if (!hasSpace) return -1;
      if (i <= openIdx + 1 || md.charCodeAt(i - 1) === 32) return -1;
      // If immediately followed by a tag char or `_`/`/`/`#`, reject ambiguous join like `#a b#c`.
      const afterPos = i + step;
      if (afterPos < lineEnd && isExcludedBoundaryCp(md.codePointAt(afterPos)!)) {
        return -1;
      }
      return afterPos;
    }
    if (cp === 32) {
      // Reject leading space (`# heading`), consecutive double spaces inside multi-word tags.
      if (i === openIdx + 1 || md.charCodeAt(i - 1) === 32) return -1;
      hasSpace = true;
      i += 1;
      continue;
    }
    if (!isTagCharCp(cp)) {
      return -1;
    }
    if (i - openIdx > MAX_TAG_LENGTH + 2) return -1;
    i += step;
  }
  return -1;
}

interface FenceScanState {
  inFence: boolean;
  fenceChar: string;
  fenceLen: number;
}

function advanceFencedLineIfAny(
  md: string,
  i: number,
  state: FenceScanState,
  skipIndentedCode: boolean,
): number | null {
  let j = i;
  let spaces = 0;
  while (j < md.length && md[j] === ' ' && spaces < 4) {
    j += 1;
    spaces += 1;
  }
  const fc = md[j];
  if (spaces <= 3 && (fc === '`' || fc === '~')) {
    const len = runLength(md, j, fc);
    if (len >= 3) {
      if (!state.inFence) {
        const br = findNextLineBreak(md, j + len);
        const info = md.slice(j + len, br.idx);
        if (fc !== '`' || !info.includes('`')) {
          state.inFence = true;
          state.fenceChar = fc;
          state.fenceLen = len;
          return br.idx + br.eolLen;
        }
      } else if (fc === state.fenceChar && len >= state.fenceLen) {
        const br = findNextLineBreak(md, j + len);
        if (md.slice(j + len, br.idx).trim() === '') {
          state.inFence = false;
          return br.idx + br.eolLen;
        }
      }
    }
  }
  if (!state.inFence && skipIndentedCode && (md[i] === '\t' || spaces === 4)) {
    const br = findNextLineBreak(md, i);
    return br.idx + br.eolLen;
  }
  if (state.inFence) {
    const br = findNextLineBreak(md, i);
    return br.idx + br.eolLen;
  }
  return null;
}

/** Parse all inline Bear 2 `#tag` and `#multi word#` tokens from Markdown. */
export function parseMarkdownTags(markdown: string): ParsedMarkdownTags {
  const md = markdown ?? '';
  const tokens: MarkdownTagToken[] = [];
  const spans: MarkdownTagSpan[] = [];
  const invalid: MarkdownTagInvalid[] = [];
  const tags: string[] = [];
  const seenKeys = new Set<string>();
  let truncated = false;

  let i = 0;
  let atLineStart = true;
  let noMoreCommentClose = false;
  const skipMemo = createSkipScanMemo();
  const fenceState: FenceScanState = { inFence: false, fenceChar: '`', fenceLen: 3 };

  while (i < md.length) {
    const c = md[i]!;

    if (atLineStart || fenceState.inFence) {
      const nextIdx = advanceFencedLineIfAny(md, i, fenceState, atLineStart);
      if (nextIdx !== null) {
        i = nextIdx;
        atLineStart = true;
        continue;
      }
    }

    if (c === '\n' || c === '\r') {
      i += c === '\r' && md[i + 1] === '\n' ? 2 : 1;
      atLineStart = true;
      continue;
    }
    atLineStart = false;

    // Fast-skip plain prose runs that cannot start any markdown/tag/URL construct.
    let code = md.charCodeAt(i);
    if (
      code !== 92 && code !== 60 && code !== 96 && code !== 33 && code !== 91 &&
      code !== 35 && code !== 65283 &&
      code !== 104 && code !== 72 && code !== 119 && code !== 87
    ) {
      let next = i + 1;
      while (next < md.length) {
        const ch = md.charCodeAt(next);
        if (
          ch === 10 || ch === 13 || ch === 92 || ch === 60 || ch === 96 || ch === 33 || ch === 91 ||
          ch === 35 || ch === 65283 ||
          ch === 104 || ch === 72 || ch === 119 || ch === 87
        ) {
          break;
        }
        next += 1;
      }
      i = next;
      continue;
    }

    if (c === '\\') {
      if (i + 1 < md.length && md[i + 1] !== '\n' && md[i + 1] !== '\r') i += 2;
      else i += 1;
      continue;
    }

    // HTML comments `<!-- ... -->` (may span lines; skips Bear image width metadata & comments).
    if (!noMoreCommentClose && c === '<' && md.startsWith('<!--', i)) {
      if (md.startsWith('<!-->', i)) {
        i += 5;
        atLineStart = false;
        continue;
      }
      if (md.startsWith('<!--->', i)) {
        i += 6;
        atLineStart = false;
        continue;
      }
      const close = md.indexOf('-->', i + 4);
      if (close !== -1) {
        i = close + 3;
        atLineStart = false;
        continue;
      }
      noMoreCommentClose = true;
    }

    // Inline code span.
    if (c === '`') {
      const len = runLength(md, i, '`');
      const close = findClosingBackticksMemo(md, i + len, len, skipMemo);
      i = close !== -1 ? close + len : i + len;
      continue;
    }

    // Images, wiki links `[[target|display]]`, and links.
    if (c === '!' && md[i + 1] === '[') {
      const end = skipLinkOrImage(md, i + 1, skipMemo);
      i = end !== -1 ? end : i + 1;
      continue;
    }
    if (c === '[' && md[i + 1] === '[') {
      const end = skipWikiLink(md, i, skipMemo);
      if (end !== -1) {
        i = end;
        continue;
      }
    }
    if (c === '[') {
      const end = skipLinkOrImage(md, i, skipMemo);
      i = end !== -1 ? end : i + 1;
      continue;
    }

    // Autolinks & inline HTML tags.
    if (c === '<' && i >= skipMemo.noMoreGtBefore) {
      let close = skipMemo.cachedGtPos;
      if (close !== -1 && close <= i) {
        close = md.indexOf('>', i + 1);
        skipMemo.cachedGtPos = close;
      }
      const lineEnd = getSkipLineEnd(md, i + 1, skipMemo);
      if (close === -1 || close >= lineEnd) {
        skipMemo.noMoreGtBefore = lineEnd;
      } else {
        const probe = md.slice(i + 1, Math.min(close, i + 65));
        if (/^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/\/|[A-Za-z!/?])/.test(probe)) {
          i = close + 1;
          continue;
        }
      }
    }

    // Bare URLs.
    if (
      (c === 'h' || c === 'H' || c === 'w' || c === 'W') &&
      (i === 0 || !isAsciiAlnum(md[i - 1]!))
    ) {
      const tail = md.slice(i, i + 8).toLowerCase();
      if (
        tail.startsWith('http://') ||
        tail.startsWith('https://') ||
        tail.startsWith('www.')
      ) {
        i = skipBareUrl(md, i);
        continue;
      }
    }

    // Candidate hashtag (Bear 2 single-word `#tag` OR closing-hash `#multi word#`).
    if (c === '#' || c === '＃') {
      let prev = '';
      if (i > 0) {
        const prevLo = md.charCodeAt(i - 1);
        if (i >= 2 && prevLo >= 0xdc00 && prevLo <= 0xdfff) {
          const prevHi = md.charCodeAt(i - 2);
          if (prevHi >= 0xd800 && prevHi <= 0xdbff) {
            prev = String.fromCodePoint(md.codePointAt(i - 2)!);
          } else {
            prev = md[i - 1]!;
          }
        } else {
          prev = md[i - 1]!;
        }
      }
      const boundaryOk =
        i === 0 ||
        (prev !== '' && (isWhitespace(prev) || !isExcludedBoundaryChar(prev)));
      const nextCp = i + 1 < md.length ? md.codePointAt(i + 1) : undefined;

      if (boundaryOk && nextCp !== undefined && isTagCharCp(nextCp)) {
        // Prefer Bear 2 closing-hash multi-word tag when a valid closing `#` appears on this line.
        const multiEnd = findBearClosingHashEnd(md, i, skipMemo);
        let closed = false;
        let end = -1;
        let rawBody = '';

        if (multiEnd !== -1) {
          closed = true;
          end = multiEnd;
          rawBody = md.slice(i + 1, multiEnd - 1);
        } else {
          let j = i + 1;
          while (j < md.length) {
            const cp = md.codePointAt(j)!;
            if (!isTagCharCp(cp)) break;
            j += cp > 0xffff ? 2 : 1;
          }
          const candidateBody = md.slice(i + 1, j);
          const normalizedBody = normalizeTagToken(candidateBody);
          if (normalizedBody.length > 0) {
            const rawBodyLen = normalizedBodyWithRawLength(candidateBody);
            end = i + 1 + rawBodyLen;
            rawBody = md.slice(i + 1, end);
            // Allow single-word explicit closing hash (`#tag#`) cleanly when unambiguous.
            if (md[end] === '#' || md[end] === '＃') {
              const afterClose = end + 1;
              const afterCp = afterClose < md.length ? md.codePointAt(afterClose)! : -1;
              if (
                afterCp < 0 ||
                isWhitespace(String.fromCodePoint(afterCp)) ||
                !isExcludedBoundaryCp(afterCp)
              ) {
                end = afterClose;
                closed = true;
              }
            }
          }
        }

        if (end !== -1 && rawBody.length > 0) {
          const normalizedPathInput = rawBody.replace(/／/g, '/');
          if (isIgnoredUnclosedTag(normalizedPathInput, closed)) {
            i = end;
            continue;
          }
          const finalRaw = md.slice(i, end);
          tokens.push({ raw: finalRaw, start: i, end });
          const res = normalizeTagPath(normalizedPathInput);
          spans.push({
            path: res.ok ? res.value.displayPath : normalizedPathInput,
            raw: finalRaw,
            start: i,
            end,
            ...(closed ? { closed: true } : {}),
          });
          if (!res.ok) {
            invalid.push({ raw: finalRaw, error: res.error, code: res.error });
          } else if (!seenKeys.has(res.value.pathKey)) {
            seenKeys.add(res.value.pathKey);
            if (tags.length < TAXONOMY_MAX_TAGS_PER_GUIDE) {
              tags.push(res.value.displayPath);
            } else {
              truncated = true;
            }
          }
          i = end;
          continue;
        }
      }
      i += 1;
      continue;
    }

    i += 1;
  }

  return { tags, invalid, truncated, spans, tokens };
}

/**
 * Atomically rewrite `#oldPath` (and descendant `#oldPath/sub`) tag tokens inside Markdown
 * using AST span offsets from `parseMarkdownTags`, skipping code/URLs/HTML comments/escapes.
 * Automatically wraps the rewritten tag with a closing `#` when the new label has spaces.
 */
export function replaceTagInMarkdown(
  markdown: string,
  oldPath: string,
  newPath: string,
): { markdown: string; replacedCount: number } {
  const md = markdown ?? '';
  const oldNorm = normalizeTagPath(oldPath);
  const newNorm = normalizeTagPath(newPath);
  if (!oldNorm.ok || !newNorm.ok) {
    return { markdown: md, replacedCount: 0 };
  }
  const oldKey = oldNorm.value.pathKey;
  const oldPartsCount = oldNorm.value.parts.length;
  const { spans } = parseMarkdownTags(md);
  if (spans.length === 0) return { markdown: md, replacedCount: 0 };

  const replacements: Array<{ start: number; end: number; next: string }> = [];
  for (const span of spans) {
    const spanNorm = normalizeTagPath(span.path);
    if (!spanNorm.ok) continue;
    const key = spanNorm.value.pathKey;
    if (key !== oldKey && !key.startsWith(`${oldKey}/`)) continue;
    const suffixParts = spanNorm.value.parts.slice(oldPartsCount);
    const targetPath = [...newNorm.value.parts, ...suffixParts].join('/');
    const hashChar: '#' | '＃' = span.raw.startsWith('＃') ? '＃' : '#';
    const nextRaw = formatBearInlineTag(targetPath, hashChar);
    if (!nextRaw || nextRaw === span.raw) continue;
    replacements.push({ start: span.start, end: span.end, next: nextRaw });
  }

  if (replacements.length === 0) return { markdown: md, replacedCount: 0 };

  let out = '';
  let cursor = 0;
  for (let idx = 0; idx < replacements.length; idx += 1) {
    const r = replacements[idx]!;
    if (r.start < cursor) continue;
    out += md.slice(cursor, r.start) + r.next;
    cursor = r.end;
  }
  out += md.slice(cursor);
  return { markdown: out, replacedCount: replacements.length };
}

/**
 * Remove matching tag tokens (`#tag` or descendants) from Markdown cleanly.
 * Used when a user deletes a tag and chooses to strip it from document bodies.
 */
export function removeTagFromMarkdown(
  markdown: string,
  tagPath: string,
): { markdown: string; removedCount: number } {
  const md = markdown ?? '';
  const targetKey = tagPathKey(tagPath);
  if (!targetKey) return { markdown: md, removedCount: 0 };
  const { spans } = parseMarkdownTags(md);
  const hits = spans.filter((sp) => {
    const k = tagPathKey(sp.path);
    return k === targetKey || k.startsWith(`${targetKey}/`);
  });
  if (hits.length === 0) return { markdown: md, removedCount: 0 };
  let out = '';
  let cursor = 0;
  for (let idx = 0; idx < hits.length; idx += 1) {
    const tok = hits[idx]!;
    if (tok.start < cursor) continue;
    out += md.slice(cursor, tok.start);
    const before = tok.start > 0 ? md[tok.start - 1]! : '';
    const after = tok.end < md.length ? md[tok.end]! : '';
    if (before && after && !isWhitespace(before) && !isWhitespace(after)) {
      out += ' ';
    }
    cursor = tok.end;
  }
  out += md.slice(cursor);
  return { markdown: out, removedCount: hits.length };
}

export function stripMarkdownTags(markdown: string): string {
  const md = markdown ?? '';
  const { tokens } = parseMarkdownTags(md);
  if (tokens.length === 0) return md;
  let out = '';
  let cursor = 0;
  for (const tok of tokens) {
    if (tok.start < cursor) continue;
    out += md.slice(cursor, tok.start);
    const before = tok.start > 0 ? md[tok.start - 1]! : '';
    const after = tok.end < md.length ? md[tok.end]! : '';
    if (before && after && !isWhitespace(before) && !isWhitespace(after)) {
      out += ' ';
    }
    cursor = tok.end;
  }
  out += md.slice(cursor);
  return out;
}

export function isInlineTagRepresentable(tag: string): boolean {
  const norm = normalizeTagPath(tag);
  if (!norm.ok) return false;
  const raw = formatBearInlineTag(norm.value.displayPath);
  const parsed = parseMarkdownTags(raw);
  return (
    parsed.tokens.length === 1 &&
    parsed.tokens[0]!.start === 0 &&
    parsed.tokens[0]!.end === raw.length &&
    parsed.tags.length === 1 &&
    parsed.tags[0] === norm.value.displayPath &&
    parsed.invalid.length === 0
  );
}

export function inspectMarkdownTitle(
  markdown: string,
  maxChars = 80,
): { present: boolean; title: string | null } {
  const raw = extractRawLeadingH1Body(markdown);
  if (!raw.present) return { present: false, title: null };
  if (!raw.body) return { present: true, title: null };
  return {
    present: true,
    title: Array.from(raw.body).slice(0, Math.max(1, maxChars)).join(''),
  };
}

export function extractMarkdownTitle(markdown: string, maxChars = 80): string | null {
  return inspectMarkdownTitle(markdown, maxChars).title;
}

export function deriveMarkdownTitle(
  markdown: string,
  fallback?: string | null,
  maxChars = 80,
): string | null {
  const extracted = extractMarkdownTitle(markdown, maxChars);
  if (extracted !== null) return extracted;
  return fallback === undefined ? null : fallback;
}

export const extractLeadingTitle = extractMarkdownTitle;

export function replaceLeadingMarkdownTitle(markdown: string, title: string): string {
  const md = markdown ?? '';
  const info = inspectMarkdownTitle(md);
  if (!info.present) return md;
  const lines = md.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.trim() === '') continue;
    lines[i] = `# ${title.trim()}`;
    break;
  }
  return lines.join('\n');
}

export function deriveEditableMarkdown(
  markdown: string,
  tags: ReadonlyArray<string>,
  options?: { prependTitle?: string | null; defaultTitles?: ReadonlyArray<string> },
): string {
  let md = markdown ?? '';
  const prependTitle = options?.prependTitle;
  const defaultTitles = new Set(
    (options?.defaultTitles ?? []).map((t) => t.trim()).filter(Boolean),
  );
  if (
    typeof prependTitle === 'string' &&
    prependTitle.trim() !== '' &&
    !defaultTitles.has(prependTitle.trim()) &&
    inspectMarkdownTitle(md).present === false
  ) {
    md = md.trim() === '' ? `# ${prependTitle.trim()}` : `# ${prependTitle.trim()}\n\n${md}`;
  }
  if (tags.length === 0) return md;
  if (parseMarkdownTags(md).tokens.length > 0) return md;
  const line = tags
    .map((tag) => formatBearInlineTag(tag))
    .filter(Boolean)
    .join(' ');
  if (!line) return md;
  if (md.trim() === '') return line;
  return `${md.trimEnd()}\n\n${line}`;
}

export function extractMarkdownImageUrls(markdown: string): string[] {
  const md = markdown ?? '';
  const urls: string[] = [];
  let i = 0;
  let atLineStart = true;
  let noMoreCommentClose = false;
  const skipMemo = createSkipScanMemo();
  const fenceState: FenceScanState = { inFence: false, fenceChar: '`', fenceLen: 3 };
  while (i < md.length) {
    const c = md[i]!;
    if (atLineStart || fenceState.inFence) {
      const nextIdx = advanceFencedLineIfAny(md, i, fenceState, false);
      if (nextIdx !== null) {
        i = nextIdx;
        atLineStart = true;
        continue;
      }
    }
    if (c === '\n') {
      i += 1;
      atLineStart = true;
      continue;
    }
    atLineStart = false;
    if (c === '\\') {
      if (i + 1 < md.length && md[i + 1] !== '\n' && md[i + 1] !== '\r') i += 2;
      else i += 1;
      continue;
    }
    if (!noMoreCommentClose && c === '<' && md.startsWith('<!--', i)) {
      if (md.startsWith('<!-->', i)) {
        i += 5;
        atLineStart = false;
        continue;
      }
      if (md.startsWith('<!--->', i)) {
        i += 6;
        atLineStart = false;
        continue;
      }
      const close = md.indexOf('-->', i + 4);
      if (close !== -1) {
        i = close + 3;
        atLineStart = false;
        continue;
      }
      noMoreCommentClose = true;
    }
    if (c === '`') {
      const len = runLength(md, i, '`');
      const close = findClosingBackticksMemo(md, i + len, len, skipMemo);
      i = close === -1 ? i + len : close + len;
      continue;
    }
    if (c === '!' && md[i + 1] === '[') {
      const parts = skipLinkOrImageParts(md, i + 1, skipMemo);
      if (parts) {
        const dest = md.slice(parts.closeBracket + 2, parts.closeParen).trim();
        let url = dest;
        if (url.startsWith('<')) {
          const gt = url.indexOf('>');
          url = gt === -1 ? url.slice(1) : url.slice(1, gt);
        } else {
          url = url.split(/\s+/)[0] ?? '';
        }
        if (url) urls.push(url);
        i = parts.end;
        continue;
      }
    }
    i += 1;
  }
  return urls;
}

export function markdownCharLength(markdown: string): number {
  return Array.from(markdown ?? '').length;
}

export {
  CONTROL_CHAR_RE as MARKDOWN_CONTROL_CHAR_RE,
  MAX_TAG_LENGTH as MARKDOWN_MAX_TAG_LENGTH,
  splitTagPath,
};

export const parseInlineTags = parseMarkdownTags;
export const extractInlineTags = parseMarkdownTags;
