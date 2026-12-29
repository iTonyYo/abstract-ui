/**
 * Tiny zero-dependency block/URL classifiers so core `@qipao/editor` never statically imports
 * heavy Tier-1 element implementations (`WhiteboardBlock`, `VideoBlock`, `PdfReader`, `MathFormula`, `TableBlockEditor`).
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

export function isWhiteboardCodeBlock(raw: string): boolean {
  return /^(?:`{3,}|~{3,})(?:whiteboard|qipao:whiteboard)(?:[ \t]+[^\r\n]*)?\r?\n/.test(raw ?? '');
}

export const EMPTY_WHITEBOARD_BLOCK = '```whiteboard\n{"v":1,"h":340,"s":[]}\n```';
