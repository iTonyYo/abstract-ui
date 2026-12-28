/**
 * Pure AST inline format inspection, wrap/unwrap, and rendered selection transaction math
 * (0 DOM, 0 React).
 */

import {
  getHighlightColorPrefix,
  parseInlineLiveTokens,
  replaceBlockRaw,
  serializeMarkdownDocument,
  type DocBlock,
  type LiveInlineNode,
  type MarkdownEditState,
  type ParsedDoc,
} from '@qipao/markdown';
import type { DocUndoCursor } from './doc-blocks.ts';
import {
  getBlockContentStart,
  INLINE_CMD_MARKER,
  INLINE_NODE_TO_CMD,
  type BearHighlightColor,
  type BearTextColor,
  type InlineFormatCommand,
} from './format-commands.ts';
import {
  trySplitEnclosingColorSpan,
  wrapColorTextPreservingLines,
} from './inline-color-ops.ts';

export interface BlockSelectionPoint {
  index: number;
  offset: number;
}

export type SelectionEndpoint =
  | { kind: 'block'; index: number; offset: number }
  | { kind: 'blank'; insertAt: number; slot: number };

export interface TextDragPayload {
  startBlock: number;
  startOffset: number;
  endBlock: number;
  endOffset: number;
  globalStart: number;
  globalEnd: number;
  rawMarkdown: string;
  plainText: string;
  isFullBlocks: boolean;
}

export type TextDropTarget =
  | { kind: 'block'; insertAt: number }
  | { kind: 'inline'; blockIndex: number; offset: number };

export interface FormatSliceResult {
  hasText: boolean;
  formats: Record<InlineFormatCommand, boolean>;
  highlightColor: BearHighlightColor | null;
  textColor: BearTextColor | null;
  hasAnyHighlight?: boolean;
  hasAnyTextColor?: boolean;
  coveringSpans: Partial<Record<InlineFormatCommand, { start: number; end: number }>>;
}

export interface RestoreSelSpec {
  anchorBlock: number;
  anchorOffset: number;
  focusBlock: number;
  focusOffset: number;
  expectedValue?: string;
}

export interface PureCommandResult {
  nextValue: string;
  activeBlock: { index: number; raw: string } | null;
  activeSel?: { start: number; end: number };
  afterCursor: DocUndoCursor;
  pendingRestoreSel?: RestoreSelSpec;
  bumpSyncRev?: boolean;
}

export const NON_PROSE_KINDS = new Set(['code', 'math', 'image', 'hr', 'comment', 'table']);

/** Pure check for whether a block renders as an interactive non-editable widget. */
export function isWidgetBlock(
  block: DocBlock | undefined,
  revealHighlightSyntax: boolean,
  isWhiteboard: (raw: string) => boolean,
  isSafeUrl: (url: string) => boolean,
  parseAttachment: (raw: string) => { href: string } | null,
): boolean {
  if (!block) return false;
  if (block.kind === 'image') return true;
  if (block.kind === 'code' && isWhiteboard(block.raw)) return true;
  if (!revealHighlightSyntax) {
    if (block.kind === 'table' || block.kind === 'hr' || block.kind === 'comment') return true;
    if (block.kind === 'paragraph') {
      const att = parseAttachment(block.raw);
      if (att && isSafeUrl(att.href)) return true;
      const pToks = parseInlineLiveTokens(block.raw);
      const imgs = pToks.filter((n) => n.type === 'imageRef');
      if (
        imgs.length > 0 &&
        pToks.every(
          (n) =>
            n.type === 'imageRef' ||
            (n.type === 'text' && block.raw.slice(n.start, n.end).trim().length === 0),
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

const INLINE_FORMAT_KEYS: ReadonlyArray<InlineFormatCommand> = ['bold', 'italic', 'underline', 'strike', 'highlight', 'textColor'];
const emptyFormats = (): Record<InlineFormatCommand, boolean> => ({
  bold: false, italic: false, underline: false, strike: false, highlight: false, textColor: false,
});

export function inspectBlockSliceFormats(
  block: { kind: string; raw: string },
  rawS: number,
  rawE: number,
): FormatSliceResult {
  const formats: Record<InlineFormatCommand, boolean> = {
    bold: true, italic: true, underline: true, strike: true, highlight: true, textColor: true,
  };
  let highlightColor: BearHighlightColor | null = null;
  let mixedHighlightColor = false;
  let hasAnyHighlight = false;
  let textColor: BearTextColor | null = null;
  let mixedTextColor = false;
  let hasAnyTextColor = false;
  const coveringSpans: Partial<Record<InlineFormatCommand, { start: number; end: number }>> = {};
  const prefixLen = getBlockContentStart(block);
  const localS = Math.max(0, rawS - prefixLen);
  const localE = Math.max(0, rawE - prefixLen);
  if (localE <= localS) {
    return { hasText: false, formats: emptyFormats(), highlightColor: null, textColor: null, hasAnyHighlight: false, hasAnyTextColor: false, coveringSpans };
  }
  const nodes = parseInlineLiveTokens(block.raw.slice(prefixLen));
  let hasText = false;
  const mixedNode = new Set<InlineFormatCommand>();

  const visit = (
    list: LiveInlineNode[],
    activeNodes: Partial<
      Record<
        InlineFormatCommand,
        { start: number; end: number; openLen: number; closeLen: number; color?: BearHighlightColor }
      >
    >,
  ) => {
    for (const node of list) {
      const cmd = INLINE_NODE_TO_CMD[node.type];
      if (cmd && 'children' in node && 'openLen' in node && 'closeLen' in node) {
        const nodeColor: BearHighlightColor | undefined =
          node.type === 'mark' ? (node.color ?? 'yellow') : node.type === 'color' ? node.color : undefined;
        visit(node.children, {
          ...activeNodes,
          [cmd]: { start: node.start, end: node.end, openLen: node.openLen, closeLen: node.closeLen, ...(nodeColor ? { color: nodeColor } : {}) },
        });
        continue;
      }
      if (node.type === 'link') {
        visit(node.children, activeNodes);
        continue;
      }
      if (node.type === 'comment' || node.type === 'imageRef') continue;
      const spanStart = node.type === 'escape' ? node.charStart : node.type === 'code' ? node.innerStart : node.start;
      const spanEnd = node.type === 'escape' ? node.charEnd : node.type === 'code' ? node.innerEnd : node.end;
      if (spanEnd <= localS || spanStart >= localE) continue;
      hasText = true;
      for (const key of INLINE_FORMAT_KEYS) {
        const cov = activeNodes[key];
        if (!cov) {
          formats[key] = false;
          continue;
        }
        if (key === 'highlight' && cov.color) {
          hasAnyHighlight = true;
          if (highlightColor === null) highlightColor = cov.color;
          else if (highlightColor !== cov.color) mixedHighlightColor = true;
        }
        if (key === 'textColor' && cov.color) {
          hasAnyTextColor = true;
          if (textColor === null) textColor = cov.color;
          else if (textColor !== cov.color) mixedTextColor = true;
        }
        const fullyCovered = localS <= cov.start + cov.openLen && localE >= cov.end - cov.closeLen;
        const absSpan = { start: prefixLen + cov.start, end: prefixLen + cov.end };
        const existing = coveringSpans[key];
        if (!fullyCovered) mixedNode.add(key);
        else if (!existing) coveringSpans[key] = absSpan;
        else if (existing.start !== absSpan.start || existing.end !== absSpan.end) mixedNode.add(key);
      }
    }
  };

  visit(nodes, {});
  for (const key of mixedNode) delete coveringSpans[key];
  if (!hasText) {
    return { hasText: false, formats: emptyFormats(), highlightColor: null, textColor: null, hasAnyHighlight: false, hasAnyTextColor: false, coveringSpans: {} };
  }
  return {
    hasText,
    formats,
    highlightColor: formats.highlight && !mixedHighlightColor ? highlightColor : null,
    textColor: formats.textColor && !mixedTextColor ? textColor : null,
    hasAnyHighlight,
    hasAnyTextColor,
    coveringSpans,
  };
}

export function inspectSelectionFormats(
  blocks: ReadonlyArray<{ kind: string; raw: string }>,
  start: BlockSelectionPoint,
  end: BlockSelectionPoint,
): {
  formats: Record<InlineFormatCommand, boolean>;
  highlightColor: BearHighlightColor | null;
  textColor: BearTextColor | null;
  hasAnyHighlight: boolean;
  hasAnyTextColor: boolean;
} {
  const formats: Record<InlineFormatCommand, boolean> = {
    bold: true, italic: true, underline: true, strike: true, highlight: true, textColor: true,
  };
  let color: BearHighlightColor | null = null;
  let mixedColor = false;
  let hasAnyHighlight = false;
  let fgColor: BearTextColor | null = null;
  let mixedFgColor = false;
  let hasAnyTextColor = false;
  let anyText = false;
  for (let idx = start.index; idx <= end.index; idx += 1) {
    const b = blocks[idx];
    if (!b || b.kind === 'code' || b.kind === 'image' || b.kind === 'hr' || b.kind === 'comment' || b.kind === 'table') continue;
    const prefixLen = getBlockContentStart(b);
    const info = inspectBlockSliceFormats(
      b,
      idx === start.index ? Math.max(prefixLen, start.offset) : prefixLen,
      idx === end.index ? Math.min(b.raw.length, end.offset) : b.raw.length,
    );
    if (!info.hasText) continue;
    anyText = true;
    for (const cmd of INLINE_FORMAT_KEYS) {
      if (!info.formats[cmd]) formats[cmd] = false;
    }
    if (info.hasAnyHighlight) hasAnyHighlight = true;
    if (info.hasAnyTextColor) hasAnyTextColor = true;
    if (!info.formats.highlight || !info.highlightColor) mixedColor = true;
    else if (color === null) color = info.highlightColor;
    else if (color !== info.highlightColor) mixedColor = true;
    if (!info.formats.textColor || !info.textColor) mixedFgColor = true;
    else if (fgColor === null) fgColor = info.textColor;
    else if (fgColor !== info.textColor) mixedFgColor = true;
  }
  if (!anyText) {
    return { formats: emptyFormats(), highlightColor: null, textColor: null, hasAnyHighlight: false, hasAnyTextColor: false };
  }
  return {
    formats,
    highlightColor: formats.highlight && !mixedColor ? color : null,
    textColor: formats.textColor && !mixedFgColor ? fgColor : null,
    hasAnyHighlight,
    hasAnyTextColor,
  };
}

export function applyAstInlineFormatToBlock(
  block: { kind: string; raw: string },
  rawS: number,
  rawE: number,
  cmd: InlineFormatCommand,
  intent: 'wrap' | 'unwrap',
  color?: BearHighlightColor,
): MarkdownEditState {
  const marker = INLINE_CMD_MARKER[cmd];
  const isColorCmd = cmd === 'highlight' || cmd === 'textColor';
  const replaceColor = isColorCmd && color !== undefined && intent === 'wrap';
  const prefixLen = getBlockContentStart(block);
  const localS = Math.max(0, Math.min(block.raw.length - prefixLen, rawS - prefixLen));
  const localE = Math.max(localS, Math.min(block.raw.length - prefixLen, rawE - prefixLen));
  if (localE <= localS) return { value: block.raw, selectionStart: rawS, selectionEnd: rawE };
  const body = block.raw.slice(prefixLen);
  if (isColorCmd && (intent === 'unwrap' || color !== undefined)) {
    const split = trySplitEnclosingColorSpan(body, localS, localE, cmd, intent, color);
    if (split) {
      return {
        value: block.raw.slice(0, prefixLen) + split.body,
        selectionStart: prefixLen + split.selStart,
        selectionEnd: prefixLen + split.selEnd,
      };
    }
  }
  const removals: Array<[number, number]> = [];
  let openAlreadyActive = false;
  let closeAlreadyActive = false;

  const collect = (list: LiveInlineNode[]) => {
    for (const node of list) {
      const nodeCmd = INLINE_NODE_TO_CMD[node.type];
      if (nodeCmd && 'children' in node && 'openLen' in node && 'closeLen' in node) {
        if (nodeCmd === cmd) {
          const contentStart = node.start + node.openLen;
          const contentEnd = node.end - node.closeLen;
          if (intent === 'unwrap' || replaceColor) {
            if (node.end > localS && node.start < localE) removals.push([node.start, contentStart], [contentEnd, node.end]);
          } else if (node.end > localS && node.start < localE) {
            if (node.start < localS && localS < contentEnd) openAlreadyActive = true;
            if (contentStart < localE && localE < node.end) closeAlreadyActive = true;
            if (node.start >= localS && node.start < localE) removals.push([node.start, contentStart]);
            if (node.end > localS && node.end <= localE) removals.push([contentEnd, node.end]);
          }
        }
        collect(node.children);
      } else if (node.type === 'link') collect(node.children);
    }
  };
  collect(parseInlineLiveTokens(body));

  removals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const span of removals) {
    if (span[1] <= span[0]) continue;
    const prev = merged[merged.length - 1];
    if (prev && span[0] <= prev[1]) prev[1] = Math.max(prev[1], span[1]);
    else merged.push([span[0], span[1]]);
  }
  const mapPos = (pos: number): number => {
    let shift = 0;
    for (const [rs, re] of merged) {
      if (pos <= rs) break;
      if (pos >= re) shift += re - rs;
      else { shift += pos - rs; break; }
    }
    return pos - shift;
  };
  let cleanBody = '';
  let cursor = 0;
  for (const [rs, re] of merged) {
    cleanBody += body.slice(cursor, rs);
    cursor = re;
  }
  cleanBody += body.slice(cursor);
  const mappedS = mapPos(localS);
  const mappedE = mapPos(localE);
  if (intent === 'unwrap' || (cmd === 'textColor' && color === undefined)) {
    return { value: block.raw.slice(0, prefixLen) + cleanBody, selectionStart: prefixLen + mappedS, selectionEnd: prefixLen + mappedE };
  }
  const selectedSlice = cleanBody.slice(mappedS, mappedE);
  if (
    isColorCmd &&
    !openAlreadyActive &&
    !closeAlreadyActive &&
    (selectedSlice.includes('\n') || (cmd === 'textColor' && selectedSlice.includes(']')))
  ) {
    const targetColor: BearHighlightColor = color ?? 'yellow';
    const wrapped = wrapColorTextPreservingLines(selectedSlice, cmd, targetColor);
    return {
      value: block.raw.slice(0, prefixLen) + cleanBody.slice(0, mappedS) + wrapped.text + cleanBody.slice(mappedE),
      selectionStart: prefixLen + mappedS + wrapped.innerStartRel,
      selectionEnd: prefixLen + mappedS + wrapped.innerEndRel,
    };
  }
  const openPrefix = openAlreadyActive
    ? ''
    : cmd === 'highlight' && color !== undefined
      ? `${marker}${getHighlightColorPrefix(color)}`
      : marker;
  const closeSuffix = closeAlreadyActive
    ? ''
    : cmd === 'textColor' && color !== undefined
      ? `]{color=${color}}`
      : marker;
  return {
    value: block.raw.slice(0, prefixLen) + cleanBody.slice(0, mappedS) + openPrefix + selectedSlice + closeSuffix + cleanBody.slice(mappedE),
    selectionStart: prefixLen + mappedS + openPrefix.length,
    selectionEnd: prefixLen + mappedE + openPrefix.length,
  };
}

export function computeInlineFormatTransaction(
  doc: ParsedDoc,
  start: BlockSelectionPoint,
  end: BlockSelectionPoint,
  isSingleActive: boolean,
  cmd: InlineFormatCommand,
  color?: BearHighlightColor | null,
): PureCommandResult | null {
  const isExplicitColor = (cmd === 'highlight' || cmd === 'textColor') && color !== undefined;
  const resolveIntent = (
    info: { formats: Record<InlineFormatCommand, boolean>; highlightColor: BearHighlightColor | null; textColor: BearTextColor | null },
  ): 'wrap' | 'unwrap' => {
    if (cmd === 'textColor') {
      if (color === undefined || color === null) return 'unwrap';
      return info.formats.textColor && info.textColor === color ? 'unwrap' : 'wrap';
    }
    if (isExplicitColor) {
      return color === null || (info.formats.highlight && info.highlightColor === color) ? 'unwrap' : 'wrap';
    }
    return info.formats[cmd] ? 'unwrap' : 'wrap';
  };
  const curBlock = doc.blocks[start.index];
  if (isSingleActive && curBlock) {
    const prefixLen = getBlockContentStart(curBlock);
    const s = Math.max(prefixLen, start.offset);
    const e = Math.min(curBlock.raw.length, end.offset);
    if (e <= s) return null;
    const info = inspectBlockSliceFormats(curBlock, s, e);
    const intent = resolveIntent(info);
    const next = applyAstInlineFormatToBlock(curBlock, s, e, cmd, intent, isExplicitColor && color !== null ? color : undefined);
    return {
      nextValue: serializeMarkdownDocument(replaceBlockRaw(doc, start.index, next.value)),
      activeBlock: { index: start.index, raw: next.value },
      activeSel: { start: next.selectionStart, end: next.selectionEnd },
      afterCursor: { activeIndex: start.index, selStart: next.selectionStart, selEnd: next.selectionEnd, virtualEmptyIndex: null },
      pendingRestoreSel: { anchorBlock: start.index, anchorOffset: next.selectionStart, focusBlock: start.index, focusOffset: next.selectionEnd },
      bumpSyncRev: true,
    };
  }

  const selInfo = inspectSelectionFormats(doc.blocks, start, end);
  const shouldUnwrapAll = resolveIntent(selInfo) === 'unwrap';
  let nextStartOff = start.offset;
  let nextEndOff = end.offset;
  let changedAny = false;
  const nextBlocks = doc.blocks.map((block, idx) => {
    if (idx < start.index || idx > end.index || NON_PROSE_KINDS.has(block.kind)) return block;
    const prefixLen = getBlockContentStart(block);
    const s = idx === start.index ? Math.max(prefixLen, start.offset) : prefixLen;
    const e = idx === end.index ? Math.min(block.raw.length, end.offset) : block.raw.length;
    if (e <= s) return block;
    const info = inspectBlockSliceFormats(block, s, e);
    if (!shouldUnwrapAll && !isExplicitColor && info.hasText && info.formats[cmd]) {
      if (idx === start.index) nextStartOff = s;
      if (idx === end.index) nextEndOff = e;
      return block;
    }
    const next = applyAstInlineFormatToBlock(block, s, e, cmd, shouldUnwrapAll ? 'unwrap' : 'wrap', isExplicitColor && color !== null ? color : undefined);
    if (next.value !== block.raw) changedAny = true;
    if (idx === start.index) nextStartOff = next.selectionStart;
    if (idx === end.index) nextEndOff = next.selectionEnd;
    return { ...block, raw: next.value };
  });
  if (!changedAny) return null;
  return {
    nextValue: serializeMarkdownDocument({ blocks: nextBlocks, tail: doc.tail }),
    activeBlock: null,
    afterCursor: { activeIndex: null, selStart: 0, selEnd: 0, virtualEmptyIndex: null },
    pendingRestoreSel: { anchorBlock: start.index, anchorOffset: nextStartOff, focusBlock: end.index, focusOffset: nextEndOff },
  };
}
