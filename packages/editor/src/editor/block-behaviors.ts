/**
 * Per-block keyboard behavior strategies extracted from `ActiveLiveBlock.tsx`:
 * - Code/Math blocks: auto-indent, multi-line Tab/Shift+Tab, 2nd Enter preserves blank line,
 *   3rd consecutive empty Enter trims trailing 2 empty lines & exits, Cmd/Ctrl+Enter exits below,
 *   Shift+Cmd/Ctrl+Enter opens line above.
 * - Blockquotes: plain Enter continues `> ` carrying right half; empty quote line exits cleanly.
 * - Headings: empty heading Enter degrades in-place to empty paragraph.
 * - Lists/Todos: Shift+Enter aligns continuation indent; Enter on continuation spawns next item;
 *   middle empty list item splits with clean gap.
 * - Paragraphs: fence InputRule auto-close (` ``` `, ` ```ts `, `~~~`, `$$`) + in-place soft newline.
 */

import {
  activeBlockClass,
  computeListContinuationIndent,
  continueListOnEnter,
  getIndentedCodeLineIndent,
  getLineLeadingIndent,
  indentCodeLines,
  isEmptyHeadingLine,
  isEmptyQuoteLine,
  sealFenceBlockRaw,
  tryApplyFenceInputRule,
  type ActiveCodeFenceBounds,
  type ActiveMathFenceBounds,
  type FenceInputRuleResult,
} from '@qipao/markdown';
import { isMacPlatform } from './selection-controller.ts';

export interface BlockEnterContext {
  curRaw: string;
  start: number;
  end: number;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  fenceBounds: ActiveCodeFenceBounds | ActiveMathFenceBounds | null;
  headingPrefix: { level: number; prefixLen: number } | null;
  firstQuote: { prefixLen: number } | null;
  revealHighlightSyntax: boolean;
  isFenceDraft?: boolean;
  hasInsertLineBelow: boolean;
  hasInsertLineAbove: boolean;
  hasSplitBlock: boolean;
  hasSplitWithEmptyGap: boolean;
  hasFenceInputRule: boolean;
}

export type BlockEnterAction =
  | { type: 'none' }
  | { type: 'edit'; raw: string; selStart: number; selEnd: number }
  | { type: 'insertBelow'; trimmedRaw?: string }
  | { type: 'insertAbove' }
  | { type: 'splitBlock'; left: string; right: string; kind: 'paragraph' | 'block' }
  | { type: 'splitWithEmptyGap'; before: string; after: string }
  | { type: 'fenceInputRule'; rule: FenceInputRuleResult };

function hasTwoTrailingEmptyLines(body: string): boolean {
  return body.endsWith('\n\n');
}

function hasTwoTrailingEmptyIndentedLines(raw: string): RegExpExecArray | null {
  return /(?:^|\n)(?: {4}|\t)[ \t]*\n(?: {4}|\t)[ \t]*$/.exec(raw);
}

export function resolveBlockTabAction(
  curRaw: string,
  start: number,
  end: number,
  shiftKey: boolean,
  fenceBounds: ActiveCodeFenceBounds | ActiveMathFenceBounds | null,
): { raw: string; selStart: number; selEnd: number } | null {
  const cls = activeBlockClass(curRaw);
  if (cls !== 'code') return null;
  const bounds = fenceBounds
    ? { min: fenceBounds.bodyStart, max: fenceBounds.bodyEnd }
    : { min: 0, max: curRaw.length };
  const next = indentCodeLines(
    { value: curRaw, selectionStart: start, selectionEnd: end },
    shiftKey,
    '  ',
    bounds,
  );
  return { raw: next.value, selStart: next.selectionStart, selEnd: next.selectionEnd };
}

export function resolveBlockEnterAction(ctx: BlockEnterContext): BlockEnterAction {
  const { curRaw, start, end, shiftKey, metaKey, ctrlKey, altKey, fenceBounds, headingPrefix, firstQuote } = ctx;
  const cls = activeBlockClass(curRaw);
  const mac = isMacPlatform();
  const primaryMod = mac ? metaKey && !ctrlKey : ctrlKey || metaKey;

  // 0. Unclosed single-line fence opener draft (` ``` `, ` ```ts `, `~~~`, `$$`) -> auto-close on Enter!
  if (!shiftKey && start === end && ctx.hasFenceInputRule && (ctx.isFenceDraft || (cls !== 'code' && cls !== 'math'))) {
    const rule = tryApplyFenceInputRule(curRaw, start);
    if (rule) {
      return { type: 'fenceInputRule', rule };
    }
  }

  // 1. Code & Math blocks
  if (cls === 'code' || cls === 'math') {
    if (primaryMod && !altKey && shiftKey && ctx.hasInsertLineAbove) {
      return { type: 'insertAbove' };
    }
    if (primaryMod && !altKey && !shiftKey && ctx.hasInsertLineBelow) {
      return { type: 'insertBelow' };
    }
    if (fenceBounds) {
      const s = Math.max(fenceBounds.bodyStart, Math.min(start, fenceBounds.bodyEnd));
      const e = Math.max(s, Math.min(end, fenceBounds.bodyEnd));
      const isSingleMath = cls === 'math' && 'isSingleLine' in fenceBounds && fenceBounds.isSingleLine;
      // Only exit on the 3rd consecutive empty Enter (body already ends with `\n\n`, i.e. 2 blank lines).
      // Pressing Enter 1 or 2 times preserves blank lines inside the block!
      if (
        !shiftKey &&
        s === e &&
        s >= fenceBounds.bodyEnd &&
        ctx.hasInsertLineBelow &&
        !isSingleMath &&
        fenceBounds.hasClosingFence
      ) {
        const bodySlice = curRaw.slice(fenceBounds.bodyStart, fenceBounds.bodyEnd);
        if (hasTwoTrailingEmptyLines(bodySlice)) {
          const trimmedEnd = fenceBounds.bodyEnd - 2;
          const trimmedRaw = curRaw.slice(0, trimmedEnd) + curRaw.slice(fenceBounds.bodyEnd);
          return { type: 'insertBelow', trimmedRaw };
        }
      }
      if (isSingleMath) {
        const inner =
          curRaw.slice(fenceBounds.bodyStart, s) + '\n' + curRaw.slice(e, fenceBounds.bodyEnd);
        const nextRaw = `$$\n${inner}\n$$`;
        const caret = 3 + (s - fenceBounds.bodyStart) + 1;
        return { type: 'edit', raw: nextRaw, selStart: caret, selEnd: caret };
      }
      const lineIndent =
        cls === 'code' ? getLineLeadingIndent(curRaw.slice(fenceBounds.bodyStart, fenceBounds.bodyEnd), s - fenceBounds.bodyStart) : '';
      const inserted = `\n${lineIndent}`;
      if (!fenceBounds.hasClosingFence) {
        const sealed = sealFenceBlockRaw(curRaw);
        const closeMarker = 'marker' in fenceBounds ? fenceBounds.marker : '$$';
        const needsFirstNl = s === curRaw.length && !curRaw.includes('\n');
        const nextRaw = needsFirstNl
          ? sealed
          : `${curRaw.slice(0, s)}${inserted}${curRaw.slice(e)}\n${closeMarker}`;
        const caret = s + (needsFirstNl ? 1 : inserted.length);
        return { type: 'edit', raw: nextRaw, selStart: caret, selEnd: caret };
      }
      const extra = fenceBounds.closeNeedsLeadingNewline ? `${inserted}\n` : inserted;
      const nextRaw = curRaw.slice(0, s) + extra + curRaw.slice(e);
      const caret = s + inserted.length;
      return { type: 'edit', raw: nextRaw, selStart: caret, selEnd: caret };
    }

    if (cls === 'math') {
      const nextRaw = curRaw.slice(0, start) + '\n' + curRaw.slice(end);
      return { type: 'edit', raw: nextRaw, selStart: start + 1, selEnd: start + 1 };
    }

    // Indented 4-space / tab code block: only exit on 3rd consecutive empty Enter (2 blank lines already).
    if (!shiftKey && start === end && end === curRaw.length) {
      const matchTwoEmpty = hasTwoTrailingEmptyIndentedLines(curRaw);
      if (matchTwoEmpty) {
        const trimmedRaw = curRaw.slice(0, matchTwoEmpty.index);
        if (trimmedRaw.length === 0) {
          return { type: 'edit', raw: '', selStart: 0, selEnd: 0 };
        }
        if (ctx.hasInsertLineBelow) {
          return { type: 'insertBelow', trimmedRaw };
        }
      }
    }
    const nextIndent = getIndentedCodeLineIndent(curRaw, start);
    const insertion = `\n${nextIndent}`;
    const nextRaw = curRaw.slice(0, start) + insertion + curRaw.slice(end);
    const caret = start + insertion.length;
    return { type: 'edit', raw: nextRaw, selStart: caret, selEnd: caret };
  }

  // 2. Empty heading (`# ` with no body text) degrades in-place to empty paragraph.
  if (cls && /^h[1-6]$/.test(cls)) {
    const firstNl = curRaw.indexOf('\n');
    if (firstNl < 0 && isEmptyHeadingLine(curRaw)) {
      return { type: 'edit', raw: '', selStart: 0, selEnd: 0 };
    }
    if (ctx.hasSplitBlock) {
      if (headingPrefix && start === end && start <= headingPrefix.prefixLen) {
        return { type: 'splitBlock', left: '', right: curRaw, kind: 'block' };
      }
      return { type: 'splitBlock', left: curRaw.slice(0, start), right: curRaw.slice(end), kind: 'block' };
    }
    return { type: 'none' };
  }

  // 3. Blockquotes: Enter continues `> ` carrying right half; empty `> ` line exits cleanly!
  if (cls === 'quote') {
    if (primaryMod && !altKey && shiftKey && ctx.hasInsertLineAbove) {
      return { type: 'insertAbove' };
    }
    if (!shiftKey && start === end) {
      const lineStart = curRaw.lastIndexOf('\n', start - 1) + 1;
      let lineEnd = curRaw.indexOf('\n', start);
      if (lineEnd < 0) lineEnd = curRaw.length;
      const curLine = curRaw.slice(lineStart, lineEnd);
      if (isEmptyQuoteLine(curLine)) {
        const before = curRaw.slice(0, lineStart).replace(/\n$/, '');
        const after = curRaw.slice(lineEnd).replace(/^\n/, '');
        if (before.length === 0 && after.length === 0) {
          return { type: 'edit', raw: '', selStart: 0, selEnd: 0 };
        }
        if (before.length === 0) {
          return { type: 'edit', raw: after, selStart: 0, selEnd: 0 };
        }
        if (after.length > 0 && ctx.hasSplitWithEmptyGap) {
          return { type: 'splitWithEmptyGap', before, after };
        }
        if (ctx.hasSplitBlock) {
          return { type: 'splitBlock', left: before, right: after, kind: 'block' };
        }
        return { type: 'edit', raw: `${before}\n${after}`, selStart: before.length, selEnd: before.length };
      }
      // Enter at visual start of first quote line creates a blank line above (matching existing contract).
      if (firstQuote && !ctx.revealHighlightSyntax && lineStart === 0 && start <= firstQuote.prefixLen && ctx.hasSplitBlock) {
        return { type: 'splitBlock', left: '', right: curRaw, kind: 'block' };
      }
    }
    const insertion = '\n> ';
    const nextRaw = curRaw.slice(0, start) + insertion + curRaw.slice(end);
    const caret = start + insertion.length;
    return { type: 'edit', raw: nextRaw, selStart: caret, selEnd: caret };
  }

  // 4. Lists (bullet / ordered / todo)
  const isListCls = cls === 'list' || cls === 'ol' || cls === 'todo';
  if (isListCls) {
    if (shiftKey) {
      // Find owning item header line so soft breaks align under its actual indent depth.
      const lineStart = curRaw.lastIndexOf('\n', start - 1) + 1;
      let headerLine = curRaw.slice(lineStart, curRaw.indexOf('\n', lineStart) < 0 ? curRaw.length : curRaw.indexOf('\n', lineStart));
      if (/^[ \t]+/.test(headerLine) && !/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/.test(headerLine)) {
        let probe = lineStart;
        while (probe > 0) {
          const pe = probe - 1;
          const ps = curRaw.lastIndexOf('\n', pe - 1) + 1;
          const pl = curRaw.slice(ps, pe);
          if (/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/.test(pl)) {
            headerLine = pl;
            break;
          }
          if (!/^[ \t]+/.test(pl)) break;
          probe = ps;
        }
      }
      const contIndent = computeListContinuationIndent(headerLine);
      const insertion = `\n${contIndent}`;
      const nextRaw = curRaw.slice(0, start) + insertion + curRaw.slice(end);
      const caret = start + insertion.length;
      return { type: 'edit', raw: nextRaw, selStart: caret, selEnd: caret };
    }

    if (start === end) {
      const cont = continueListOnEnter({ value: curRaw, selectionStart: start, selectionEnd: end });
      if (cont.handled) {
        if (cont.state.value.length < curRaw.length) {
          const lineStart = curRaw.lastIndexOf('\n', start - 1) + 1;
          let lineEnd = curRaw.indexOf('\n', start);
          if (lineEnd < 0) lineEnd = curRaw.length;
          const before = curRaw.slice(0, lineStart).replace(/\n$/, '');
          const after = curRaw.slice(lineEnd).replace(/^\n/, '');
          if (before.length === 0 && after.length === 0) {
            return { type: 'edit', raw: '', selStart: 0, selEnd: 0 };
          }
          if (before.length === 0) {
            return { type: 'edit', raw: after, selStart: 0, selEnd: 0 };
          }
          if (after.length > 0 && ctx.hasSplitWithEmptyGap) {
            return { type: 'splitWithEmptyGap', before, after };
          }
          if (ctx.hasSplitBlock) {
            return { type: 'splitBlock', left: before, right: after, kind: 'block' };
          }
        }
        return {
          type: 'edit',
          raw: cont.state.value,
          selStart: cont.state.selectionStart,
          selEnd: cont.state.selectionEnd,
        };
      }
    }
  }

  // 5. Plain paragraphs & fallback blocks
  if (primaryMod && !altKey && shiftKey && ctx.hasInsertLineAbove) {
    return { type: 'insertAbove' };
  }

  if (shiftKey) {
    const nextRaw = curRaw.slice(0, start) + '\n' + curRaw.slice(end);
    return { type: 'edit', raw: nextRaw, selStart: start + 1, selEnd: start + 1 };
  }

  // Check Fence InputRule (` ``` `, ` ```ts `, `~~~`, `$$`) on Enter!
  if (cls === null && start === end && ctx.hasFenceInputRule) {
    const rule = tryApplyFenceInputRule(curRaw, start);
    if (rule) {
      return { type: 'fenceInputRule', rule };
    }
  }

  if (ctx.hasSplitBlock) {
    const left = curRaw.slice(0, start);
    const right = curRaw.slice(end);
    return { type: 'splitBlock', left, right, kind: cls === null ? 'paragraph' : 'block' };
  }
  return { type: 'none' };
}
