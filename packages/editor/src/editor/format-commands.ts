/**
 * Markdown formatting command definitions, highlight swatches, and platform-aware
 * keyboard shortcut resolvers (respecting macOS Cocoa Ctrl+ cursor movement keys).
 */

import {
  applyLink,
  applyWikiLink,
  insertFootnote,
  insertHorizontalRule,
  nextFootnoteLabel,
  setHeadingLevel,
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
  type LiveInlineNode,
  type MarkdownEditState,
} from '@qipao/markdown';
import { isMacPlatform } from './selection-controller.ts';

export type MarkdownFormatCommand =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'highlight'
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

export type InlineFormatCommand = 'bold' | 'italic' | 'underline' | 'strike' | 'highlight';
export type BearHighlightColor = 'yellow' | 'green' | 'blue' | 'purple' | 'red';

export const BEAR_HIGHLIGHT_SWATCHES: ReadonlyArray<{
  color: BearHighlightColor;
  emoji: string;
  label: string;
  dot: string;
}> = [
  { color: 'yellow', emoji: '', label: '黄色高亮', dot: '#facc15' },
  { color: 'green', emoji: '🟢', label: '绿色高亮', dot: '#4ade80' },
  { color: 'blue', emoji: '🔵', label: '蓝色高亮', dot: '#60a5fa' },
  { color: 'purple', emoji: '🟣', label: '紫色高亮', dot: '#c084fc' },
  { color: 'red', emoji: '🔴', label: '红色高亮', dot: '#f87171' },
];

export const INLINE_NODE_TO_CMD: Partial<Record<LiveInlineNode['type'], InlineFormatCommand>> = {
  strong: 'bold',
  em: 'italic',
  u: 'underline',
  del: 'strike',
  mark: 'highlight',
};

export const INLINE_CMD_MARKER: Record<InlineFormatCommand, string> = {
  bold: '**',
  italic: '*',
  underline: '~',
  strike: '~~',
  highlight: '==',
};

export function rewriteMarkSpanColor(
  blockRaw: string,
  start: number,
  end: number,
  nextColor: BearHighlightColor | null,
): string | null {
  const slice = blockRaw.slice(start, end);
  if (!slice.startsWith('==') || !slice.endsWith('==') || slice.length < 4) return null;
  let inner = slice.slice(2, -2);
  for (const sw of BEAR_HIGHLIGHT_SWATCHES) {
    if (sw.emoji && inner.startsWith(sw.emoji)) {
      inner = inner.slice(sw.emoji.length);
      break;
    }
  }
  const replacement =
    nextColor === null
      ? inner
      : `==${BEAR_HIGHLIGHT_SWATCHES.find((s) => s.color === nextColor)?.emoji ?? ''}${inner}==`;
  return blockRaw.slice(0, start) + replacement + blockRaw.slice(end);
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
export function isPrimaryMod(ev: KeyboardEvent | React.KeyboardEvent): boolean {
  return isMacPlatform() ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey || ev.metaKey;
}

export function resolveBlockFormatShortcut(
  ev: KeyboardEvent | React.KeyboardEvent,
): MarkdownFormatCommand | null {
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

export function resolveInlineShortcut(
  ev: KeyboardEvent | React.KeyboardEvent,
): InlineFormatCommand | null {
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
