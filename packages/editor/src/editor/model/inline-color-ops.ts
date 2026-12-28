/**
 * Pure sub-slice splitting, soft-break line wrapping, and bracket-escaping helpers
 * for `textColor` (`[text]{color=<name>}`) and `highlight` (`==<prefix>text==`) edits.
 */

import {
  getHighlightColorPrefix,
  parseInlineLiveTokens,
  type LiveInlineNode,
} from '@qipao/markdown';
import {
  escapeUnbalancedCloseBrackets,
  type BearHighlightColor,
} from './format-commands.ts';

type ColorCmd = 'highlight' | 'textColor';
type ColorSpanNode = Extract<LiveInlineNode, { type: 'mark' | 'color' }>;

function isColorSpanNode(node: LiveInlineNode): node is ColorSpanNode {
  return node.type === 'mark' || node.type === 'color';
}

function wrapSegment(
  segment: string,
  cmd: ColorCmd,
  color: BearHighlightColor,
): { text: string; openLen: number; closeLen: number } {
  if (!segment) return { text: '', openLen: 0, closeLen: 0 };
  if (cmd === 'highlight') {
    const open = `==${getHighlightColorPrefix(color)}`;
    return { text: `${open}${segment}==`, openLen: open.length, closeLen: 2 };
  }
  const safe = escapeUnbalancedCloseBrackets(segment);
  const close = `]{color=${color}}`;
  return { text: `[${safe}${close}`, openLen: 1, closeLen: close.length };
}

/** Wrap each non-empty line independently so soft-breaks stay valid in both rendered and active live views. */
export function wrapColorTextPreservingLines(
  text: string,
  cmd: ColorCmd,
  color: BearHighlightColor,
): { text: string; innerStartRel: number; innerEndRel: number } {
  if (!text) return { text: '', innerStartRel: 0, innerEndRel: 0 };
  if (!text.includes('\n')) {
    const w = wrapSegment(text, cmd, color);
    return { text: w.text, innerStartRel: w.openLen, innerEndRel: w.text.length - w.closeLen };
  }
  const parts = text.split('\n');
  let out = '';
  let firstInnerStart = -1;
  let lastInnerEnd = 0;
  for (let i = 0; i < parts.length; i += 1) {
    if (i > 0) out += '\n';
    const part = parts[i]!;
    if (!part) continue;
    const w = wrapSegment(part, cmd, color);
    if (firstInnerStart < 0) firstInnerStart = out.length + w.openLen;
    out += w.text;
    lastInnerEnd = out.length - w.closeLen;
  }
  return {
    text: out,
    innerStartRel: firstInnerStart < 0 ? 0 : firstInnerStart,
    innerEndRel: firstInnerStart < 0 ? out.length : lastInnerEnd,
  };
}

/** Return true if `pos` falls strictly inside a non-target wrapper node's inner text or delimiter. */
function isStrictlyInsideOtherNode(
  nodes: ReadonlyArray<LiveInlineNode>,
  targetType: 'mark' | 'color',
  pos: number,
): boolean {
  for (const node of nodes) {
    if (pos <= node.start || pos >= node.end) continue;
    if (node.type === targetType && 'children' in node) {
      return isStrictlyInsideOtherNode(node.children, targetType, pos);
    }
    if (node.type === 'text' || node.type === 'unclosed') continue;
    return true;
  }
  return false;
}

/** Find a single enclosing same-cmd color/mark node whose content strictly spans beyond `[localS, localE]`. */
function findEnclosingSplitTarget(
  nodes: ReadonlyArray<LiveInlineNode>,
  targetType: 'mark' | 'color',
  localS: number,
  localE: number,
): {
  node: ColorSpanNode;
  splitS: number;
  splitE: number;
  nestedWrap: ColorSpanNode | null;
  nestedSame: ColorSpanNode | null;
} | null {
  for (const node of nodes) {
    if (isColorSpanNode(node) && node.type === targetType) {
      const contentStart = node.start + node.openLen;
      const contentEnd = node.end - node.closeLen;
      if (node.start <= localS && localE <= node.end) {
        // Check if another same-cmd node inside encloses the selection even more tightly.
        const deeper = findEnclosingSplitTarget(node.children, targetType, localS, localE);
        if (deeper) return deeper;
        // Only split when the selection is strictly inside the content bounds.
        if (localS > contentStart || localE < contentEnd) {
          // If the selection equals the full visible content of a direct child wrapper
          // (opposite color OR nested same color), snap the split outside that child cleanly.
          let nestedWrap: ColorSpanNode | null = null;
          let nestedSame: ColorSpanNode | null = null;
          let splitS = localS;
          let splitE = localE;
          for (const ch of node.children) {
            if (
              isColorSpanNode(ch) &&
              localS === ch.start + ch.openLen &&
              localE === ch.end - ch.closeLen
            ) {
              if (ch.type !== targetType) nestedWrap = ch;
              else nestedSame = ch;
              splitS = ch.start;
              splitE = ch.end;
              break;
            }
          }
          const crossesSameChild = node.children.some(
            (ch) =>
              ch.type === targetType &&
              ((splitS > ch.start && splitS < ch.end) || (splitE > ch.start && splitE < ch.end)),
          );
          if (
            crossesSameChild ||
            (!nestedWrap &&
              !nestedSame &&
              (isStrictlyInsideOtherNode(node.children, targetType, localS) ||
                isStrictlyInsideOtherNode(node.children, targetType, localE)))
          ) {
            return null;
          }
          return { node, splitS, splitE, nestedWrap, nestedSame };
        }
      }
    } else if ('children' in node && node.start <= localS && localE <= node.end) {
      const deeper = findEnclosingSplitTarget(node.children, targetType, localS, localE);
      if (deeper) return deeper;
    }
  }
  return null;
}

/**
 * Split a single enclosing `color` or `mark` span around `[localS, localE]` so unselected
 * prefix/suffix characters retain their original color cleanly without producing `====`
 * or broken delimiters. Returns `null` when standard full-span rewrite should be used.
 */
export function trySplitEnclosingColorSpan(
  body: string,
  localS: number,
  localE: number,
  cmd: ColorCmd,
  intent: 'wrap' | 'unwrap',
  color?: BearHighlightColor,
): { body: string; selStart: number; selEnd: number } | null {
  const targetType = cmd === 'highlight' ? 'mark' : 'color';
  const nodes = parseInlineLiveTokens(body);
  const hit = findEnclosingSplitTarget(nodes, targetType, localS, localE);
  if (!hit) return null;

  const { node, splitS, splitE, nestedWrap, nestedSame } = hit;
  const origColor: BearHighlightColor = node.color ?? 'yellow';
  const contentStart = node.start + node.openLen;
  const contentEnd = node.end - node.closeLen;

  let leftRaw = body.slice(contentStart, Math.max(contentStart, splitS));
  let midRaw = nestedSame
    ? body.slice(splitS + nestedSame.openLen, splitE - nestedSame.closeLen)
    : body.slice(splitS, splitE);
  let rightRaw = body.slice(Math.min(contentEnd, splitE), contentEnd);
  let gapLeft = '';
  let gapRight = '';

  if (cmd === 'highlight') {
    if (leftRaw) {
      const trimmed = leftRaw.replace(/[ \t]+$/, '');
      gapLeft = leftRaw.slice(trimmed.length);
      leftRaw = trimmed;
    }
    if (rightRaw) {
      const trimmed = rightRaw.replace(/^[ \t]+/, '');
      gapRight = rightRaw.slice(0, rightRaw.length - trimmed.length);
      rightRaw = trimmed;
    }
    // Avoid generating unparseable adjacent `====` when recoloring zero-gap text inside a highlight.
    if (intent === 'wrap' && !nestedWrap) {
      if ((leftRaw && !gapLeft) || (rightRaw && !gapRight)) {
        return null;
      }
    }
  }

  const leftOut = leftRaw ? wrapColorTextPreservingLines(leftRaw, cmd, origColor).text : '';
  const rightOut = rightRaw ? wrapColorTextPreservingLines(rightRaw, cmd, origColor).text : '';

  let midOut: string;
  let midSelStart: number;
  let midSelEnd: number;
  if (intent === 'unwrap' || !color) {
    midOut = midRaw;
    midSelStart = nestedWrap ? nestedWrap.openLen : 0;
    midSelEnd = nestedWrap ? midRaw.length - nestedWrap.closeLen : midRaw.length;
  } else if (nestedWrap && cmd === 'highlight') {
    // Keep opposite wrapper outside `==...==` so `=={orange}前==[=={pink}重点==]{color=blue}=={orange}后==` parses cleanly.
    const inner = midRaw.slice(nestedWrap.openLen, midRaw.length - nestedWrap.closeLen);
    const wrapped = wrapColorTextPreservingLines(inner, cmd, color);
    const open = midRaw.slice(0, nestedWrap.openLen);
    const close = midRaw.slice(midRaw.length - nestedWrap.closeLen);
    midOut = open + wrapped.text + close;
    midSelStart = open.length + wrapped.innerStartRel;
    midSelEnd = open.length + wrapped.innerEndRel;
  } else {
    const wrapped = wrapColorTextPreservingLines(midRaw, cmd, color);
    midOut = wrapped.text;
    midSelStart = wrapped.innerStartRel;
    midSelEnd = wrapped.innerEndRel;
  }

  const prefixOut = body.slice(0, node.start) + leftOut + gapLeft;
  const suffixOut = gapRight + rightOut + body.slice(node.end);
  return {
    body: prefixOut + midOut + suffixOut,
    selStart: prefixOut.length + midSelStart,
    selEnd: prefixOut.length + midSelEnd,
  };
}
