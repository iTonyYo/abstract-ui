/**
 * Safe Bear 2 Markdown preview AST parser (never uses `dangerouslySetInnerHTML`).
 * Shares `parseInlineLiveTokens` with `ActiveLiveBlock` so inactive and active rendering
 * match 100%.
 */

import {
  isBearImageLine,
  isFootnoteDefStart,
  isHtmlCommentBlockStart,
  isPipeTableMetaCommentLine,
  isPipeTableStart,
  parseBearImageLine,
  parseFootnoteDefLine,
  parsePipeTable,
  parseTodoLine,
  type BearImageAlign,
  type ParsedPipeTable,
} from './bear-syntax.ts';
import {
  isSafeLiveUrl,
  parseInlineLiveTokens,
  type HighlightColor,
  type LiveInlineNode,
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
  | { type: 'code'; text: string; start: number; end: number }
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
      case 'strong':
      case 'em':
      case 'u':
      case 'del':
      case 'mark':
        out.push({
          type: n.type,
          ...(n.type === 'mark' && n.color ? { color: n.color } : {}),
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

export function parseInlineMarkdown(src: string, baseOffset = 0): InlineNode[] {
  const liveNodes = parseInlineLiveTokens(src, baseOffset, { tagPills: [] });
  return mapLiveNodes(liveNodes, src, baseOffset);
}

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)\s*$/;
const INDENTED_CODE_RE = /^(?: {4}|\t)/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*)$/;
const HR_RE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const UL_RE = /^\s{0,3}[-*+]\s+(.*)$/;
const OL_RE = /^\s{0,3}(\d+)[.)]\s+(.*)$/;
const QUOTE_RE = /^\s{0,3}>\s?(.*)$/;

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const src = (markdown ?? '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const start = lineStarts[i]!;
    if (line.trim().length === 0) {
      i += 1;
      continue;
    }

    // Fenced code
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const lang = fence[2] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const l = lines[i]!;
        if (
          new RegExp(
            `^\\s{0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`,
          ).test(l)
        ) {
          i += 1;
          break;
        }
        codeLines.push(l);
        i += 1;
      }
      blocks.push({ type: 'code', text: codeLines.join('\n'), lang, start });
      continue;
    }

    // HTML comment block
    if (isHtmlCommentBlockStart(line)) {
      const rawLines: string[] = [];
      let closed = line.includes('-->');
      rawLines.push(line);
      i += 1;
      while (!closed && i < lines.length) {
        const l = lines[i]!;
        rawLines.push(l);
        if (l.includes('-->')) closed = true;
        i += 1;
      }
      blocks.push({ type: 'comment', raw: rawLines.join('\n'), start });
      continue;
    }

    // Footnote definition
    if (isFootnoteDefStart(line)) {
      const def = parseFootnoteDefLine(line)!;
      const bodyParts = [def.body];
      i += 1;
      while (
        i < lines.length &&
        lines[i]!.trim().length > 0 &&
        !isFootnoteDefStart(lines[i]!) &&
        /^(?: {2,}|\t)/.test(lines[i]!)
      ) {
        bodyParts.push(lines[i]!.replace(/^(?: {2,4}|\t)/, ''));
        i += 1;
      }
      const joined = bodyParts.join('\n');
      blocks.push({
        type: 'footnote',
        id: def.id,
        children: parseInlineMarkdown(joined, start),
        start,
      });
      continue;
    }

    // Pipe table (with optional trailing `<!-- {"colWidths":[...]} -->`)
    if (isPipeTableStart(lines, i)) {
      const tableLines: string[] = [lines[i]!, lines[i + 1]!];
      i += 2;
      while (i < lines.length && lines[i]!.trim().length > 0 && lines[i]!.includes('|')) {
        tableLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length && isPipeTableMetaCommentLine(lines[i]!)) {
        tableLines.push(lines[i]!);
        i += 1;
      }
      const table = parsePipeTable(tableLines.join('\n'));
      if (table) {
        blocks.push({ type: 'table', table, start });
        continue;
      }
    }

    // Indented code block
    if (INDENTED_CODE_RE.test(line)) {
      const codeLines: string[] = [];
      while (i < lines.length) {
        const l = lines[i]!;
        if (INDENTED_CODE_RE.test(l)) {
          codeLines.push(l.replace(/^(?: {4}|\t)/, ''));
          i += 1;
          continue;
        }
        if (l.trim().length === 0) {
          let look = i + 1;
          while (look < lines.length && lines[look]!.trim().length === 0) look += 1;
          if (look < lines.length && INDENTED_CODE_RE.test(lines[look]!)) {
            codeLines.push('');
            i += 1;
            continue;
          }
        }
        break;
      }
      blocks.push({
        type: 'code',
        text: codeLines.join('\n'),
        lang: '',
        indented: true,
        start,
      });
      continue;
    }

    // Heading
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const text = heading[2]!;
      const textStart = start + line.indexOf(text);
      blocks.push({
        type: 'heading',
        level,
        children: parseInlineMarkdown(text, textStart),
        start,
      });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr', start });
      i += 1;
      continue;
    }

    // Standalone image block with optional Bear 2 width metadata
    if (isBearImageLine(line)) {
      const img = parseBearImageLine(line);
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
        i += 1;
        continue;
      }
    }

    // Quote
    const quote = QUOTE_RE.exec(line);
    if (quote) {
      const parts: string[] = [];
      const firstTextStart = start + line.indexOf(quote[1]!);
      while (i < lines.length && QUOTE_RE.test(lines[i]!)) {
        const m = QUOTE_RE.exec(lines[i]!)!;
        parts.push(m[1]!);
        i += 1;
      }
      blocks.push({
        type: 'quote',
        children: parseInlineMarkdown(parts.join('\n'), firstTextStart),
        start,
      });
      continue;
    }

    // List (bullet, ordered, todo)
    const ul = UL_RE.exec(line);
    const ol = OL_RE.exec(line);
    if (ul || ol) {
      const ordered = Boolean(ol);
      const startNumber = ordered ? Number.parseInt(ol![1]!, 10) : 1;
      const items: ListItemNode[] = [];
      let lineIdx = 0;
      while (i < lines.length) {
        const l = lines[i]!;
        const m = ordered ? OL_RE.exec(l) : UL_RE.exec(l);
        if (!m) break;
        const todo = !ordered ? parseTodoLine(l) : null;
        const body = todo ? todo.body.trimStart() : ordered ? m[2]! : m[1]!;
        const bodyStart = lineStarts[i]! + (l.length - body.length);
        items.push({
          children: parseInlineMarkdown(body, bodyStart),
          ...(todo ? { todo: true, checked: todo.checked } : {}),
          lineIndex: lineIdx,
        });
        lineIdx += 1;
        i += 1;
      }
      blocks.push({ type: 'list', ordered, startNumber, items, start });
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    const paraStart = start;
    while (i < lines.length) {
      const l = lines[i]!;
      if (
        l.trim().length === 0 ||
        FENCE_RE.test(l) ||
        HEADING_RE.test(l) ||
        HR_RE.test(l) ||
        QUOTE_RE.test(l) ||
        UL_RE.test(l) ||
        OL_RE.test(l) ||
        isBearImageLine(l) ||
        isFootnoteDefStart(l) ||
        isHtmlCommentBlockStart(l) ||
        isPipeTableStart(lines, i)
      ) {
        break;
      }
      paraLines.push(l);
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      children: parseInlineMarkdown(paraLines.join('\n'), paraStart),
      start,
    });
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
