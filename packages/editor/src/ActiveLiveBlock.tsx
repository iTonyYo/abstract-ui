import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  activeBlockClass,
  applyLiveBackspace,
  applyLiveDeleteForward,
  applyLiveDeleteLineBackward,
  applyLiveDeleteWordBackward,
  applyLiveDeleteWordForward,
  applyWikiLink,
  compileActiveBlockSegments,
  continueListOnEnter,
  indentMarkdown,
  insertFootnote,
  inspectActiveCodeFenceBounds,
  inspectActiveHeadingPrefix,
  inspectActiveMathFenceBounds,
  inspectActiveQuoteLinePrefix,
  LiveUndoHistory,
  stepRawHorizontalArrow,
  slugifyHeading,
  toggleBold,
  toggleHighlight,
  toggleItalic,
  toggleStrikethrough,
  toggleTodoList,
  toggleUnderline,
  type ActiveDomNode,
  type MarkdownEditState,
} from '@qipao/markdown';
import { remapSelectionAcrossTextChange } from '@qipao/collab';
import { DEFAULT_EDITOR_LABELS, type EditorLabels } from './types.ts';
import { renderKatexIntoElement } from './MathFormula.tsx';

export interface ActiveLiveBlockProps {
  raw: string;
  initialSelStart: number;
  initialSelEnd: number;
  /** Increment when parent forcibly restores raw+selection (e.g. document-level undo/redo). */
  syncRev?: number;
  /** Caret line affinity at soft-wrap boundaries (`upstream` keeps caret at end of previous visual line). */
  initialCaretAffinity?: 'upstream' | 'downstream';
  /** Whether clicking inside `==highlight==` reveals raw `==` markers (default: false). */
  revealHighlightSyntax?: boolean;
  labels?: EditorLabels;
  placeholder?: string;
  readOnly?: boolean;
  onChange: (nextRaw: string, selStart: number, selEnd: number, undoKind?: 'typing' | 'boundary') => void;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
  onSplitBlock?: (leftRaw: string, rightRaw: string, kind?: 'paragraph' | 'block') => void;
  onMergeWithPrev?: (tailRaw: string) => void;
  /** Handle forward Delete when caret is collapsed at the end of a non-fenced block. Returns true if handled. */
  onDeleteAtEnd?: (curRaw: string) => boolean;
  onNavigateBlock?: (dir: -1 | 1, caretX?: number) => void;
  /** Exit block and open an empty paragraph line directly beneath it (optionally replacing current raw). */
  onInsertLineBelow?: (trimmedRaw?: string) => void;
  onExit?: () => void;
  onWikiQuery?: (query: string | null) => void;
  onHeadingLevelDetected?: (level: 1 | 2 | 3 | 4 | 5 | 6 | null) => void;
  onPasteImages?: (files: File[], splitOffset: { start: number; end: number }) => void;
}

const ALLOWED_MEDIA_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|mp4|mov|webm|m4v|pdf|zip|tar|gz|tgz|7z|rar|txt|md|markdown|csv|tsv|json|yaml|yml|toml|ini|conf|config|xml|html|htm|pem|key|crt|pub|drawio|excalidraw|doc|docx|xls|xlsx|ppt|pptx|pages|numbers|keynote|rtf|mp3|m4a|wav|flac|aac|ogg|dng|heic|heif|raw|cr2|nef|arw)$/i;
const BLOCKED_MEDIA_EXT_RE = /\.(?:svg|svgz|js|mjs|cjs|ts|tsx|jsx|php|sh|bash|zsh|xhtml)$/i;

function isSupportedMediaMime(mime: string, name = ''): boolean {
  if (name && BLOCKED_MEDIA_EXT_RE.test(name)) return false;
  if (mime === 'image/svg+xml' || mime === 'text/javascript' || mime === 'application/javascript') return false;
  return (
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    mime === 'application/pdf' ||
    mime === 'application/zip'
  );
}

function extractClipboardMediaFiles(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const out: File[] = [];
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i += 1) {
      const item = dt.items[i]!;
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file && (isSupportedMediaMime(file.type, file.name) || ALLOWED_MEDIA_EXT_RE.test(file.name))) {
          out.push(normalizePastedImageFile(file));
        }
      }
    }
    if (out.length > 0) return out;
  }
  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i += 1) {
      const file = dt.files[i]!;
      if (isSupportedMediaMime(file.type, file.name) || ALLOWED_MEDIA_EXT_RE.test(file.name)) {
        out.push(normalizePastedImageFile(file));
      }
    }
  }
  return out;
}

export const extractClipboardImageFiles = extractClipboardMediaFiles;

function normalizePastedImageFile(file: File): File {
  if (file.name && file.name !== 'image.png') return file;
  const ext =
    file.type === 'image/jpeg'
      ? 'jpg'
      : file.type === 'image/gif'
        ? 'gif'
        : file.type === 'image/webp'
          ? 'webp'
          : 'png';
  const name = `pasted-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  try {
    return new File([file], name, { type: file.type || `image/${ext === 'jpg' ? 'jpeg' : ext}` });
  } catch {
    return file;
  }
}

function readDomTextOffset(root: HTMLElement, targetNode: Node, targetOffset: number): number {
  const resolveLeafSpan = (el: HTMLElement | null): { start: number; end: number } | null => {
    const startAttr = el?.getAttribute('data-rs');
    const endAttr = el?.getAttribute('data-re');
    if (startAttr !== null && startAttr !== undefined && endAttr !== null && endAttr !== undefined) {
      return { start: Number(startAttr), end: Number(endAttr) };
    }
    return null;
  };

  if (targetNode.nodeType === Node.TEXT_NODE) {
    const span = resolveLeafSpan(targetNode.parentElement);
    if (span) {
      if (span.start === span.end) return span.start;
      const textLen = targetNode.textContent?.length ?? 0;
      const clamped = Math.max(0, Math.min(targetOffset, textLen));
      return Math.min(span.end, span.start + clamped);
    }
  }

  // Element-node boundary (e.g., triple-click, Cmd+A, or dragging across spans): compare against every text leaf.
  const pt = document.createRange();
  try {
    pt.setStart(targetNode, targetOffset);
    pt.collapse(true);
  } catch {
    return 0;
  }

  const leaves = root.querySelectorAll<HTMLElement>('[data-rs][data-re]');
  let lastRaw = 0;
  for (const el of leaves) {
    const textNode = el.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
    const span = resolveLeafSpan(el);
    if (!span) continue;
    const cmpStart = pt.comparePoint(textNode, 0);
    if (cmpStart === 1) {
      // Leaf starts strictly after caret/boundary
      return lastRaw;
    }
    const len = textNode.textContent?.length ?? 0;
    const cmpEnd = pt.comparePoint(textNode, len);
    if (cmpEnd === -1) {
      // Leaf ends strictly before caret/boundary
      lastRaw = Math.max(lastRaw, span.end);
      continue;
    }
    return cmpStart === 0 ? span.start : span.end;
  }
  return lastRaw;
}

function findDomPosition(
  root: HTMLElement,
  rawOffset: number,
): { node: Node; offset: number } | null {
  const leaves = root.querySelectorAll<HTMLElement>('[data-rs][data-re]');
  let best: { node: Node; offset: number; dist: number } | null = null;
  for (const el of leaves) {
    // Never place the live caret inside atomic `contenteditable="false"` decor nodes
    // (e.g. footnoteRef, inline math, imageRef, todoBox); adjacent zwsp/text leaves carry the exact offset.
    if (el.getAttribute('contenteditable') === 'false') continue;
    const start = Number(el.getAttribute('data-rs'));
    const end = Number(el.getAttribute('data-re'));
    const textNode = el.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) continue;
    const textLen = textNode.textContent?.length ?? 0;
    if (rawOffset >= start && rawOffset <= end) {
      const off = start === end ? Math.min(textLen, 0) : Math.min(textLen, rawOffset - start);
      return { node: textNode, offset: off };
    }
    const dist = Math.min(Math.abs(rawOffset - start), Math.abs(rawOffset - end));
    if (!best || dist < best.dist) {
      const off = rawOffset < start ? 0 : textLen;
      best = { node: textNode, offset: off, dist };
    }
  }
  return best ? { node: best.node, offset: best.offset } : null;
}

function renderActiveNodesToDom(parent: HTMLElement, nodes: ActiveDomNode[]): void {
  const frag = document.createDocumentFragment();
  for (const node of nodes) {
    if (node.type === 'leaf') {
      if (node.kind === 'bullet' || node.kind === 'todoBox' || node.kind === 'todoBoxChecked') {
        const decor = document.createElement('span');
        decor.setAttribute('data-rs', String(node.rawStart));
        decor.setAttribute('data-re', String(node.rawEnd));
        decor.setAttribute('data-md-decor', node.kind);
        decor.setAttribute('contenteditable', 'false');
        decor.className =
          node.kind === 'bullet'
            ? 'qe-active-list-bullet'
            : `qe-active-todo-box${node.kind === 'todoBoxChecked' ? ' is-checked' : ''}`;
        frag.appendChild(decor);
        continue;
      }
      if (node.kind === 'orderedMarker') {
        const decor = document.createElement('span');
        decor.setAttribute('data-rs', String(node.rawStart));
        decor.setAttribute('data-re', String(node.rawEnd));
        decor.setAttribute('data-md-decor', 'orderedMarker');
        decor.setAttribute('contenteditable', 'false');
        decor.className = 'qe-active-ordered-marker';
        decor.textContent = node.text;
        frag.appendChild(decor);
        continue;
      }
      if (node.kind === 'footnoteDefPrefix') {
        const decor = document.createElement('strong');
        decor.setAttribute('data-rs', String(node.rawStart));
        decor.setAttribute('data-re', String(node.rawEnd));
        decor.setAttribute('data-md-decor', 'footnoteDefPrefix');
        decor.setAttribute('contenteditable', 'false');
        decor.className = 'qe-active-footnote-prefix';
        decor.textContent = node.text;
        frag.appendChild(decor);
        continue;
      }
      if (node.kind === 'footnoteRef' && node.atomic) {
        const decor = document.createElement('span');
        decor.setAttribute('data-rs', String(node.rawStart));
        decor.setAttribute('data-re', String(node.rawEnd));
        decor.setAttribute('data-md-decor', 'footnoteRef');
        decor.setAttribute('contenteditable', 'false');
        decor.className = 'qe-footnote-ref';
        decor.textContent = node.text;
        frag.appendChild(decor);
        continue;
      }
      if (node.kind === 'math' && node.atomic) {
        const decor = document.createElement('span');
        decor.setAttribute('data-rs', String(node.rawStart));
        decor.setAttribute('data-re', String(node.rawEnd));
        decor.setAttribute('data-md-decor', 'math');
        decor.setAttribute('contenteditable', 'false');
        decor.className = 'qe-math-inline';
        renderKatexIntoElement(decor, node.mathTex ?? node.text, false);
        frag.appendChild(decor);
        continue;
      }
      if (node.kind === 'imageRef' && node.atomic && node.imageSrc) {
        const img = document.createElement('img');
        img.setAttribute('src', node.imageSrc);
        img.setAttribute('alt', node.imageAlt ?? '');
        img.setAttribute('data-rs', String(node.rawStart));
        img.setAttribute('data-re', String(node.rawEnd));
        img.setAttribute('data-md-decor', 'imageRef');
        img.setAttribute('contenteditable', 'false');
        img.className = 'qe-inline-image';
        if (node.imageWidth) {
          img.style.width = `${node.imageWidth}px`;
          img.style.maxWidth = '100%';
        }
        frag.appendChild(img);
        continue;
      }
      const span = document.createElement('span');
      span.setAttribute('data-rs', String(node.rawStart));
      span.setAttribute('data-re', String(node.rawEnd));
      const classes: string[] = [];
      if (node.kind === 'syntax') classes.push('qe-syntax');
      else if (node.kind === 'zwsp') classes.push('qe-zwsp');
      else if (node.kind === 'hashtag') classes.push('qe-hashtag');
      else if (node.kind === 'wikilink') classes.push('qe-wikilink');
      else if (node.kind === 'footnoteRef') classes.push('qe-footnote-ref');
      else if (node.kind === 'comment') classes.push('qe-comment');
      else if (node.kind === 'code') classes.push('qe-code-leaf');
      if (node.extraClass) classes.push(node.extraClass);
      if (classes.length > 0) span.className = classes.join(' ');
      span.textContent = node.text;
      frag.appendChild(span);
    } else {
      const el = document.createElement(node.tag);
      el.setAttribute('data-rs', String(node.rawStart));
      el.setAttribute('data-re', String(node.rawEnd));
      if (node.className) {
        el.className = node.className;
      }
      if (node.tag === 'a' && node.href) {
        el.setAttribute('href', node.href);
        if (node.href.startsWith('#')) {
          el.setAttribute('data-anchor', '1');
        } else {
          el.setAttribute('rel', 'noopener noreferrer nofollow');
        }
        if (node.title) el.setAttribute('title', node.title);
      } else if (node.tag === 'mark' && node.highlightColor) {
        el.setAttribute('data-highlight-color', node.highlightColor);
      }
      renderActiveNodesToDom(el, node.children);
      frag.appendChild(el);
    }
  }
  parent.replaceChildren(frag);
}

interface VisibleLeafSpan {
  visStart: number;
  visEnd: number;
  rawStart: number;
  rawEnd: number;
}

function collectVisibleSnapshot(nodes: ActiveDomNode[]): {
  text: string;
  leaves: VisibleLeafSpan[];
  zwspAnchors: Array<{ visOffset: number; rawOffset: number }>;
} {
  const leaves: VisibleLeafSpan[] = [];
  const zwspAnchors: Array<{ visOffset: number; rawOffset: number }> = [];
  let text = '';
  const walk = (list: ActiveDomNode[]) => {
    for (const node of list) {
      if (node.type === 'leaf') {
        if (
          node.kind === 'bullet' ||
          node.kind === 'orderedMarker' ||
          node.kind === 'todoBox' ||
          node.kind === 'todoBoxChecked' ||
          node.kind === 'footnoteDefPrefix' ||
          node.atomic
        ) {
          continue;
        }
        if (node.kind === 'zwsp') {
          zwspAnchors.push({ visOffset: text.length, rawOffset: node.rawStart });
          continue;
        }
        if (node.text.length === 0) continue;
        const visStart = text.length;
        text += node.text;
        leaves.push({
          visStart,
          visEnd: text.length,
          rawStart: node.rawStart,
          rawEnd: node.rawEnd,
        });
      } else {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return { text, leaves, zwspAnchors };
}

function mapVisOffsetToRaw(
  visOffset: number,
  leaves: VisibleLeafSpan[],
  rawLength: number,
  bias: 'start' | 'end',
): number {
  if (leaves.length === 0) return rawLength;
  const clamped = Math.max(0, visOffset);
  if (clamped < leaves[0]!.visStart) return leaves[0]!.rawStart;
  for (let i = 0; i < leaves.length; i += 1) {
    const leaf = leaves[i]!;
    if (clamped > leaf.visStart && clamped < leaf.visEnd) {
      return Math.min(leaf.rawEnd, leaf.rawStart + (clamped - leaf.visStart));
    }
    if (clamped === leaf.visStart) {
      if (i > 0 && bias === 'start' && leaves[i - 1]!.visEnd === clamped) {
        return leaves[i - 1]!.rawEnd;
      }
      return leaf.rawStart;
    }
    if (clamped === leaf.visEnd) {
      const next = leaves[i + 1];
      if (next && next.visStart === clamped && bias === 'end') {
        return next.rawStart;
      }
      return leaf.rawEnd;
    }
  }
  return leaves[leaves.length - 1]!.rawEnd;
}

function extractWikiQueryAtCaret(raw: string, caret: number): string | null {
  const before = raw.slice(0, caret);
  const open = before.lastIndexOf('[[');
  if (open < 0) return null;
  const afterOpen = before.slice(open + 2);
  if (afterOpen.includes(']]') || afterOpen.includes('\n')) return null;
  return afterOpen;
}

export function scrollToHeadingSlug(anchorEl: HTMLElement, rawHash: string): boolean {
  let decoded = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw fragment
  }
  const targetSlug = slugifyHeading(decoded);
  const decodedLower = decoded.trim().toLowerCase();
  if (!targetSlug && !decodedLower) return false;
  const scope = anchorEl.closest('.qe-root') ?? document;
  // MarkdownEditor renders headings as `<div data-kind="heading"><div class="qe-block-rendered qe-hN">`,
  // not native `<h1>`–`<h6>` tags.
  const headings = scope.querySelectorAll<HTMLElement>(
    '[data-kind="heading"] .qe-block-rendered, [data-kind="heading"] .qe-active, h1, h2, h3, h4, h5, h6',
  );
  for (const h of headings) {
    const hs = slugifyHeading(h.textContent ?? '');
    if (hs && (hs === targetSlug || hs === decodedLower)) {
      const target = h.closest<HTMLElement>('[data-block-index]') ?? h;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('qe-flash-target');
      window.setTimeout(() => target.classList.remove('qe-flash-target'), 1200);
      return true;
    }
  }
  return false;
}

function isCaretOnVisualLineEdge(
  el: HTMLElement | null,
  edge: 'first' | 'last',
): { measured: boolean; onEdge: boolean; caretX?: number } {
  if (!el || typeof window === 'undefined') return { measured: false, onEdge: false };
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return { measured: false, onEdge: false };
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) {
    return { measured: false, onEdge: false };
  }
  const caretRects = Array.from(range.getClientRects()).filter((r) => r.height > 0);
  const fallbackRect = range.getBoundingClientRect();
  const caretRect =
    caretRects.length > 0
      ? caretRects[0]!
      : fallbackRect && fallbackRect.height > 0
        ? fallbackRect
        : null;
  if (!caretRect) {
    return { measured: false, onEdge: false };
  }
  let minTop = Infinity;
  let maxBottom = -Infinity;
  const leaves = el.querySelectorAll<HTMLElement>('[data-rs][data-re]');
  for (const leaf of leaves) {
    if (leaf.hasAttribute('data-md-decor')) continue;
    const rects = leaf.getClientRects();
    for (let i = 0; i < rects.length; i += 1) {
      const r = rects[i]!;
      if (r.height <= 0) continue;
      if (r.top < minTop) minTop = r.top;
      if (r.bottom > maxBottom) maxBottom = r.bottom;
    }
  }
  if (!Number.isFinite(minTop) || !Number.isFinite(maxBottom)) {
    return { measured: false, onEdge: false };
  }
  const threshold = Math.max(4, caretRect.height * 0.45);
  const onEdge =
    edge === 'first'
      ? caretRect.top <= minTop + threshold
      : caretRect.bottom >= maxBottom - threshold;
  return { measured: true, onEdge, caretX: caretRect.left };
}

export function ActiveLiveBlock({
  raw,
  initialSelStart,
  initialSelEnd,
  syncRev = 0,
  initialCaretAffinity,
  revealHighlightSyntax = false,
  labels = DEFAULT_EDITOR_LABELS,
  placeholder,
  readOnly = false,
  onChange,
  onUndo,
  onRedo,
  onSplitBlock,
  onMergeWithPrev,
  onDeleteAtEnd,
  onNavigateBlock,
  onInsertLineBelow,
  onExit,
  onWikiQuery,
  onHeadingLevelDetected,
  onPasteImages,
}: ActiveLiveBlockProps) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const selRef = useRef<{ start: number; end: number }>({
    start: initialSelStart,
    end: initialSelEnd,
  });
  const lastRawRef = useRef(raw);
  const lastSeenRawPropRef = useRef(raw);
  const lastSigRef = useRef('');
  const lastVisibleRef = useRef<{
    text: string;
    leaves: VisibleLeafSpan[];
    zwspAnchors: Array<{ visOffset: number; rawOffset: number }>;
  }>({
    text: '',
    leaves: [],
    zwspAnchors: [],
  });
  const composingRef = useRef(false);
  const queuedRemoteRef = useRef<string | null>(null);
  const pendingLocalEchoesRef = useRef<Array<{ raw: string; ts: number }>>([]);
  const lastSyncRevRef = useRef(syncRev);
  const lastRevealMarkRef = useRef(revealHighlightSyntax);
  const caretAffinityRef = useRef<'upstream' | 'downstream' | undefined>(initialCaretAffinity);
  const undoRef = useRef<LiveUndoHistory | null>(null);

  // Ignore delayed prop echoes of our own earlier keystrokes (e.g. async host/React commits or HTTP refresh)
  // so stale snapshots can never yank the caret backward or undo characters mid-typing.
  const consumeStaleEcho = useCallback((incoming: string): 'exact-latest' | 'stale' | 'external' => {
    const now = Date.now();
    const q = pendingLocalEchoesRef.current.filter((item) => now - item.ts < 800);
    pendingLocalEchoesRef.current = q;
    const idx = q.findIndex((item) => item.raw === incoming);
    if (idx < 0) {
      pendingLocalEchoesRef.current = [];
      return 'external';
    }
    const isLatest = idx === q.length - 1;
    pendingLocalEchoesRef.current = q.slice(idx + 1);
    return isLatest ? 'exact-latest' : 'stale';
  }, []);

  const ensureUndo = () => {
    if (!undoRef.current) {
      undoRef.current = new LiveUndoHistory({
        raw: lastRawRef.current,
        selStart: selRef.current.start,
        selEnd: selRef.current.end,
      });
    }
    return undoRef.current;
  };

  const paintDom = useCallback(
    (
      nextRaw: string,
      selStart: number,
      selEnd: number,
      restoreCaret: boolean | 'if-changed',
      anchorOffset?: number,
      focusOffset?: number,
    ) => {
      const el = elRef.current;
      if (!el) return;
      const model = compileActiveBlockSegments(nextRaw, selStart, selEnd, {
        revealMarkSyntax: revealHighlightSyntax,
      });
      const cls = activeBlockClass(nextRaw);
      el.setAttribute('data-block-cls', cls ?? '');
      el.setAttribute('data-empty', nextRaw.length === 0 ? 'true' : 'false');
      const bodyFence =
        !revealHighlightSyntax && (cls === 'code' || cls === 'math')
          ? inspectActiveCodeFenceBounds(nextRaw) ?? inspectActiveMathFenceBounds(nextRaw)
          : null;
      el.setAttribute(
        'data-body-empty',
        bodyFence && bodyFence.bodyStart >= bodyFence.bodyEnd ? 'true' : 'false',
      );
      onHeadingLevelDetected?.(
        model.kind === 'heading' && model.headingLevel
          ? (model.headingLevel as 1 | 2 | 3 | 4 | 5 | 6)
          : null,
      );

      const domChanged = model.signature !== lastSigRef.current;
      if (domChanged) {
        renderActiveNodesToDom(el, model.nodes);
        lastSigRef.current = model.signature;
        lastVisibleRef.current = collectVisibleSnapshot(model.nodes);
      }

      const shouldRestore =
        restoreCaret === true || (restoreCaret === 'if-changed' && domChanged);
      if (shouldRestore && typeof window !== 'undefined') {
        if (document.activeElement !== el) {
          el.focus({ preventScroll: true });
        }
        const selection = window.getSelection();
        if (!selection) return;
        const aRaw = anchorOffset ?? selStart;
        const fRaw = focusOffset ?? selEnd;
        const startPos = findDomPosition(el, aRaw);
        const endPos = findDomPosition(el, fRaw);
        if (startPos && endPos) {
          const affinity = caretAffinityRef.current;
          const selWithModify = selection as Selection & {
            modify?: (alter: string, direction: string, granularity: string) => void;
          };
          let appliedUpstream = false;
          if (
            affinity === 'upstream' &&
            aRaw === fRaw &&
            aRaw > 0 &&
            typeof selWithModify.modify === 'function'
          ) {
            const prevPos = findDomPosition(el, Math.max(0, aRaw - 1));
            if (prevPos) {
              try {
                if (typeof selection.setBaseAndExtent === 'function') {
                  selection.setBaseAndExtent(prevPos.node, prevPos.offset, prevPos.node, prevPos.offset);
                } else {
                  const rPrev = document.createRange();
                  rPrev.setStart(prevPos.node, prevPos.offset);
                  rPrev.setEnd(prevPos.node, prevPos.offset);
                  selection.removeAllRanges();
                  selection.addRange(rPrev);
                }
                selWithModify.modify('move', 'forward', 'lineboundary');
                if (selection.rangeCount > 0) {
                  const checkRange = selection.getRangeAt(0);
                  const checkOff = readDomTextOffset(el, checkRange.startContainer, checkRange.startOffset);
                  if (checkOff === aRaw) appliedUpstream = true;
                }
              } catch {
                appliedUpstream = false;
              }
            }
          }
          if (!appliedUpstream) {
            if (typeof selection.setBaseAndExtent === 'function') {
              selection.setBaseAndExtent(startPos.node, startPos.offset, endPos.node, endPos.offset);
            } else {
              const range = document.createRange();
              range.setStart(startPos.node, startPos.offset);
              range.setEnd(endPos.node, endPos.offset);
              selection.removeAllRanges();
              selection.addRange(range);
            }
          }
        }
      }
    },
    [onHeadingLevelDetected, revealHighlightSyntax],
  );

  // Initial mount, forced parent sync (undo/redo), & external (remote CRDT) raw updates — queues during IME composition.
  useLayoutEffect(() => {
    const revealChanged = revealHighlightSyntax !== lastRevealMarkRef.current;
    lastRevealMarkRef.current = revealHighlightSyntax;
    if (syncRev !== lastSyncRevRef.current) {
      lastSyncRevRef.current = syncRev;
      lastSeenRawPropRef.current = raw;
      pendingLocalEchoesRef.current = [];
      queuedRemoteRef.current = null;
      lastRawRef.current = raw;
      selRef.current = { start: initialSelStart, end: initialSelEnd };
      caretAffinityRef.current = initialCaretAffinity;
      paintDom(raw, initialSelStart, initialSelEnd, true);
      return;
    }
    if (revealChanged && lastSigRef.current !== '') {
      paintDom(lastRawRef.current, selRef.current.start, selRef.current.end, true);
      return;
    }
    const propChanged = raw !== lastSeenRawPropRef.current;
    lastSeenRawPropRef.current = raw;
    if (raw === lastRawRef.current && lastSigRef.current !== '') {
      if (propChanged) consumeStaleEcho(raw);
      return;
    }
    if (!propChanged && lastSigRef.current !== '') {
      return;
    }
    if (composingRef.current) {
      queuedRemoteRef.current = raw;
      return;
    }
    if (lastSigRef.current !== '' && consumeStaleEcho(raw) === 'stale') {
      return;
    }
    const remapped = remapSelectionAcrossTextChange(
      lastRawRef.current,
      raw,
      selRef.current,
    );
    lastRawRef.current = raw;
    selRef.current = remapped;
    paintDom(raw, remapped.start, remapped.end, true);
  }, [raw, syncRev, initialCaretAffinity, revealHighlightSyntax, initialSelStart, initialSelEnd, paintDom, consumeStaleEcho]);

  // Initial focus + caret lock (only re-asserts on next frame when focus dropped, never clobbering user moves).
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    paintDom(lastRawRef.current, selRef.current.start, selRef.current.end, true);
    const raf = window.requestAnimationFrame(() => {
      if (composingRef.current) return;
      if (document.activeElement !== el) {
        el.focus({ preventScroll: true });
        paintDom(lastRawRef.current, selRef.current.start, selRef.current.end, true);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [paintDom]);

  const applyEdit = (
    nextRaw: string,
    selStart: number,
    selEnd: number,
    undoKind: 'typing' | 'boundary',
  ) => {
    caretAffinityRef.current = undefined;
    lastRawRef.current = nextRaw;
    selRef.current = { start: selStart, end: selEnd };
    const now = Date.now();
    pendingLocalEchoesRef.current = [
      ...pendingLocalEchoesRef.current.filter((item) => now - item.ts < 800).slice(-63),
      { raw: nextRaw, ts: now },
    ];
    ensureUndo().push({ raw: nextRaw, selStart, selEnd }, undoKind);
    paintDom(nextRaw, selStart, selEnd, true);
    onWikiQuery?.(extractWikiQueryAtCaret(nextRaw, selEnd));
    onChange(nextRaw, selStart, selEnd, undoKind);
  };

  const syncSelectionFromDom = () => {
    if (composingRef.current) return;
    const el = elRef.current;
    const selection = window.getSelection();
    if (!el || !selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) {
      return;
    }
    const anchor =
      selection.anchorNode && el.contains(selection.anchorNode)
        ? readDomTextOffset(el, selection.anchorNode, selection.anchorOffset)
        : readDomTextOffset(el, range.startContainer, range.startOffset);
    const focus =
      selection.focusNode && el.contains(selection.focusNode)
        ? readDomTextOffset(el, selection.focusNode, selection.focusOffset)
        : readDomTextOffset(el, range.endContainer, range.endOffset);
    selRef.current = { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
    // Never fight the browser's live drag/double-click/backwards selection unless syntax reveal mutated the DOM.
    paintDom(lastRawRef.current, selRef.current.start, selRef.current.end, 'if-changed', anchor, focus);
    onWikiQuery?.(extractWikiQueryAtCaret(lastRawRef.current, selRef.current.end));
  };

  const readPlainDomText = (el: HTMLElement): string => {
    let out = '';
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        out += node.textContent ?? '';
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const elem = node as HTMLElement;
      if (elem.hasAttribute('data-md-decor')) return;
      const tag = elem.tagName;
      if (tag === 'BR') {
        out += '\n';
        return;
      }
      const isNestedBlock = elem !== el && (tag === 'DIV' || tag === 'P');
      if (isNestedBlock && out.length > 0 && !out.endsWith('\n')) {
        out += '\n';
      }
      for (let i = 0; i < elem.childNodes.length; i += 1) {
        walk(elem.childNodes[i]!);
      }
    };
    walk(el);
    return out.replaceAll('\u200B', '');
  };

  const handleInput = (ev?: React.FormEvent<HTMLDivElement>) => {
    const nativeInput = ev?.nativeEvent as InputEvent | undefined;
    // Recover cleanly if macOS Emoji Picker (⌃⌘Space) or an IME fired `input` with `isComposing === false`
    // without a preceding `compositionend`, so emojis and committed text are never dropped.
    if (composingRef.current && nativeInput && !nativeInput.isComposing) {
      composingRef.current = false;
    }
    if (composingRef.current || readOnly) return;
    const el = elRef.current;
    if (!el) return;
    const newVis = readPlainDomText(el);
    const prevRaw = lastRawRef.current;
    const { text: oldVis, leaves, zwspAnchors } = lastVisibleRef.current;

    // Diff visible DOM text against our rendered snapshot and splice into raw Markdown
    // so hidden syntax tokens (`# `, `## `, `**`, `~`, `==`, link URLs) are NEVER wiped on input.
    let prefix = 0;
    const minLen = Math.min(oldVis.length, newVis.length);
    while (prefix < minLen && oldVis.charCodeAt(prefix) === newVis.charCodeAt(prefix)) {
      prefix += 1;
    }
    let suffix = 0;
    const maxSuffix = minLen - prefix;
    while (
      suffix < maxSuffix &&
      oldVis.charCodeAt(oldVis.length - 1 - suffix) ===
        newVis.charCodeAt(newVis.length - 1 - suffix)
    ) {
      suffix += 1;
    }
    const visDelStart = prefix;
    const visDelEnd = oldVis.length - suffix;
    const inserted = newVis.slice(prefix, newVis.length - suffix);
    if (visDelStart === visDelEnd && inserted.length === 0) {
      return;
    }

    const fence = !revealHighlightSyntax
      ? inspectActiveCodeFenceBounds(prevRaw) ?? inspectActiveMathFenceBounds(prevRaw)
      : null;
    const isPureInsert = visDelStart === visDelEnd;
    let rawDelStart: number;
    if (isPureInsert && leaves.length === 0 && zwspAnchors.length > 0) {
      // Empty hidden-fence blocks (e.g. ` ```lang\n``` ` or `$$\n$$`) have no visible text leaves;
      // map straight to the ZWSP caret anchor instead of falling back to `prevRaw.length` (after closing fence!).
      const caretAnchor = zwspAnchors.find((a) => a.rawOffset === selRef.current.start);
      rawDelStart = (caretAnchor ?? zwspAnchors[0]!).rawOffset;
    } else {
      rawDelStart = mapVisOffsetToRaw(
        visDelStart,
        leaves,
        prevRaw.length,
        isPureInsert && visDelStart === 0 ? 'end' : 'start',
      );
      if (isPureInsert) {
        // Honor zero-width caret anchors (e.g. empty quote continuation line `> `) so typed text
        // lands AFTER the hidden prefix instead of before it.
        const matchingAnchors = zwspAnchors.filter(
          (a) => a.visOffset === visDelStart && a.rawOffset > rawDelStart,
        );
        if (matchingAnchors.length > 0) {
          const caretAnchor = matchingAnchors.find((a) => a.rawOffset === selRef.current.start);
          rawDelStart = (caretAnchor ?? matchingAnchors[matchingAnchors.length - 1]!).rawOffset;
        }
      }
    }
    const rawDelEnd = isPureInsert
      ? rawDelStart
      : mapVisOffsetToRaw(visDelEnd, leaves, prevRaw.length, 'end');
    let safeStart = Math.min(rawDelStart, rawDelEnd);
    let safeEnd = Math.max(rawDelStart, rawDelEnd);
    if (fence) {
      safeStart = Math.max(fence.bodyStart, Math.min(safeStart, fence.bodyEnd));
      safeEnd = Math.max(safeStart, Math.min(safeEnd, fence.bodyEnd));
    }
    const needsFenceTrailingNl =
      Boolean(fence?.closeNeedsLeadingNewline) &&
      safeStart === fence!.bodyStart &&
      safeEnd === fence!.bodyEnd &&
      inserted.length > 0;
    const effectiveInsert = needsFenceTrailingNl ? `${inserted}\n` : inserted;
    const nextRaw = prevRaw.slice(0, safeStart) + effectiveInsert + prevRaw.slice(safeEnd);
    const nextCaret = safeStart + inserted.length;
    applyEdit(nextRaw, nextCaret, nextCaret, 'typing');
  };

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (composingRef.current || ev.nativeEvent.isComposing) return;
    const mod = ev.metaKey || ev.ctrlKey;
    const curRaw = lastRawRef.current;
    const { start, end } = selRef.current;

    if (mod && !ev.altKey) {
      const k = ev.key.toLowerCase();
      const code = ev.code;
      const state: MarkdownEditState = {
        value: curRaw,
        selectionStart: start,
        selectionEnd: end,
      };
      if ((k === 'a' || code === 'KeyA') && !ev.shiftKey && !revealHighlightSyntax) {
        const fence =
          inspectActiveCodeFenceBounds(curRaw) ?? inspectActiveMathFenceBounds(curRaw);
        if (fence) {
          ev.preventDefault();
          selRef.current = { start: fence.bodyStart, end: fence.bodyEnd };
          paintDom(curRaw, fence.bodyStart, fence.bodyEnd, true);
          return;
        }
        const heading = inspectActiveHeadingPrefix(curRaw);
        if (heading) {
          ev.preventDefault();
          selRef.current = { start: heading.prefixLen, end: curRaw.length };
          paintDom(curRaw, heading.prefixLen, curRaw.length, true);
          return;
        }
      }
      if (k === 'z' || code === 'KeyZ' || (ev.ctrlKey && !ev.metaKey && !ev.shiftKey && (k === 'y' || code === 'KeyY'))) {
        const isRedo = ev.shiftKey || (!ev.metaKey && ev.ctrlKey && (k === 'y' || code === 'KeyY'));
        if (isRedo && onRedo) {
          ev.preventDefault();
          onRedo();
          return;
        }
        if (!isRedo && onUndo) {
          ev.preventDefault();
          onUndo();
          return;
        }
        ev.preventDefault();
        const hist = ensureUndo();
        const restored = isRedo ? hist.redo() : hist.undo();
        if (restored) {
          lastRawRef.current = restored.raw;
          selRef.current = { start: restored.selStart, end: restored.selEnd };
          paintDom(restored.raw, restored.selStart, restored.selEnd, true);
          onChange(restored.raw, restored.selStart, restored.selEnd, 'boundary');
        }
        return;
      }
      if (readOnly) return;
      if (k === 'b' || code === 'KeyB') {
        ev.preventDefault();
        const n = toggleBold(state);
        applyEdit(n.value, n.selectionStart, n.selectionEnd, 'boundary');
        return;
      }
      if (k === 'i' || code === 'KeyI') {
        ev.preventDefault();
        const n = toggleItalic(state);
        applyEdit(n.value, n.selectionStart, n.selectionEnd, 'boundary');
        return;
      }
      if (k === 'u' || code === 'KeyU') {
        ev.preventDefault();
        const n = ev.shiftKey ? toggleStrikethrough(state) : toggleUnderline(state);
        applyEdit(n.value, n.selectionStart, n.selectionEnd, 'boundary');
        return;
      }
      if ((k === 'm' || code === 'KeyM') && ev.shiftKey) {
        ev.preventDefault();
        const n = toggleHighlight(state);
        applyEdit(n.value, n.selectionStart, n.selectionEnd, 'boundary');
        return;
      }
      if (k === 'd' || code === 'KeyD') {
        ev.preventDefault();
        const n = applyWikiLink(state);
        applyEdit(n.value, n.selectionStart, n.selectionEnd, 'boundary');
        return;
      }
      if ((k === 't' || code === 'KeyT') && !ev.shiftKey) {
        ev.preventDefault();
        const n = toggleTodoList(state);
        applyEdit(n.value, n.selectionStart, n.selectionEnd, 'boundary');
        return;
      }
      if ((k === 'e' || code === 'KeyE') && ev.shiftKey) {
        ev.preventDefault();
        const n = insertFootnote(state, '1');
        applyEdit(n.value, n.selectionStart, n.selectionEnd, 'boundary');
        return;
      }
    }

    if (ev.key === 'Escape') {
      ev.preventDefault();
      onExit?.();
      return;
    }

    if (
      ev.key.startsWith('Arrow') ||
      ev.key === 'Home' ||
      ev.key === 'End'
    ) {
      caretAffinityRef.current = undefined;
    }

    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      const delta = ev.key === 'ArrowLeft' ? -1 : 1;
      const stepped = stepRawHorizontalArrow(
        curRaw,
        start,
        end,
        delta,
        ev.shiftKey,
        undefined,
        { revealMarkSyntax: revealHighlightSyntax },
      );
      if (stepped.handled) {
        ev.preventDefault();
        selRef.current = { start: stepped.selStart, end: stepped.selEnd };
        paintDom(curRaw, stepped.selStart, stepped.selEnd, true);
        return;
      }
    }

    const firstQuote = inspectActiveQuoteLinePrefix(curRaw, 0);
    const fenceBounds = !revealHighlightSyntax
      ? inspectActiveCodeFenceBounds(curRaw) ?? inspectActiveMathFenceBounds(curRaw)
      : null;
    const headingPrefix = !revealHighlightSyntax ? inspectActiveHeadingPrefix(curRaw) : null;
    if (ev.key === 'ArrowUp') {
      const visualUp = isCaretOnVisualLineEdge(elRef.current, 'first');
      const atStartOffset =
        (start === 0 && end === 0) ||
        (fenceBounds !== null &&
          start <= fenceBounds.bodyStart &&
          end <= fenceBounds.bodyStart) ||
        (headingPrefix !== null &&
          start <= headingPrefix.prefixLen &&
          end <= headingPrefix.prefixLen) ||
        (firstQuote !== null &&
          start <= firstQuote.prefixLen &&
          end <= firstQuote.prefixLen);
      if (visualUp.measured ? visualUp.onEdge : atStartOffset) {
        ev.preventDefault();
        onNavigateBlock?.(-1, visualUp.caretX);
        return;
      }
    }
    if (ev.key === 'ArrowDown') {
      const visualDown = isCaretOnVisualLineEdge(elRef.current, 'last');
      const clsNow = activeBlockClass(curRaw);
      // Code blocks use `white-space: pre` (no soft-wrap), so last logical line is reliably the bottom edge
      // even if Chromium collapses `getClientRects()` on trailing ZWSP blank lines. Math blocks apply the same
      // safeguard when on an empty/trailing blank line or when DOM line rects cannot be measured.
      const atCodeLastLogicalLine =
        clsNow === 'code' &&
        fenceBounds !== null &&
        !curRaw.slice(end, fenceBounds.bodyEnd).includes('\n');
      const atMathTrailingLastLine =
        clsNow === 'math' &&
        fenceBounds !== null &&
        !curRaw.slice(end, fenceBounds.bodyEnd).includes('\n') &&
        (!visualDown.measured ||
          fenceBounds.bodyStart === fenceBounds.bodyEnd ||
          curRaw.slice(fenceBounds.bodyStart, end).endsWith('\n'));
      const atEndOffset =
        end >= curRaw.length || (fenceBounds !== null && end >= fenceBounds.bodyEnd);
      if (
        atCodeLastLogicalLine ||
        atMathTrailingLastLine ||
        (visualDown.measured ? visualDown.onEdge : atEndOffset)
      ) {
        ev.preventDefault();
        onNavigateBlock?.(1, visualDown.caretX);
        return;
      }
    }

    if (readOnly) return;

    if (ev.key === 'Tab' && !mod && !ev.altKey) {
      const indented = indentMarkdown(
        { value: curRaw, selectionStart: start, selectionEnd: end },
        ev.shiftKey,
      );
      if (indented.handled) {
        ev.preventDefault();
        applyEdit(
          indented.state.value,
          indented.state.selectionStart,
          indented.state.selectionEnd,
          'boundary',
        );
        return;
      }
    }

    if (ev.key === 'Backspace') {
      ev.preventDefault();
      if (start === 0 && end === 0 && onMergeWithPrev) {
        onMergeWithPrev(curRaw);
        return;
      }
      const revealOpt = { revealMarkSyntax: revealHighlightSyntax };
      const next = mod
        ? applyLiveDeleteLineBackward(curRaw, start, end, revealOpt)
        : ev.altKey
          ? applyLiveDeleteWordBackward(curRaw, start, end, revealOpt)
          : applyLiveBackspace(curRaw, start, end, revealOpt);
      if (next.raw === curRaw && next.selStart === start && next.selEnd === end) return;
      applyEdit(next.raw, next.selStart, next.selEnd, 'boundary');
      return;
    }

    if (ev.key === 'Delete') {
      ev.preventDefault();
      if (!ev.altKey && start === end && end >= curRaw.length && !fenceBounds && onDeleteAtEnd?.(curRaw)) {
        return;
      }
      const revealOpt = { revealMarkSyntax: revealHighlightSyntax };
      const next = ev.altKey
        ? applyLiveDeleteWordForward(curRaw, start, end, revealOpt)
        : applyLiveDeleteForward(curRaw, start, end, revealOpt);
      if (next.raw === curRaw && next.selStart === start && next.selEnd === end) return;
      applyEdit(next.raw, next.selStart, next.selEnd, 'boundary');
      return;
    }

    const cls = activeBlockClass(curRaw);
    if (ev.key === 'Enter' && (cls === 'code' || cls === 'math')) {
      ev.preventDefault();
      if (mod && !ev.altKey && !ev.shiftKey && (onInsertLineBelow || onNavigateBlock)) {
        if (onInsertLineBelow) onInsertLineBelow();
        else onNavigateBlock?.(1);
        return;
      }
      if (fenceBounds) {
        const s = Math.max(fenceBounds.bodyStart, Math.min(start, fenceBounds.bodyEnd));
        const e = Math.max(s, Math.min(end, fenceBounds.bodyEnd));
        // Pressing plain Enter on a trailing empty line at the bottom of a fenced code/math block
        // trims that empty line and cleanly exits into a new line below the block (Shift+Enter stays inside).
        if (
          !ev.shiftKey &&
          s === e &&
          s >= fenceBounds.bodyEnd &&
          onInsertLineBelow &&
          !('isSingleLine' in fenceBounds && fenceBounds.isSingleLine)
        ) {
          const bodySlice = curRaw.slice(fenceBounds.bodyStart, fenceBounds.bodyEnd);
          if (bodySlice.endsWith('\n')) {
            const trimmedEnd = fenceBounds.bodyEnd - 1;
            const trimmedRaw = curRaw.slice(0, trimmedEnd) + curRaw.slice(fenceBounds.bodyEnd);
            onInsertLineBelow(trimmedRaw);
            return;
          }
        }
        const isSingleMath = cls === 'math' && 'isSingleLine' in fenceBounds && fenceBounds.isSingleLine;
        if (isSingleMath) {
          const inner = curRaw.slice(fenceBounds.bodyStart, s) + '\n' + curRaw.slice(e, fenceBounds.bodyEnd);
          const nextRaw = `$$\n${inner}\n$$`;
          const caret = 3 + (s - fenceBounds.bodyStart) + 1;
          applyEdit(nextRaw, caret, caret, 'boundary');
          return;
        }
        const extra = fenceBounds.closeNeedsLeadingNewline ? '\n\n' : '\n';
        if (!fenceBounds.hasClosingFence) {
          const closeMarker = 'marker' in fenceBounds ? fenceBounds.marker : '$$';
          const needsFirstNl = s === curRaw.length && !curRaw.includes('\n');
          const tail = curRaw.slice(e);
          const nextRaw = needsFirstNl
            ? `${curRaw}\n\n${closeMarker}`
            : `${curRaw.slice(0, s)}\n${tail}\n${closeMarker}`;
          const caret = s + 1;
          applyEdit(nextRaw, caret, caret, 'boundary');
          return;
        }
        const nextRaw = curRaw.slice(0, s) + extra + curRaw.slice(e);
        const caret = s + 1;
        applyEdit(nextRaw, caret, caret, 'boundary');
        return;
      }
      if (cls === 'math') {
        const mathRawBounds = inspectActiveMathFenceBounds(curRaw);
        if (mathRawBounds?.isSingleLine) {
          const inner =
            curRaw.slice(mathRawBounds.bodyStart, Math.max(mathRawBounds.bodyStart, Math.min(start, mathRawBounds.bodyEnd))) +
            '\n' +
            curRaw.slice(Math.max(mathRawBounds.bodyStart, Math.min(end, mathRawBounds.bodyEnd)), mathRawBounds.bodyEnd);
          const nextRaw = `$$\n${inner}\n$$`;
          const caret = 3 + Math.max(0, start - mathRawBounds.bodyStart) + 1;
          applyEdit(nextRaw, caret, caret, 'boundary');
          return;
        }
        const nextRaw = curRaw.slice(0, start) + '\n' + curRaw.slice(end);
        const caret = start + 1;
        applyEdit(nextRaw, caret, caret, 'boundary');
        return;
      }
      if (
        cls === 'code' &&
        !ev.shiftKey &&
        start === end &&
        end === curRaw.length &&
        /(?:^|\n)(?: {4}|\t)$/.test(curRaw)
      ) {
        const trimmedRaw = curRaw.replace(/(?:^|\n)(?: {4}|\t)$/, '');
        if (trimmedRaw.length === 0) {
          applyEdit('', 0, 0, 'boundary');
          return;
        }
        if (onInsertLineBelow) {
          onInsertLineBelow(trimmedRaw);
          return;
        }
      }
      const nextRaw = curRaw.slice(0, start) + '\n    ' + curRaw.slice(end);
      const caret = start + 5;
      applyEdit(nextRaw, caret, caret, 'boundary');
      return;
    }

    const isListCls = cls === 'list' || cls === 'ol' || cls === 'todo';
    if (ev.key === 'Enter' && ev.shiftKey) {
      ev.preventDefault();
      if (inspectActiveQuoteLinePrefix(curRaw, 0)) {
        const insertion = '\n> ';
        const nextRaw = curRaw.slice(0, start) + insertion + curRaw.slice(end);
        const caret = start + insertion.length;
        applyEdit(nextRaw, caret, caret, 'boundary');
        return;
      }
      if (cls && /^h[1-6]$/.test(cls) && onSplitBlock) {
        if (headingPrefix && start === end && start <= headingPrefix.prefixLen) {
          onSplitBlock('', curRaw);
          return;
        }
        onSplitBlock(curRaw.slice(0, start), curRaw.slice(end));
        return;
      }
      const insertion = isListCls ? '\n  ' : '\n';
      const nextRaw = curRaw.slice(0, start) + insertion + curRaw.slice(end);
      const caret = start + insertion.length;
      applyEdit(nextRaw, caret, caret, 'boundary');
      return;
    }

    if (ev.key === 'Enter' && !ev.shiftKey && isListCls && start === end) {
      const cont = continueListOnEnter({ value: curRaw, selectionStart: start, selectionEnd: end });
      if (cont.handled) {
        ev.preventDefault();
        // Exiting an empty list item (value shrinks) leaves the list cleanly instead of keeping a trailing newline.
        if (cont.state.value.length < curRaw.length) {
          const lineStart = curRaw.lastIndexOf('\n', start - 1) + 1;
          let lineEnd = curRaw.indexOf('\n', start);
          if (lineEnd < 0) lineEnd = curRaw.length;
          const before = curRaw.slice(0, lineStart).replace(/\n$/, '');
          const after = curRaw.slice(lineEnd).replace(/^\n/, '');
          if (before.length === 0 && after.length === 0) {
            applyEdit('', 0, 0, 'boundary');
          } else if (before.length === 0) {
            applyEdit(after, 0, 0, 'boundary');
          } else if (onSplitBlock) {
            onSplitBlock(before, after);
          } else {
            applyEdit(cont.state.value, cont.state.selectionStart, cont.state.selectionEnd, 'boundary');
          }
          return;
        }
        applyEdit(cont.state.value, cont.state.selectionStart, cont.state.selectionEnd, 'boundary');
        return;
      }
    }

    if (ev.key === 'Enter' && !ev.shiftKey && cls === 'quote' && start === end) {
      const lineStart = curRaw.lastIndexOf('\n', start - 1) + 1;
      let lineEnd = curRaw.indexOf('\n', start);
      if (lineEnd < 0) lineEnd = curRaw.length;
      const curLine = curRaw.slice(lineStart, lineEnd);
      if (/^\s{0,3}>\s?$/.test(curLine)) {
        ev.preventDefault();
        const before = curRaw.slice(0, lineStart).replace(/\n$/, '');
        const after = curRaw.slice(lineEnd).replace(/^\n/, '');
        if (before.length === 0 && after.length === 0) {
          applyEdit('', 0, 0, 'boundary');
        } else if (before.length === 0) {
          applyEdit(after, 0, 0, 'boundary');
        } else if (onSplitBlock) {
          onSplitBlock(before, after);
        } else {
          applyEdit(`${before}\n${after}`, before.length, before.length, 'boundary');
        }
        return;
      }
    }

    if (ev.key === 'Enter' && !ev.shiftKey && onSplitBlock) {
      ev.preventDefault();
      if (
        start === end &&
        ((headingPrefix && start <= headingPrefix.prefixLen) ||
          (firstQuote && !revealHighlightSyntax && start <= firstQuote.prefixLen))
      ) {
        onSplitBlock('', curRaw, 'block');
        return;
      }
      const left = curRaw.slice(0, start);
      const right = curRaw.slice(end);
      onSplitBlock(left, right, cls === null ? 'paragraph' : 'block');
    }
  };

  return (
    <div
      ref={elRef}
      role="textbox"
      aria-multiline="true"
      aria-label={labels.emptyBlockAria}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      className="qe-active"
      data-md-block-active-input=""
      data-placeholder={placeholder ?? labels.placeholder}
      data-empty={raw.length === 0 ? 'true' : 'false'}
      onInput={(ev) => handleInput(ev)}
      onKeyDown={handleKeyDown}
      onClick={(ev) => {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return;
        const anchor = (ev.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[data-anchor="1"]');
        const href = anchor?.getAttribute('href') ?? '';
        if (anchor && href.startsWith('#')) {
          ev.preventDefault();
          ev.stopPropagation();
          scrollToHeadingSlug(anchor, href);
        }
      }}
      onMouseUp={() => {
        caretAffinityRef.current = undefined;
        syncSelectionFromDom();
      }}
      onKeyUp={(ev) => {
        if (
          ev.key.startsWith('Arrow') ||
          ev.key === 'Home' ||
          ev.key === 'End' ||
          ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'a')
        ) {
          syncSelectionFromDom();
        }
      }}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
        const queued = queuedRemoteRef.current;
        queuedRemoteRef.current = null;
        if (queued !== null && queued !== lastRawRef.current) {
          if (consumeStaleEcho(queued) === 'stale') {
            handleInput();
            return;
          }
          const remapped = remapSelectionAcrossTextChange(
            lastRawRef.current,
            queued,
            selRef.current,
          );
          lastRawRef.current = queued;
          selRef.current = remapped;
          paintDom(queued, remapped.start, remapped.end, true);
          return;
        }
        handleInput();
      }}
      onPaste={(ev) => {
        if (readOnly) return;
        const images = extractClipboardImageFiles(ev.clipboardData);
        if (images.length > 0 && onPasteImages) {
          ev.preventDefault();
          ev.stopPropagation();
          onPasteImages(images, { ...selRef.current });
          return;
        }
        ev.preventDefault();
        const rawText = ev.clipboardData.getData('text/plain');
        if (!rawText) return;
        const text = rawText.replace(/\r\n?/g, '\n');
        const curRaw = lastRawRef.current;
        const fence = !revealHighlightSyntax
          ? inspectActiveCodeFenceBounds(curRaw) ?? inspectActiveMathFenceBounds(curRaw)
          : null;
        const s = fence
          ? Math.max(fence.bodyStart, Math.min(selRef.current.start, fence.bodyEnd))
          : selRef.current.start;
        const e = fence
          ? Math.max(s, Math.min(selRef.current.end, fence.bodyEnd))
          : selRef.current.end;
        const extra =
          fence?.closeNeedsLeadingNewline && s === fence.bodyStart && e === fence.bodyEnd
            ? `${text}\n`
            : text;
        const nextRaw = curRaw.slice(0, s) + extra + curRaw.slice(e);
        const caret = s + text.length;
        applyEdit(nextRaw, caret, caret, 'boundary');
      }}
    />
  );
}
