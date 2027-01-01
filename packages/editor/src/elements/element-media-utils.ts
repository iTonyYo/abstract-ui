/**
 * Tiny zero-dependency block/URL classifiers and Mermaid/Whiteboard fence codecs so core
 * `@qipao/editor` never statically imports heavy Tier-1 element implementations
 * (`WhiteboardBlock`, `VideoBlock`, `PdfReader`, `MathFormula`, `TableBlockEditor`, `MermaidBlock`).
 */

export const VIDEO_MEDIA_EXT_RE = /\.(?:mp4|mov|webm|m4v)(?:[?#]|$)/i;
export const PDF_MEDIA_EXT_RE = /\.pdf(?:[?#]|$)/i;

export function isVideoMediaUrl(url: string): boolean {
  const clean = (url || '').split(/[?#]/)[0] ?? '';
  return VIDEO_MEDIA_EXT_RE.test(clean);
}

export function isPdfMediaUrl(url: string): boolean {
  const clean = (url || '').split(/[?#]/)[0] ?? '';
  return PDF_MEDIA_EXT_RE.test(clean);
}

export function extractWhiteboardFenceBody(raw: string): string | null {
  const src = raw ?? '';
  const open = /^ {0,3}(`{3,}|~{3,})[ \t]*(?:whiteboard|qipao:whiteboard)([ \t]+[^\r\n]*)?(?:\r\n|\r|\n)/i.exec(src);
  if (!open) return null;
  const fc = open[1]![0]!;
  if (fc === '`' && (open[2] ?? '').includes('`')) return null;
  const flen = open[1]!.length;
  const tail = src.slice(open[0].length).replace(/(?:(?:\r\n|\r|\n)[ \t]*)+$/, '');
  const lines = tail.split(/\r\n|\r|\n/);
  const last = lines[lines.length - 1] ?? '';
  const closeRe = new RegExp(`^ {0,3}${fc}{${flen},}[ \\t]*$`);
  if (lines.length === 0 || !closeRe.test(last)) return null;
  return lines.slice(0, -1).join('\n');
}

export function isWhiteboardCodeBlock(raw: string): boolean {
  return extractWhiteboardFenceBody(raw) !== null;
}

export const EMPTY_WHITEBOARD_BLOCK = '```whiteboard\n{"v":1,"h":340,"strokes":[]}\n```';

export function isMermaidCodeBlock(raw: string): boolean {
  if (!raw) return false;
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*(?:mermaid|mmd)([ \t]+[^\r\n]*)?(?:\r\n|\r|\n|$)/i.exec(raw);
  if (!m) return false;
  return m[1]![0] !== '`' || !(m[2] ?? '').includes('`');
}

export function isFencedElementCodeBlock(raw: string): boolean {
  return isWhiteboardCodeBlock(raw) || isMermaidCodeBlock(raw);
}

export interface ParsedMermaidFence {
  indent: string;
  fenceChar: '`' | '~';
  fenceLen: number;
  closeIndent: string;
  closeLen: number;
  eol: '\n' | '\r\n' | '\r';
  lang: string;
  infoRest: string;
  trailingNl: boolean;
  body: string;
  closed: boolean;
}

export function parseMermaidFence(raw: string): ParsedMermaidFence | null {
  const src = raw ?? '';
  const openMatch = /^( {0,3})(`{3,}|~{3,})([ \t]*)(mermaid|mmd)([ \t][^\r\n]*)?(\r\n|\r|\n|$)/i.exec(src);
  if (!openMatch) return null;
  if (openMatch[2]![0] === '`' && (openMatch[5] ?? '').includes('`')) return null;
  const indent = openMatch[1] ?? '';
  const fence = openMatch[2]!;
  const fenceChar = fence[0] === '~' ? '~' : '`';
  const fenceLen = fence.length;
  const lang = `${openMatch[3] ?? ''}${openMatch[4]!}`;
  const infoRest = openMatch[5] ?? '';
  const eol: '\n' | '\r\n' | '\r' =
    openMatch[6] === '\r\n' ? '\r\n' : openMatch[6] === '\r' ? '\r' : '\n';
  const bodyStart = openMatch[0].length;
  const rest = src.slice(bodyStart);
  if (!openMatch[6]) {
    return {
      indent,
      fenceChar,
      fenceLen,
      closeIndent: indent,
      closeLen: fenceLen,
      eol,
      lang,
      infoRest,
      trailingNl: false,
      body: '',
      closed: false,
    };
  }
  const trailingNl = /(?:\r\n|\r|\n)$/.test(rest);
  const restNoTrail = trailingNl ? rest.replace(/(?:\r\n|\r|\n)$/, '') : rest;
  const lines = restNoTrail.length === 0 ? [] : restNoTrail.split(/\r\n|\r|\n/);
  const lastIdx = lines.length - 1;
  const closeRe = new RegExp(`^( {0,3})(${fenceChar}{${fenceLen},})[ \\t]*$`);
  const closeMatch = lastIdx >= 0 ? closeRe.exec(lines[lastIdx]!) : null;
  if (closeMatch) {
    return {
      indent,
      fenceChar,
      fenceLen,
      closeIndent: closeMatch[1] ?? '',
      closeLen: closeMatch[2]!.length,
      eol,
      lang,
      infoRest,
      trailingNl,
      body: lines.slice(0, lastIdx).join(eol),
      closed: true,
    };
  }
  return {
    indent,
    fenceChar,
    fenceLen,
    closeIndent: indent,
    closeLen: fenceLen,
    eol,
    lang,
    infoRest,
    trailingNl: false,
    body: rest,
    closed: false,
  };
}

/**
 * Serializes Mermaid source cleanly as a standard fenced code block with zero private metadata.
 * Preserves exact line endings, fence char/len, closing indent, trailing newline, and escalates
 * to 4+ fences if the body contains colliding fence lines.
 */
export function serializeMermaidFence(
  body: string,
  prev?: Partial<
    Pick<
      ParsedMermaidFence,
      'indent' | 'fenceChar' | 'fenceLen' | 'closeIndent' | 'closeLen' | 'eol' | 'lang' | 'infoRest' | 'trailingNl'
    >
  >,
): string {
  const indent = prev?.indent ?? '';
  const closeIndent = prev?.closeIndent ?? indent;
  const fenceChar = prev?.fenceChar ?? '`';
  const eol = prev?.eol ?? '\n';
  const lang = prev?.lang ?? 'mermaid';
  const infoRest = prev?.infoRest ?? '';
  const normalizedBody = (body ?? '').replace(/\r\n|\r|\n/g, eol);
  let maxRun = 2;
  const runRe = fenceChar === '~' ? /~{3,}/g : /`{3,}/g;
  let m: RegExpExecArray | null;
  while ((m = runRe.exec(normalizedBody)) !== null) {
    if (m[0].length > maxRun) maxRun = m[0].length;
  }
  const openLen = Math.max(prev?.fenceLen ?? 3, maxRun + 1);
  const closeLen = Math.max(prev?.closeLen ?? openLen, openLen);
  const openFence = fenceChar.repeat(openLen);
  const closeFence = fenceChar.repeat(closeLen);
  const sep = normalizedBody.length > 0 ? eol : '';
  const tail = prev?.trailingNl ? eol : '';
  return `${indent}${openFence}${lang}${infoRest}${eol}${normalizedBody}${sep}${closeIndent}${closeFence}${tail}`;
}

export const DEFAULT_MERMAID_BLOCK = serializeMermaidFence(
  `flowchart LR
  A["需求输入"] --> B["核心处理"]
  B --> C["结果输出"]`,
);
