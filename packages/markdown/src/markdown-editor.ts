/**
 * Pure, dependency-free Bear 2 Markdown editing command helpers.
 * Supports bold (`**`), italic (`*`), underline (`~`), strikethrough (`~~`),
 * highlight (`==`), inline code (`` ` ``), links, wiki links (`[[...]]`),
 * todo checklists (`- [ ]`), footnotes (`[^1]`), headings, quotes, lists, and uploads.
 */

import {
  HEADING_PREFIX_RE,
  LIST_ANY_PREFIX_RE,
  MATH_FENCE_RE,
  OL_ANY_RE,
  QUOTE_ANY_PREFIX_RE,
  TODO_ANY_RE,
  UL_ANY_RE,
  buildSafeFenceMarker,
  isFenceCloseLine,
  parseFenceOpenLine,
} from './grammar.ts';

export interface MarkdownEditState {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface MarkdownKeyResult {
  handled: boolean;
  state: MarkdownEditState;
}

function clampSelection(
  value: string,
  start: number,
  end: number,
): [number, number] {
  const len = value.length;
  const s = Math.max(0, Math.min(Math.min(start, end), len));
  const e = Math.max(0, Math.min(Math.max(start, end), len));
  return [s, e];
}

export function replaceSelection(
  state: MarkdownEditState,
  replacement: string,
  selectStart: number,
  selectEnd: number,
): MarkdownEditState {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  return {
    value: state.value.slice(0, s) + replacement + state.value.slice(e),
    selectionStart: s + selectStart,
    selectionEnd: s + selectEnd,
  };
}

export function toggleInlineWrap(
  state: MarkdownEditState,
  marker: string,
  placeholder = '',
): MarkdownEditState {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  const { value } = state;
  const ml = marker.length;
  const selected = value.slice(s, e);
  if (
    s >= ml &&
    value.slice(s - ml, s) === marker &&
    value.slice(e, e + ml) === marker
  ) {
    // Guard against mis-toggling `~~strike~~` when toggling single `~` underline.
    const isSingleTilde =
      marker === '~' && (value[s - 2] === '~' || value[e + 1] === '~');
    if (!isSingleTilde) {
      return {
        value: value.slice(0, s - ml) + selected + value.slice(e + ml),
        selectionStart: s - ml,
        selectionEnd: e - ml,
      };
    }
  }
  if (
    selected.length >= ml * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker) &&
    !(marker === '~' && selected.startsWith('~~') && selected.endsWith('~~'))
  ) {
    const inner = selected.slice(ml, selected.length - ml);
    return replaceSelection(state, inner, 0, inner.length);
  }
  const inner = selected || placeholder;
  const next = `${marker}${inner}${marker}`;
  return replaceSelection(state, next, ml, ml + inner.length);
}

export function toggleBold(
  state: MarkdownEditState,
  placeholder = '粗体',
): MarkdownEditState {
  return toggleInlineWrap(state, '**', placeholder);
}

export function toggleItalic(
  state: MarkdownEditState,
  placeholder = '斜体',
): MarkdownEditState {
  return toggleInlineWrap(state, '*', placeholder);
}

/** Bear 2 single-tilde underline (`~text~`, ⌘U). */
export function toggleUnderline(
  state: MarkdownEditState,
  placeholder = '下划线',
): MarkdownEditState {
  return toggleInlineWrap(state, '~', placeholder);
}

/** Bear 2 double-tilde strikethrough (`~~text~~`, ⇧⌘U). */
export function toggleStrikethrough(
  state: MarkdownEditState,
  placeholder = '删除线',
): MarkdownEditState {
  return toggleInlineWrap(state, '~~', placeholder);
}

/** Bear 2 highlight (`==text==`, ⇧⌘M). */
export function toggleHighlight(
  state: MarkdownEditState,
  placeholder = '高亮',
): MarkdownEditState {
  return toggleInlineWrap(state, '==', placeholder);
}

export function toggleInlineCode(
  state: MarkdownEditState,
  placeholder = '代码',
): MarkdownEditState {
  return toggleInlineWrap(state, '`', placeholder);
}

/** Toggle inline LaTeX math (`$...$`), ignoring double-dollar display fences. */
export function toggleInlineMath(
  state: MarkdownEditState,
  placeholder = 'x^2',
): MarkdownEditState {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  const { value } = state;
  const selected = value.slice(s, e);
  if (
    s >= 1 &&
    value[s - 1] === '$' &&
    value[e] === '$' &&
    value[s - 2] !== '$' &&
    value[e + 1] !== '$'
  ) {
    return {
      value: value.slice(0, s - 1) + selected + value.slice(e + 1),
      selectionStart: s - 1,
      selectionEnd: e - 1,
    };
  }
  if (
    selected.length >= 2 &&
    selected.startsWith('$') &&
    selected.endsWith('$') &&
    !selected.startsWith('$$')
  ) {
    const inner = selected.slice(1, -1);
    return replaceSelection(state, inner, 0, inner.length);
  }
  const inner = selected || placeholder;
  return replaceSelection(state, `$${inner}$`, 1, 1 + inner.length);
}

/** Wrap selection or insert a fenced LaTeX display math block (`$$\n...\n$$`). */
export function wrapMathBlock(
  state: MarkdownEditState,
  placeholder = '',
): MarkdownEditState {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  const selected = state.value.slice(s, e);
  const trimmed = selected.trim();
  const mathLines = trimmed.split('\n');
  const canUnwrapMath =
    mathLines.length >= 2 &&
    MATH_FENCE_RE.test(mathLines[0]!) &&
    MATH_FENCE_RE.test(mathLines[mathLines.length - 1]!) &&
    mathLines.slice(1, -1).every((l) => !MATH_FENCE_RE.test(l));
  if (canUnwrapMath) {
    const inner = mathLines.slice(1, -1).join('\n');
    return replaceSelection(state, inner, 0, inner.length);
  }
  const inner = selected || placeholder;
  const lead =
    s > 0 && state.value[s - 1] !== '\n'
      ? '\n\n'
      : s >= 2 && state.value[s - 1] === '\n' && state.value[s - 2] !== '\n'
        ? '\n'
        : '';
  const trail =
    e < state.value.length && state.value[e] !== '\n'
      ? '\n\n'
      : e + 1 < state.value.length && state.value[e] === '\n' && state.value[e + 1] !== '\n'
        ? '\n'
        : '';
  const block = `${lead}$$\n${inner}\n$$${trail}`;
  const innerOffset = lead.length + 3;
  return replaceSelection(state, block, innerOffset, innerOffset + inner.length);
}

export function applyLink(
  state: MarkdownEditState,
  placeholders: { text?: string; url?: string } = {},
): MarkdownEditState {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  const text = state.value.slice(s, e) || placeholders.text || 'text';
  const url = placeholders.url || 'https://';
  const inserted = `[${text}](${url})`;
  if (!state.value.slice(s, e)) {
    const start = 1 + text.length + 2;
    return replaceSelection(state, inserted, start, start + url.length);
  }
  return replaceSelection(state, inserted, 0, text.length);
}

/** Bear 2 wiki link (`[[Note Title]]`, ⌘D). */
export function applyWikiLink(
  state: MarkdownEditState,
  placeholder = '笔记标题',
): MarkdownEditState {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  const target = state.value.slice(s, e) || placeholder;
  return replaceSelection(state, `[[${target}]]`, 2, 2 + target.length);
}

/** Return the next unused numeric footnote label in `markdown` (starting at `'1'`). */
export function nextFootnoteLabel(markdown: string): string {
  let maxNum = 0;
  for (const m of (markdown ?? '').matchAll(/\[\^(\d+)\]/g)) {
    const n = Number.parseInt(m[1]!, 10);
    if (Number.isFinite(n) && n > maxNum) maxNum = n;
  }
  return String(maxNum + 1);
}

/** Bear 2 footnote ref (`[^1]`, auto-numbered when `label` omitted, ⇧⌘E). */
export function insertFootnote(
  state: MarkdownEditState,
  label?: string,
): MarkdownEditState {
  const resolvedLabel = label || nextFootnoteLabel(state.value);
  const ref = `[^${resolvedLabel}]`;
  const next = replaceSelection(state, ref, ref.length, ref.length);
  const defNeedle = `[^${resolvedLabel}]:`;
  if (!next.value.includes(defNeedle)) {
    const sep = next.value.endsWith('\n\n')
      ? ''
      : next.value.endsWith('\n')
        ? '\n'
        : '\n\n';
    next.value = `${next.value}${sep}${defNeedle} `;
  }
  return next;
}

function getLineRange(
  value: string,
  pos: number,
): { lineStart: number; lineEnd: number; nextLineStart: number } {
  const p = Math.max(0, Math.min(pos, value.length));
  const lineStart = value.lastIndexOf('\n', p - 1) + 1;
  let lineEnd = value.indexOf('\n', p);
  if (lineEnd < 0) lineEnd = value.length;
  return {
    lineStart,
    lineEnd,
    nextLineStart: Math.min(lineEnd + 1, value.length),
  };
}

function selectedLineRange(state: MarkdownEditState): {
  start: number;
  end: number;
  lines: string[];
} {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  const start = state.value.lastIndexOf('\n', s - 1) + 1;
  let end = state.value.indexOf('\n', e);
  if (end < 0) end = state.value.length;
  if (e > s && e === end + 1) {
    end = state.value.lastIndexOf('\n', e - 2) + 1;
    if (end < start) end = start;
  }
  if (e === s && s === state.value.length) end = state.value.length;
  return { start, end, lines: state.value.slice(start, end).split('\n') };
}

function applyLineTransform(
  state: MarkdownEditState,
  transform: (lines: string[]) => string[],
): MarkdownEditState {
  const { start, end, lines } = selectedLineRange(state);
  const nextLines = transform(lines);
  const nextBlock = nextLines.join('\n');
  const before = state.value.slice(0, start);
  const after = state.value.slice(end);
  const nextValue = before + nextBlock + after;
  const delta = nextBlock.length - (end - start);
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  // Inserting a block/line prefix onto an empty single line should place the caret right after the prefix.
  if (
    lines.length === 1 &&
    lines[0]!.trim().length === 0 &&
    nextLines.length === 1 &&
    nextLines[0]!.length > lines[0]!.length &&
    s === e
  ) {
    const caret = start + nextLines[0]!.length;
    return { value: nextValue, selectionStart: caret, selectionEnd: caret };
  }
  const nextStart = Math.max(
    start,
    Math.min(nextValue.length, delta < 0 ? s + delta : s),
  );
  const nextEnd = Math.max(
    nextStart,
    Math.min(nextValue.length, (e === s ? s : e) + delta),
  );
  const adjustedStart =
    s <= start ? s : s >= end ? Math.max(start, s + delta) : nextStart;
  const adjustedEnd =
    e <= start ? e : e >= end ? Math.max(adjustedStart, e + delta) : nextEnd;
  return {
    value: nextValue,
    selectionStart: adjustedStart,
    selectionEnd: adjustedEnd,
  };
}

export function toggleHeading(
  state: MarkdownEditState,
  level: 1 | 2 | 3 | 4 | 5 | 6,
): MarkdownEditState {
  const prefix = `${'#'.repeat(level)} `;
  return applyLineTransform(state, (lines) => {
    const isSingleEmpty = lines.length === 1 && lines[0]!.trim().length === 0;
    if (isSingleEmpty) return [`${lines[0]!}${prefix}`];
    const allHave = lines.every((line) => {
      const m = HEADING_PREFIX_RE.exec(line);
      return line.trim().length === 0 || (m && m[2]!.length === level);
    });
    return lines.map((line) => {
      if (line.trim().length === 0) return line;
      const stripped = line.replace(HEADING_PREFIX_RE, '');
      return allHave ? stripped : prefix + stripped;
    });
  });
}

export function setHeadingLevel(
  state: MarkdownEditState,
  level: 1 | 2 | 3 | 4 | 5 | 6 | null,
): MarkdownEditState {
  const value = state.value ?? '';
  const firstNl = value.indexOf('\n');
  const firstLine = firstNl < 0 ? value : value.slice(0, firstNl);
  const rest = firstNl < 0 ? '' : value.slice(firstNl);
  const m = HEADING_PREFIX_RE.exec(firstLine);
  const oldPrefixLen = m ? m[1]!.length : 0;
  const newPrefix = level ? `${'#'.repeat(level)} ` : '';
  const nextFirstLine = newPrefix + firstLine.slice(oldPrefixLen);
  const nextValue = nextFirstLine + rest;
  const delta = newPrefix.length - oldPrefixLen;
  const [s, e] = clampSelection(
    value,
    state.selectionStart,
    state.selectionEnd,
  );
  const minPos = newPrefix.length;
  return {
    value: nextValue,
    selectionStart: Math.max(minPos, Math.min(nextValue.length, s + delta)),
    selectionEnd: Math.max(
      Math.max(minPos, Math.min(nextValue.length, s + delta)),
      Math.min(nextValue.length, e + delta),
    ),
  };
}

export function toggleQuote(state: MarkdownEditState): MarkdownEditState {
  return applyLineTransform(state, (lines) => {
    const isSingleEmpty = lines.length === 1 && lines[0]!.trim().length === 0;
    if (isSingleEmpty) return [`${lines[0]!}> `];
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    const allQuoted =
      nonEmpty.length > 0 && nonEmpty.every((l) => QUOTE_ANY_PREFIX_RE.test(l));
    return lines.map((line) => {
      if (line.trim().length === 0) return line;
      return allQuoted
        ? line.replace(QUOTE_ANY_PREFIX_RE, '$1')
        : line.replace(QUOTE_ANY_PREFIX_RE, '$1').replace(/^([ \t]*)/, '$1> ');
    });
  });
}

function toggleUnorderedListKind(
  state: MarkdownEditState,
  marker: string,
  matchesLine: (line: string) => boolean,
): MarkdownEditState {
  return applyLineTransform(state, (lines) => {
    if (lines.length === 1 && lines[0]!.trim().length === 0) {
      return [`${lines[0]!}${marker}`];
    }
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    const allMatched = nonEmpty.length > 0 && nonEmpty.every(matchesLine);
    return lines.map((line) => {
      if (line.trim().length === 0) return line;
      const stripped = line.replace(LIST_ANY_PREFIX_RE, '$1');
      return allMatched
        ? stripped
        : `${stripped.match(/^\s*/)?.[0] ?? ''}${marker}${stripped.trimStart()}`;
    });
  });
}

export function toggleBulletList(state: MarkdownEditState): MarkdownEditState {
  return toggleUnorderedListKind(
    state,
    '- ',
    (l) => UL_ANY_RE.test(l) && !TODO_ANY_RE.test(l),
  );
}

/** Bear 2 Todo checklist toggle (`- [ ] `, ⌘T). */
export function toggleTodoList(state: MarkdownEditState): MarkdownEditState {
  return toggleUnorderedListKind(state, '- [ ] ', (l) => TODO_ANY_RE.test(l));
}

export function toggleOrderedList(state: MarkdownEditState): MarkdownEditState {
  return applyLineTransform(state, (lines) => {
    const isSingleEmpty = lines.length === 1 && lines[0]!.trim().length === 0;
    if (isSingleEmpty) return [`${lines[0]!}1. `];
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    const allOrdered =
      nonEmpty.length > 0 && nonEmpty.every((l) => OL_ANY_RE.test(l));
    let n = 1;
    return lines.map((line) => {
      if (line.trim().length === 0) return line;
      const stripped = line.replace(LIST_ANY_PREFIX_RE, '$1');
      if (allOrdered) return stripped;
      const indent = stripped.match(/^\s*/)?.[0] ?? '';
      return `${indent}${n++}. ${stripped.trimStart()}`;
    });
  });
}

export function wrapCodeBlock(state: MarkdownEditState): MarkdownEditState {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  const selected = state.value.slice(s, e);
  const trimmed = selected.trim();
  const codeLines = trimmed.split('\n');
  const openFence = codeLines.length >= 2 ? parseFenceOpenLine(codeLines[0]!) : null;
  const canUnwrapCode =
    openFence !== null &&
    isFenceCloseLine(codeLines[codeLines.length - 1]!, openFence.marker) &&
    codeLines.slice(1, -1).every((l) => !isFenceCloseLine(l, openFence.marker));
  if (canUnwrapCode) {
    const inner = codeLines.slice(1, -1).join('\n');
    return replaceSelection(state, inner, 0, inner.length);
  }
  const inner = selected || '';
  const fence = buildSafeFenceMarker(inner, '`', 3);
  const lead =
    s > 0 && state.value[s - 1] !== '\n'
      ? '\n\n'
      : s >= 2 && state.value[s - 1] === '\n' && state.value[s - 2] !== '\n'
        ? '\n'
        : '';
  const trail =
    e < state.value.length && state.value[e] !== '\n'
      ? '\n\n'
      : e + 1 < state.value.length && state.value[e] === '\n' && state.value[e + 1] !== '\n'
        ? '\n'
        : '';
  const block = `${lead}${fence}\n${inner}\n${fence}${trail}`;
  const innerOffset = lead.length + fence.length + 1;
  return replaceSelection(state, block, innerOffset, innerOffset + inner.length);
}

export function insertHorizontalRule(
  state: MarkdownEditState,
): MarkdownEditState {
  const [s] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  const before = state.value.slice(0, s);
  const after = state.value.slice(s);
  const lead =
    before.length === 0
      ? ''
      : before.endsWith('\n\n')
        ? ''
        : before.endsWith('\n')
          ? '\n'
          : '\n\n';
  const trail = after.startsWith('\n\n')
    ? ''
    : after.startsWith('\n')
      ? '\n'
      : '\n\n';
  const insert = `${lead}---${trail}`;
  const pos = before.length + insert.length;
  return {
    value: before + insert + after,
    selectionStart: pos,
    selectionEnd: pos,
  };
}

export function continueListOnEnter(
  state: MarkdownEditState,
): MarkdownKeyResult {
  const [s, e] = clampSelection(
    state.value,
    state.selectionStart,
    state.selectionEnd,
  );
  if (s !== e) return { handled: false, state };
  const { lineStart, lineEnd } = getLineRange(state.value, s);
  const line = state.value.slice(lineStart, lineEnd);
  let m = LIST_ANY_PREFIX_RE.exec(line);
  let isOnContinuation = false;
  if (!m && /^[ \t]+/.test(line)) {
    // Walk backward across indented continuation lines to locate the owning list item header.
    let probeStart = lineStart;
    while (probeStart > 0) {
      const prevEnd = probeStart - 1;
      const prevStart = state.value.lastIndexOf('\n', prevEnd - 1) + 1;
      const prevLine = state.value.slice(prevStart, prevEnd);
      const pm = LIST_ANY_PREFIX_RE.exec(prevLine);
      if (pm) {
        m = pm;
        isOnContinuation = true;
        break;
      }
      if (!/^[ \t]+/.test(prevLine)) break;
      probeStart = prevStart;
    }
  }
  if (!m) return { handled: false, state };
  const [full, indent, marker] = m;
  if (!isOnContinuation) {
    const contentBeforeCaret = state.value.slice(lineStart + full.length, s);
    const contentAfterCaret = state.value.slice(s, lineEnd);
    if (
      contentBeforeCaret.trim().length === 0 &&
      contentAfterCaret.trim().length === 0
    ) {
      const nextValue = state.value.slice(0, lineStart) + state.value.slice(lineEnd);
      return {
        handled: true,
        state: {
          value: nextValue,
          selectionStart: lineStart,
          selectionEnd: lineStart,
        },
      };
    }
  }
  let nextMarker = marker!;
  if (/^\d+[.)]$/.test(nextMarker)) {
    const num = Number.parseInt(nextMarker, 10);
    const dot = nextMarker.endsWith(')') ? ')' : '.';
    nextMarker = `${num + 1}${dot}`;
  } else if (/^[-*+][ \t]+\[[ xX]\]$/.test(nextMarker)) {
    const bullet = nextMarker[0]!;
    nextMarker = `${bullet} [ ]`;
  }
  const insertion = `\n${indent}${nextMarker} `;
  const rightStart = isOnContinuation
    ? s + (/^[ \t]+/.exec(state.value.slice(s, lineEnd))?.[0].length ?? 0)
    : s;
  const nextValue = state.value.slice(0, s) + insertion + state.value.slice(rightStart);
  const pos = s + insertion.length;
  return {
    handled: true,
    state: { value: nextValue, selectionStart: pos, selectionEnd: pos },
  };
}

export function indentMarkdown(
  state: MarkdownEditState,
  outdent: boolean,
): MarkdownKeyResult {
  const { lines } = selectedLineRange(state);
  const listish = lines.some((l) => LIST_ANY_PREFIX_RE.test(l));
  if (!listish && !outdent) {
    if (state.selectionStart === state.selectionEnd) {
      return { handled: true, state: replaceSelection(state, '  ', 2, 2) };
    }
    return { handled: false, state };
  }
  const next = applyLineTransform(state, (ls) =>
    ls.map((line) => {
      if (line.trim().length === 0) return line;
      if (outdent) return line.replace(/^(?: {1,2}|\t)/, '');
      return `  ${line}`;
    }),
  );
  return { handled: true, state: next };
}

/** Indent or outdent single/multi-line code blocks, handling both spaces and literal tabs. */
export function indentCodeLines(
  state: MarkdownEditState,
  outdent: boolean,
  unit = '  ',
  bounds?: { min: number; max: number },
): MarkdownEditState {
  const value = state.value ?? '';
  const minBound = Math.max(0, bounds?.min ?? 0);
  const maxBound = Math.min(value.length, bounds?.max ?? value.length);
  const s = Math.max(minBound, Math.min(Math.min(state.selectionStart, state.selectionEnd), maxBound));
  const e = Math.max(s, Math.min(Math.max(state.selectionStart, state.selectionEnd), maxBound));

  if (!outdent && s === e) {
    return {
      value: value.slice(0, s) + unit + value.slice(e),
      selectionStart: s + unit.length,
      selectionEnd: s + unit.length,
    };
  }

  const blockStart = Math.max(minBound, value.lastIndexOf('\n', s - 1) + 1);
  let blockEnd = value.indexOf('\n', e);
  if (blockEnd < 0 || blockEnd > maxBound) blockEnd = maxBound;
  if (e > s && value[e - 1] === '\n' && e > blockStart) {
    blockEnd = e - 1;
  }

  const slice = value.slice(blockStart, blockEnd);
  const lines = slice.split('\n');
  let firstDelta = 0;
  let totalDelta = 0;
  const nextLines = lines.map((line, idx) => {
    if (outdent) {
      let removeLen = 0;
      if (line.startsWith('\t')) removeLen = 1;
      else if (line.startsWith(unit)) removeLen = unit.length;
      else {
        const sp = /^ +/.exec(line)?.[0].length ?? 0;
        removeLen = Math.min(sp, unit.length);
      }
      if (idx === 0) firstDelta = -removeLen;
      totalDelta -= removeLen;
      return line.slice(removeLen);
    }
    if (idx === 0) firstDelta = unit.length;
    totalDelta += unit.length;
    return unit + line;
  });

  const nextBlock = nextLines.join('\n');
  const nextValue = value.slice(0, blockStart) + nextBlock + value.slice(blockEnd);
  const nextStart = Math.max(blockStart, s + firstDelta);
  const nextEnd = Math.max(nextStart, e + totalDelta);
  return {
    value: nextValue,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  };
}

export const UPLOAD_MARKER_PREFIX = 'editor-upload:';

export function makeUploadPlaceholder(markerId: string, alt: string): string {
  return `![${alt.replace(/[\]\n]/g, ' ').trim() || 'image'}](${UPLOAD_MARKER_PREFIX}${markerId})`;
}

export function insertUploadPlaceholder(
  state: MarkdownEditState,
  markerId: string,
  alt: string,
): MarkdownEditState {
  const placeholder = makeUploadPlaceholder(markerId, alt);
  return replaceSelection(
    state,
    placeholder,
    placeholder.length,
    placeholder.length,
  );
}

function replaceUploadPlaceholder(
  state: MarkdownEditState,
  markerId: string,
  replacement: string,
): MarkdownEditState {
  const needle = `(${UPLOAD_MARKER_PREFIX}${markerId})`;
  const idx = state.value.indexOf(needle);
  if (idx < 0) return state;
  const start = state.value.lastIndexOf('![', idx);
  if (start < 0) return state;
  const end = idx + needle.length;
  const nextValue =
    state.value.slice(0, start) + replacement + state.value.slice(end);
  const delta = replacement.length - (end - start);
  const adjust = (pos: number) =>
    pos <= start
      ? pos
      : pos >= end
        ? pos + delta
        : start + replacement.length;
  return {
    value: nextValue,
    selectionStart: adjust(state.selectionStart),
    selectionEnd: adjust(state.selectionEnd),
  };
}

export function resolveUploadPlaceholder(
  state: MarkdownEditState,
  markerId: string,
  url: string,
  alt: string,
): MarkdownEditState {
  const safeAlt = alt.replace(/[\]\n]/g, ' ').trim() || 'image';
  return replaceUploadPlaceholder(state, markerId, `![${safeAlt}](${url})`);
}

export function cancelUploadPlaceholder(
  state: MarkdownEditState,
  markerId: string,
): MarkdownEditState {
  return replaceUploadPlaceholder(state, markerId, '');
}
