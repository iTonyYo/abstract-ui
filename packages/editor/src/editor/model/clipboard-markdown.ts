/**
 * Pure lossless Markdown / Bear 2 clipboard extraction (0 DOM, 0 React).
 * Reconstructs balanced inline syntax (`**`, `__`, `*`, `_`, `~`, `~~`, `==color==`, `` ` ``,
 * `$...$`, `[label](url)`, `[[wiki]]`, `#tag`, `[^fn]`, `![alt](url)`) and block prefixes
 * (`# `, `> `, `- `, `1. `, `- [ ] `, `[^id]: `, code/math fences) so copy/cut from one note
 * and paste into another note preserves formatting identically.
 */

import {
  inspectActiveCodeFenceBounds,
  inspectActiveMathFenceBounds,
  type DocBlock,
  type LiveInlineNode,
  type ParsedDoc,
} from '@qipao/markdown';
import { countBlankLinesFor } from './doc-blocks.ts';
import type { SelectionEndpoint } from './inline-ast-commands.ts';
import { getCachedBearAttachmentLine, getCachedInlineLiveTokens } from './render-meta.ts';

export const QIPAO_MARKDOWN_MIME = 'application/x-qipao-markdown';

export type SliceEdge = 'single' | 'cross-start' | 'cross-end' | 'middle';

function extractInlineNodesSlice(
  raw: string,
  nodes: ReadonlyArray<LiveInlineNode>,
  selStart: number,
  selEnd: number,
): string {
  if (selStart >= selEnd) return '';
  let out = '';
  for (const node of nodes) {
    if (node.end <= selStart || node.start >= selEnd) continue;
    switch (node.type) {
      case 'text':
      case 'unclosed': {
        const s = Math.max(selStart, node.start);
        const e = Math.min(selEnd, node.end);
        if (s < e) out += raw.slice(s, e);
        break;
      }
      case 'escape': {
        if (selStart < node.charEnd && selEnd > node.charStart) {
          out += raw.slice(node.start, node.end);
        } else {
          const s = Math.max(selStart, node.start);
          const e = Math.min(selEnd, node.end);
          if (s < e) out += raw.slice(s, e);
        }
        break;
      }
      case 'comment': {
        if (selStart <= node.start && selEnd >= node.end) {
          out += raw.slice(node.start, node.end);
        }
        break;
      }
      case 'strong':
      case 'em':
      case 'u':
      case 'del':
      case 'mark':
      case 'color': {
        const innerStart = node.start + node.openLen;
        const innerEnd = node.end - node.closeLen;
        const childStart = Math.max(selStart, innerStart);
        const childEnd = Math.min(selEnd, innerEnd);
        if (childStart < childEnd) {
          const open = raw.slice(node.start, innerStart);
          const close = raw.slice(innerEnd, node.end);
          out += open + extractInlineNodesSlice(raw, node.children, childStart, childEnd) + close;
        } else if (selStart < innerStart || selEnd > innerEnd) {
          // Raw marker slice in reveal-syntax mode when user copied only markers.
          const s = Math.max(selStart, node.start);
          const e = Math.min(selEnd, node.end);
          if (s < e) out += raw.slice(s, e);
        }
        break;
      }
      case 'link': {
        const childStart = Math.max(selStart, node.labelStart);
        const childEnd = Math.min(selEnd, node.labelEnd);
        if (childStart < childEnd) {
          if (selStart <= node.labelStart && selEnd >= node.labelEnd) {
            out += raw.slice(node.start, node.end);
          } else {
            const open = raw.slice(node.start, node.labelStart);
            const close = raw.slice(node.labelEnd, node.end);
            out += open + extractInlineNodesSlice(raw, node.children, childStart, childEnd) + close;
          }
        }
        break;
      }
      case 'code':
      case 'math': {
        const innerStart = node.innerStart;
        const innerEnd = node.innerEnd;
        const overlapStart = Math.max(selStart, innerStart);
        const overlapEnd = Math.min(selEnd, innerEnd);
        if (overlapStart < overlapEnd) {
          if (selStart <= innerStart && selEnd >= innerEnd) {
            out += raw.slice(node.start, node.end);
          } else {
            out += raw.slice(overlapStart, overlapEnd);
          }
        } else if (selStart < innerStart || selEnd > innerEnd) {
          const s = Math.max(selStart, node.start);
          const e = Math.min(selEnd, node.end);
          if (s < e) out += raw.slice(s, e);
        }
        break;
      }
      case 'wikilink': {
        const visibleStart = node.innerStart;
        const visibleEnd = node.innerEnd;
        if ((selStart < visibleEnd && selEnd > visibleStart) || (selStart <= node.start && selEnd >= node.end)) {
          out += raw.slice(node.start, node.end);
        }
        break;
      }
      case 'footnoteRef':
      case 'hashtag':
      case 'imageRef': {
        out += raw.slice(node.start, node.end);
        break;
      }
    }
  }
  return out;
}

export function balanceInlineMarkdownSlice(raw: string, selStart: number, selEnd: number): string {
  const s = Math.max(0, Math.min(raw.length, selStart));
  const e = Math.max(s, Math.min(raw.length, selEnd));
  if (s >= e) return '';
  if (s === 0 && e === raw.length) return raw;
  const nodes = getCachedInlineLiveTokens(raw);
  return extractInlineNodesSlice(raw, nodes, s, e);
}

function firstVisibleOffset(nodes: ReadonlyArray<LiveInlineNode>): number | null {
  for (const node of nodes) {
    if (node.type === 'comment') continue;
    if (node.type === 'strong' || node.type === 'em' || node.type === 'u' || node.type === 'del' || node.type === 'mark' || node.type === 'color') {
      return firstVisibleOffset(node.children) ?? node.start + node.openLen;
    }
    if (node.type === 'link') {
      return firstVisibleOffset(node.children) ?? node.labelStart;
    }
    if (node.type === 'code' || node.type === 'math' || node.type === 'wikilink') {
      return node.innerStart;
    }
    if (node.type === 'escape') {
      return node.charStart;
    }
    return node.start;
  }
  return null;
}

function extractPrefixedLinesSlice(
  raw: string,
  selStart: number,
  selEnd: number,
  prefixRe: RegExp,
  edge: SliceEdge,
): string {
  const s = Math.max(0, Math.min(raw.length, selStart));
  const e = Math.max(s, Math.min(raw.length, selEnd));
  if (s >= e) return '';
  const lines = raw.split('\n');
  const multiLine = lines.length > 1;
  let lineStart = 0;
  const parts: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const lineEnd = lineStart + line.length;
    if (e > lineStart && s < lineEnd) {
      const ls = Math.max(s, lineStart) - lineStart;
      const le = Math.min(e, lineEnd) - lineStart;
      const prefixLen = prefixRe.exec(line)?.[0].length ?? 0;
      const bodyStart = Math.min(prefixLen, line.length);
      const body = line.slice(bodyStart);
      const relStart = Math.max(0, ls - bodyStart);
      const relEnd = Math.max(relStart, le - bodyStart);
      const bodySlice = le > bodyStart ? balanceInlineMarkdownSlice(body, relStart, relEnd) : '';
      // Skip a trailing line when the user only grazed its prefix without selecting any body text.
      if (bodySlice.length === 0 && le <= bodyStart && body.length > 0 && parts.length > 0) {
        lineStart = lineEnd + 1;
        continue;
      }
      const firstVis = body.length > 0 ? (firstVisibleOffset(getCachedInlineLiveTokens(body)) ?? 0) : 0;
      const startsAtVisibleStart = ls <= bodyStart || relStart <= firstVis;
      const coversFullLine = body.length > 0 && bodySlice === body;
      const isFirstSelectedLine = parts.length === 0;
      const includePrefix =
        prefixLen > 0 &&
        startsAtVisibleStart &&
        (edge !== 'single' || !isFirstSelectedLine || le >= line.length || coversFullLine || (multiLine && e > lineEnd));
      parts.push(includePrefix ? line.slice(0, bodyStart) + bodySlice : bodySlice);
    } else if (parts.length > 0 && s < lineStart && e >= lineEnd && line.length === 0) {
      parts.push('');
    }
    lineStart = lineEnd + 1;
  }
  return parts.join('\n');
}

const HEADING_PREFIX_RE = /^\s{0,3}#{1,6}[ \t]+/;
const QUOTE_LINE_PREFIX_RE = /^\s{0,3}>\s?/;
const LIST_LINE_PREFIX_RE = /^\s*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
const FOOTNOTE_PREFIX_RE = /^\[\^[^\]]+\]:[ \t]*/;

export function extractBlockMarkdownSlice(
  block: Pick<DocBlock, 'kind' | 'raw'>,
  selStart: number,
  selEnd: number,
  edge: SliceEdge = 'single',
): string {
  const raw = block.raw;
  if (edge === 'middle') return raw;
  const s = Math.max(0, Math.min(raw.length, selStart));
  const e = Math.max(s, Math.min(raw.length, selEnd));
  if (edge === 'single' && s >= e) return '';
  if (edge === 'cross-end' && e <= 0) return '';
  if (edge === 'cross-start' && s >= raw.length) return '';

  const isWidget =
    block.kind === 'table' ||
    block.kind === 'image' ||
    block.kind === 'hr' ||
    block.kind === 'comment' ||
    (block.kind === 'paragraph' && getCachedBearAttachmentLine(raw) !== null);
  if (isWidget) return raw;

  if (block.kind === 'code' || block.kind === 'math') {
    const fence =
      block.kind === 'code' ? inspectActiveCodeFenceBounds(raw) : inspectActiveMathFenceBounds(raw);
    if (fence) {
      const coversFullBody = s <= fence.bodyStart && e >= fence.bodyEnd;
      if (coversFullBody || (edge === 'cross-start' && s <= fence.bodyStart) || (edge === 'cross-end' && e >= fence.bodyEnd)) {
        return raw;
      }
      const marker = 'marker' in fence ? fence.marker : '$$';
      const isSingleMath = 'isSingleLine' in fence && fence.isSingleLine;
      if (edge === 'cross-start') {
        if (s >= fence.bodyEnd) return '';
        const openFence = raw.slice(0, fence.bodyStart);
        const tail = fence.hasClosingFence ? raw.slice(s) : `${raw.slice(s)}${isSingleMath ? marker : `\n${marker}`}`;
        return openFence + tail;
      }
      if (edge === 'cross-end') {
        if (e <= fence.bodyStart) return '';
        const head = raw.slice(0, e);
        if (isSingleMath) return head + marker;
        return `${head}${head.endsWith('\n') ? '' : '\n'}${marker}`;
      }
    }
    return raw.slice(s, e);
  }

  if (block.kind === 'heading') {
    return extractPrefixedLinesSlice(raw, s, e, HEADING_PREFIX_RE, edge);
  }
  if (block.kind === 'quote') {
    return extractPrefixedLinesSlice(raw, s, e, QUOTE_LINE_PREFIX_RE, edge);
  }
  if (block.kind === 'list') {
    return extractPrefixedLinesSlice(raw, s, e, LIST_LINE_PREFIX_RE, edge);
  }
  if (block.kind === 'footnote') {
    return extractPrefixedLinesSlice(raw, s, e, FOOTNOTE_PREFIX_RE, edge);
  }
  // Paragraph (including Bear image-row paragraphs)
  if (raw.includes('![')) {
    const toks = getCachedInlineLiveTokens(raw);
    const isPureImageRow =
      toks.some((n) => n.type === 'imageRef') &&
      toks.every((n) => n.type === 'imageRef' || (n.type === 'text' && raw.slice(n.start, n.end).trim().length === 0));
    if (isPureImageRow) return raw;
  }
  return balanceInlineMarkdownSlice(raw, s, e);
}

function expandInlineCutBounds(
  nodes: ReadonlyArray<LiveInlineNode>,
  baseOffset: number,
  delStart: number,
  delEnd: number,
): [number, number] {
  let ds = delStart;
  let de = delEnd;
  for (const node of nodes) {
    const ns = baseOffset + node.start;
    const ne = baseOffset + node.end;
    if (ne <= ds || ns >= de) continue;
    if (node.type === 'strong' || node.type === 'em' || node.type === 'u' || node.type === 'del' || node.type === 'mark' || node.type === 'color') {
      const innerStart = ns + node.openLen;
      const innerEnd = ne - node.closeLen;
      [ds, de] = expandInlineCutBounds(node.children, baseOffset, ds, de);
      if (ds <= innerStart && de >= innerEnd) {
        ds = Math.min(ds, ns);
        de = Math.max(de, ne);
      }
    } else if (node.type === 'link') {
      const labelStart = baseOffset + node.labelStart;
      const labelEnd = baseOffset + node.labelEnd;
      [ds, de] = expandInlineCutBounds(node.children, baseOffset, ds, de);
      if (ds <= labelStart && de >= labelEnd) {
        ds = Math.min(ds, ns);
        de = Math.max(de, ne);
      }
    } else if (node.type === 'code' || node.type === 'math' || node.type === 'wikilink') {
      const innerStart = baseOffset + node.innerStart;
      const innerEnd = baseOffset + node.innerEnd;
      if (ds <= innerStart && de >= innerEnd) {
        ds = Math.min(ds, ns);
        de = Math.max(de, ne);
      }
    }
  }
  return [ds, de];
}

/**
 * Compute lossless cut payload AND widened raw deletion range so cutting hidden-syntax
 * inline wrappers (`**bold**`, `==mark==`, `[label](url)`), headings, or full fenced blocks
 * never leaves empty zombie markers (`****`, `==🟢==`, `[]()`, `# ****`).
 */
export function extractBlockCutSlice(
  block: Pick<DocBlock, 'kind' | 'raw'>,
  selStart: number,
  selEnd: number,
): { markdown: string; deleteStart: number; deleteEnd: number } {
  const raw = block.raw;
  const s = Math.max(0, Math.min(raw.length, selStart));
  const e = Math.max(s, Math.min(raw.length, selEnd));
  if (s >= e) return { markdown: '', deleteStart: s, deleteEnd: e };
  const markdown = extractBlockMarkdownSlice(block, s, e, 'single');
  if (block.kind === 'code' || block.kind === 'math') {
    const fence =
      block.kind === 'code' ? inspectActiveCodeFenceBounds(raw) : inspectActiveMathFenceBounds(raw);
    if (fence && s <= fence.bodyStart && e >= fence.bodyEnd) {
      return { markdown, deleteStart: 0, deleteEnd: raw.length };
    }
    return { markdown, deleteStart: s, deleteEnd: e };
  }
  const prefixRe =
    block.kind === 'heading'
      ? HEADING_PREFIX_RE
      : block.kind === 'quote'
        ? QUOTE_LINE_PREFIX_RE
        : block.kind === 'list'
          ? LIST_LINE_PREFIX_RE
          : block.kind === 'footnote'
            ? FOOTNOTE_PREFIX_RE
            : null;
  if (!prefixRe) {
    const [ds, de] = expandInlineCutBounds(getCachedInlineLiveTokens(raw), 0, s, e);
    return { markdown, deleteStart: ds, deleteEnd: de };
  }
  const lines = raw.split('\n');
  let ds = s;
  let de = e;
  let lineStart = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const lineEnd = lineStart + line.length;
    if (de > lineStart && ds < lineEnd) {
      const prefixLen = prefixRe.exec(line)?.[0].length ?? 0;
      const bodyStart = Math.min(prefixLen, line.length);
      const body = line.slice(bodyStart);
      if (body.length > 0) {
        const [nds, nde] = expandInlineCutBounds(getCachedInlineLiveTokens(body), lineStart + bodyStart, ds, de);
        ds = nds;
        de = nde;
      }
      if (prefixLen > 0 && ds <= lineStart + bodyStart && de >= lineEnd) {
        ds = Math.min(ds, lineStart);
        if (lines.length > 1 && lineEnd < raw.length && de === lineEnd && s >= lineStart) {
          de = lineEnd + 1;
        }
      }
    }
    lineStart = lineEnd + 1;
  }
  return { markdown, deleteStart: ds, deleteEnd: de };
}

function epSortTuple(ep: SelectionEndpoint): [number, number, number] {
  return ep.kind === 'blank' ? [ep.insertAt, -1, ep.slot] : [ep.index, 0, ep.offset];
}

function compareEndpoints(a: SelectionEndpoint, b: SelectionEndpoint): number {
  const pa = epSortTuple(a);
  const pb = epSortTuple(b);
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
}

function blankGapNewlines(doc: ParsedDoc, insertAt: number, fromSlot: number, toSlot: number): string {
  const sep = insertAt === doc.blocks.length ? doc.tail : (doc.blocks[insertAt]?.before ?? '');
  const total = countBlankLinesFor(sep, insertAt);
  const lo = Math.max(0, fromSlot);
  const hi = Math.min(total - 1, toSlot);
  if (hi < lo) return '';
  return '\n'.repeat(hi - lo + 1);
}

export function extractRangeMarkdown(
  doc: ParsedDoc,
  ep1: SelectionEndpoint,
  ep2: SelectionEndpoint,
): string {
  const [startEp, endEp] = compareEndpoints(ep1, ep2) <= 0 ? [ep1, ep2] : [ep2, ep1];

  if (startEp.kind === 'block' && endEp.kind === 'block' && startEp.index === endEp.index) {
    const blk = doc.blocks[startEp.index];
    if (!blk) return '';
    return extractBlockMarkdownSlice(blk, startEp.offset, endEp.offset, 'single');
  }

  if (startEp.kind === 'blank' && endEp.kind === 'blank' && startEp.insertAt === endEp.insertAt) {
    return blankGapNewlines(doc, startEp.insertAt, startEp.slot, endEp.slot);
  }

  let out = '';
  const firstBlockIdx = startEp.kind === 'block' ? startEp.index : startEp.insertAt;
  const lastBlockIdx = endEp.kind === 'block' ? endEp.index : endEp.insertAt - 1;

  if (startEp.kind === 'blank') {
    const sep = startEp.insertAt === doc.blocks.length ? doc.tail : (doc.blocks[startEp.insertAt]?.before ?? '');
    const total = countBlankLinesFor(sep, startEp.insertAt);
    const keep = Math.max(0, total - startEp.slot);
    if (keep > 0) out += '\n'.repeat(keep);
  }

  for (let i = firstBlockIdx; i <= lastBlockIdx; i += 1) {
    const blk = doc.blocks[i];
    if (!blk) continue;
    const piece =
      i === firstBlockIdx && startEp.kind === 'block'
        ? extractBlockMarkdownSlice(blk, startEp.offset, blk.raw.length, 'cross-start')
        : i === lastBlockIdx && endEp.kind === 'block'
          ? extractBlockMarkdownSlice(blk, 0, endEp.offset, 'cross-end')
          : blk.raw;
    if (i > firstBlockIdx && piece.length > 0) {
      out += blk.before || '\n\n';
    }
    out += piece;
  }

  if (endEp.kind === 'blank') {
    const keep = Math.max(0, endEp.slot + 1);
    if (keep > 0 && (out.length > 0 || endEp.insertAt > 0)) {
      out += '\n'.repeat(keep);
    }
  }

  return out;
}
