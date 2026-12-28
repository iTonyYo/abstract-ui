/**
 * Safe Bear 2 Markdown preview AST parser (never uses `dangerouslySetInnerHTML`).
 * Shares `parseInlineLiveTokens` with `ActiveLiveBlock` so inactive and active rendering
 * match 100%.
 */

import {
  parseBearImageLine,
  parseFootnoteDefLine,
  parseMathBlockContent,
  parsePipeTable,
  parseTodoLine,
  type BearImageAlign,
  type ParsedPipeTable,
} from './bear-syntax.ts';
import { parseMarkdownDocument } from './markdown-blocks.ts';
import {
  isSafeLiveUrl,
  parseInlineLiveTokens,
  type HighlightColor,
  type LiveInlineNode,
  type TextColor,
} from './markdown-inline-live.ts';

export type InlineNode =
  | { type: 'text'; text: string; start: number; end: number }
  | { type: 'strong'; children: InlineNode[]; start: number; end: number }
  | { type: 'em'; children: InlineNode[]; start: number; end: number }
  | { type: 'u'; children: InlineNode[]; start: number; end: number }
  | { type: 'del'; children: InlineNode[]; start: number; end: number }
  | {
      type: 'mark';
      color?: HighlightColor;
      children: InlineNode[];
      start: number;
      end: number;
    }
  | {
      type: 'color';
      color: TextColor;
      children: InlineNode[];
      start: number;
      end: number;
    }
  | { type: 'code'; text: string; start: number; end: number }
  | { type: 'math'; tex: string; start: number; end: number }
  | {
      type: 'link';
      href: string;
      children: InlineNode[];
      start: number;
      end: number;
    }
  | {
      type: 'wikilink';
      target: string;
      alias: string;
      start: number;
      end: number;
    }
  | { type: 'footnoteRef'; id: string; start: number; end: number }
  | {
      type: 'image';
      src: string;
      alt: string;
      width?: number;
      start: number;
      end: number;
    }
  | { type: 'br' };

export interface ListItemNode {
  children: InlineNode[];
  todo?: boolean;
  checked?: boolean;
  lineIndex: number;
}

export type MarkdownBlock =
  | { type: 'heading'; level: number; children: InlineNode[]; start: number }
  | { type: 'paragraph'; children: InlineNode[]; start: number }
  | {
      type: 'code';
      text: string;
      lang: string;
      indented?: boolean;
      start: number;
    }
  | { type: 'quote'; children: InlineNode[]; start: number }
  | {
      type: 'list';
      ordered: boolean;
      startNumber: number;
      items: ListItemNode[];
      start: number;
    }
  | { type: 'math'; tex: string; start: number }
  | { type: 'table'; table: ParsedPipeTable; start: number }
  | { type: 'footnote'; id: string; children: InlineNode[]; start: number }
  | {
      type: 'image';
      src: string;
      alt: string;
      width?: number;
      align?: BearImageAlign;
      fullWidth?: boolean;
      start: number;
    }
  | { type: 'comment'; raw: string; start: number }
  | { type: 'hr'; start: number };

export function isSafeMarkdownUrl(raw: string): boolean {
  return isSafeLiveUrl(raw);
}

function mapLiveNodes(
  nodes: LiveInlineNode[],
  src: string,
  baseOffset: number,
): InlineNode[] {
  const out: InlineNode[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
      case 'unclosed':
      case 'hashtag': {
        const text = src.slice(n.start - baseOffset, n.end - baseOffset);
        const prev = out[out.length - 1];
        if (prev?.type === 'text' && prev.end === n.start) {
          prev.text += text;
          prev.end = n.end;
        } else {
          out.push({ type: 'text', text, start: n.start, end: n.end });
        }
        break;
      }
      case 'comment':
        // HTML comments are hidden in rendered view (revealed only in active editor caret).
        break;
      case 'escape':
        out.push({
          type: 'text',
          text: src.slice(n.charStart - baseOffset, n.charEnd - baseOffset),
          start: n.charStart,
          end: n.charEnd,
        });
        break;
      case 'code':
        out.push({
          type: 'code',
          text: src.slice(n.innerStart - baseOffset, n.innerEnd - baseOffset),
          start: n.start,
          end: n.end,
        });
        break;
      case 'math':
        out.push({
          type: 'math',
          tex: src.slice(n.innerStart - baseOffset, n.innerEnd - baseOffset),
          start: n.start,
          end: n.end,
        });
        break;
      case 'strong':
      case 'em':
      case 'u':
      case 'del':
        out.push({
          type: n.type,
          children: mapLiveNodes(n.children, src, baseOffset),
          start: n.start,
          end: n.end,
        });
        break;
      case 'mark':
        out.push({
          type: 'mark',
          ...(n.color ? { color: n.color } : {}),
          children: mapLiveNodes(n.children, src, baseOffset),
          start: n.start,
          end: n.end,
        });
        break;
      case 'color':
        out.push({
          type: 'color',
          color: n.color,
          children: mapLiveNodes(n.children, src, baseOffset),
          start: n.start,
          end: n.end,
        });
        break;
      case 'link':
        out.push({
          type: 'link',
          href: n.href,
          children: mapLiveNodes(n.children, src, baseOffset),
          start: n.start,
          end: n.end,
        });
        break;
      case 'wikilink':
        out.push({
          type: 'wikilink',
          target: n.target,
          alias: n.alias,
          start: n.start,
          end: n.end,
        });
        break;
      case 'footnoteRef':
        out.push({
          type: 'footnoteRef',
          id: n.id,
          start: n.start,
          end: n.end,
        });
        break;
      case 'imageRef':
        if (isSafeMarkdownUrl(n.src)) {
          out.push({
            type: 'image',
            src: n.src,
            alt: n.alt,
            ...(n.width !== undefined ? { width: n.width } : {}),
            start: n.start,
            end: n.end,
          });
        } else {
          out.push({
            type: 'text',
            text: src.slice(n.start - baseOffset, n.end - baseOffset),
            start: n.start,
            end: n.end,
          });
        }
        break;
    }
  }
  return out;
}

function parseInlineMarkdown(src: string, baseOffset = 0): InlineNode[] {
  const liveNodes = parseInlineLiveTokens(src, baseOffset, { tagPills: [] });
  return mapLiveNodes(liveNodes, src, baseOffset);
}

import {
  HEADING_RE,
  OL_TOP_RE,
  QUOTE_PREFIX_RE,
  UL_TOP_RE,
  isFenceCloseLine,
  parseFenceOpenLine,
} from './grammar.ts';

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const src = (markdown ?? '').replace(/\r\n?/g, '\n');
  const doc = parseMarkdownDocument(src);
  const blocks: MarkdownBlock[] = [];
  let cursor = 0;
  for (const b of doc.blocks) {
    const start = cursor + b.before.length;
    cursor = start + b.raw.length;
    if (b.kind === 'code') {
      const rawLines = b.raw.split('\n');
      const fence = parseFenceOpenLine(rawLines[0] ?? '');
      if (fence) {
        const endIdx =
          rawLines.length > 1 && isFenceCloseLine(rawLines[rawLines.length - 1]!, fence.marker)
            ? rawLines.length - 1
            : rawLines.length;
        blocks.push({
          type: 'code',
          text: rawLines.slice(1, endIdx).join('\n'),
          lang: fence.lang,
          start,
        });
      } else {
        blocks.push({
          type: 'code',
          text: rawLines.map((l) => l.replace(/^(?: {4}|\t)/, '')).join('\n'),
          lang: '',
          indented: true,
          start,
        });
      }
    } else if (b.kind === 'math') {
      blocks.push({ type: 'math', tex: parseMathBlockContent(b.raw), start });
    } else if (b.kind === 'comment') {
      blocks.push({ type: 'comment', raw: b.raw, start });
    } else if (b.kind === 'footnote') {
      const rawLines = b.raw.split('\n');
      const def = parseFootnoteDefLine(rawLines[0]!)!;
      const joined = [
        def.body,
        ...rawLines.slice(1).map((l) => l.replace(/^(?: {2,4}|\t)/, '')),
      ].join('\n');
      blocks.push({
        type: 'footnote',
        id: def.id,
        children: parseInlineMarkdown(joined, start),
        start,
      });
    } else if (b.kind === 'table') {
      const table = parsePipeTable(b.raw);
      if (table) {
        blocks.push({ type: 'table', table, start });
      } else {
        blocks.push({ type: 'paragraph', children: parseInlineMarkdown(b.raw, start), start });
      }
    } else if (b.kind === 'heading') {
      const m = HEADING_RE.exec(b.raw)!;
      const text = m[2]!;
      blocks.push({
        type: 'heading',
        level: b.level ?? m[1]!.length,
        children: parseInlineMarkdown(text, start + b.raw.indexOf(text)),
        start,
      });
    } else if (b.kind === 'hr') {
      blocks.push({ type: 'hr', start });
    } else if (b.kind === 'image') {
      const img = parseBearImageLine(b.raw);
      if (img && isSafeMarkdownUrl(img.src)) {
        blocks.push({
          type: 'image',
          src: img.src,
          alt: img.alt,
          ...(img.width !== undefined ? { width: img.width } : {}),
          ...(img.align !== undefined ? { align: img.align } : {}),
          ...(img.fullWidth !== undefined ? { fullWidth: img.fullWidth } : {}),
          start,
        });
      } else {
        blocks.push({ type: 'paragraph', children: parseInlineMarkdown(b.raw, start), start });
      }
    } else if (b.kind === 'quote') {
      const rawLines = b.raw.split('\n');
      const firstLine = rawLines[0] ?? '';
      const firstPrefixLen = QUOTE_PREFIX_RE.exec(firstLine)?.[1]?.length ?? 0;
      const firstTextStart = start + firstPrefixLen;
      const joined = rawLines.map((l) => l.replace(QUOTE_PREFIX_RE, '')).join('\n');
      blocks.push({
        type: 'quote',
        children: parseInlineMarkdown(joined, firstTextStart),
        start,
      });
    } else if (b.kind === 'list') {
      const rawLines = b.raw.split('\n');
      const firstLine = rawLines[0] ?? '';
      const firstOl = /^ {0,3}(\d+)[.)][ \t]+/.exec(firstLine);
      const ordered = Boolean(firstOl);
      const startNumber = ordered ? Number.parseInt(firstOl![1]!, 10) : 1;
      const items: ListItemNode[] = [];
      let lineStart = start;
      let lineIdx = 0;
      for (const l of rawLines) {
        const m = ordered ? OL_TOP_RE.exec(l) : UL_TOP_RE.exec(l);
        if (m) {
          const todo = !ordered ? parseTodoLine(l) : null;
          const body = todo ? todo.body.trimStart() : l.slice(m[0].length);
          const bodyStart = lineStart + (l.length - body.length);
          items.push({
            children: parseInlineMarkdown(body, bodyStart),
            ...(todo ? { todo: true, checked: todo.checked } : {}),
            lineIndex: lineIdx++,
          });
        } else if (items.length > 0) {
          const cont = l.replace(/^ {2,}/, '');
          const contStart = lineStart + (l.length - cont.length);
          items[items.length - 1]!.children.push(
            { type: 'text', text: '\n', start: lineStart - 1, end: lineStart },
            ...parseInlineMarkdown(cont, contStart),
          );
        }
        lineStart += l.length + 1;
      }
      blocks.push({ type: 'list', ordered, startNumber, items, start });
    } else {
      blocks.push({
        type: 'paragraph',
        children: parseInlineMarkdown(b.raw, start),
        start,
      });
    }
  }
  return blocks;
}

export interface StripMarkdownLinksOptions {
  /**
   * Custom replacement for Markdown images `![alt](url)`.
   * Defaults to `' '` (matches preview snippet cleanup).
   */
  formatImage?: (alt: string) => string;
}

/**
 * Strip Markdown links `[label](url)` -> `label` and images `![alt](url)` -> replacement
 * in bounded linear time, handling nested brackets/parens, `<...>` destinations, escapes,
 * and unclosed truncated URL/path destinations without swallowing normal prose.
 */
export function stripMarkdownLinksAndImages(
  input: string,
  options?: StripMarkdownLinksOptions,
): string {
  const formatImage = options?.formatImage;
  let out = '';
  let i = 0;
  const len = input.length;
  while (i < len) {
    const isImage = input[i] === '!' && input[i + 1] === '[';
    const labelStart = isImage ? i + 2 : input[i] === '[' ? i + 1 : -1;
    if (labelStart < 0) {
      out += input[i];
      i += 1;
      continue;
    }
    const labelEndLimit = Math.min(len, labelStart + 512);
    let j = labelStart;
    let bracketDepth = 1;
    while (j < labelEndLimit && bracketDepth > 0) {
      const ch = input[j];
      if (ch === '\\' && j + 1 < len) {
        j += 2;
        continue;
      }
      if (ch === '[') bracketDepth += 1;
      else if (ch === ']') bracketDepth -= 1;
      j += 1;
    }
    if (bracketDepth !== 0 || input[j] !== '(') {
      out += input[i];
      i += 1;
      continue;
    }
    const label = input.slice(labelStart, j - 1);
    const urlStart = j + 1;
    const urlEndLimit = Math.min(len, urlStart + 2048);
    let k = urlStart;
    let parenDepth = 1;
    let inAngle = false;
    while (k < urlEndLimit && parenDepth > 0) {
      const ch = input[k];
      if (ch === '\\' && k + 1 < len) {
        k += 2;
        continue;
      }
      if (ch === '<' && k === urlStart) inAngle = true;
      else if (inAngle && ch === '>') inAngle = false;
      else if (!inAngle) {
        if (ch === '(') parenDepth += 1;
        else if (ch === ')') parenDepth -= 1;
      }
      k += 1;
    }
    if (parenDepth === 0) {
      out += isImage
        ? formatImage
          ? formatImage(label)
          : ' '
        : stripMarkdownLinksAndImages(label, options);
      i = k;
      continue;
    }
    const rest = input.slice(urlStart, urlEndLimit);
    if (/^(?:\/|\.{1,2}\/|https?:\/\/|mailto:|file:\/\/|data:)/i.test(rest)) {
      let end = urlStart;
      while (end < len && !/\s/.test(input[end]!)) {
        end += 1;
      }
      out += isImage
        ? formatImage
          ? formatImage(label)
          : ' '
        : stripMarkdownLinksAndImages(label, options);
      i = end;
      continue;
    }
    out += input[i];
    i += 1;
  }
  return out;
}
