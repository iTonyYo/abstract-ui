/**
 * Lossless Bear 2 block tokenizer.
 * `blocks.map(b => b.before + b.raw).join("") + tail === md` for every input, including CRLF.
 * Supports heading, paragraph, list (bullet/ordered/todo), quote, code (fenced & indented),
 * image (with optional trailing `<!-- {"width":N} -->`), hr, pipe table, footnote def,
 * and standalone HTML comment blocks.
 */

import {
  HEADING_PREFIX_RE,
  HEADING_RE,
  HR_RE,
  INDENTED_CODE_RE,
  OL_TOP_RE,
  QUOTE_PREFIX_RE,
  TODO_TOP_RE,
  UL_TOP_RE,
  isFenceCloseLine,
  parseFenceOpenLine,
} from './grammar.ts';
import {
  isBearImageLine,
  isBearImageRowLine,
  isFootnoteDefStart,
  isHtmlCommentBlockStart,
  isMathBlockFence,
  isPipeTableMetaCommentLine,
  isPipeTableStart,
  isSingleLineMathBlock,
} from './bear-syntax.ts';

export type DocBlockKind =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'quote'
  | 'code'
  | 'math'
  | 'image'
  | 'hr'
  | 'table'
  | 'footnote'
  | 'comment';

export interface DocBlock {
  kind: DocBlockKind;
  level?: number;
  ordered?: boolean;
  todo?: boolean;
  raw: string;
  before: string;
}

export interface ParsedDoc {
  blocks: DocBlock[];
  tail: string;
}

export type ActiveBlockClass =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'quote'
  | 'list'
  | 'ol'
  | 'todo'
  | 'code'
  | 'math'
  | 'table'
  | 'footnote'
  | 'comment'
  | null;

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export function headingLevelFromClass(cls: ActiveBlockClass): HeadingLevel | null {
  switch (cls) {
    case 'h1':
      return 1;
    case 'h2':
      return 2;
    case 'h3':
      return 3;
    case 'h4':
      return 4;
    case 'h5':
      return 5;
    case 'h6':
      return 6;
    default:
      return null;
  }
}

export function normalizeMarkdownNewlines(md: string): string {
  return (md ?? '').replace(/\r\n?/g, '\n');
}

function isBlankLine(line: string): boolean {
  return line.trim().length === 0;
}

function advanceHtmlCommentLine(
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
      if (close === -1) return { inComment: true, sawComment, hasNonCommentText };
      inComment = false;
      pos = close + 3;
      continue;
    }
    const open = line.indexOf('<!--', pos);
    if (open === -1) {
      if (!hasNonCommentText) {
        for (let k = pos; k < line.length; k += 1) {
          if (line[k] !== ' ' && line[k] !== '\t') {
            hasNonCommentText = true;
            break;
          }
        }
      }
      return { inComment: false, sawComment, hasNonCommentText };
    }
    if (!hasNonCommentText) {
      for (let k = pos; k < open; k += 1) {
        if (line[k] !== ' ' && line[k] !== '\t') {
          hasNonCommentText = true;
          break;
        }
      }
    }
    sawComment = true;
    if (line.startsWith('<!-->', open)) {
      pos = open + 5;
      continue;
    }
    if (line.startsWith('<!--->', open)) {
      pos = open + 6;
      continue;
    }
    const close = line.indexOf('-->', open + 4);
    if (close === -1) return { inComment: true, sawComment, hasNonCommentText };
    pos = close + 3;
  }
  return { inComment, sawComment, hasNonCommentText };
}

function startsStandaloneHtmlComment(line: string): { isStandalone: boolean; closedOnLine: boolean } {
  const res = advanceHtmlCommentLine(line, false);
  const isStandalone = res.sawComment && !res.hasNonCommentText;
  return { isStandalone, closedOnLine: isStandalone && !res.inComment };
}

function isStandaloneCommentBlock(lines: ReadonlyArray<string>): boolean {
  const first = lines[0] ?? '';
  const head = startsStandaloneHtmlComment(first);
  if (!head.isStandalone) return false;
  if (head.closedOnLine) return lines.length === 1;
  if (lines.length === 1) return true;
  let inComment = true;
  for (let i = 1; i < lines.length; i += 1) {
    const res = advanceHtmlCommentLine(lines[i]!, inComment);
    inComment = res.inComment;
    if (!inComment) return i === lines.length - 1;
  }
  return true;
}

export function classifyBlock(
  raw: string,
): Pick<DocBlock, 'kind' | 'level' | 'ordered' | 'todo'> {
  const lines = normalizeMarkdownNewlines(raw).split('\n');
  const first = lines[0] ?? '';
  if (parseFenceOpenLine(first)) return { kind: 'code' };
  if (isMathBlockFence(first) || (lines.length === 1 && isSingleLineMathBlock(first))) {
    return { kind: 'math' };
  }
  if (isHtmlCommentBlockStart(first) && isStandaloneCommentBlock(lines)) {
    return { kind: 'comment' };
  }
  if (isFootnoteDefStart(first)) return { kind: 'footnote' };
  if (lines.length >= 2 && isPipeTableStart(lines, 0)) return { kind: 'table' };
  if (INDENTED_CODE_RE.test(first) && !isBlankLine(first)) {
    return { kind: 'code' };
  }
  const heading = HEADING_RE.exec(first);
  if (heading) return { kind: 'heading', level: heading[1]!.length };
  if (HR_RE.test(first)) return { kind: 'hr' };
  if (QUOTE_PREFIX_RE.test(first)) return { kind: 'quote' };
  const todo = TODO_TOP_RE.test(first);
  const ordered = OL_TOP_RE.test(first);
  if (todo || ordered || UL_TOP_RE.test(first)) {
    return { kind: 'list', ordered: ordered || undefined, todo: todo || undefined };
  }
  if (isBearImageLine(first) && lines.length === 1) {
    return { kind: 'image' };
  }
  return { kind: 'paragraph' };
}

export function activeBlockClass(raw: string): ActiveBlockClass {
  const lines = (raw ?? '').split('\n');
  const first = lines[0] ?? '';
  const heading = HEADING_PREFIX_RE.exec(first);
  if (heading) return `h${heading[2]!.length}` as ActiveBlockClass;
  if (parseFenceOpenLine(first) || INDENTED_CODE_RE.test(first)) return 'code';
  if (isMathBlockFence(first) || (lines.length === 1 && isSingleLineMathBlock(first))) return 'math';
  if (isHtmlCommentBlockStart(first) && isStandaloneCommentBlock(lines)) {
    return 'comment';
  }
  if (isFootnoteDefStart(first)) return 'footnote';
  if (lines.length >= 2 && isPipeTableStart(lines, 0)) return 'table';
  if (QUOTE_PREFIX_RE.test(first)) return 'quote';
  if (TODO_TOP_RE.test(first)) return 'todo';
  if (OL_TOP_RE.test(first)) return 'ol';
  if (UL_TOP_RE.test(first)) return 'list';
  return null;
}

export function parseMarkdownDocument(markdown: string): ParsedDoc {
  const md = markdown ?? '';
  const lines: string[] = [];
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];
  let cursor = 0;
  while (cursor <= md.length) {
    const nl = md.indexOf('\n', cursor);
    const cr = md.indexOf('\r', cursor);
    let brk = -1;
    let eolLen = 0;
    if (cr >= 0 && (nl < 0 || cr < nl)) {
      brk = cr;
      eolLen = md[cr + 1] === '\n' ? 2 : 1;
    } else if (nl >= 0) {
      brk = nl;
      eolLen = 1;
    }
    if (brk === -1) {
      lines.push(md.slice(cursor));
      lineStarts.push(cursor);
      lineEnds.push(md.length);
      break;
    }
    lines.push(md.slice(cursor, brk));
    lineStarts.push(cursor);
    lineEnds.push(brk);
    cursor = brk + eolLen;
    if (cursor === md.length) {
      lines.push('');
      lineStarts.push(cursor);
      lineEnds.push(cursor);
      break;
    }
  }

  const blocks: DocBlock[] = [];
  let i = 0;
  let prevEnd = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlankLine(line)) {
      i += 1;
      continue;
    }
    const blockStart = lineStarts[i]!;
    const before = md.slice(prevEnd, blockStart);

    // 1. Fenced code block
    const fence = parseFenceOpenLine(line);
    if (fence) {
      const startIdx = i;
      const marker = fence.marker;
      let foundClose = false;
      i += 1;
      while (i < lines.length) {
        if (isFenceCloseLine(lines[i]!, marker)) {
          foundClose = true;
          i += 1;
          break;
        }
        i += 1;
      }
      let endIdx = i - 1;
      if (!foundClose) {
        while (endIdx > startIdx && isBlankLine(lines[endIdx]!)) {
          endIdx -= 1;
        }
      }
      const rawEnd = lineEnds[endIdx]!;
      blocks.push({ kind: 'code', raw: md.slice(blockStart, rawEnd), before });
      prevEnd = rawEnd;
      continue;
    }

    // 1b. Display math block (`$$...$$` single-line or fenced multi-line)
    if (isSingleLineMathBlock(line)) {
      const rawEnd = lineEnds[i]!;
      blocks.push({ kind: 'math', raw: md.slice(blockStart, rawEnd), before });
      prevEnd = rawEnd;
      i += 1;
      continue;
    }
    if (isMathBlockFence(line)) {
      const startIdx = i;
      let foundClose = false;
      i += 1;
      while (i < lines.length) {
        if (isMathBlockFence(lines[i]!)) {
          foundClose = true;
          i += 1;
          break;
        }
        i += 1;
      }
      let endIdx = i - 1;
      if (!foundClose) {
        while (endIdx > startIdx && isBlankLine(lines[endIdx]!)) {
          endIdx -= 1;
        }
      }
      const rawEnd = lineEnds[endIdx]!;
      blocks.push({ kind: 'math', raw: md.slice(blockStart, rawEnd), before });
      prevEnd = rawEnd;
      continue;
    }

    // 2. Standalone HTML comment block (`<!-- ... -->`)
    if (isHtmlCommentBlockStart(line)) {
      const head = startsStandaloneHtmlComment(line);
      if (head.isStandalone) {
        const startIdx = i;
        let inComment = !head.closedOnLine;
        i += 1;
        while (inComment && i < lines.length) {
          inComment = advanceHtmlCommentLine(lines[i]!, inComment).inComment;
          i += 1;
        }
        const foundClose = !inComment;
        let endIdx = i - 1;
        if (!foundClose) {
          while (endIdx > startIdx && isBlankLine(lines[endIdx]!)) {
            endIdx -= 1;
          }
        }
        const rawEnd = lineEnds[endIdx]!;
        blocks.push({
          kind: 'comment',
          raw: md.slice(lineStarts[startIdx]!, rawEnd),
          before,
        });
        prevEnd = rawEnd;
        continue;
      }
    }

    // 3. Footnote definition block (`[^1]: text` + indented continuations)
    if (isFootnoteDefStart(line)) {
      const startIdx = i;
      i += 1;
      while (
        i < lines.length &&
        !isBlankLine(lines[i]!) &&
        !isFootnoteDefStart(lines[i]!) &&
        /^(?: {2,}|\t)/.test(lines[i]!)
      ) {
        i += 1;
      }
      const rawEnd = lineEnds[i - 1]!;
      blocks.push({
        kind: 'footnote',
        raw: md.slice(lineStarts[startIdx]!, rawEnd),
        before,
      });
      prevEnd = rawEnd;
      continue;
    }

    // 4. Pipe table block (with optional trailing `<!-- {"colWidths":[...],"db":{...}} -->`)
    if (isPipeTableStart(lines, i)) {
      const startIdx = i;
      i += 2;
      while (
        i < lines.length &&
        !isBlankLine(lines[i]!) &&
        !isPipeTableMetaCommentLine(lines[i]!) &&
        lines[i]!.includes('|')
      ) {
        i += 1;
      }
      if (i < lines.length && isPipeTableMetaCommentLine(lines[i]!)) {
        i += 1;
      }
      const rawEnd = lineEnds[i - 1]!;
      blocks.push({
        kind: 'table',
        raw: md.slice(lineStarts[startIdx]!, rawEnd),
        before,
      });
      prevEnd = rawEnd;
      continue;
    }

    // 5. Indented code block (4 spaces or leading tab)
    if (INDENTED_CODE_RE.test(line)) {
      const startIdx = i;
      i += 1;
      while (i < lines.length) {
        const l = lines[i]!;
        if (INDENTED_CODE_RE.test(l)) {
          i += 1;
          continue;
        }
        // Keep trailing blank lines inside only if followed by another indented line.
        if (isBlankLine(l)) {
          let look = i + 1;
          while (look < lines.length && isBlankLine(lines[look]!)) look += 1;
          if (look < lines.length && INDENTED_CODE_RE.test(lines[look]!)) {
            i = look;
            continue;
          }
        }
        break;
      }
      const rawEnd = lineEnds[i - 1]!;
      blocks.push({
        kind: 'code',
        raw: md.slice(lineStarts[startIdx]!, rawEnd),
        before,
      });
      prevEnd = rawEnd;
      continue;
    }

    // 6. Heading
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const rawEnd = lineEnds[i]!;
      blocks.push({
        kind: 'heading',
        level: heading[1]!.length,
        raw: line,
        before,
      });
      prevEnd = rawEnd;
      i += 1;
      continue;
    }

    // 7. Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ kind: 'hr', raw: line, before });
      prevEnd = lineEnds[i]!;
      i += 1;
      continue;
    }

    // 8. Standalone image (with optional Bear 2 width metadata comment)
    if (isBearImageLine(line)) {
      blocks.push({ kind: 'image', raw: line, before });
      prevEnd = lineEnds[i]!;
      i += 1;
      continue;
    }

    // 8b. Multi-image Bear row (split from adjacent text lines so ImageBlock controls & progressive loading activate)
    if (isBearImageRowLine(line)) {
      blocks.push({ kind: 'paragraph', raw: line, before });
      prevEnd = lineEnds[i]!;
      i += 1;
      continue;
    }

    // 9. Blockquote
    if (QUOTE_PREFIX_RE.test(line)) {
      const startIdx = i;
      while (
        i < lines.length &&
        !isBlankLine(lines[i]!) &&
        QUOTE_PREFIX_RE.test(lines[i]!)
      ) {
        i += 1;
      }
      const rawEnd = lineEnds[i - 1]!;
      blocks.push({
        kind: 'quote',
        raw: md.slice(lineStarts[startIdx]!, rawEnd),
        before,
      });
      prevEnd = rawEnd;
      continue;
    }

    // 10. List (bullet / ordered / todo checklist)
    const todo = TODO_TOP_RE.test(line);
    const ordered = OL_TOP_RE.test(line);
    if (todo || ordered || UL_TOP_RE.test(line)) {
      const startIdx = i;
      i += 1;
      while (i < lines.length) {
        const l = lines[i]!;
        if (isBlankLine(l)) break;
        if (ordered ? OL_TOP_RE.test(l) : UL_TOP_RE.test(l) || TODO_TOP_RE.test(l)) {
          i += 1;
          continue;
        }
        if (/^ {2,}/.test(l) && !parseFenceOpenLine(l) && !HR_RE.test(l)) {
          i += 1;
          continue;
        }
        break;
      }
      const rawEnd = lineEnds[i - 1]!;
      blocks.push({
        kind: 'list',
        ...(ordered ? { ordered: true } : {}),
        ...(todo ? { todo: true } : {}),
        raw: md.slice(lineStarts[startIdx]!, rawEnd),
        before,
      });
      prevEnd = rawEnd;
      continue;
    }

    // 11. Paragraph
    const startIdx = i;
    while (i < lines.length) {
      const l = lines[i]!;
      if (
        isBlankLine(l) ||
        parseFenceOpenLine(l) ||
        isSingleLineMathBlock(l) ||
        isMathBlockFence(l) ||
        HEADING_RE.test(l) ||
        HR_RE.test(l) ||
        QUOTE_PREFIX_RE.test(l) ||
        UL_TOP_RE.test(l) ||
        OL_TOP_RE.test(l) ||
        isBearImageLine(l) ||
        isBearImageRowLine(l) ||
        isFootnoteDefStart(l) ||
        isHtmlCommentBlockStart(l) ||
        isPipeTableStart(lines, i)
      ) {
        break;
      }
      i += 1;
    }
    if (i === startIdx) i += 1;
    const rawEnd = lineEnds[i - 1]!;
    blocks.push({
      kind: 'paragraph',
      raw: md.slice(lineStarts[startIdx]!, rawEnd),
      before,
    });
    prevEnd = rawEnd;
  }

  return { blocks, tail: md.slice(prevEnd) };
}

export function serializeMarkdownDocument(doc: ParsedDoc): string {
  let out = '';
  for (const block of doc.blocks) {
    out += block.before + block.raw;
  }
  return out + doc.tail;
}

export function replaceBlockRaw(
  doc: ParsedDoc,
  index: number,
  nextRaw: string,
): ParsedDoc {
  if (index < 0 || index >= doc.blocks.length) return doc;
  const blocks = doc.blocks.map((b, i) => {
    if (i !== index) return b;
    const raw = normalizeMarkdownNewlines(nextRaw);
    return { ...classifyBlock(raw), raw, before: b.before };
  });
  return { ...doc, blocks };
}

export function insertBlockAfter(
  doc: ParsedDoc,
  afterIndex: number,
  raw: string,
  opts?: { before?: string },
): ParsedDoc {
  const at = Math.max(-1, Math.min(afterIndex + 1, doc.blocks.length));
  const nextRaw = normalizeMarkdownNewlines(raw);
  const meta = classifyBlock(nextRaw);
  const inserted: DocBlock = {
    ...meta,
    raw: nextRaw,
    before: opts?.before ?? '\n\n',
  };
  const blocks = [...doc.blocks.slice(0, at), inserted, ...doc.blocks.slice(at)];
  return { ...doc, blocks };
}

export function insertMarkdownSnippetAtBlock(
  markdown: string,
  insertIndex: number,
  snippet: string,
): string {
  const cleanSnippet = normalizeMarkdownNewlines(snippet).trim();
  if (!cleanSnippet) return markdown ?? '';
  const doc = parseMarkdownDocument(normalizeMarkdownNewlines(markdown));
  if (doc.blocks.length === 0) return `${cleanSnippet}\n`;
  const at = Math.max(0, Math.min(Math.round(insertIndex), doc.blocks.length));
  const snippetDoc = parseMarkdownDocument(cleanSnippet);
  const snippetBlocks = snippetDoc.blocks.map((b, i) =>
    i === 0 ? { ...b, before: at === 0 ? '' : '\n\n' } : b,
  );
  const afterBlocks = doc.blocks.slice(at).map((b, i) =>
    i === 0 && at === 0 ? { ...b, before: '\n\n' } : b,
  );
  return serializeMarkdownDocument({
    blocks: [...doc.blocks.slice(0, at), ...snippetBlocks, ...afterBlocks],
    tail: doc.tail,
  });
}

export function splitBlock(
  doc: ParsedDoc,
  index: number,
  leftRaw: string,
  rightRaw: string,
): ParsedDoc {
  if (index < 0 || index >= doc.blocks.length) return doc;
  const original = doc.blocks[index]!;
  const leftRawNorm = normalizeMarkdownNewlines(leftRaw).replace(/\n+$/, '');
  const rightRawNorm = normalizeMarkdownNewlines(rightRaw).replace(/^\n+/, '');
  const left: DocBlock = {
    ...classifyBlock(leftRawNorm),
    raw: leftRawNorm,
    before: original.before,
  };
  const rightMeta = classifyBlock(rightRawNorm);
  const right: DocBlock = {
    ...rightMeta,
    raw: rightRawNorm,
    before: '\n\n',
  };
  return {
    ...doc,
    blocks: [
      ...doc.blocks.slice(0, index),
      left,
      right,
      ...doc.blocks.slice(index + 1),
    ],
  };
}

export function removeBlock(doc: ParsedDoc, index: number): ParsedDoc {
  if (index < 0 || index >= doc.blocks.length) return doc;
  const blocks = doc.blocks
    .filter((_, i) => i !== index)
    .map((b, i) => (index === 0 && i === 0 ? { ...b, before: '' } : b));
  return { blocks, tail: blocks.length === 0 ? '' : doc.tail };
}

export function removeBlockFromMarkdown(markdown: string, index: number): string {
  return serializeMarkdownDocument(removeBlock(parseMarkdownDocument(markdown), index));
}

export function splitAtBlankLine(
  raw: string,
  pos: number,
): { left: string; right: string } | null {
  const clamped = Math.max(0, Math.min(pos, raw.length));
  if (clamped === raw.length && raw.endsWith('\n')) {
    return { left: raw.slice(0, -1), right: '' };
  }
  const lineStart = raw.lastIndexOf('\n', clamped - 1) + 1;
  let lineEnd = raw.indexOf('\n', clamped);
  if (lineEnd < 0) lineEnd = raw.length;
  const line = raw.slice(lineStart, lineEnd);
  if (line.trim().length > 0) return null;
  const left = raw.slice(0, lineStart).replace(/\n+$/, '');
  const right = raw.slice(lineEnd + 1);
  return { left, right };
}

export function blockPlainText(raw: string): string {
  const first = raw.split('\n')[0] ?? '';
  const stripped = first
    .replace(/^\s{0,3}#{1,6}[ \t]+/, '')
    .replace(/^\s{0,3}(?:>\s?)+/, '')
    .replace(/^\s{0,3}(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s+/, '')
    .trim();
  return stripped.length > 80 ? `${stripped.slice(0, 79)}…` : stripped;
}

export interface FlatMarkdownBlock {
  key: string;
  type: DocBlockKind;
  raw: string;
  sep: string;
  start: number;
  end: number;
  tail?: string;
}

const EMPTY_DOC_TAIL = Symbol('markdownEmptyDocTail');

export function splitMarkdownBlocks(markdown: string): FlatMarkdownBlock[] {
  const md = markdown ?? '';
  const doc = parseMarkdownDocument(md);
  if (doc.blocks.length === 0) {
    const empty: FlatMarkdownBlock[] = [];
    Object.defineProperty(empty, EMPTY_DOC_TAIL, {
      value: doc.tail,
      enumerable: false,
      configurable: false,
    });
    return empty;
  }
  let offset = 0;
  return doc.blocks.map((block, index) => {
    const start = offset + block.before.length;
    const end = start + block.raw.length;
    offset = end;
    return {
      key: `b${index}`,
      type: block.kind,
      raw: block.raw,
      sep: block.before,
      start,
      end,
      ...(index === doc.blocks.length - 1 ? { tail: doc.tail } : {}),
    };
  });
}

export function joinMarkdownBlocks(blocks: ReadonlyArray<FlatMarkdownBlock>): string {
  if (blocks.length === 0) {
    const tail = (blocks as unknown as Record<symbol, string | undefined>)[EMPTY_DOC_TAIL];
    return typeof tail === 'string' ? tail : '';
  }
  let out = '';
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    out += block.sep + block.raw;
    if (i === blocks.length - 1) out += block.tail ?? '';
  }
  return out;
}

export function applyBlockEdit(
  markdown: string,
  blockKey: string,
  nextRaw: string,
): string {
  const blocks = splitMarkdownBlocks(markdown);
  const idx = blocks.findIndex((b) => b.key === blockKey);
  if (idx < 0) return markdown ?? '';
  return joinMarkdownBlocks(blocks.map((b, i) => (i === idx ? { ...b, raw: nextRaw } : b)));
}
