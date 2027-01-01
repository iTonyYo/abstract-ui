/**
 * Lossless dual-form Bear Markdown persistence for inline elements:
 *
 * Form A — Namespaced fenced block (backwards-compatible with ` ```whiteboard `):
 *   ```qipao:<slug>
 *   {"v":1,"id":"el_xxx","h":460,"title":"...","assets":{"main":"/api/uploads/files/xxx.qpe"},"poster":"...","state":{...}}
 *   ```
 *
 * Form B — Bear embedded attachment enhancement (gracefully degrades to standard download link):
 *   [housing.step](/api/uploads/files/xxx.qpe)<!-- {"embed":"true","element":"qipao.model3d","v":1,"h":520,"poster":"...","state":{...}} -->
 *
 * Guarantees deterministic canonical JSON key order, `-->` escaping, 256 KB block ceiling,
 * and safe error reporting without swallowing document text.
 */

import { getMermaidCoreEngine } from './mermaid-core-wasm.ts';

export const MAX_ELEMENT_PAYLOAD_BYTES = 256 * 1024;
export const ELEMENT_PAYLOAD_VERSION = 1;

export interface ElementBlockPayload<TState = Record<string, unknown>> {
  v: number;
  id?: string;
  /** Preferred container height in CSS px (clamped 160..1200). */
  h?: number;
  title?: string;
  /** Named canonical `/api/uploads/files/<key>` references owned by this block. */
  assets?: Record<string, string>;
  /** Optional canonical `/api/uploads/files/<key>` static preview image reference. */
  poster?: string;
  /** Element-specific serializable JSON state. */
  state?: TState;
  /** Preserved unknown fields for forward compatibility. */
  [extra: string]: unknown;
}

export interface ParsedFencedElementBlock {
  form: 'fence';
  elementId: string;
  slug: string;
  payload: ElementBlockPayload;
  raw: string;
  corrupted?: boolean;
  error?: string;
}

export interface ParsedAttachmentElementBlock {
  form: 'attachment';
  elementId: string;
  name: string;
  href: string;
  payload: ElementBlockPayload;
  raw: string;
  indent: string;
  corrupted?: boolean;
  error?: string;
}

export type ParsedElementBlock = ParsedFencedElementBlock | ParsedAttachmentElementBlock;

const QIPAO_FENCE_RE =
  /^ {0,3}(`{3,}|~{3,})[ \t]*qipao:([a-z0-9][a-z0-9._-]{0,47})([ \t]+[^\r\n]*)?(?:\r\n|\r|\n)([\s\S]*?)$/i;
const ATTACHMENT_LINE_RE =
  /^(\s*)\[([^\]\r\n]+)\]\(([^)\s]+)\)\s*<!--\s*(\{[^\r\n]*\})\s*-->\s*$/;

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  const src = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(src).sort()) {
    const v = src[key];
    if (v !== undefined) sorted[key] = canonicalizeValue(v);
  }
  return sorted;
}

/** Deterministic canonical JSON string with HTML comment breakout escaping (`-->` -> `--\u003e`). */
export function stringifyCanonicalElementJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value)).replace(/-->/g, '--\\u003e');
}

function clampHeight(h: unknown): number | undefined {
  if (typeof h !== 'number' || !Number.isFinite(h)) return undefined;
  return Math.round(Math.max(160, Math.min(1200, h)));
}

function normalizeElementIdFromSlug(slug: string): string {
  return slug.includes('.') ? slug : `qipao.${slug}`;
}

export function extractElementFenceSlug(raw: string): string | null {
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*qipao:([a-z0-9][a-z0-9._-]{0,47})([ \t]+[^\r\n]*)?(?:\r\n|\r|\n|$)/i.exec(raw ?? '');
  if (!m) return null;
  if (m[1]![0] === '`' && (m[3] ?? '').includes('`')) return null;
  return m[2] ? m[2].toLowerCase() : null;
}

export function isElementFencedBlock(raw: string): boolean {
  return extractElementFenceSlug(raw) !== null;
}

export function parseElementFencedBlock(raw: string): ParsedFencedElementBlock | null {
  const m = QIPAO_FENCE_RE.exec(raw ?? '');
  if (!m || (m[1]![0] === '`' && (m[3] ?? '').includes('`'))) {
    const slug = extractElementFenceSlug(raw);
    if (!slug) return null;
    return {
      form: 'fence',
      elementId: normalizeElementIdFromSlug(slug),
      slug,
      payload: { v: ELEMENT_PAYLOAD_VERSION },
      raw,
      corrupted: true,
      error: '元件围栏块结构不完整或未闭合',
    };
  }
  const fc = m[1]![0]!;
  const flen = m[1]!.length;
  const slug = (m[2] ?? '').toLowerCase();
  const elementId = normalizeElementIdFromSlug(slug);
  const trimmedTail = (m[4] ?? '').replace(/(?:(?:\r\n|\r|\n)[ \t]*)+$/, '');
  const restLines = trimmedTail.split(/\r\n|\r|\n/);
  const closeRe = new RegExp(`^ {0,3}${fc}{${flen},}[ \\t]*$`);
  if (restLines.length === 0 || !closeRe.test(restLines[restLines.length - 1]!)) {
    return {
      form: 'fence',
      elementId,
      slug,
      payload: { v: ELEMENT_PAYLOAD_VERSION },
      raw,
      corrupted: true,
      error: '元件围栏块结构不完整或未闭合',
    };
  }
  const body = restLines.slice(0, -1).join('\n').trim();
  if (!body) {
    return {
      form: 'fence',
      elementId,
      slug,
      payload: { v: ELEMENT_PAYLOAD_VERSION },
      raw,
    };
  }
  if (body.length > MAX_ELEMENT_PAYLOAD_BYTES || new TextEncoder().encode(body).byteLength > MAX_ELEMENT_PAYLOAD_BYTES) {
    return {
      form: 'fence',
      elementId,
      slug,
      payload: { v: ELEMENT_PAYLOAD_VERSION },
      raw,
      corrupted: true,
      error: '元件状态超过 256 KB 单块体积上限',
    };
  }
  try {
    const parsed = JSON.parse(body) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON 根节点必须为对象');
    }
    const obj = parsed as ElementBlockPayload;
    return {
      form: 'fence',
      elementId,
      slug,
      payload: {
        ...obj,
        v: typeof obj.v === 'number' && Number.isFinite(obj.v) ? obj.v : ELEMENT_PAYLOAD_VERSION,
        ...(clampHeight(obj.h) !== undefined ? { h: clampHeight(obj.h) } : {}),
      },
      raw,
    };
  } catch (err) {
    return {
      form: 'fence',
      elementId,
      slug,
      payload: { v: ELEMENT_PAYLOAD_VERSION },
      raw,
      corrupted: true,
      error: err instanceof Error ? err.message : '元件 JSON 解析失败',
    };
  }
}

export function serializeElementFencedBlock(slug: string, payload: ElementBlockPayload): string {
  const cleanSlug = slug.replace(/^qipao\./, '').toLowerCase();
  const normalized: ElementBlockPayload = {
    ...payload,
    v: typeof payload.v === 'number' ? payload.v : ELEMENT_PAYLOAD_VERSION,
    ...(clampHeight(payload.h) !== undefined ? { h: clampHeight(payload.h) } : {}),
  };
  const json = stringifyCanonicalElementJson(normalized);
  if (new TextEncoder().encode(json).byteLength > MAX_ELEMENT_PAYLOAD_BYTES) {
    throw new Error('ELEMENT_PAYLOAD_TOO_LARGE');
  }
  return `\`\`\`qipao:${cleanSlug}\n${json}\n\`\`\``;
}

export function parseElementAttachmentLine(line: string): ParsedAttachmentElementBlock | null {
  const m = ATTACHMENT_LINE_RE.exec(line ?? '');
  if (!m) return null;
  const indent = m[1] ?? '';
  const name = m[2] ?? '';
  const href = m[3] ?? '';
  const jsonText = m[4] ?? '';
  if (jsonText.length > MAX_ELEMENT_PAYLOAD_BYTES || new TextEncoder().encode(jsonText).byteLength > MAX_ELEMENT_PAYLOAD_BYTES) return null;
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    obj = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const embed = obj.embed === true || obj.embed === 'true';
  const elementId = typeof obj.element === 'string' && obj.element.includes('.') ? obj.element.trim() : '';
  if (!embed || !elementId) return null;
  const { embed: _embed, element: _element, ...rest } = obj;
  void _embed;
  void _element;
  const payload: ElementBlockPayload = {
    ...rest,
    v: typeof rest.v === 'number' && Number.isFinite(rest.v) ? rest.v : ELEMENT_PAYLOAD_VERSION,
    ...(clampHeight(rest.h) !== undefined ? { h: clampHeight(rest.h) } : {}),
  };
  return {
    form: 'attachment',
    elementId,
    name,
    href,
    payload,
    raw: line,
    indent,
  };
}

export function serializeElementAttachmentLine(params: {
  indent?: string;
  name: string;
  href: string;
  elementId: string;
  payload: ElementBlockPayload;
}): string {
  const safeName = params.name.replace(/[[\]\r\n]/g, '').trim() || 'attachment';
  const meta: Record<string, unknown> = {
    ...params.payload,
    embed: 'true',
    element: params.elementId,
    v: typeof params.payload.v === 'number' ? params.payload.v : ELEMENT_PAYLOAD_VERSION,
    ...(clampHeight(params.payload.h) !== undefined ? { h: clampHeight(params.payload.h) } : {}),
  };
  const json = stringifyCanonicalElementJson(meta);
  if (new TextEncoder().encode(json).byteLength > MAX_ELEMENT_PAYLOAD_BYTES) {
    throw new Error('ELEMENT_PAYLOAD_TOO_LARGE');
  }
  return `${params.indent ?? ''}[${safeName}](${params.href})<!-- ${json} -->`;
}

export function parseElementBlock(raw: string): ParsedElementBlock | null {
  return parseElementFencedBlock(raw) ?? parseElementAttachmentLine(raw);
}

/** Collect all canonical asset URLs explicitly referenced by a single element block. */
export function collectAllowedElementAssetRefs(block: ParsedElementBlock): string[] {
  const refs = new Set<string>();
  const addRef = (candidate: unknown) => {
    if (typeof candidate !== 'string') return;
    const trimmed = candidate.trim();
    if (!trimmed) return;
    if (
      /^\/api\/uploads\/files\/[^/?#]+$/.test(trimmed.split(/[?#]/)[0]!) ||
      /^\/api\/public\/share\/[^/?#]+\/assets\/[^/?#]+$/.test(trimmed.split(/[?#]/)[0]!)
    ) {
      const noQuery = trimmed.split(/[?#]/)[0]!;
      if (!noQuery.includes('..') && !/%2e%2e|%2f|%5c|\\/i.test(noQuery)) {
        refs.add(noQuery);
      }
    }
  };
  if (block.form === 'attachment') addRef(block.href);
  addRef(block.payload.poster);
  if (block.payload.assets && typeof block.payload.assets === 'object') {
    for (const val of Object.values(block.payload.assets)) addRef(val);
  }
  return Array.from(refs);
}

/** Minimal AST block shape compatible with `@qipao/markdown`'s `DocBlock`. */
export interface ElementScanBlock {
  kind: string;
  raw: string;
}

const VIDEO_EXT_RE = /\.(?:mp4|mov|webm|m4v)(?:[?#\s")\]]|$)/i;
const VIDEO_EXT_LOC_RE = /\.(?:mp4|mov|webm|m4v)(?=[?#\s")\]]|$)/gi;
const OPAQUE_QPE_RE = /\.qpe(?:[?#\s")\]]|$)/i;
const PDF_EXT_RE = /\.pdf(?:[?#\s")\]]|$)/i;
const MODEL3D_EXT_RE = /\.(?:step|stp|iges|igs|stl|glb|gltf|obj|3mf|ply|pcd|las|laz|xyz|pts)(?:[?#\s")\]]|$)/i;
const EMBED_TRUE_ATTR_RE = /"embed"\s*:\s*(?:"true"|true)/;

function isAsciiPunct(cc: number): boolean {
  return (
    (cc >= 0x21 && cc <= 0x2f) ||
    (cc >= 0x3a && cc <= 0x40) ||
    (cc >= 0x5b && cc <= 0x60) ||
    (cc >= 0x7b && cc <= 0x7e)
  );
}

function findHtmlCommentCloseEnd(src: string, openIdx: number): number {
  if (src.startsWith('<!-->', openIdx)) return openIdx + 5;
  if (src.startsWith('<!--->', openIdx)) return openIdx + 6;
  const ce = src.indexOf('-->', openIdx + 4);
  return ce < 0 ? -1 : ce + 3;
}

function isVideoImageToken(tok: { altHasVideo: boolean; dest: string }): boolean {
  return VIDEO_EXT_RE.test(tok.dest) || (OPAQUE_QPE_RE.test(tok.dest) && tok.altHasVideo);
}

function extractMarkdownImageDests(text: string): Array<{ altHasVideo: boolean; dest: string }> {
  const firstBang = text.indexOf('![');
  if (firstBang < 0) return [];
  const lastClose = text.lastIndexOf(']');
  if (lastClose < firstBang + 2) return [];
  const n = text.length;
  const imgClose = new Map<number, number>();
  const stack: Array<{ idx: number; isImg: boolean }> = [];
  let lastUnescapedBang = -2;
  for (let i = 0; i <= lastClose; i += 1) {
    const cc = text.charCodeAt(i);
    if (cc === 92 && i + 1 < n) {
      i += 1;
      continue;
    }
    if (cc === 33) {
      lastUnescapedBang = i;
      continue;
    }
    if (cc === 91) {
      stack.push({ idx: i, isImg: lastUnescapedBang === i - 1 });
    } else if (cc === 93 && stack.length > 0) {
      const top = stack.pop()!;
      if (top.isImg) imgClose.set(top.idx - 1, i);
    }
  }
  if (imgClose.size === 0) return [];
  const out: Array<{ altHasVideo: boolean; dest: string }> = [];
  let videoMatchSpans: Array<[number, number]> | null = null;
  const rangeHasVideoExt = (from: number, to: number): boolean => {
    if (videoMatchSpans === null) {
      videoMatchSpans = [];
      VIDEO_EXT_LOC_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = VIDEO_EXT_LOC_RE.exec(text)) !== null) {
        videoMatchSpans.push([m.index, m.index + m[0].length]);
      }
    }
    let lo = 0;
    let hi = videoMatchSpans.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (videoMatchSpans[mid]![0] < from) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < videoMatchSpans.length; k += 1) {
      const [ms, me] = videoMatchSpans[k]!;
      if (ms >= to) break;
      if (me <= to) return true;
    }
    return false;
  };
  let cachedTokStart = -1;
  let cachedTokEnd = -1;
  let cachedTokStopAt: Int32Array | null = null;
  let cachedTokDepths: Int32Array | null = null;
  const ensureTokenParenIndex = (u: number): void => {
    if (u >= cachedTokStart && u < cachedTokEnd && cachedTokStopAt && cachedTokDepths) return;
    let tokStart = u;
    while (tokStart > 0) {
      const prev = text.charCodeAt(tokStart - 1);
      if (prev === 32 || prev === 9 || prev === 10 || prev === 13) break;
      tokStart -= 1;
    }
    let tokEnd = tokStart;
    while (tokEnd < n) {
      const cc = text.charCodeAt(tokEnd);
      if (cc === 92 && tokEnd + 1 < n && isAsciiPunct(text.charCodeAt(tokEnd + 1))) {
        tokEnd += 2;
        continue;
      }
      if (cc === 32 || cc === 9 || cc === 10 || cc === 13) break;
      tokEnd += 1;
    }
    const len = tokEnd - tokStart;
    const depths = new Int32Array(len + 1);
    const stopAt = new Int32Array(len);
    stopAt.fill(tokEnd);
    const monoStack: number[] = [];
    let dCur = 0;
    for (let off = 0; off < len; off += 1) {
      depths[off] = dCur;
      const p = tokStart + off;
      const cc = text.charCodeAt(p);
      while (monoStack.length > 0 && dCur < depths[monoStack[monoStack.length - 1]!]!) {
        stopAt[monoStack.pop()!] = p;
      }
      monoStack.push(off);
      if (cc === 92 && p + 1 < tokEnd && isAsciiPunct(text.charCodeAt(p + 1))) {
        depths[off + 1] = dCur;
        off += 1;
        continue;
      }
      if (cc === 40) {
        dCur += 1;
      } else if (cc === 41) {
        dCur -= 1;
        while (monoStack.length > 0 && dCur < depths[monoStack[monoStack.length - 1]!]!) {
          stopAt[monoStack.pop()!] = p;
        }
      }
    }
    depths[len] = dCur;
    cachedTokStart = tokStart;
    cachedTokEnd = tokEnd;
    cachedTokStopAt = stopAt;
    cachedTokDepths = depths;
  };
  const consumeTitleAndCloseParen = (afterDest: number): number => {
    let tail = afterDest;
    while (tail < n) {
      const cc = text.charCodeAt(tail);
      if (cc !== 32 && cc !== 9 && cc !== 13 && cc !== 10) break;
      tail += 1;
    }
    if (tail >= n) return -1;
    if (text.charCodeAt(tail) === 41) return tail;
    if (tail === afterDest) return -1;
    const openCh = text.charCodeAt(tail);
    const closeCh = openCh === 34 ? 34 : openCh === 39 ? 39 : openCh === 40 ? 41 : 0;
    if (closeCh === 0) return -1;
    let tp = tail + 1;
    let tEnd = -1;
    while (tp < n) {
      const cc = text.charCodeAt(tp);
      if (cc === 92 && tp + 1 < n) {
        tp += 2;
        continue;
      }
      if (openCh === 40 && cc === 40) return -1;
      if (cc === closeCh) {
        tEnd = tp;
        break;
      }
      tp += 1;
    }
    if (tEnd < 0) return -1;
    let rest = tEnd + 1;
    while (rest < n) {
      const cc = text.charCodeAt(rest);
      if (cc !== 32 && cc !== 9 && cc !== 13 && cc !== 10) break;
      rest += 1;
    }
    return rest < n && text.charCodeAt(rest) === 41 ? rest : -1;
  };
  const stackRanges: Array<{ pos: number; end: number; emit?: { altHasVideo: boolean; dest: string } }> = [
    { pos: 0, end: n },
  ];
  while (stackRanges.length > 0) {
    const frame = stackRanges[stackRanges.length - 1]!;
    if (frame.emit) {
      stackRanges.pop();
      out.push(frame.emit);
      continue;
    }
    const bang = text.indexOf('![', frame.pos);
    if (bang < 0 || bang >= frame.end) {
      stackRanges.pop();
      continue;
    }
    const closeBr = imgClose.get(bang);
    if (
      closeBr === undefined ||
      closeBr >= frame.end ||
      closeBr + 1 >= frame.end ||
      text.charCodeAt(closeBr + 1) !== 40
    ) {
      frame.pos = bang + 2;
      continue;
    }
    let u = closeBr + 2;
    while (u < frame.end && (text.charCodeAt(u) === 32 || text.charCodeAt(u) === 9)) u += 1;
    if (u >= frame.end) {
      frame.pos = bang + 2;
      continue;
    }
    let dest = '';
    let closeParen = -1;
    if (text.charCodeAt(u) === 60) {
      let gt = u + 1;
      while (gt < frame.end) {
        const cc = text.charCodeAt(gt);
        if (cc === 92 && gt + 1 < frame.end && isAsciiPunct(text.charCodeAt(gt + 1))) {
          gt += 2;
          continue;
        }
        if (cc === 60 || cc === 62 || cc === 10 || cc === 13) break;
        gt += 1;
      }
      if (gt < frame.end && text.charCodeAt(gt) === 62) {
        const cp = consumeTitleAndCloseParen(gt + 1);
        if (cp >= 0 && cp < frame.end) {
          dest = text.slice(u + 1, gt).trim();
          closeParen = cp;
        }
      }
    } else {
      ensureTokenParenIndex(u);
      const uOff = u - cachedTokStart;
      const stopPos = cachedTokStopAt![uOff]!;
      const pZero =
        stopPos < cachedTokEnd ||
        cachedTokDepths![cachedTokEnd - cachedTokStart] === cachedTokDepths![uOff];
      const stoppedAtNl =
        stopPos === cachedTokEnd &&
        (text.charCodeAt(stopPos) === 10 || text.charCodeAt(stopPos) === 13);
      const destEnd = !stoppedAtNl && stopPos < frame.end ? stopPos : -1;
      if (destEnd > u && pZero) {
        const cp = consumeTitleAndCloseParen(destEnd);
        if (cp >= 0 && cp < frame.end) {
          dest = text.slice(u, destEnd).trim();
          closeParen = cp;
        }
      }
    }
    if (closeParen < 0) {
      frame.pos = bang + 2;
      continue;
    }
    frame.pos = closeParen + 1;
    if (dest) {
      const altHasVideo = OPAQUE_QPE_RE.test(dest) ? rangeHasVideoExt(bang + 2, closeBr) : false;
      stackRanges.push({ pos: -1, end: -1, emit: { altHasVideo, dest } });
    }
    if (bang + 2 < closeBr) {
      stackRanges.push({ pos: bang + 2, end: closeBr });
    }
  }
  return out;
}

function advanceStandaloneCommentLineForScan(
  line: string,
  startInComment: boolean,
): { inComment: boolean; sawComment: boolean; hasNonCommentText: boolean } {
  let inComment = startInComment;
  let sawComment = startInComment;
  let hasNonCommentText = false;
  let pos = 0;
  while (pos < line.length) {
    if (inComment) {
      const close = line.indexOf('-->', pos);
      if (close < 0) return { inComment: true, sawComment, hasNonCommentText };
      inComment = false;
      pos = close + 3;
      continue;
    }
    const open = line.indexOf('<!--', pos);
    if (open < 0) {
      if (!hasNonCommentText && line.slice(pos).trim() !== '') hasNonCommentText = true;
      return { inComment: false, sawComment, hasNonCommentText };
    }
    if (!hasNonCommentText && line.slice(pos, open).trim() !== '') hasNonCommentText = true;
    sawComment = true;
    const closeEnd = findHtmlCommentCloseEnd(line, open);
    if (closeEnd < 0) return { inComment: true, sawComment, hasNonCommentText };
    pos = closeEnd;
  }
  return { inComment, sawComment, hasNonCommentText };
}

function scanEmbedTrueLinkTargets(text: string): Array<{ label: string; href: string }> {
  const targets: Array<{ label: string; href: string }> = [];
  let pos = 0;
  while (pos < text.length) {
    const cStart = text.indexOf('<!--', pos);
    if (cStart < 0) break;
    const cEndExcl = findHtmlCommentCloseEnd(text, cStart);
    if (cEndExcl < 0) break;
    const commentBody = text.slice(cStart + 4, Math.max(cStart + 4, cEndExcl - 3));
    if (EMBED_TRUE_ATTR_RE.test(commentBody)) {
      let before = cStart - 1;
      while (before >= pos && (text[before] === ' ' || text[before] === '\t')) before -= 1;
      if (before >= pos && text[before] === ')') {
        let endBs = 0;
        let bk = before - 1;
        while (bk >= pos && text[bk] === '\\') {
          endBs += 1;
          bk -= 1;
        }
        if ((endBs & 1) === 0) {
          let parenDepth = 1;
          let scan = before - 1;
          let parenOpen = -1;
          while (scan >= pos) {
            const ch = text[scan]!;
            if (ch === ')' || ch === '(') {
              let bs = 0;
              let k = scan - 1;
              while (k >= pos && text[k] === '\\') {
                bs += 1;
                k -= 1;
              }
              if ((bs & 1) === 0) {
                if (ch === ')') parenDepth += 1;
                else {
                  parenDepth -= 1;
                  if (parenDepth === 0) {
                    parenOpen = scan;
                    break;
                  }
                }
              }
              scan = k;
              continue;
            }
            scan -= 1;
          }
          if (parenOpen > pos && text[parenOpen - 1] === ']') {
            let closeBs = 0;
            let cbk = parenOpen - 2;
            while (cbk >= pos && text[cbk] === '\\') {
              closeBs += 1;
              cbk -= 1;
            }
            if ((closeBs & 1) === 0) {
              let brDepth = 1;
              let bScan = parenOpen - 2;
              let bracketOpen = -1;
              while (bScan >= pos) {
                const bch = text[bScan]!;
                if (bch === ']' || bch === '[') {
                  let bbs = 0;
                  let bk2 = bScan - 1;
                  while (bk2 >= pos && text[bk2] === '\\') {
                    bbs += 1;
                    bk2 -= 1;
                  }
                  if ((bbs & 1) === 0) {
                    if (bch === ']') brDepth += 1;
                    else {
                      brDepth -= 1;
                      if (brDepth === 0) {
                        bracketOpen = bScan;
                        break;
                      }
                    }
                  }
                  bScan = bk2;
                  continue;
                }
                bScan -= 1;
              }
              if (bracketOpen >= pos) {
                const label = text.slice(bracketOpen + 1, parenOpen - 1);
                const href = text.slice(parenOpen + 1, before).trim();
                if (href && !/\s/.test(href)) targets.push({ label, href });
              }
            }
          }
        }
      }
    }
    pos = cEndExcl;
  }
  return targets;
}

function findNextIndexedRun(positions: readonly number[], from: number): number {
  let lo = 0;
  let hi = positions.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (positions[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < positions.length ? positions[lo]! : -1;
}

function stripInlineCodeSpansForScan(text: string): string {
  if (!text.includes('`') && !text.includes('\\')) return text;
  let runIndex: Map<number, number[]> | null = null;
  let maxRunSeen = 0;
  const ensureRunIndex = () => {
    if (runIndex) return runIndex;
    runIndex = new Map<number, number[]>();
    let k = 0;
    while (k < text.length) {
      if (text[k] !== '`') {
        k += 1;
        continue;
      }
      let r = 1;
      while (k + r < text.length && text[k + r] === '`') r += 1;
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
  let out = '';
  let i = 0;
  let sawMiss = false;
  while (i < text.length) {
    if (text[i] === '\\' && i + 1 < text.length) {
      out += text[i]! + text[i + 1]!;
      i += 2;
      continue;
    }
    if (text[i] === '`') {
      let run = 1;
      while (i + run < text.length && text[i + run] === '`') run += 1;
      let matched = -1;
      if (sawMiss) {
        const idx = ensureRunIndex();
        if (run <= maxRunSeen) {
          const positions = idx.get(run);
          if (positions) matched = findNextIndexedRun(positions, i + run);
        }
      } else {
        let search = i + run;
        while (search < text.length) {
          const nextTick = text.indexOf('`', search);
          if (nextTick < 0) break;
          let closeRun = 1;
          while (nextTick + closeRun < text.length && text[nextTick + closeRun] === '`') {
            closeRun += 1;
          }
          if (closeRun === run) {
            matched = nextTick;
            break;
          }
          search = nextTick + closeRun;
        }
        if (matched < 0) sawMiss = true;
      }
      if (matched >= 0) {
        i = matched + run;
        continue;
      }
      out += text.slice(i, i + run);
      i += run;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

function hasLikelyInlineMath(text: string): boolean {
  if (!text.includes('$')) return false;
  let noUnescapedDoubleDollar = false;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text[i] !== '$') continue;
    const isBlock = text[i + 1] === '$';
    const openEnd = i + (isBlock ? 2 : 1);
    if (isBlock) {
      if (noUnescapedDoubleDollar) {
        i += 1;
        continue;
      }
      let search = openEnd;
      let foundClosing = false;
      while (search < text.length) {
        const close = text.indexOf('$$', search);
        if (close < 0) break;
        let bs = 0;
        for (let k = close - 1; k >= openEnd && text[k] === '\\'; k -= 1) bs += 1;
        if ((bs & 1) === 0) {
          if (text.slice(openEnd, close).trim().length > 0) return true;
          i = close + 1;
          foundClosing = true;
          break;
        }
        search = close + 1;
      }
      if (!foundClosing) {
        noUnescapedDoubleDollar = true;
        i += 1;
      }
      continue;
    }
    if (openEnd >= text.length) return false;
    const afterOpen = text.charCodeAt(openEnd);
    if (afterOpen === 32 || afterOpen === 9 || afterOpen === 10 || afterOpen === 13) continue;
    let close = -1;
    for (let j = openEnd; j < text.length; j += 1) {
      const c = text[j];
      if (c === '\\') {
        j += 1;
        continue;
      }
      if (c === '\n') break;
      if (c === '$') {
        close = j;
        break;
      }
    }
    if (close <= openEnd) continue;
    const beforeClose = text.charCodeAt(close - 1);
    if (beforeClose === 32 || beforeClose === 9 || beforeClose === 10 || beforeClose === 13) {
      continue;
    }
    const afterClose = text.charCodeAt(close + 1);
    // Reject currency pairs like "$10 and $20" where a digit follows closing "$".
    if (afterClose >= 48 && afterClose <= 57) continue;
    const inner = text.slice(openEnd, close);
    if (inner.trim().length > 0 && !/^\d+(?:[.,]\d+)?$/.test(inner)) {
      return true;
    }
    i = close;
  }
  return false;
}

/**
 * Gate 1 AST Demand Scanner: returns the exact set of element IDs needed by `blocks`.
 * Opening a plain prose note strictly yields an empty set (0 B element JS/CSS/WASM).
 */
export function scanMarkdownElementNeeds(blocks: ReadonlyArray<ElementScanBlock>): Set<string> {
  const needed = new Set<string>();
  for (const block of blocks) {
    if (block.kind === 'table') {
      needed.add('qipao.table');
      continue;
    }
    if (block.kind === 'math') {
      needed.add('qipao.math');
      continue;
    }
    if (block.kind === 'code') {
      const wbMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*(?:whiteboard|qipao:whiteboard)([ \t]+[^\r\n]*)?(?:\r\n|\r|\n)/i.exec(block.raw);
      if (wbMatch && (wbMatch[1]![0] !== '`' || !(wbMatch[2] ?? '').includes('`'))) {
        const fc = wbMatch[1]![0]!;
        const flen = wbMatch[1]!.length;
        const tailLines = block.raw
          .slice(wbMatch[0].length)
          .replace(/(?:(?:\r\n|\r|\n)[ \t]*)+$/, '')
          .split(/\r\n|\r|\n/);
        const lastLine = tailLines[tailLines.length - 1] ?? '';
        if (tailLines.length > 0 && new RegExp(`^ {0,3}${fc}{${flen},}[ \\t]*$`).test(lastLine)) {
          needed.add('qipao.whiteboard');
          continue;
        }
      }
      const mmMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*(?:mermaid|mmd)([ \t]+[^\r\n]*)?(?:\r\n|\r|\n|$)/i.exec(block.raw);
      if (mmMatch && (mmMatch[1]![0] !== '`' || !(mmMatch[2] ?? '').includes('`'))) {
        needed.add('qipao.mermaid');
        continue;
      }
      const slug = extractElementFenceSlug(block.raw);
      if (slug) {
        needed.add(normalizeElementIdFromSlug(slug));
      }
      continue;
    }
    if (block.kind === 'image') {
      if (extractMarkdownImageDests(block.raw).some(isVideoImageToken)) {
        needed.add('qipao.video');
      }
      continue;
    }
    if (block.kind === 'paragraph' || block.kind === 'list' || block.kind === 'quote') {
      const stripped = stripInlineCodeSpansForScan(block.raw);
      if (stripped.includes('<!--')) {
        const elAtt = block.kind === 'paragraph' ? parseElementAttachmentLine(stripped) : null;
        if (elAtt) {
          needed.add(elAtt.elementId);
        } else {
          for (const target of scanEmbedTrueLinkTargets(stripped)) {
            if (PDF_EXT_RE.test(target.href) || PDF_EXT_RE.test(target.label)) {
              needed.add('qipao.pdf');
            }
            if (VIDEO_EXT_RE.test(target.href) || VIDEO_EXT_RE.test(target.label)) {
              needed.add('qipao.video');
            }
            if (MODEL3D_EXT_RE.test(target.href) || MODEL3D_EXT_RE.test(target.label)) {
              needed.add('qipao.model3d');
            }
          }
          if (
            stripped.includes('![') &&
            extractMarkdownImageDests(stripped).some(isVideoImageToken)
          ) {
            needed.add('qipao.video');
          }
        }
      } else if (
        stripped.includes('![') &&
        extractMarkdownImageDests(stripped).some(isVideoImageToken)
      ) {
        needed.add('qipao.video');
      }
      if (hasLikelyInlineMath(stripped)) {
        needed.add('qipao.math');
      }
    } else if (hasLikelyInlineMath(stripInlineCodeSpansForScan(block.raw))) {
      needed.add('qipao.math');
    }
  }
  return needed;
}

/** Extract human-searchable semantic text from `qipao:*` blocks, Mermaid fences, and Form B attachments without JSON noise. */
export function extractElementSearchableText(markdown: string): string {
  const hasMermaid = /mermaid|mmd/i.test(markdown);
  if (!markdown.includes('qipao:') && !markdown.includes('"element"') && !hasMermaid) return '';
  const hits: string[] = [];
  const lines = markdown.split(/\r\n|\r|\n/);
  let engine: ReturnType<typeof getMermaidCoreEngine> | null = null;
  let inStandaloneComment = false;
  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i]!;
    if (inStandaloneComment) {
      inStandaloneComment = advanceStandaloneCommentLineForScan(rawLine, true).inComment;
      i += 1;
      continue;
    }
    if (/^ {0,3}<!--/.test(rawLine)) {
      const cRes = advanceStandaloneCommentLineForScan(rawLine, false);
      if (cRes.sawComment && !cRes.hasNonCommentText) {
        inStandaloneComment = cRes.inComment;
        i += 1;
        continue;
      }
    }
    const line = rawLine;
    const open = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\r\n]*)$/.exec(line);
    if (open) {
      const fc = open[1]![0]!;
      const flen = open[1]!.length;
      const info = open[2] ?? '';
      // CommonMark: backtick fence info strings may not contain backticks.
      if (fc !== '`' || !info.includes('`')) {
        const lang = info.trim().split(/[ \t]/, 1)[0]?.toLowerCase() ?? '';
        const closeRe = new RegExp(`^ {0,3}${fc}{${flen},}[ \\t]*$`);
        const bodyLines: string[] = [];
        let j = i + 1;
        let closed = false;
        while (j < lines.length) {
          const cur = lines[j]!;
          if (closeRe.test(cur)) {
            closed = true;
            j += 1;
            break;
          }
          bodyLines.push(cur);
          j += 1;
        }
        if (closed) {
          if (lang.startsWith('qipao:')) {
            try {
              const obj = JSON.parse(bodyLines.join('\n').trim()) as Record<string, unknown>;
              collectSemanticStrings(obj, hits);
            } catch {
              // ignore malformed JSON
            }
          } else if (lang === 'mermaid' || lang === 'mmd') {
            if (!engine) engine = getMermaidCoreEngine();
            const terms = engine.extractSearchTerms(bodyLines.join('\n'));
            if (terms) hits.push(terms);
          }
          i = j;
          continue;
        }
        // CommonMark: an unclosed fenced code block extends to EOF.
        break;
      }
    }
    if (line.includes('<!--') && line.includes('"element"')) {
      const cleanLine = stripInlineCodeSpansForScan(line);
      let cursor = 0;
      let lastMatchedEnd = 0;
      while (cursor < cleanLine.length) {
        const commentStart = cleanLine.indexOf('<!--', cursor);
        if (commentStart < 0) break;
        const commentEndExcl = findHtmlCommentCloseEnd(cleanLine, commentStart);
        if (commentEndExcl < 0) break;
        cursor = commentEndExcl;
        const body = cleanLine.slice(commentStart + 4, Math.max(commentStart + 4, commentEndExcl - 3)).trim();
        if (
          !body.startsWith('{') ||
          !body.endsWith('}') ||
          !body.includes('"element"') ||
          body.includes('<!--')
        ) {
          continue;
        }
        let closeParen = commentStart - 1;
        while (closeParen >= lastMatchedEnd) {
          const ch = cleanLine.charCodeAt(closeParen);
          if (ch !== 32 && ch !== 9) break;
          closeParen -= 1;
        }
        if (closeParen < lastMatchedEnd || cleanLine.charCodeAt(closeParen) !== 41) continue;
        let openParen = closeParen - 1;
        while (openParen >= lastMatchedEnd) {
          const ch = cleanLine.charCodeAt(openParen);
          if (ch === 40 || ch === 41 || ch === 32 || ch === 9) break;
          openParen -= 1;
        }
        if (
          openParen < lastMatchedEnd + 2 ||
          cleanLine.charCodeAt(openParen) !== 40 ||
          openParen === closeParen - 1
        ) {
          continue;
        }
        const closeBracket = openParen - 1;
        if (cleanLine.charCodeAt(closeBracket) !== 93) continue;
        let openBracket = closeBracket - 1;
        while (openBracket >= lastMatchedEnd) {
          const ch = cleanLine.charCodeAt(openBracket);
          if (ch === 91 || ch === 93 || ch === 10 || ch === 13) break;
          openBracket -= 1;
        }
        if (
          openBracket < lastMatchedEnd ||
          cleanLine.charCodeAt(openBracket) !== 91 ||
          openBracket === closeBracket - 1
        ) {
          continue;
        }
        hits.push(cleanLine.slice(openBracket + 1, closeBracket));
        try {
          const obj = JSON.parse(body) as Record<string, unknown>;
          collectSemanticStrings(obj, hits);
        } catch {
          // ignore malformed JSON
        }
        lastMatchedEnd = commentEndExcl;
      }
    }
    i += 1;
  }
  return hits.join(' ');
}

function collectSemanticStrings(obj: Record<string, unknown>, out: string[]): void {
  if (typeof obj.title === 'string' && obj.title.trim()) out.push(obj.title.trim());
  const state = obj.state;
  if (!state || typeof state !== 'object' || Array.isArray(state)) return;
  const st = state as Record<string, unknown>;
  for (const key of ['bookmarks', 'pins', 'annotations']) {
    const arr = st[key];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      for (const f of ['label', 'name', 'title', 'text', 'note']) {
        if (typeof rec[f] === 'string' && (rec[f] as string).trim()) {
          out.push((rec[f] as string).trim());
        }
      }
    }
  }
}
