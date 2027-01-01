/**
 * Pure-TS, zero-regex ASCII CharCode LUT Mermaid compute kernel.
 * Bit-for-bit aligned with `crates/mermaid-core-wasm/src/lib.rs` (UTF-16 token spans,
 * block-stack & XSS prevalidation, comment/whitespace-invariant FNV-1a 64-bit fingerprint
 * & handDrawnSeed, and CJK/Latin semantic search term extraction).
 */

export const MERMAID_TOK_PLAIN = 0;
export const MERMAID_TOK_KEYWORD = 1;
export const MERMAID_TOK_STRING = 2;
export const MERMAID_TOK_COMMENT = 3;
export const MERMAID_TOK_NUMBER = 4;
export const MERMAID_TOK_TYPE = 5;
export const MERMAID_TOK_OPERATOR = 6;
export const MERMAID_TOK_DIRECTIVE = 7;

export type MermaidTokenKindId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface MermaidDiagnostic {
  line: number;
  col: number;
  kind:
    | 'unsafe_directive'
    | 'unsafe_html'
    | 'unexpected_end'
    | 'unmatched_bracket'
    | 'unclosed_bracket'
    | 'unclosed_quote'
    | 'unclosed_directive'
    | 'unclosed_block';
  message: string;
}

export interface MermaidFingerprint {
  seed: number;
  fp: string;
}

export interface MermaidCoreEngine {
  readonly backend: 'ts' | 'wasm';
  /** Packed UTF-16 code-unit triples: `[start, len, kind, ...]`. */
  tokenize(source: string): Uint32Array;
  prevalidate(source: string): MermaidDiagnostic[];
  fingerprint(source: string): MermaidFingerprint;
  extractSearchTerms(source: string): string;
}

const MERMAID_KEYWORDS = new Set<string>([
  'flowchart',
  'graph',
  'sequenceDiagram',
  'classDiagram',
  'stateDiagram',
  'stateDiagram-v2',
  'erDiagram',
  'journey',
  'gantt',
  'pie',
  'gitGraph',
  'mindmap',
  'timeline',
  'quadrantChart',
  'requirementDiagram',
  'xychart-beta',
  'block-beta',
  'subgraph',
  'end',
  'direction',
  'participant',
  'actor',
  'as',
  'Note',
  'note',
  'over',
  'left',
  'right',
  'of',
  'activate',
  'deactivate',
  'loop',
  'alt',
  'else',
  'opt',
  'par',
  'and',
  'critical',
  'option',
  'break',
  'rect',
  'autonumber',
  'classDef',
  'class',
  'style',
  'linkStyle',
  'click',
  'title',
  'section',
  'accTitle',
  'accDescr',
  'state',
  'TB',
  'TD',
  'BT',
  'RL',
  'LR',
]);

const EXTRA_STOPWORDS = new Set<string>([
  'fill',
  'stroke',
  'color',
  'rx',
  'ry',
  'width',
  'height',
  'rgb',
  'rgba',
  'hsl',
  'font',
  'solid',
  'dashed',
  'dotted',
  'transparent',
  'none',
  'true',
  'false',
]);

const PRE_HEADER_META = new Set<string>(['accTitle', 'accDescr', 'title', 'direction']);

const SEQ_BLOCK_OPENERS = new Set<string>([
  'par',
  'alt',
  'opt',
  'loop',
  'rect',
  'critical',
  'break',
  'box',
]);

const CC_IDENT_START = 1;
const CC_IDENT_CONT = 2;
const CC_DIGIT = 4;
const CC_HEX_OR_NUM = 8;
const CC_ASCII_WS = 16;

const ASCII_LUT = new Uint8Array(128);
for (let c = 0x30; c <= 0x39; c += 1) {
  ASCII_LUT[c] = CC_DIGIT | CC_HEX_OR_NUM | CC_IDENT_CONT;
}
for (let c = 0x41; c <= 0x5a; c += 1) {
  ASCII_LUT[c] = CC_IDENT_START | CC_IDENT_CONT | (c <= 0x46 ? CC_HEX_OR_NUM : 0);
}
for (let c = 0x61; c <= 0x7a; c += 1) {
  ASCII_LUT[c] = CC_IDENT_START | CC_IDENT_CONT | (c <= 0x66 ? CC_HEX_OR_NUM : 0);
}
ASCII_LUT[0x5f] = CC_IDENT_START | CC_IDENT_CONT | CC_HEX_OR_NUM; // '_'
ASCII_LUT[0x2d] = CC_IDENT_CONT; // '-'
ASCII_LUT[0x2e] = CC_HEX_OR_NUM; // '.'
ASCII_LUT[0x58] |= CC_HEX_OR_NUM; // 'X'
ASCII_LUT[0x78] |= CC_HEX_OR_NUM; // 'x'
ASCII_LUT[0x20] |= CC_ASCII_WS; // ' '
ASCII_LUT[0x09] |= CC_ASCII_WS; // '\t'
ASCII_LUT[0x0d] |= CC_ASCII_WS; // '\r'
ASCII_LUT[0x0a] |= CC_ASCII_WS; // '\n'

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x0100000001b3n;
const U64_MASK = 0xffffffffffffffffn;

function isAsciiWsByte(b: number): boolean {
  return b < 128 && (ASCII_LUT[b]! & CC_ASCII_WS) !== 0;
}

function isIdentStartByte(b: number): boolean {
  return b < 128 && (ASCII_LUT[b]! & CC_IDENT_START) !== 0;
}

function isIdentContByte(b: number): boolean {
  return b < 128 && (ASCII_LUT[b]! & CC_IDENT_CONT) !== 0;
}

function isDigitByte(b: number): boolean {
  return b < 128 && (ASCII_LUT[b]! & CC_DIGIT) !== 0;
}

function isHexOrNumByte(b: number): boolean {
  return b < 128 && (ASCII_LUT[b]! & CC_HEX_OR_NUM) !== 0;
}

function isMermaidTypeBytes(bytes: Uint8Array, start: number, end: number): boolean {
  if (end - start < 2) return false;
  const first = bytes[start]!;
  if (first < 0x41 || first > 0x5a) return false;
  let hasLower = false;
  for (let i = start + 1; i < end; i += 1) {
    const c = bytes[i]!;
    if (!(isIdentStartByte(c) || isDigitByte(c))) return false;
    if (c >= 0x61 && c <= 0x7a) hasLower = true;
  }
  return hasLower;
}

function strongOpLenBytes(b: Uint8Array, i: number, len: number): number {
  const rem = len - i;
  if (rem >= 4 && b[i] === 45 && b[i + 1] === 45 && b[i + 2] === 62 && b[i + 3] === 62) return 4;
  if (rem >= 3) {
    const c0 = b[i]!;
    const c1 = b[i + 1]!;
    const c2 = b[i + 2]!;
    if (
      (c0 === 45 && c1 === 45 && c2 === 62) || // -->
      (c0 === 45 && c1 === 45 && c2 === 45) || // ---
      (c0 === 45 && c1 === 46 && c2 === 62) || // -.>
      (c0 === 61 && c1 === 61 && c2 === 62) || // ==>
      (c0 === 61 && c1 === 61 && c2 === 61) || // ===
      (c0 === 45 && c1 === 62 && c2 === 62) || // ->>
      (c0 === 45 && c1 === 45 && c2 === 120) || // --x
      (c0 === 45 && c1 === 45 && c2 === 41) || // --)
      (c0 === 60 && c1 === 45 && c2 === 45) || // <--
      (c0 === 60 && c1 === 61 && c2 === 61) // <==
    ) {
      return 3;
    }
    if (rem >= 4 && c0 === 124 && c1 === 124 && c2 === 45 && b[i + 3] === 45) return 4;
  }
  if (rem >= 2) {
    const c0 = b[i]!;
    const c1 = b[i + 1]!;
    if (
      (c0 === 45 && c1 === 62) || // ->
      (c0 === 61 && c1 === 62) || // =>
      (c0 === 45 && c1 === 120) || // -x
      (c0 === 45 && c1 === 41) || // -)
      (c0 === 58 && c1 === 58) || // ::
      (c0 === 45 && c1 === 45) || // --
      (c0 === 61 && c1 === 61) // ==
    ) {
      return 2;
    }
  }
  return 0;
}

function utf8Step(b: Uint8Array, i: number, end: number): [number, number] {
  const c = b[i]!;
  if (c < 0x80) return [1, 1];
  if (c < 0xe0) return [Math.min(end - i, 2), 1];
  if (c < 0xf0) return [Math.min(end - i, 3), 1];
  return [Math.min(end - i, 4), 2];
}

function isUnescapedQuote(b: Uint8Array, start: number, i: number): boolean {
  let bs = 0;
  let k = i;
  while (k > start && b[k - 1] === 92) {
    bs += 1;
    k -= 1;
  }
  return (bs & 1) === 0;
}

function utf16LenSlice(b: Uint8Array, start: number, end: number): number {
  let i = start;
  let n = 0;
  while (i < end) {
    const [u8l, u16l] = utf8Step(b, i, end);
    i += u8l;
    n += u16l;
  }
  return n;
}

function findSubBytes(hay: Uint8Array, start: number, end: number, needle: Uint8Array): number {
  const nlen = needle.length;
  if (nlen === 0 || end - start < nlen) return -1;
  const lim = end - nlen;
  for (let i = start; i <= lim; i += 1) {
    let ok = true;
    for (let j = 0; j < nlen; j += 1) {
      if (hay[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function findAsciiCiBytes(hay: Uint8Array, start: number, end: number, needleLower: Uint8Array): number {
  const nlen = needleLower.length;
  if (nlen === 0 || end - start < nlen) return -1;
  const lim = end - nlen;
  for (let i = start; i <= lim; i += 1) {
    let ok = true;
    for (let j = 0; j < nlen; j += 1) {
      const c = hay[i + j]!;
      const lc = c >= 65 && c <= 90 ? c + 32 : c;
      if (lc !== needleLower[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i - start;
  }
  return -1;
}

function trimStartIdx(b: Uint8Array, start: number, end: number): number {
  while (start < end && isAsciiWsByte(b[start]!)) start += 1;
  return start;
}

function trimEndIdx(b: Uint8Array, start: number, end: number): number {
  while (end > start && isAsciiWsByte(b[end - 1]!)) end -= 1;
  return end;
}

function stripBomStart(b: Uint8Array, start: number, end: number): number {
  if (end - start >= 3 && b[start] === 0xef && b[start + 1] === 0xbb && b[start + 2] === 0xbf) {
    return start + 3;
  }
  return start;
}

function fnvBytes(h: bigint, b: Uint8Array, start: number, end: number): bigint {
  let cur = h;
  for (let i = start; i < end; i += 1) {
    cur = ((cur ^ BigInt(b[i]!)) * FNV_PRIME) & U64_MASK;
  }
  return cur;
}

const NEEDLE_CLOSE_DIR = textEncoder.encode('}%%');
const NEEDLE_JS = textEncoder.encode('javascript:');
const NEEDLE_VBS = textEncoder.encode('vbscript:');
const NEEDLE_SCRIPT = textEncoder.encode('<script');
const NEEDLE_DATA_HTML = textEncoder.encode('data:text/html');
const XSS_ATTRS: ReadonlyArray<{ pat: Uint8Array; msg: string }> = [
  { pat: textEncoder.encode('onerror='), msg: '检测到不安全的事件属性 onerror=' },
  { pat: textEncoder.encode('onload='), msg: '检测到不安全的事件属性 onload=' },
  { pat: textEncoder.encode('onclick='), msg: '检测到不安全的事件属性 onclick=' },
  { pat: textEncoder.encode('onmouseover='), msg: '检测到不安全的事件属性 onmouseover=' },
];

function pushTok(arr: number[], start: number, len: number, kind: number): void {
  if (len <= 0) return;
  const n = arr.length;
  if (n >= 3 && arr[n - 1] === kind && arr[n - 3]! + arr[n - 2]! === start) {
    arr[n - 2] = arr[n - 2]! + len;
  } else {
    arr.push(start, len, kind);
  }
}

function firstWordStr(b: Uint8Array, start: number, end: number): string {
  let i = start;
  while (i < end && (isIdentStartByte(b[i]!) || isDigitByte(b[i]!) || b[i] === 45)) {
    i += 1;
  }
  return textDecoder.decode(b.subarray(start, i));
}

function leadingWsU16(b: Uint8Array, start: number, end: number): number {
  let i = start;
  while (i < end && (b[i] === 32 || b[i] === 9)) i += 1;
  return i - start;
}

function decodeCp(b: Uint8Array, i: number, end: number): [number, number] {
  const b0 = b[i]!;
  if (b0 < 0x80) return [b0, 1];
  if (b0 < 0xe0 && i + 1 < end) return [((b0 & 0x1f) << 6) | (b[i + 1]! & 0x3f), 2];
  if (b0 < 0xf0 && i + 2 < end) {
    return [((b0 & 0x0f) << 12) | ((b[i + 1]! & 0x3f) << 6) | (b[i + 2]! & 0x3f), 3];
  }
  if (i + 3 < end) {
    return [
      ((b0 & 0x07) << 18) |
        ((b[i + 1]! & 0x3f) << 12) |
        ((b[i + 2]! & 0x3f) << 6) |
        (b[i + 3]! & 0x3f),
      4,
    ];
  }
  return [0xfffd, 1];
}

function isSeqArrowStart(input: Uint8Array, start: number, end: number): boolean {
  const ts = trimStartIdx(input, start, end);
  const rem = end - ts;
  if (rem < 2) return false;
  const b0 = input[ts]!;
  const b1 = input[ts + 1]!;
  if (b0 === 45) {
    // `->`, `-->`? (Wait: single `-` followed by `>`, `)`, `x`, or `-` then `>` / `)` / `x`)
    if (b1 === 62 || b1 === 41 || b1 === 120) return true;
    if (b1 === 45 && rem >= 3) {
      const b2 = input[ts + 2]!;
      if (b2 === 62 || b2 === 41 || b2 === 120) return true;
    }
  }
  if (b0 === 60 && b1 === 60 && rem >= 3 && input[ts + 2] === 45) return true;
  return false;
}

function isCjkCp(u: number): boolean {
  return (
    (u >= 0x4e00 && u <= 0x9fff) ||
    (u >= 0x3400 && u <= 0x4dbf) ||
    (u >= 0xf900 && u <= 0xfaff) ||
    (u >= 0x20000 && u <= 0x2ceaf) ||
    (u >= 0x2ceb0 && u <= 0x2ebef) ||
    (u >= 0x30000 && u <= 0x323af)
  );
}

export const tsMermaidCoreEngine: MermaidCoreEngine = {
  backend: 'ts',

  tokenize(source: string): Uint32Array {
    if (!source) return new Uint32Array(0);
    const input = textEncoder.encode(source);
    const len = input.length;
    const out: number[] = [];
    const maxOutLen = 200_000 * 3;
    let u16Base = 0;
    let i = 0;
    while (i < len) {
      if (out.length >= maxOutLen) break;
      const b = input[i]!;
      if (b === 10 || b === 13) {
        const step = b === 13 && i + 1 < len && input[i + 1] === 10 ? 2 : 1;
        pushTok(out, u16Base, step, MERMAID_TOK_PLAIN);
        u16Base += step;
        i += step;
        continue;
      }
      if (b === 37 && i + 1 < len && input[i + 1] === 37) {
        let lineEnd = i + 2;
        while (lineEnd < len && input[lineEnd] !== 10 && input[lineEnd] !== 13) lineEnd += 1;
        if (i + 2 < lineEnd && input[i + 2] === 123) {
          const hit = findSubBytes(input, i, lineEnd, NEEDLE_CLOSE_DIR);
          if (hit >= 0) {
            const tokEnd = hit + 3;
            const ulen = utf16LenSlice(input, i, tokEnd);
            pushTok(out, u16Base, ulen, MERMAID_TOK_DIRECTIVE);
            u16Base += ulen;
            i = tokEnd;
            continue;
          }
          const ulen = utf16LenSlice(input, i, lineEnd);
          pushTok(out, u16Base, ulen, MERMAID_TOK_DIRECTIVE);
          u16Base += ulen;
          i = lineEnd;
          continue;
        }
        const ulen = utf16LenSlice(input, i, lineEnd);
        pushTok(out, u16Base, ulen, MERMAID_TOK_COMMENT);
        u16Base += ulen;
        i = lineEnd;
        continue;
      }
      if (b === 34) {
        let j = i + 1;
        while (j < len && input[j] !== 10 && input[j] !== 13) {
          if (input[j] === 92 && j + 1 < len && input[j + 1] !== 10 && input[j + 1] !== 13) {
            const [u8l] = utf8Step(input, j + 1, len);
            j += 1 + u8l;
            continue;
          }
          if (input[j] === 34) {
            j += 1;
            break;
          }
          const [u8l] = utf8Step(input, j, len);
          j += u8l;
        }
        const ulen = utf16LenSlice(input, i, j);
        pushTok(out, u16Base, ulen, MERMAID_TOK_STRING);
        u16Base += ulen;
        i = j;
        continue;
      }
      const opLen = strongOpLenBytes(input, i, len);
      if (opLen > 0) {
        pushTok(out, u16Base, opLen, MERMAID_TOK_OPERATOR);
        u16Base += opLen;
        i += opLen;
        continue;
      }
      if (isDigitByte(b) && (i === 0 || !isIdentContByte(input[i - 1]!))) {
        let j = i + 1;
        while (j < len && isHexOrNumByte(input[j]!)) j += 1;
        const ulen = j - i;
        pushTok(out, u16Base, ulen, MERMAID_TOK_NUMBER);
        u16Base += ulen;
        i = j;
        continue;
      }
      if (isIdentStartByte(b)) {
        let j = i + 1;
        while (j < len && isIdentContByte(input[j]!)) {
          if (
            input[j] === 45 &&
            j + 1 < len &&
            (input[j + 1] === 45 || input[j + 1] === 62 || input[j + 1] === 46)
          ) {
            break;
          }
          j += 1;
        }
        const word = textDecoder.decode(input.subarray(i, j));
        const kind = MERMAID_KEYWORDS.has(word)
          ? MERMAID_TOK_KEYWORD
          : isMermaidTypeBytes(input, i, j)
            ? MERMAID_TOK_TYPE
            : MERMAID_TOK_PLAIN;
        const ulen = j - i;
        pushTok(out, u16Base, ulen, kind);
        u16Base += ulen;
        i = j;
        continue;
      }
      const [u8l, u16l] = utf8Step(input, i, len);
      pushTok(out, u16Base, u16l, MERMAID_TOK_PLAIN);
      u16Base += u16l;
      i += u8l;
    }
    return Uint32Array.from(out);
  },

  prevalidate(source: string): MermaidDiagnostic[] {
    const input = textEncoder.encode(source);
    const len = input.length;
    const diags: MermaidDiagnostic[] = [];
    const pushDiag = (d: MermaidDiagnostic) => {
      if (diags.length < 64) diags.push(d);
    };
    const stack: Array<[string, number, number]> = [];
    const pstack: Array<[number, number, number]> = [];
    let inDirective = false;
    let dirStart: [number, number] = [1, 1];
    let inFm = false;
    let inAccDescr = false;
    let sawHeader = false;
    let isErDiagram = false;
    let isSeqDiagram = false;

    let lineStart = 0;
    let lineNo = 0;
    let pos = 0;
    while (pos <= len) {
      if (pos === len || input[pos] === 10 || input[pos] === 13) {
        const isCr = pos < len && input[pos] === 13;
        lineNo += 1;
        const rawEnd = pos;
        const step = isCr && pos + 1 < len && input[pos + 1] === 10 ? 2 : 1;
        const noBomStart = lineNo === 1 ? stripBomStart(input, lineStart, rawEnd) : lineStart;
        const indentCol = leadingWsU16(input, noBomStart, rawEnd) + 1;
        let ts = trimStartIdx(input, noBomStart, rawEnd);
        lineStart = pos + step;
        pos += step;

        const isDashes =
          rawEnd - ts === 3 && input[ts] === 45 && input[ts + 1] === 45 && input[ts + 2] === 45;
        if (lineNo === 1 && isDashes) {
          inFm = true;
          continue;
        }
        if (inFm) {
          if (isDashes) inFm = false;
          continue;
        }
        const isDirLine =
          rawEnd - ts >= 3 && input[ts] === 37 && input[ts + 1] === 37 && input[ts + 2] === 123;
        const isCommentOnly =
          !inDirective && !isDirLine && rawEnd - ts >= 2 && input[ts] === 37 && input[ts + 1] === 37;
        if (!isCommentOnly && (ts < rawEnd || inDirective)) {
          const jsPos = findAsciiCiBytes(input, noBomStart, rawEnd, NEEDLE_JS);
          if (jsPos >= 0) {
            pushDiag({
              line: lineNo,
              col: utf16LenSlice(input, noBomStart, noBomStart + jsPos) + 1,
              kind: 'unsafe_directive',
              message: '检测到不安全的 javascript: 指令',
            });
          }
          const vbPos = findAsciiCiBytes(input, noBomStart, rawEnd, NEEDLE_VBS);
          if (vbPos >= 0) {
            pushDiag({
              line: lineNo,
              col: utf16LenSlice(input, noBomStart, noBomStart + vbPos) + 1,
              kind: 'unsafe_directive',
              message: '检测到不安全的 vbscript: 指令',
            });
          }
          const scPos = findAsciiCiBytes(input, noBomStart, rawEnd, NEEDLE_SCRIPT);
          if (scPos >= 0) {
            pushDiag({
              line: lineNo,
              col: utf16LenSlice(input, noBomStart, noBomStart + scPos) + 1,
              kind: 'unsafe_html',
              message: '检测到不安全的 <script 标签',
            });
          }
          const dhPos = findAsciiCiBytes(input, noBomStart, rawEnd, NEEDLE_DATA_HTML);
          if (dhPos >= 0) {
            pushDiag({
              line: lineNo,
              col: utf16LenSlice(input, noBomStart, noBomStart + dhPos) + 1,
              kind: 'unsafe_directive',
              message: '检测到不安全的 data:text/html 载荷',
            });
          }
          for (let ai = 0; ai < XSS_ATTRS.length; ai += 1) {
            const ap = findAsciiCiBytes(input, noBomStart, rawEnd, XSS_ATTRS[ai]!.pat);
            if (ap >= 0) {
              pushDiag({
                line: lineNo,
                col: utf16LenSlice(input, noBomStart, noBomStart + ap) + 1,
                kind: 'unsafe_html',
                message: XSS_ATTRS[ai]!.msg,
              });
            }
          }
        }
        let scanStart = noBomStart;
        if (inDirective) {
          const endIdx = findSubBytes(input, ts, rawEnd, NEEDLE_CLOSE_DIR);
          if (endIdx < 0) continue;
          inDirective = false;
          const tailStart = trimStartIdx(input, endIdx + 3, rawEnd);
          if (tailStart >= rawEnd) continue;
          scanStart = tailStart;
          ts = tailStart;
        } else if (isDirLine) {
          const endIdx = findSubBytes(input, ts, rawEnd, NEEDLE_CLOSE_DIR);
          if (endIdx < 0) {
            inDirective = true;
            dirStart = [lineNo, indentCol];
            continue;
          }
          const tailStart = trimStartIdx(input, endIdx + 3, rawEnd);
          if (tailStart >= rawEnd) continue;
          scanStart = tailStart;
          ts = tailStart;
        }
        if (ts >= rawEnd || isCommentOnly) {
          continue;
        }

        const effIndentCol =
          scanStart > noBomStart ? utf16LenSlice(input, noBomStart, scanStart) + 1 : indentCol;
        if (inAccDescr) {
          for (let ci = ts; ci < rawEnd; ci += 1) {
            if (input[ci] === 125) {
              inAccDescr = false;
              break;
            }
          }
          continue;
        }
        const fw = firstWordStr(input, ts, rawEnd);
        if (!sawHeader) {
          if (fw === 'accDescr') {
            const nextPos = ts + fw.length;
            if (nextPos < rawEnd && (isAsciiWsByte(input[nextPos]!) || input[nextPos] === 123)) {
              let openPos = -1;
              let closedSameLine = false;
              for (let ci = nextPos; ci < rawEnd; ci += 1) {
                if (input[ci] === 123 && openPos < 0) openPos = ci;
                else if (input[ci] === 125 && openPos >= 0) {
                  closedSameLine = true;
                  break;
                }
              }
              if (openPos >= 0 && !closedSameLine) inAccDescr = true;
              continue;
            }
          }
          if (!PRE_HEADER_META.has(fw)) {
            sawHeader = true;
            if (fw === 'erDiagram') isErDiagram = true;
            else if (fw === 'sequenceDiagram') isSeqDiagram = true;
          }
        }
        const isParticipantArrow =
          isSeqDiagram && fw !== 'box' && isSeqArrowStart(input, ts + fw.length, rawEnd);
        if (!isParticipantArrow) {
          if (fw === 'subgraph' || (isSeqDiagram && SEQ_BLOCK_OPENERS.has(fw))) {
            stack.push([fw, lineNo, effIndentCol]);
          } else if (
            fw === 'end' &&
            (rawEnd - ts === 3 || isAsciiWsByte(input[ts + 3]!) || input[ts + 3] === 59)
          ) {
            if (stack.length === 0) {
              pushDiag({
                line: lineNo,
                col: effIndentCol,
                kind: 'unexpected_end',
                message: '多余的 end 关键字',
              });
            } else {
              stack.pop();
            }
          }
        }

        let i = scanStart;
        let colU16 = scanStart > noBomStart ? effIndentCol : 1;
        let inQ = false;
        let qCol = 1;
        let inPipe = false;
        let sawSeqColon = false;
        while (i < rawEnd) {
          const c = input[i]!;
          if (!inQ && c === 37 && i + 1 < rawEnd && input[i + 1] === 37) break;
          if (!inQ && c === 58 && isSeqDiagram) sawSeqColon = true;
          if (c === 34) {
            if (!inQ) {
              inQ = true;
              qCol = colU16;
            } else if (isUnescapedQuote(input, noBomStart, i)) {
              inQ = false;
            }
            i += 1;
            colU16 += 1;
            continue;
          }
          if (inQ) {
            const [u8l, u16l] = utf8Step(input, i, rawEnd);
            i += u8l;
            colU16 += u16l;
            continue;
          }
          if (c === 124 && !isErDiagram) {
            inPipe = !inPipe;
            i += 1;
            colU16 += 1;
            continue;
          }
          if (!inPipe) {
            const isSeqAsyncParen =
              isSeqDiagram && !sawSeqColon && c === 41 && i > scanStart && input[i - 1] === 45;
            const isErCardBrace =
              isErDiagram &&
              ((c === 123 &&
                i >= noBomStart + 2 &&
                (input[i - 1] === 111 || input[i - 1] === 124) &&
                (input[i - 2] === 45 || input[i - 2] === 46)) ||
                (c === 125 &&
                  i + 2 < rawEnd &&
                  (input[i + 1] === 111 || input[i + 1] === 124) &&
                  (input[i + 2] === 45 || input[i + 2] === 46)));
            if (isSeqAsyncParen || isErCardBrace) {
              i += 1;
              colU16 += 1;
              continue;
            }
            if (c === 91 || c === 40 || c === 123) {
              pstack.push([c, lineNo, colU16]);
            } else if (c === 93 || c === 41 || c === 125) {
              const exp = c === 93 ? 91 : c === 41 ? 40 : 123;
              if (pstack.length > 0 && pstack[pstack.length - 1]![0] === exp) {
                pstack.pop();
              } else if (pstack.length > 0) {
                pushDiag({
                  line: lineNo,
                  col: colU16,
                  kind: 'unmatched_bracket',
                  message: `括号不匹配: ${String.fromCharCode(c)}`,
                });
              } else {
                pushDiag({
                  line: lineNo,
                  col: colU16,
                  kind: 'unmatched_bracket',
                  message: `多余的右括号: ${String.fromCharCode(c)}`,
                });
              }
            }
          }
          const [u8l, u16l] = utf8Step(input, i, rawEnd);
          i += u8l;
          colU16 += u16l;
        }
        if (inQ) {
          pushDiag({
            line: lineNo,
            col: qCol,
            kind: 'unclosed_quote',
            message: '未闭合的双引号',
          });
        }
        continue;
      }
      pos += 1;
    }

    if (inDirective) {
      pushDiag({
        line: dirStart[0],
        col: dirStart[1],
        kind: 'unclosed_directive',
        message: '未闭合的 %%{ 指令',
      });
    }
    for (let pi = 0; pi < pstack.length; pi += 1) {
      const [op, ln, col] = pstack[pi]!;
      pushDiag({
        line: ln,
        col,
        kind: 'unclosed_bracket',
        message: `未闭合的括号: ${String.fromCharCode(op)}`,
      });
    }
    for (let si = 0; si < stack.length; si += 1) {
      const [blk, ln, col] = stack[si]!;
      pushDiag({
        line: ln,
        col,
        kind: 'unclosed_block',
        message: `未闭合的块: ${blk}`,
      });
    }
    return diags;
  },

  fingerprint(source: string): MermaidFingerprint {
    const input = textEncoder.encode(source);
    const len = input.length;
    let hash = FNV_OFFSET_BASIS;
    let emitted = false;
    let lineStart = 0;
    let lineNo = 0;
    let pos = 0;
    while (pos <= len) {
      if (pos === len || input[pos] === 10 || input[pos] === 13) {
        const isCr = pos < len && input[pos] === 13;
        lineNo += 1;
        const rawEnd = pos;
        const step = isCr && pos + 1 < len && input[pos + 1] === 10 ? 2 : 1;
        const noBomStart = lineNo === 1 ? stripBomStart(input, lineStart, rawEnd) : lineStart;
        const ts = trimStartIdx(input, noBomStart, rawEnd);
        lineStart = pos + step;
        pos += step;
        const isComment = rawEnd - ts >= 2 && input[ts] === 37 && input[ts + 1] === 37;
        const isDir = isComment && rawEnd - ts >= 3 && input[ts + 2] === 123;
        if (ts >= rawEnd || (isComment && !isDir)) continue;
        const te = trimEndIdx(input, ts, rawEnd);
        let effEnd = te;
        if (!isDir) {
          let inQ = false;
          for (let i = ts; i < te; i += 1) {
            if (input[i] === 34 && isUnescapedQuote(input, ts, i)) {
              inQ = !inQ;
            } else if (!inQ && input[i] === 37 && i + 1 < te && input[i + 1] === 37) {
              effEnd = trimEndIdx(input, ts, i);
              break;
            }
          }
        }
        if (effEnd <= ts) continue;
        if (emitted) hash = ((hash ^ 10n) * FNV_PRIME) & U64_MASK;
        hash = fnvBytes(hash, input, ts, effEnd);
        emitted = true;
        continue;
      }
      pos += 1;
    }
    const low = Number(hash & 0xffffffffn) >>> 0;
    const high = Number((hash >> 32n) & 0xffffffffn) >>> 0;
    const rawSeed = ((low ^ high) & 0x7fffffff) >>> 0;
    const seed = rawSeed === 0 ? 1 : rawSeed;
    return {
      seed,
      fp: hash.toString(16).padStart(16, '0'),
    };
  },

  extractSearchTerms(source: string): string {
    const input = textEncoder.encode(source);
    const len = input.length;
    const seen = new Set<bigint>();
    const terms: string[] = [];
    let inFm = false;
    let lineStart = 0;
    let lineNo = 0;
    let pos = 0;
    while (pos <= len) {
      if (pos === len || input[pos] === 10 || input[pos] === 13) {
        const isCr = pos < len && input[pos] === 13;
        lineNo += 1;
        const rawEnd = pos;
        const step = isCr && pos + 1 < len && input[pos + 1] === 10 ? 2 : 1;
        const noBomStart = lineNo === 1 ? stripBomStart(input, lineStart, rawEnd) : lineStart;
        const ts = trimStartIdx(input, noBomStart, rawEnd);
        lineStart = pos + step;
        pos += step;

        const isDashes =
          rawEnd - ts === 3 && input[ts] === 45 && input[ts + 1] === 45 && input[ts + 2] === 45;
        if (lineNo === 1 && isDashes) {
          inFm = true;
          continue;
        }
        if (inFm) {
          if (isDashes) inFm = false;
          continue;
        }
        if (ts >= rawEnd || (rawEnd - ts >= 2 && input[ts] === 37 && input[ts + 1] === 37)) {
          continue;
        }
        const fw = firstWordStr(input, ts, rawEnd);
        if (fw === 'classDef' || fw === 'style' || fw === 'linkStyle' || fw === 'click') {
          continue;
        }

        let lastGt = -1;
        for (let gi = rawEnd - 1; gi > ts; gi -= 1) {
          if (input[gi] === 62) {
            lastGt = gi;
            break;
          }
        }
        let curStart = -1;
        let curEnd = -1;
        let si = ts;
        while (si <= rawEnd) {
          let flush = false;
          let step = 1;
          let append = false;
          let skipTo = -1;
          if (si === rawEnd) {
            flush = true;
          } else {
            const b0 = input[si]!;
            if (
              b0 === 60 &&
              si + 1 < rawEnd &&
              (input[si + 1] === 47 ||
                (input[si + 1]! >= 65 && input[si + 1]! <= 90) ||
                (input[si + 1]! >= 97 && input[si + 1]! <= 122)) &&
              lastGt > si
            ) {
              const limit = Math.min(si + 128, rawEnd);
              for (let j = si + 1; j < limit; j += 1) {
                const bj = input[j]!;
                if (
                  bj === 60 ||
                  ((bj === 45 || bj === 61) && j + 1 < rawEnd && input[j + 1] === bj)
                ) {
                  break;
                }
                if (bj === 62) {
                  const prev = input[j - 1]!;
                  if (prev !== 45 && prev !== 61) skipTo = j + 1;
                  break;
                }
              }
              flush = true;
            } else {
              const [cp, u8l] = decodeCp(input, si, rawEnd);
              step = u8l;
              const asciiKeep = cp < 128 && (isDigitByte(cp) || isIdentStartByte(cp));
              if (asciiKeep || isCjkCp(cp)) append = true;
              else flush = true;
            }
          }
          if (append) {
            if (curStart < 0) curStart = si;
            curEnd = si + step;
          } else if (flush && curStart >= 0) {
            const byteLen = curEnd - curStart;
            const singleAscii = byteLen === 1 && input[curStart]! < 128;
            let allDigits = true;
            for (let di = curStart; di < curEnd; di += 1) {
              if (!isDigitByte(input[di]!)) {
                allDigits = false;
                break;
              }
            }
            if (!singleAscii && !allDigits) {
              const word = textDecoder.decode(input.subarray(curStart, curEnd));
              if (!MERMAID_KEYWORDS.has(word) && !EXTRA_STOPWORDS.has(word)) {
                const h = fnvBytes(FNV_OFFSET_BASIS, input, curStart, curEnd);
                if (!seen.has(h)) {
                  seen.add(h);
                  terms.push(word);
                }
              }
            }
            curStart = -1;
            curEnd = -1;
          }
          si = skipTo >= 0 ? skipTo : si + step;
        }
        continue;
      }
      pos += 1;
    }
    return terms.join(' ');
  },
};
