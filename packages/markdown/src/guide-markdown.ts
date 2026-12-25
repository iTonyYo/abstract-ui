/**
 * Markdown normalization, validation, and document-level helpers.
 * Pure, zero-dependency, browser-safe.
 */

import {
  MARKDOWN_CONTROL_CHAR_RE,
  stripMarkdownTags,
} from './hashtags.ts';

export const MAX_WORKSPACE_MARKDOWN_LENGTH = 200_000;

export function normalizeMarkdown(raw: string): string {
  return (raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

export function isMarkdownBodyEmpty(markdown: string): boolean {
  return stripMarkdownTags(markdown ?? '').trim() === '';
}

export function appendMarkdownBlock(markdown: string, block: string): string {
  const b = (block ?? '').trim();
  if (!b) return markdown ?? '';
  const base = (markdown ?? '').trimEnd();
  return base ? `${base}\n\n${b}` : b;
}

export function validateMarkdownInput(
  raw: unknown,
): 'not_string' | 'too_long' | 'control_char' | null {
  if (typeof raw !== 'string') return 'not_string';
  const normalized = normalizeMarkdown(raw);
  if (Array.from(normalized).length > MAX_WORKSPACE_MARKDOWN_LENGTH) {
    return 'too_long';
  }
  const withoutAllowed = normalized.replace(/[\n\t]/g, '');
  if (MARKDOWN_CONTROL_CHAR_RE.test(withoutAllowed)) return 'control_char';
  return null;
}
