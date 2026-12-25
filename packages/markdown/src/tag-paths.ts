/**
 * Single source of truth for hierarchical tag path normalization & validation.
 * Shared by `@qipao/markdown` (inline Bear 2 hashtag parser/rewriter) and `@qipao/taxonomy`
 * (Trie + Roaring Bitmap index). Zero dependencies, zero `node:*` imports.
 */

export const TAXONOMY_MAX_DEPTH = 4;
export const TAXONOMY_MAX_SEGMENT_LENGTH = 40;
export const TAXONOMY_MAX_PATH_LENGTH = 160;
export const TAXONOMY_MAX_TAGS_PER_GUIDE = 20;

export type TagPathError =
  | 'empty'
  | 'empty_segment'
  | 'too_deep'
  | 'segment_too_long'
  | 'path_too_long'
  | 'control_char'
  | 'reserved_segment';

export interface NormalizedTagPath {
  /** Human display path preserving original casing, e.g. `work/client name/sub`. */
  displayPath: string;
  /** Case/whitespace-normalized key used for uniqueness, trie lookup and DB storage. */
  pathKey: string;
  /** Display segments. */
  parts: string[];
  /** Normalized key segments. */
  keyParts: string[];
}

export type NormalizeTagPathResult =
  | { ok: true; value: NormalizedTagPath }
  | { ok: false; error: TagPathError };

// oxlint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;
const RESERVED_SEGMENTS = new Set(['.', '..', '/']);

function exceedsCharLimit(value: string, maxChars: number): boolean {
  if (value.length <= maxChars) return false;
  let count = 0;
  for (let i = 0; i < value.length; ) {
    count += 1;
    if (count > maxChars) return true;
    const hi = value.charCodeAt(i);
    i += hi >= 0xd800 && hi <= 0xdbff && i + 1 < value.length ? 2 : 1;
  }
  return false;
}

function normalizeDisplaySegment(raw: string): string {
  const trimmed = raw.trim();
  return /\s/.test(trimmed) ? trimmed.replace(/\s+/g, ' ') : trimmed;
}

function normalizeKeySegment(display: string): string {
  return display.toLowerCase();
}

export function normalizeTagPath(raw: unknown): NormalizeTagPathResult {
  if (typeof raw !== 'string') return { ok: false, error: 'empty' };
  if (CONTROL_CHAR_RE.test(raw)) return { ok: false, error: 'control_char' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'empty' };

  const rawSegments = trimmed.split('/');
  if (rawSegments.length > TAXONOMY_MAX_DEPTH)
    return { ok: false, error: 'too_deep' };

  const parts: string[] = [];
  const keyParts: string[] = [];
  for (const rawSegment of rawSegments) {
    const display = normalizeDisplaySegment(rawSegment);
    if (!display) return { ok: false, error: 'empty_segment' };
    if (RESERVED_SEGMENTS.has(display))
      return { ok: false, error: 'reserved_segment' };
    if (exceedsCharLimit(display, TAXONOMY_MAX_SEGMENT_LENGTH)) {
      return { ok: false, error: 'segment_too_long' };
    }
    parts.push(display);
    keyParts.push(normalizeKeySegment(display));
  }
  const displayPath = parts.join('/');
  if (exceedsCharLimit(displayPath, TAXONOMY_MAX_PATH_LENGTH)) {
    return { ok: false, error: 'path_too_long' };
  }
  return {
    ok: true,
    value: { displayPath, pathKey: keyParts.join('/'), parts, keyParts },
  };
}

/** Normalize a path to its uniqueness key; returns `""` when invalid. */
export function tagPathKey(raw: unknown): string {
  const res = normalizeTagPath(raw);
  return res.ok ? res.value.pathKey : '';
}

/** Split a stored display/key path into its segments without re-validating lengths. */
export function splitTagPath(path: string): string[] {
  return path
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/** Ancestor paths (inclusive of self) for a display path. */
export function ancestorsOf(path: string): string[] {
  const parts = splitTagPath(path);
  const out: string[] = [];
  for (let i = 1; i <= parts.length; i += 1) {
    out.push(parts.slice(0, i).join('/'));
  }
  return out;
}

/** True when `candidatePath` equals `ancestorPath` or lives in its subtree. */
export function isDescendantOrSelf(
  candidatePath: string,
  ancestorPath: string,
): boolean {
  const candidate = tagPathKey(candidatePath);
  const ancestor = tagPathKey(ancestorPath);
  if (!candidate || !ancestor) return false;
  return candidate === ancestor || candidate.startsWith(`${ancestor}/`);
}

/** True when a document's tags include the selected tag node or any of its descendants. */
export function guideMatchesTagSelection(
  guideTags: ReadonlyArray<string>,
  selectedPath: string,
): boolean {
  if (!selectedPath) return false;
  return guideTags.some((tag) => isDescendantOrSelf(tag, selectedPath));
}

/** Normalize + dedupe a list of raw tag paths (first display casing wins). */
export function normalizeTagPathList(rawPaths: ReadonlyArray<unknown>): {
  valid: NormalizedTagPath[];
  invalid: Array<{ raw: unknown; error: TagPathError }>;
} {
  const seen = new Set<string>();
  const valid: NormalizedTagPath[] = [];
  const invalid: Array<{ raw: unknown; error: TagPathError }> = [];
  for (const raw of rawPaths) {
    const res = normalizeTagPath(raw);
    if (!res.ok) {
      invalid.push({ raw, error: res.error });
      continue;
    }
    if (seen.has(res.value.pathKey)) continue;
    seen.add(res.value.pathKey);
    valid.push(res.value);
  }
  return { valid, invalid };
}

/**
 * Format a normalized display path as a Bear 2 inline tag literal.
 * Automatically wraps with a closing `#` when any segment contains whitespace (`#project plan#`).
 */
export function formatBearInlineTag(tagPath: string, hashChar: '#' | '＃' = '#'): string {
  const normalized = normalizeTagPath(tagPath);
  const body = normalized.ok ? normalized.value.displayPath : tagPath.trim();
  if (!body) return '';
  return /\s/.test(body) ? `${hashChar}${body}${hashChar}` : `${hashChar}${body}`;
}

export interface SuggestTagsInput {
  destination?: string | null;
  daysCount?: number | null;
  primaryTransport?: string | null;
  existingTags?: ReadonlyArray<string>;
}

const TRANSPORT_TAG_LABELS: Record<string, string> = {
  self_drive: '自驾',
  public_transit: '公共交通',
  hiking: '徒步',
  charter: '包车',
  mixed: '混合交通',
};

export function suggestTagsForGuide(input: SuggestTagsInput): string[] {
  const existingKeys = new Set(
    (input.existingTags ?? []).map((tag) => tagPathKey(tag)).filter(Boolean),
  );
  const candidates: string[] = [];
  const destination = (input.destination ?? '')
    .trim()
    .replace(CONTROL_CHAR_RE, '')
    .replace(/[/\\]+/g, '·')
    .replace(/\s+/g, ' ');
  if (destination && !RESERVED_SEGMENTS.has(destination)) {
    const clipped = Array.from(destination)
      .slice(0, TAXONOMY_MAX_SEGMENT_LENGTH)
      .join('');
    candidates.push(`旅行/${clipped}`);
  }
  if (input.primaryTransport) {
    const label = TRANSPORT_TAG_LABELS[input.primaryTransport];
    if (label) candidates.push(label);
  }
  if (
    typeof input.daysCount === 'number' &&
    Number.isFinite(input.daysCount) &&
    input.daysCount > 0
  ) {
    const days = Math.trunc(input.daysCount);
    candidates.push(`${days}天`);
  }
  const out: string[] = [];
  const seen = new Set<string>(existingKeys);
  for (const candidate of candidates) {
    const res = normalizeTagPath(candidate);
    if (!res.ok) continue;
    if (seen.has(res.value.pathKey)) continue;
    seen.add(res.value.pathKey);
    out.push(res.value.displayPath);
  }
  return out;
}
