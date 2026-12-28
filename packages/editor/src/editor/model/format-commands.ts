/**
 * Markdown formatting command definitions, highlight swatches, and platform-aware
 * keyboard shortcut resolvers (0 DOM, 0 React).
 */

import {
  applyLink,
  applyWikiLink,
  getHighlightColorPrefix,
  insertFootnote,
  insertHorizontalRule,
  isInlineColor,
  nextFootnoteLabel,
  parseInlineLiveTokens,
  setHeadingLevel,
  stripHighlightColorPrefix,
  toggleBold,
  toggleBulletList,
  toggleHeading,
  toggleHighlight,
  toggleInlineCode,
  toggleInlineMath,
  toggleItalic,
  toggleOrderedList,
  toggleQuote,
  toggleStrikethrough,
  toggleTodoList,
  toggleUnderline,
  wrapCodeBlock,
  wrapMathBlock,
  type HighlightColor,
  type LiveInlineNode,
  type MarkdownEditState,
  type TextColor,
} from '@qipao/markdown';
import { hasPrimaryCommandModifier, isMacPlatform, type ShortcutKeyEvent } from './platform.ts';

export type MarkdownFormatCommand =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'highlight'
  | 'textColor'
  | 'code'
  | 'inlineMath'
  | 'mathBlock'
  | 'link'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'quote'
  | 'list'
  | 'ol'
  | 'todo'
  | 'codeBlock'
  | 'hr'
  | 'wikilink'
  | 'footnote';

export type InlineFormatCommand =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'highlight'
  | 'textColor';
export type BearHighlightColor = HighlightColor;
export type BearTextColor = TextColor;

export interface EditorColorSwatch<C extends HighlightColor = HighlightColor> {
  color: C;
  emoji: string;
  label: string;
  dot: string;
  /** Preview tint for dark UI menus. */
  swatchBg: string;
  /** Preview tint for light UI menus. */
  swatchBgLight: string;
}

export const BEAR_HIGHLIGHT_SWATCHES: ReadonlyArray<EditorColorSwatch<BearHighlightColor>> = [
  { color: 'gray', emoji: '', label: '灰色背景', dot: '#9ca3af', swatchBg: 'rgba(148, 163, 184, 0.28)', swatchBgLight: 'rgba(148, 163, 184, 0.30)' },
  { color: 'brown', emoji: '', label: '棕色背景', dot: '#b07d56', swatchBg: 'rgba(176, 125, 86, 0.34)', swatchBgLight: 'rgba(176, 125, 86, 0.26)' },
  { color: 'orange', emoji: '', label: '橙色背景', dot: '#fb923c', swatchBg: 'rgba(251, 146, 60, 0.32)', swatchBgLight: 'rgba(251, 146, 60, 0.34)' },
  { color: 'yellow', emoji: '', label: '黄色背景', dot: '#facc15', swatchBg: 'rgba(250, 204, 21, 0.34)', swatchBgLight: 'rgba(253, 224, 71, 0.52)' },
  { color: 'green', emoji: '🟢', label: '绿色背景', dot: '#4ade80', swatchBg: 'rgba(74, 222, 128, 0.30)', swatchBgLight: 'rgba(110, 214, 140, 0.44)' },
  { color: 'blue', emoji: '🔵', label: '蓝色背景', dot: '#60a5fa', swatchBg: 'rgba(96, 165, 250, 0.30)', swatchBgLight: 'rgba(96, 165, 250, 0.34)' },
  { color: 'purple', emoji: '🟣', label: '紫色背景', dot: '#c084fc', swatchBg: 'rgba(192, 132, 252, 0.36)', swatchBgLight: 'rgba(216, 180, 254, 0.58)' },
  { color: 'pink', emoji: '', label: '粉色背景', dot: '#f472b6', swatchBg: 'rgba(244, 114, 182, 0.32)', swatchBgLight: 'rgba(244, 114, 182, 0.32)' },
  { color: 'red', emoji: '🔴', label: '红色背景', dot: '#f87171', swatchBg: 'rgba(248, 113, 113, 0.30)', swatchBgLight: 'rgba(248, 113, 113, 0.34)' },
];

export const BEAR_TEXT_COLOR_SWATCHES: ReadonlyArray<EditorColorSwatch<BearTextColor>> = [
  { color: 'gray', emoji: '', label: '灰色文字', dot: '#a6a8b0', swatchBg: '#a6a8b0', swatchBgLight: '#65676d' },
  { color: 'brown', emoji: '', label: '棕色文字', dot: '#d29b78', swatchBg: '#d29b78', swatchBgLight: '#855132' },
  { color: 'orange', emoji: '', label: '橙色文字', dot: '#f59e42', swatchBg: '#f59e42', swatchBgLight: '#b55613' },
  { color: 'yellow', emoji: '', label: '黄色文字', dot: '#ecc94b', swatchBg: '#ecc94b', swatchBgLight: '#956d0b' },
  { color: 'green', emoji: '', label: '绿色文字', dot: '#5ec287', swatchBg: '#5ec287', swatchBgLight: '#2a6f4b' },
  { color: 'blue', emoji: '', label: '蓝色文字', dot: '#6aa8f8', swatchBg: '#6aa8f8', swatchBgLight: '#2563a8' },
  { color: 'purple', emoji: '', label: '紫色文字', dot: '#b990f6', swatchBg: '#b990f6', swatchBgLight: '#7243b5' },
  { color: 'pink', emoji: '', label: '粉色文字', dot: '#ef7db2', swatchBg: '#ef7db2', swatchBgLight: '#ad3269' },
  { color: 'red', emoji: '', label: '红色文字', dot: '#f27474', swatchBg: '#f27474', swatchBgLight: '#c23636' },
];

export function isBearHighlightColor(raw: string | null | undefined): raw is BearHighlightColor {
  return isInlineColor(raw);
}

export const INLINE_NODE_TO_CMD: Partial<Record<LiveInlineNode['type'], InlineFormatCommand>> = {
  strong: 'bold',
  em: 'italic',
  u: 'underline',
  del: 'strike',
  mark: 'highlight',
  color: 'textColor',
};

export const INLINE_CMD_MARKER: Record<InlineFormatCommand, string> = {
  bold: '**',
  italic: '*',
  underline: '~',
  strike: '~~',
  highlight: '==',
  textColor: '[',
};

export function rewriteMarkSpanColor(
  blockRaw: string,
  start: number,
  end: number,
  nextColor: BearHighlightColor | null,
): string | null {
  const slice = blockRaw.slice(start, end);
  if (!slice.startsWith('==') || !slice.endsWith('==') || slice.length < 4) return null;
  const { text: inner } = stripHighlightColorPrefix(slice.slice(2, -2));
  const replacement =
    nextColor === null
      ? inner
      : `==${getHighlightColorPrefix(nextColor)}${inner}==`;
  return blockRaw.slice(0, start) + replacement + blockRaw.slice(end);
}

/** Escape only unbalanced `]` characters so `[text]{color=...}` stays valid without breaking links/wikilinks. */
export function escapeUnbalancedCloseBrackets(text: string): string {
  let depth = 0;
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < text.length) {
      out += text.slice(i, i + 2);
      i += 1;
      continue;
    }
    if (ch === '[') {
      depth += 1;
      out += ch;
    } else if (ch === ']') {
      if (depth > 0) {
        depth -= 1;
        out += ch;
      } else {
        out += '\\]';
      }
    } else {
      out += ch;
    }
  }
  return out;
}

export interface CoveringColorSpan {
  start: number;
  end: number;
  openLen: number;
  closeLen: number;
  color: BearHighlightColor;
}

/** Locate the innermost `mark` or `color` span in `raw` covering absolute offset `absPos`. */
export function findCoveringInlineColorSpan(
  raw: string,
  prefixLen: number,
  absPos: number,
  cmd: 'highlight' | 'textColor',
): CoveringColorSpan | null {
  const localPos = absPos - prefixLen;
  if (localPos < 0 || localPos > raw.length - prefixLen) return null;
  let found: CoveringColorSpan | null = null;
  const walk = (nodes: ReadonlyArray<LiveInlineNode>) => {
    for (const node of nodes) {
      if (localPos < node.start || localPos > node.end) continue;
      if (cmd === 'highlight' && node.type === 'mark') {
        found = {
          start: prefixLen + node.start,
          end: prefixLen + node.end,
          openLen: node.openLen,
          closeLen: node.closeLen,
          color: node.color ?? 'yellow',
        };
      } else if (cmd === 'textColor' && node.type === 'color') {
        found = {
          start: prefixLen + node.start,
          end: prefixLen + node.end,
          openLen: node.openLen,
          closeLen: node.closeLen,
          color: node.color,
        };
      }
      if ('children' in node) walk(node.children);
    }
  };
  walk(parseInlineLiveTokens(raw.slice(prefixLen)));
  return found;
}

/** Rewrite or clear a covering `mark`/`color` span while preserving the caret's logical text offset. */
export function rewriteColorSpanOrClear(
  raw: string,
  span: CoveringColorSpan,
  cmd: 'highlight' | 'textColor',
  nextColor: BearHighlightColor | null,
  caretOffset: number,
): MarkdownEditState {
  const innerStart = span.start + span.openLen;
  const innerEnd = span.end - span.closeLen;
  const nextRaw =
    cmd === 'highlight'
      ? rewriteMarkSpanColor(raw, span.start, span.end, nextColor)
      : nextColor === null
        ? raw.slice(0, span.start) + raw.slice(innerStart, innerEnd) + raw.slice(span.end)
        : raw.slice(0, innerEnd) + `]{color=${nextColor}}` + raw.slice(span.end);
  if (nextRaw === null) return { value: raw, selectionStart: caretOffset, selectionEnd: caretOffset };

  const newOpenLen =
    nextColor === null
      ? 0
      : cmd === 'highlight'
        ? 2 + getHighlightColorPrefix(nextColor).length
        : 1;
  let nextCaret = caretOffset;
  if (caretOffset <= span.start) {
    nextCaret = caretOffset;
  } else if (caretOffset < innerStart) {
    nextCaret = span.start + newOpenLen;
  } else if (caretOffset <= innerEnd) {
    nextCaret = span.start + newOpenLen + (caretOffset - innerStart);
  } else if (caretOffset < span.end) {
    nextCaret = span.start + newOpenLen + (innerEnd - innerStart);
  } else {
    nextCaret = caretOffset + (nextRaw.length - raw.length);
  }
  const clamped = Math.max(0, Math.min(nextRaw.length, nextCaret));
  return { value: nextRaw, selectionStart: clamped, selectionEnd: clamped };
}

/** Structural prefix length to keep outside inline wrapping (`## `, `> `, `- `, `- [ ] `, `1. `). */
export function getBlockContentStart(block: { kind: string; raw: string }): number {
  if (block.kind === 'heading') return /^ {0,3}#{1,6}[ \t]+/.exec(block.raw)?.[0].length ?? 0;
  if (block.kind === 'quote') return /^ {0,3}>[ \t]?/.exec(block.raw)?.[0].length ?? 0;
  if (block.kind === 'list') {
    return /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(block.raw)?.[0].length ?? 0;
  }
  return 0;
}

export function applyFormatCommandToState(
  state: MarkdownEditState,
  cmd: MarkdownFormatCommand,
  docMarkdown?: string,
): MarkdownEditState {
  switch (cmd) {
    case 'bold':
      return toggleBold(state);
    case 'italic':
      return toggleItalic(state);
    case 'underline':
      return toggleUnderline(state);
    case 'strike':
      return toggleStrikethrough(state);
    case 'highlight':
      return toggleHighlight(state);
    case 'textColor':
      return state;
    case 'code':
      return toggleInlineCode(state);
    case 'inlineMath':
      return toggleInlineMath(state);
    case 'mathBlock':
      return wrapMathBlock(state);
    case 'link':
      return applyLink(state);
    case 'h1':
      return toggleHeading(state, 1);
    case 'h2':
      return toggleHeading(state, 2);
    case 'h3':
      return toggleHeading(state, 3);
    case 'quote':
      return toggleQuote(state);
    case 'list':
      return toggleBulletList(state);
    case 'ol':
      return toggleOrderedList(state);
    case 'todo':
      return toggleTodoList(state);
    case 'codeBlock':
      return wrapCodeBlock(state);
    case 'hr':
      return insertHorizontalRule(state);
    case 'wikilink':
      return applyWikiLink(state);
    case 'footnote':
      return insertFootnote(state, nextFootnoteLabel(docMarkdown ?? state.value));
  }
}

export { setHeadingLevel };

/** Check whether `ev` uses the platform primary modifier (`Cmd` on macOS, `Ctrl` or `Meta` elsewhere). */
export function isPrimaryMod(ev: ShortcutKeyEvent): boolean {
  return hasPrimaryCommandModifier(ev);
}

export function resolveBlockFormatShortcut(ev: ShortcutKeyEvent): MarkdownFormatCommand | null {
  const k = ev.key.toLowerCase();
  const code = ev.code;
  const mac = isMacPlatform();
  const primary = mac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey || ev.metaKey;

  if (primary && !ev.altKey && !ev.shiftKey && (k === 't' || code === 'KeyT')) {
    return 'todo';
  }
  if (primary && !ev.altKey && !ev.shiftKey && (k === 'l' || code === 'KeyL')) {
    return 'list';
  }
  if (primary && !ev.altKey && ev.shiftKey && (k === 'l' || code === 'KeyL')) {
    return 'ol';
  }
  if (primary && ev.shiftKey && !ev.altKey && (k === 'e' || code === 'KeyE')) {
    return 'footnote';
  }
  if (mac && ev.metaKey && ev.altKey && !ev.ctrlKey && !ev.shiftKey && (k === 'c' || code === 'KeyC')) {
    return 'code';
  }
  // Code block shortcut: macOS `⌃⌘C`; Windows/Linux `Ctrl+Shift+C` or `Ctrl+Alt+C` (never collides with copy!).
  if (mac && ev.metaKey && ev.ctrlKey && !ev.altKey && !ev.shiftKey && (k === 'c' || code === 'KeyC')) {
    return 'codeBlock';
  }
  if (
    !mac &&
    ev.ctrlKey &&
    !ev.metaKey &&
    ((ev.shiftKey && !ev.altKey) || (!ev.shiftKey && ev.altKey)) &&
    (k === 'c' || code === 'KeyC')
  ) {
    return 'codeBlock';
  }
  if (primary && !ev.altKey && !ev.shiftKey && (k === 'd' || code === 'KeyD')) {
    return 'wikilink';
  }
  return null;
}

export function resolveInlineShortcut(ev: ShortcutKeyEvent): InlineFormatCommand | null {
  if (!isPrimaryMod(ev) || ev.altKey) return null;
  const k = ev.key.toLowerCase();
  const code = ev.code;
  if ((k === 'm' || code === 'KeyM') && ev.shiftKey) return 'highlight';
  if ((k === 'u' || code === 'KeyU') && ev.shiftKey) return 'strike';
  if ((k === 'u' || code === 'KeyU') && !ev.shiftKey) return 'underline';
  if ((k === 'b' || code === 'KeyB') && !ev.shiftKey) return 'bold';
  if ((k === 'i' || code === 'KeyI') && !ev.shiftKey) return 'italic';
  return null;
}
