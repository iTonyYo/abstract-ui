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

const QIPAO_FENCE_RE = /^(`{3,}|~{3,})qipao:([a-z0-9][a-z0-9._-]{0,47})[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*$/;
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
  const m = /^(`{3,}|~{3,})qipao:([a-z0-9][a-z0-9._-]{0,47})[ \t]*(?:\r?\n|$)/.exec(raw ?? '');
  return m?.[2] ?? null;
}

export function isElementFencedBlock(raw: string): boolean {
  return extractElementFenceSlug(raw) !== null;
}

export function parseElementFencedBlock(raw: string): ParsedFencedElementBlock | null {
  const m = QIPAO_FENCE_RE.exec(raw ?? '');
  if (!m) {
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
  const slug = m[2]!;
  const elementId = normalizeElementIdFromSlug(slug);
  const body = (m[3] ?? '').trim();
  if (!body) {
    return {
      form: 'fence',
      elementId,
      slug,
      payload: { v: ELEMENT_PAYLOAD_VERSION },
      raw,
    };
  }
  if (body.length > MAX_ELEMENT_PAYLOAD_BYTES) {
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
  if (jsonText.length > MAX_ELEMENT_PAYLOAD_BYTES) return null;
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
      trimmed.startsWith('/api/uploads/files/') ||
      trimmed.startsWith('/api/public/share/')
    ) {
      refs.add(trimmed.split(/[?#]/)[0]!);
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

const VIDEO_EXT_RE = /\.(?:mp4|mov|webm|m4v)(?:[?#\s")]|$)/i;
const PDF_EXT_RE = /\.pdf(?:[?#\s")]|$)/i;
const MODEL3D_EXT_RE = /\.(?:step|stp|iges|igs|stl|glb|gltf|obj|3mf|ply|pcd|las|laz|xyz|pts)(?:[?#\s")]|$)/i;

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
      if (/^(?:`{3,}|~{3,})whiteboard\b/.test(block.raw)) {
        needed.add('qipao.whiteboard');
        continue;
      }
      const slug = extractElementFenceSlug(block.raw);
      if (slug) {
        needed.add(normalizeElementIdFromSlug(slug));
      }
      continue;
    }
    if (block.kind === 'image') {
      if (VIDEO_EXT_RE.test(block.raw)) needed.add('qipao.video');
      continue;
    }
    if (block.kind === 'paragraph') {
      if (block.raw.includes('<!--')) {
        const elAtt = parseElementAttachmentLine(block.raw);
        if (elAtt) {
          needed.add(elAtt.elementId);
        } else {
          if (PDF_EXT_RE.test(block.raw)) needed.add('qipao.pdf');
          if (VIDEO_EXT_RE.test(block.raw)) needed.add('qipao.video');
          if (MODEL3D_EXT_RE.test(block.raw) && /"embed"\s*:\s*(?:"true"|true)/.test(block.raw)) {
            needed.add('qipao.model3d');
          }
        }
      } else if (block.raw.includes('![') && VIDEO_EXT_RE.test(block.raw)) {
        needed.add('qipao.video');
      }
      if (block.raw.includes('$') && /\$[^$\n]+\$/.test(block.raw)) {
        needed.add('qipao.math');
      }
    } else if (block.raw.includes('$') && /\$[^$\n]+\$/.test(block.raw)) {
      needed.add('qipao.math');
    }
  }
  return needed;
}

/** Extract human-searchable semantic text from `qipao:*` blocks and Form B attachments without JSON noise. */
export function extractElementSearchableText(markdown: string): string {
  if (!markdown.includes('qipao:') && !markdown.includes('"element"')) return '';
  const hits: string[] = [];
  const fenceRe = /(`{3,}|~{3,})qipao:([a-z0-9._-]+)[ \t]*\r?\n([\s\S]*?)\r?\n\1/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(markdown)) !== null) {
    try {
      const obj = JSON.parse((m[3] ?? '').trim()) as Record<string, unknown>;
      collectSemanticStrings(obj, hits);
    } catch {
      // ignore malformed JSON
    }
  }
  const attRe = /\[([^\]\r\n]+)\]\([^)\s]+\)\s*<!--\s*(\{[^\r\n]*\})\s*-->/g;
  while ((m = attRe.exec(markdown)) !== null) {
    if (!(m[2] ?? '').includes('"element"')) continue;
    hits.push(m[1] ?? '');
    try {
      const obj = JSON.parse(m[2]!) as Record<string, unknown>;
      collectSemanticStrings(obj, hits);
    } catch {
      // ignore malformed JSON
    }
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
