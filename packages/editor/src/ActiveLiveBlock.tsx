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
  classifyBlock,
  compileActiveBlockSegments,
  escalateFencedBlock,
  formatPasteForIndentedCode,
  indentMarkdown,
  insertFootnote,
  inspectActiveCodeFenceBounds,
  inspectActiveHeadingPrefix,
  inspectActiveMathFenceBounds,
  inspectActiveQuoteLinePrefix,
  isOpeningFenceDraftLine,
  slugifyHeading,
  stepRawHorizontalArrow,
  toggleBold,
  toggleHighlight,
  toggleItalic,
  toggleStrikethrough,
  toggleTodoList,
  toggleUnderline,
  type ActiveDomNode,
  type FenceInputRuleResult,
  type MarkdownEditState,
} from '@qipao/markdown';
import { remapSelectionAcrossTextChange } from '@qipao/collab';
import { mergeThreeWayText } from './editor/model/doc-blocks.ts';
import { DEFAULT_EDITOR_LABELS, type EditorLabels } from './types.ts';
import { renderKatexLazy } from './elements/tier1-loaders.tsx';
import {
  hasPrimaryCommandModifier,
  isCaretOnVisualLineEdge,
  isMacCocoaControlMovement,
  isPlainCollapsedVerticalArrow,
  normalizeTextSelection,
  readDirectedSelectionFromDom,
  readDomTextOffset,
  restoreDomSelectionInElement,
} from './editor/dom/selection-controller.ts';
import { ensureCaretVisibleInViewport } from './editor/dom/caret-viewport.ts';
import { extractBlockCutSlice, extractBlockMarkdownSlice } from './editor/model/clipboard-markdown.ts';
import { readMarkdownFromClipboardData, writeMarkdownToClipboardData } from './editor/dom/clipboard-selection.ts';
import { resolveBlockEnterAction, resolveBlockTabAction } from './editor/model/block-behaviors.ts';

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
  /** Show raw single-line opening fence draft (` ```ts `) while user types language before pressing Enter. */
  isFenceDraft?: boolean;
  labels?: EditorLabels;
  placeholder?: string;
  readOnly?: boolean;
  onChange: (nextRaw: string, selStart: number, selEnd: number, undoKind?: 'typing' | 'boundary') => void;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
  onSplitBlock?: (leftRaw: string, rightRaw: string, kind?: 'paragraph' | 'block') => void;
  /** Open an unpersisted clean paragraph gap between `beforeRaw` and `afterRaw` (middle list/quote exit). */
  onSplitWithEmptyGap?: (beforeRaw: string, afterRaw: string) => void;
  /** Handle auto-closing fence InputRule (` ``` `, ` ```ts `, `~~~`, `$$`) on Enter. */
  onFenceInputRule?: (rule: FenceInputRuleResult) => void;
  onMergeWithPrev?: (tailRaw: string) => void;
  /** Handle forward Delete when caret is collapsed at the end of a non-fenced block. Returns true if handled. */
  onDeleteAtEnd?: (curRaw: string) => boolean;
  onNavigateBlock?: (dir: -1 | 1, caretX?: number) => void;
  /** Exit block and open an empty paragraph line directly beneath it (optionally replacing current raw). */
  onInsertLineBelow?: (trimmedRaw?: string) => void;
  /** Exit block and open an empty paragraph line directly above it (including index === 0). */
  onInsertLineAbove?: () => void;
  onExit?: () => void;
  onWikiQuery?: (query: string | null) => void;
  onSelectionSync?: (start: number, end: number) => void;
  ariaControls?: string;
  ariaActiveDescendant?: string;
  onPreKeyDown?: (ev: React.KeyboardEvent<HTMLDivElement>) => boolean;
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
        renderKatexLazy(decor, node.mathTex ?? node.text, false);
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
      } else if (node.tag === 'span' && node.textColor) {
        el.setAttribute('data-text-color', node.textColor);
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

function mapRawOffsetToVis(
  rawOffset: number,
  leaves: VisibleLeafSpan[],
  zwspAnchors: ReadonlyArray<{ visOffset: number; rawOffset: number }>,
): number | null {
  for (const a of zwspAnchors) {
    if (a.rawOffset === rawOffset) return a.visOffset;
  }
  for (const leaf of leaves) {
    if (rawOffset >= leaf.rawStart && rawOffset <= leaf.rawEnd) {
      return leaf.visStart + (rawOffset - leaf.rawStart);
    }
  }
  return null;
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

/**
 * Extract plain visible text from a contentEditable host without doubling `<div><br></div>`
 * empty lines inserted by mobile/soft-keyboard Enter handlers.
 */
function readPlainDomText(el: HTMLElement): string {
  let out = '';
  const walk = (node: Node, parentAddedNl: boolean, parentIsSoleBr: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const elem = node as HTMLElement;
    if (elem.hasAttribute('data-md-decor')) return;
    const tag = elem.tagName;
    if (tag === 'BR') {
      if (parentAddedNl && parentIsSoleBr) return;
      out += '\n';
      return;
    }
    const isNestedBlock = elem !== el && (tag === 'DIV' || tag === 'P');
    let addedNl = false;
    if (isNestedBlock && out.length > 0 && !out.endsWith('\n')) {
      out += '\n';
      addedNl = true;
    }
    const meaningfulChildren = Array.from(elem.childNodes).filter((c) => {
      if (c.nodeType === Node.TEXT_NODE) {
        return (c.textContent ?? '').replaceAll('\u200B', '').length > 0;
      }
      if (c.nodeType === Node.ELEMENT_NODE) {
        return !(c as HTMLElement).hasAttribute('data-md-decor');
      }
      return false;
    });
    const isSoleBr =
      meaningfulChildren.length === 1 &&
      meaningfulChildren[0]!.nodeType === Node.ELEMENT_NODE &&
      (meaningfulChildren[0] as HTMLElement).tagName === 'BR';
    for (let i = 0; i < elem.childNodes.length; i += 1) {
      walk(elem.childNodes[i]!, addedNl, isSoleBr);
    }
  };
  walk(el, false, false);
  return out.replaceAll('\u200B', '');
}

export function ActiveLiveBlock({
  raw,
  initialSelStart,
  initialSelEnd,
  syncRev = 0,
  initialCaretAffinity,
  revealHighlightSyntax = false,
  isFenceDraft = false,
  labels = DEFAULT_EDITOR_LABELS,
  placeholder,
  readOnly = false,
  onChange,
  onUndo,
  onRedo,
  onSplitBlock,
  onSplitWithEmptyGap,
  onFenceInputRule,
  onMergeWithPrev,
  onDeleteAtEnd,
  onNavigateBlock,
  onInsertLineBelow,
  onInsertLineAbove,
  onExit,
  onWikiQuery,
  onSelectionSync,
  ariaControls,
  ariaActiveDescendant,
  onPreKeyDown,
  onHeadingLevelDetected,
  onPasteImages,
}: ActiveLiveBlockProps) {
  const elRef = useRef<HTMLDivElement | null>(null);
  // Directed selection: preserves anchor vs focus across Shift+Arrow / backwards drags.
  const selRef = useRef<{ anchor: number; focus: number; start: number; end: number }>({
    anchor: initialSelStart,
    focus: initialSelEnd,
    start: Math.min(initialSelStart, initialSelEnd),
    end: Math.max(initialSelStart, initialSelEnd),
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
  const preComposeRawRef = useRef<string | null>(null);
  const queuedRemoteRef = useRef<string | null>(null);
  const pendingSyncDuringComposeRef = useRef<{
    raw: string;
    selStart: number;
    selEnd: number;
    affinity: 'upstream' | 'downstream' | undefined;
  } | null>(null);
  const pendingLocalEchoesRef = useRef<Array<{ raw: string; ts: number }>>([]);
  const lastSyncRevRef = useRef(syncRev);
  const lastRevealMarkRef = useRef(revealHighlightSyntax);
  const lastFenceDraftRef = useRef(isFenceDraft);
  const caretAffinityRef = useRef<'upstream' | 'downstream' | undefined>(initialCaretAffinity);
  const onWikiQueryRef = useRef(onWikiQuery);
  const onSelectionSyncRef = useRef(onSelectionSync);
  const wikiBlurTimerRef = useRef<number | null>(null);
  const restoringDomSelRef = useRef(false);
  const lastProgrammaticDomSelRef = useRef<{
    anchor: number;
    focus: number;
    start: number;
    end: number;
  } | null>(null);
  useLayoutEffect(() => {
    onWikiQueryRef.current = onWikiQuery;
    onSelectionSyncRef.current = onSelectionSync;
  });
  useEffect(() => {
    return () => {
      if (wikiBlurTimerRef.current !== null) {
        window.clearTimeout(wikiBlurTimerRef.current);
        wikiBlurTimerRef.current = null;
      }
    };
  }, []);

  const setDirectedSel = (anchor: number, focus: number) => {
    const { start, end } = normalizeTextSelection(anchor, focus);
    selRef.current = { anchor, focus, start, end };
  };

  // Ignore delayed prop echoes of our own earlier keystrokes so stale snapshots never yank caret backward.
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

  const paintDom = useCallback(
    (
      nextRaw: string,
      selStart: number,
      selEnd: number,
      restoreCaret: boolean | 'if-changed',
      anchorOffset?: number,
      focusOffset?: number,
      forceDomRepaint = false,
    ) => {
      const el = elRef.current;
      if (!el) return;
      const effectiveReveal =
        revealHighlightSyntax || (isFenceDraft && isOpeningFenceDraftLine(nextRaw) && !nextRaw.includes('\n'));
      const model = compileActiveBlockSegments(nextRaw, selStart, selEnd, {
        revealMarkSyntax: effectiveReveal,
      });
      const cls = isFenceDraft && !nextRaw.includes('\n') ? null : activeBlockClass(nextRaw);
      el.setAttribute('data-block-cls', cls ?? '');
      el.setAttribute('data-empty', nextRaw.length === 0 ? 'true' : 'false');
      el.setAttribute('data-fence-draft', isFenceDraft ? 'true' : 'false');
      const bodyFence =
        !effectiveReveal && (cls === 'code' || cls === 'math')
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

      const domChanged = forceDomRepaint || model.signature !== lastSigRef.current;
      if (domChanged) {
        renderActiveNodesToDom(el, model.nodes);
        lastSigRef.current = model.signature;
        lastVisibleRef.current = collectVisibleSnapshot(model.nodes);
      }

      const shouldRestore =
        restoreCaret === true || (restoreCaret === 'if-changed' && domChanged);
      if (shouldRestore && typeof window !== 'undefined') {
        const aRaw = anchorOffset ?? selRef.current.anchor ?? selStart;
        const fRaw = focusOffset ?? selRef.current.focus ?? selEnd;
        const affinity = caretAffinityRef.current;
        restoringDomSelRef.current = true;
        try {
          if (affinity === 'upstream' && aRaw === fRaw && aRaw > 0) {
            if (document.activeElement !== el) el.focus({ preventScroll: true });
            const selection = window.getSelection();
            const selWithModify = selection as (Selection & {
              modify?: (alter: string, direction: string, granularity: string) => void;
            }) | null;
            let appliedUpstream = false;
            if (selection && selWithModify && typeof selWithModify.modify === 'function') {
              if (restoreDomSelectionInElement(el, Math.max(0, aRaw - 1), Math.max(0, aRaw - 1))) {
                try {
                  selWithModify.modify('move', 'forward', 'lineboundary');
                  if (selection.rangeCount > 0) {
                    const checkRange = selection.getRangeAt(0);
                    if (readDomTextOffset(el, checkRange.startContainer, checkRange.startOffset) === aRaw) {
                      appliedUpstream = true;
                    }
                  }
                } catch {
                  appliedUpstream = false;
                }
              }
            }
            if (!appliedUpstream) {
              restoreDomSelectionInElement(el, aRaw, fRaw);
            }
          } else {
            restoreDomSelectionInElement(el, aRaw, fRaw);
          }
          lastProgrammaticDomSelRef.current = readDirectedSelectionFromDom(el);
        } finally {
          restoringDomSelRef.current = false;
        }
      }
    },
    [isFenceDraft, onHeadingLevelDetected, revealHighlightSyntax],
  );

  // Sync live DOM selection via `document.selectionchange` (scoped strictly to this host & non-composing).
  useEffect(() => {
    const onSelectionChange = () => {
      if (composingRef.current || restoringDomSelRef.current) return;
      const el = elRef.current;
      if (!el || document.activeElement !== el) return;
      const live = readDirectedSelectionFromDom(el);
      if (!live) return;
      const prevProg = lastProgrammaticDomSelRef.current;
      if (
        prevProg &&
        prevProg.start === live.start &&
        prevProg.end === live.end &&
        prevProg.anchor === live.anchor &&
        prevProg.focus === live.focus
      ) {
        lastProgrammaticDomSelRef.current = null;
        return;
      }
      lastProgrammaticDomSelRef.current = null;
      setDirectedSel(live.anchor, live.focus);
      onSelectionSyncRef.current?.(live.start, live.end);
      onWikiQueryRef.current?.(extractWikiQueryAtCaret(lastRawRef.current, live.end));
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, []);

  // Initial mount, forced parent sync (undo/redo/bottom-click caret restore), & external remote updates.
  useLayoutEffect(() => {
    if (readOnly && composingRef.current) {
      composingRef.current = false;
      queuedRemoteRef.current = null;
      pendingSyncDuringComposeRef.current = null;
      preComposeRawRef.current = null;
      pendingLocalEchoesRef.current = [];
      lastSyncRevRef.current = syncRev;
      lastRawRef.current = raw;
      lastSeenRawPropRef.current = raw;
      const clampedStart = Math.max(0, Math.min(selRef.current.start, raw.length));
      const clampedEnd = Math.max(clampedStart, Math.min(selRef.current.end, raw.length));
      selRef.current = {
        start: clampedStart,
        end: clampedEnd,
        anchor: clampedStart,
        focus: clampedEnd,
      };
      paintDom(raw, clampedStart, clampedEnd, false, undefined, undefined, true);
      return;
    }
    const revealChanged = revealHighlightSyntax !== lastRevealMarkRef.current;
    lastRevealMarkRef.current = revealHighlightSyntax;
    const draftChanged = isFenceDraft !== lastFenceDraftRef.current;
    lastFenceDraftRef.current = isFenceDraft;
    if (syncRev !== lastSyncRevRef.current) {
      if (composingRef.current) {
        lastSyncRevRef.current = syncRev;
        pendingSyncDuringComposeRef.current = {
          raw,
          selStart: initialSelStart,
          selEnd: initialSelEnd,
          affinity: initialCaretAffinity,
        };
        queuedRemoteRef.current = raw;
        return;
      }
      lastSyncRevRef.current = syncRev;
      pendingSyncDuringComposeRef.current = null;
      lastSeenRawPropRef.current = raw;
      pendingLocalEchoesRef.current = [];
      queuedRemoteRef.current = null;
      lastRawRef.current = raw;
      setDirectedSel(initialSelStart, initialSelEnd);
      caretAffinityRef.current = initialCaretAffinity;
      paintDom(raw, initialSelStart, initialSelEnd, true, initialSelStart, initialSelEnd);
      ensureCaretVisibleInViewport(elRef.current);
      return;
    }
    if ((revealChanged || draftChanged) && lastSigRef.current !== '') {
      paintDom(lastRawRef.current, selRef.current.start, selRef.current.end, true);
      return;
    }
    const propChanged = raw !== lastSeenRawPropRef.current;
    lastSeenRawPropRef.current = raw;
    if (raw === lastRawRef.current && lastSigRef.current !== '') {
      if (composingRef.current) {
        pendingSyncDuringComposeRef.current = null;
        queuedRemoteRef.current = null;
      }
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
      { start: selRef.current.start, end: selRef.current.end },
    );
    lastRawRef.current = raw;
    setDirectedSel(remapped.start, remapped.end);
    paintDom(raw, remapped.start, remapped.end, true, remapped.start, remapped.end);
  }, [raw, syncRev, readOnly, initialCaretAffinity, revealHighlightSyntax, isFenceDraft, initialSelStart, initialSelEnd, paintDom, consumeStaleEcho]);

  // Initial focus + caret lock on mount (only re-asserts on next frame when focus dropped).
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    paintDom(lastRawRef.current, selRef.current.start, selRef.current.end, true);
    ensureCaretVisibleInViewport(el);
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
    selAnchor: number,
    selFocus: number,
    undoKind: 'typing' | 'boundary',
  ) => {
    caretAffinityRef.current = undefined;
    const { start, end } = normalizeTextSelection(selAnchor, selFocus);
    lastRawRef.current = nextRaw;
    setDirectedSel(selAnchor, selFocus);
    const now = Date.now();
    pendingLocalEchoesRef.current = [
      ...pendingLocalEchoesRef.current.filter((item) => now - item.ts < 800).slice(-63),
      { raw: nextRaw, ts: now },
    ];
    paintDom(nextRaw, start, end, true, selAnchor, selFocus);
    ensureCaretVisibleInViewport(elRef.current);
    onWikiQuery?.(extractWikiQueryAtCaret(nextRaw, end));
    onChange(nextRaw, start, end, undoKind);
  };

  const syncSelectionFromDom = () => {
    if (composingRef.current) return;
    const live = readDirectedSelectionFromDom(elRef.current);
    if (!live) return;
    setDirectedSel(live.anchor, live.focus);
    onSelectionSync?.(live.start, live.end);
    // Only restore DOM if syntax reveal changed the rendered structure; preserve live backward selections.
    paintDom(lastRawRef.current, live.start, live.end, 'if-changed', live.anchor, live.focus);
    onWikiQuery?.(extractWikiQueryAtCaret(lastRawRef.current, live.end));
  };

  const computeNewRawFromDom = (): { nextRaw: string; nextCaret: number } | null => {
    const el = elRef.current;
    if (!el) return null;
    const newVis = readPlainDomText(el);
    const prevRaw = lastRawRef.current;
    const { text: oldVis, leaves, zwspAnchors } = lastVisibleRef.current;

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
      return null;
    }

    const fence = !revealHighlightSyntax && !isFenceDraft
      ? inspectActiveCodeFenceBounds(prevRaw) ?? inspectActiveMathFenceBounds(prevRaw)
      : null;
    const isPureInsert = visDelStart === visDelEnd;
    let rawDelStart: number;

    if (isPureInsert && leaves.length === 0 && zwspAnchors.length > 0) {
      const caretAnchor = zwspAnchors.find((a) => a.rawOffset === selRef.current.start);
      rawDelStart = (caretAnchor ?? zwspAnchors[0]!).rawOffset;
    } else if (isPureInsert && selRef.current.start === selRef.current.end) {
      const preRaw = selRef.current.start;
      const preVis = mapRawOffsetToVis(preRaw, leaves, zwspAnchors);
      const matchesPreCaret =
        preVis !== null &&
        oldVis.slice(0, preVis) + inserted + oldVis.slice(preVis) === newVis;
      if (matchesPreCaret) {
        rawDelStart = preRaw;
      } else {
        rawDelStart = mapVisOffsetToRaw(
          visDelStart,
          leaves,
          prevRaw.length,
          visDelStart === 0 ? 'end' : 'start',
        );
        const matchingAnchors = zwspAnchors.filter(
          (a) => a.visOffset === visDelStart && a.rawOffset > rawDelStart,
        );
        if (matchingAnchors.length > 0) {
          const caretAnchor = matchingAnchors.find((a) => a.rawOffset === selRef.current.start);
          rawDelStart = (caretAnchor ?? matchingAnchors[matchingAnchors.length - 1]!).rawOffset;
        }
      }
    } else {
      rawDelStart = mapVisOffsetToRaw(
        visDelStart,
        leaves,
        prevRaw.length,
        isPureInsert && visDelStart === 0 ? 'end' : 'start',
      );
      if (isPureInsert) {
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
    let nextRaw = prevRaw.slice(0, safeStart) + effectiveInsert + prevRaw.slice(safeEnd);
    let nextCaret = safeStart + inserted.length;

    if (fence && 'marker' in fence && activeBlockClass(prevRaw) === 'code') {
      const escalated = escalateFencedBlock(nextRaw);
      if (escalated.changed) {
        nextRaw = escalated.raw;
        nextCaret += escalated.deltaStart;
      }
    }
    return { nextRaw, nextCaret };
  };

  const applyComposedCommitWithQueuedRemote = (
    queued: string,
    baseRaw: string,
    pendingSync?: {
      raw: string;
      selStart: number;
      selEnd: number;
      affinity: 'upstream' | 'downstream' | undefined;
    } | null,
  ) => {
    const localCommit = computeNewRawFromDom();
    if (consumeStaleEcho(queued) === 'stale') {
      if (localCommit) applyEdit(localCommit.nextRaw, localCommit.nextCaret, localCommit.nextCaret, 'typing');
      return;
    }
    if (localCommit && localCommit.nextRaw !== baseRaw) {
      const merged = mergeThreeWayText(baseRaw, queued, localCommit.nextRaw);
      const remapped = remapSelectionAcrossTextChange(localCommit.nextRaw, merged, {
        start: localCommit.nextCaret,
        end: localCommit.nextCaret,
      });
      applyEdit(merged, remapped.start, remapped.end, 'typing');
      return;
    }
    const nextSel = pendingSync
      ? { start: pendingSync.selStart, end: pendingSync.selEnd }
      : remapSelectionAcrossTextChange(
          lastRawRef.current,
          queued,
          { start: selRef.current.start, end: selRef.current.end },
        );
    lastRawRef.current = queued;
    lastSeenRawPropRef.current = queued;
    if (pendingSync) caretAffinityRef.current = pendingSync.affinity;
    setDirectedSel(nextSel.start, nextSel.end);
    paintDom(queued, nextSel.start, nextSel.end, true, nextSel.start, nextSel.end, true);
  };

  const handleInput = (ev?: React.FormEvent<HTMLDivElement>) => {
    const nativeInput = ev?.nativeEvent as InputEvent | undefined;
    if (composingRef.current && nativeInput && !nativeInput.isComposing) {
      composingRef.current = false;
      const queued = queuedRemoteRef.current;
      queuedRemoteRef.current = null;
      const pendingSync = pendingSyncDuringComposeRef.current;
      pendingSyncDuringComposeRef.current = null;
      const baseRaw = preComposeRawRef.current ?? lastRawRef.current;
      preComposeRawRef.current = null;
      if (readOnly) {
        const authRaw = pendingSync?.raw ?? queued ?? lastRawRef.current;
        const s = pendingSync ? pendingSync.selStart : selRef.current.start;
        const e = pendingSync ? pendingSync.selEnd : selRef.current.end;
        if (pendingSync) caretAffinityRef.current = pendingSync.affinity;
        lastRawRef.current = authRaw;
        lastSeenRawPropRef.current = authRaw;
        setDirectedSel(s, e);
        paintDom(authRaw, s, e, true, s, e, true);
        return;
      }
      if (queued !== null && queued !== baseRaw) {
        applyComposedCommitWithQueuedRemote(queued, baseRaw, pendingSync);
        return;
      }
      if (pendingSync !== null) {
        const localCommit = computeNewRawFromDom();
        if (localCommit && localCommit.nextRaw !== baseRaw) {
          applyEdit(localCommit.nextRaw, localCommit.nextCaret, localCommit.nextCaret, 'typing');
          return;
        }
        lastRawRef.current = pendingSync.raw;
        lastSeenRawPropRef.current = pendingSync.raw;
        caretAffinityRef.current = pendingSync.affinity;
        setDirectedSel(pendingSync.selStart, pendingSync.selEnd);
        paintDom(
          pendingSync.raw,
          pendingSync.selStart,
          pendingSync.selEnd,
          true,
          pendingSync.selStart,
          pendingSync.selEnd,
          true,
        );
        return;
      }
    }
    if (composingRef.current || readOnly) return;
    const computed = computeNewRawFromDom();
    if (!computed) return;
    applyEdit(computed.nextRaw, computed.nextCaret, computed.nextCaret, 'typing');
  };

  const executeEnter = (ev: {
    shiftKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
  }): boolean => {
    const curRaw = lastRawRef.current;
    const { start, end } = selRef.current;
    const effectiveReveal =
      revealHighlightSyntax || (isFenceDraft && isOpeningFenceDraftLine(curRaw) && !curRaw.includes('\n'));
    const fenceBounds = !effectiveReveal
      ? inspectActiveCodeFenceBounds(curRaw) ?? inspectActiveMathFenceBounds(curRaw)
      : null;
    const headingPrefix = !effectiveReveal ? inspectActiveHeadingPrefix(curRaw) : null;
    const firstQuote = inspectActiveQuoteLinePrefix(curRaw, 0);

    const action = resolveBlockEnterAction({
      curRaw,
      start,
      end,
      shiftKey: ev.shiftKey,
      metaKey: ev.metaKey,
      ctrlKey: ev.ctrlKey,
      altKey: ev.altKey,
      fenceBounds,
      headingPrefix,
      firstQuote,
      revealHighlightSyntax: effectiveReveal,
      isFenceDraft,
      hasInsertLineBelow: Boolean(onInsertLineBelow || onNavigateBlock),
      hasInsertLineAbove: Boolean(onInsertLineAbove),
      hasSplitBlock: Boolean(onSplitBlock),
      hasSplitWithEmptyGap: Boolean(onSplitWithEmptyGap),
      hasFenceInputRule: Boolean(onFenceInputRule),
    });

    switch (action.type) {
      case 'none':
        return false;
      case 'edit':
        applyEdit(action.raw, action.selStart, action.selEnd, 'boundary');
        return true;
      case 'insertBelow':
        if (onInsertLineBelow) onInsertLineBelow(action.trimmedRaw);
        else onNavigateBlock?.(1);
        return true;
      case 'insertAbove':
        onInsertLineAbove?.();
        return true;
      case 'splitBlock':
        onSplitBlock?.(action.left, action.right, action.kind);
        return true;
      case 'splitWithEmptyGap':
        onSplitWithEmptyGap?.(action.before, action.after);
        return true;
      case 'fenceInputRule':
        onFenceInputRule?.(action.rule);
        return true;
    }
  };

  const handleBeforeInput = (ev: React.FormEvent<HTMLDivElement>) => {
    if (readOnly || composingRef.current) return;
    const native = ev.nativeEvent as InputEvent | undefined;
    if (!native || native.isComposing) return;
    if (native.inputType === 'insertParagraph' || native.inputType === 'insertLineBreak') {
      const live = readDirectedSelectionFromDom(elRef.current);
      if (live) setDirectedSel(live.anchor, live.focus);
      const handled = executeEnter({
        shiftKey: native.inputType === 'insertLineBreak',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
      });
      if (handled) {
        ev.preventDefault();
      }
    }
  };

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (composingRef.current || ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229) return;

    // Synchronous real-time DOM selection sync at keydown entry fixes rapid key overlap
    // (e.g. pressing Enter before an arrow key releases, or Cocoa Ctrl+ movement),
    // and keeps `onPreKeyDown` consumers (e.g. wiki-link commit) synced to the live caret.
    const liveSel = readDirectedSelectionFromDom(elRef.current);
    if (liveSel) {
      setDirectedSel(liveSel.anchor, liveSel.focus);
      onSelectionSync?.(liveSel.start, liveSel.end);
    }

    if (onPreKeyDown?.(ev)) return;

    // Never hijack macOS Cocoa native caret movements (`Ctrl+A/E/N/P/F/B/D/H/K`).
    if (isMacCocoaControlMovement(ev)) {
      caretAffinityRef.current = undefined;
      return;
    }

    const mod = hasPrimaryCommandModifier(ev);
    const curRaw = lastRawRef.current;
    const { anchor, focus, start, end } = selRef.current;
    const effectiveReveal =
      revealHighlightSyntax || (isFenceDraft && isOpeningFenceDraftLine(curRaw) && !curRaw.includes('\n'));

    if (mod && !ev.altKey) {
      const k = ev.key.toLowerCase();
      const code = ev.code;
      const state: MarkdownEditState = {
        value: curRaw,
        selectionStart: start,
        selectionEnd: end,
      };
      if ((k === 'a' || code === 'KeyA') && !ev.shiftKey && !effectiveReveal) {
        const fence =
          inspectActiveCodeFenceBounds(curRaw) ?? inspectActiveMathFenceBounds(curRaw);
        if (fence) {
          ev.preventDefault();
          setDirectedSel(fence.bodyStart, fence.bodyEnd);
          paintDom(curRaw, fence.bodyStart, fence.bodyEnd, true, fence.bodyStart, fence.bodyEnd);
          return;
        }
        const heading = inspectActiveHeadingPrefix(curRaw);
        if (heading) {
          ev.preventDefault();
          setDirectedSel(heading.prefixLen, curRaw.length);
          paintDom(curRaw, heading.prefixLen, curRaw.length, true, heading.prefixLen, curRaw.length);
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

    if (ev.key.startsWith('Arrow') || ev.key === 'Home' || ev.key === 'End') {
      caretAffinityRef.current = undefined;
    }

    if (!ev.metaKey && !ev.ctrlKey && !ev.altKey && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
      const delta = ev.key === 'ArrowLeft' ? -1 : 1;
      const stepped = stepRawHorizontalArrow(
        curRaw,
        start,
        end,
        delta,
        ev.shiftKey,
        ev.shiftKey ? anchor : undefined,
        { revealMarkSyntax: effectiveReveal },
      );
      if (stepped.handled) {
        ev.preventDefault();
        const nextAnchor = ev.shiftKey ? anchor : stepped.selStart;
        const nextFocus = ev.shiftKey
          ? (stepped.selStart === anchor ? stepped.selEnd : stepped.selStart)
          : stepped.selEnd;
        setDirectedSel(nextAnchor, nextFocus);
        paintDom(curRaw, stepped.selStart, stepped.selEnd, true, nextAnchor, nextFocus);
        ensureCaretVisibleInViewport(elRef.current);
        return;
      }
    }

    const firstQuote = inspectActiveQuoteLinePrefix(curRaw, 0);
    const fenceBounds = !effectiveReveal
      ? inspectActiveCodeFenceBounds(curRaw) ?? inspectActiveMathFenceBounds(curRaw)
      : null;
    const headingPrefix = !effectiveReveal ? inspectActiveHeadingPrefix(curRaw) : null;

    // Strict guard: only plain unmodified collapsed carets may jump across blocks on ArrowUp/ArrowDown!
    if (isPlainCollapsedVerticalArrow(ev, anchor, focus)) {
      if (ev.key === 'ArrowUp') {
        const visualUp = isCaretOnVisualLineEdge(elRef.current, 'first');
        const clsNow = activeBlockClass(curRaw);
        const atCodeFirstLogicalLine =
          clsNow === 'code' &&
          fenceBounds !== null &&
          !curRaw.slice(fenceBounds.bodyStart, start).includes('\n');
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
        if (atCodeFirstLogicalLine || (visualUp.measured ? visualUp.onEdge : atStartOffset)) {
          ev.preventDefault();
          onNavigateBlock?.(-1, visualUp.caretX);
          return;
        }
      }
      if (ev.key === 'ArrowDown') {
        const visualDown = isCaretOnVisualLineEdge(elRef.current, 'last');
        const clsNow = activeBlockClass(curRaw);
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
    }

    if (readOnly) return;

    if (ev.key === 'Tab' && !mod && !ev.altKey) {
      const codeTab = resolveBlockTabAction(curRaw, start, end, ev.shiftKey, fenceBounds);
      if (codeTab) {
        ev.preventDefault();
        applyEdit(codeTab.raw, codeTab.selStart, codeTab.selEnd, 'boundary');
        return;
      }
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
      const revealOpt = { revealMarkSyntax: effectiveReveal };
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
      const revealOpt = { revealMarkSyntax: effectiveReveal };
      const next = ev.altKey
        ? applyLiveDeleteWordForward(curRaw, start, end, revealOpt)
        : applyLiveDeleteForward(curRaw, start, end, revealOpt);
      if (next.raw === curRaw && next.selStart === start && next.selEnd === end) return;
      applyEdit(next.raw, next.selStart, next.selEnd, 'boundary');
      return;
    }

    if (ev.key === 'Enter') {
      const handled = executeEnter({
        shiftKey: ev.shiftKey,
        metaKey: ev.metaKey,
        ctrlKey: ev.ctrlKey,
        altKey: ev.altKey,
      });
      if (handled) {
        ev.preventDefault();
      }
    }
  };

  return (
    <div
      ref={elRef}
      role={ariaControls ? 'combobox' : 'textbox'}
      aria-multiline="true"
      aria-label={raw.length === 0 ? labels.emptyBlockAria : 'Markdown 编辑块'}
      aria-expanded={ariaControls ? true : undefined}
      aria-autocomplete={ariaControls ? 'list' : undefined}
      aria-haspopup={ariaControls ? 'listbox' : undefined}
      aria-controls={ariaControls}
      aria-activedescendant={ariaControls ? ariaActiveDescendant : undefined}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      className="qe-active"
      data-md-block-active-input=""
      data-placeholder={placeholder ?? labels.placeholder}
      data-empty={raw.length === 0 ? 'true' : 'false'}
      onFocus={() => {
        if (wikiBlurTimerRef.current !== null) {
          window.clearTimeout(wikiBlurTimerRef.current);
          wikiBlurTimerRef.current = null;
        }
      }}
      onBlur={(ev) => {
        const rel = ev.relatedTarget as HTMLElement | null;
        if (rel?.closest('.qe-wiki-suggest')) return;
        if (wikiBlurTimerRef.current !== null) {
          window.clearTimeout(wikiBlurTimerRef.current);
        }
        wikiBlurTimerRef.current = window.setTimeout(() => {
          wikiBlurTimerRef.current = null;
          onWikiQueryRef.current?.(null);
        }, 120);
      }}
      onBeforeInput={handleBeforeInput}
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
          isMacCocoaControlMovement(ev) ||
          (hasPrimaryCommandModifier(ev) && ev.key.toLowerCase() === 'a')
        ) {
          syncSelectionFromDom();
          ensureCaretVisibleInViewport(elRef.current);
        }
      }}
      onCompositionStart={() => {
        composingRef.current = true;
        preComposeRawRef.current = lastRawRef.current;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
        const queued = queuedRemoteRef.current;
        queuedRemoteRef.current = null;
        const pendingSync = pendingSyncDuringComposeRef.current;
        pendingSyncDuringComposeRef.current = null;
        const baseRaw = preComposeRawRef.current ?? lastRawRef.current;
        preComposeRawRef.current = null;
        if (readOnly) {
          const authRaw = pendingSync?.raw ?? queued ?? lastRawRef.current;
          const s = pendingSync ? pendingSync.selStart : selRef.current.start;
          const e = pendingSync ? pendingSync.selEnd : selRef.current.end;
          if (pendingSync) caretAffinityRef.current = pendingSync.affinity;
          lastRawRef.current = authRaw;
          lastSeenRawPropRef.current = authRaw;
          setDirectedSel(s, e);
          paintDom(authRaw, s, e, true, s, e, true);
          return;
        }
        if (queued !== null && (queued !== baseRaw || queued !== lastRawRef.current)) {
          applyComposedCommitWithQueuedRemote(queued, baseRaw, pendingSync);
          return;
        }
        if (pendingSync !== null) {
          const localCommit = computeNewRawFromDom();
          if (localCommit && localCommit.nextRaw !== baseRaw) {
            applyEdit(localCommit.nextRaw, localCommit.nextCaret, localCommit.nextCaret, 'typing');
            return;
          }
          lastRawRef.current = pendingSync.raw;
          lastSeenRawPropRef.current = pendingSync.raw;
          caretAffinityRef.current = pendingSync.affinity;
          setDirectedSel(pendingSync.selStart, pendingSync.selEnd);
          paintDom(
            pendingSync.raw,
            pendingSync.selStart,
            pendingSync.selEnd,
            true,
            pendingSync.selStart,
            pendingSync.selEnd,
            true,
          );
          return;
        }
        handleInput();
      }}
      onCopy={(ev) => {
        const el = elRef.current;
        const sel = typeof window !== 'undefined' ? window.getSelection() : null;
        if (!el || !sel || sel.isCollapsed || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return;
        const curRaw = lastRawRef.current;
        const directed = readDirectedSelectionFromDom(el);
        const s = directed ? Math.min(directed.anchor, directed.focus) : selRef.current.start;
        const e = directed ? Math.max(directed.anchor, directed.focus) : selRef.current.end;
        if (s >= e) return;
        const md = extractBlockMarkdownSlice({ ...classifyBlock(curRaw), raw: curRaw }, s, e, 'single');
        ev.preventDefault();
        ev.stopPropagation();
        writeMarkdownToClipboardData(ev.clipboardData, md || curRaw.slice(s, e));
      }}
      onCut={(ev) => {
        if (readOnly) return;
        const el = elRef.current;
        const sel = typeof window !== 'undefined' ? window.getSelection() : null;
        if (!el || !sel || sel.isCollapsed || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return;
        const curRaw = lastRawRef.current;
        const directed = readDirectedSelectionFromDom(el);
        const s = directed ? Math.min(directed.anchor, directed.focus) : selRef.current.start;
        const e = directed ? Math.max(directed.anchor, directed.focus) : selRef.current.end;
        if (s >= e) return;
        const cut = extractBlockCutSlice({ ...classifyBlock(curRaw), raw: curRaw }, s, e);
        ev.preventDefault();
        ev.stopPropagation();
        writeMarkdownToClipboardData(ev.clipboardData, cut.markdown || curRaw.slice(s, e));
        applyEdit(curRaw.slice(0, cut.deleteStart) + curRaw.slice(cut.deleteEnd), cut.deleteStart, cut.deleteStart, 'boundary');
      }}
      onPaste={(ev) => {
        if (readOnly) return;
        const images = extractClipboardImageFiles(ev.clipboardData);
        if (images.length > 0 && onPasteImages) {
          ev.preventDefault();
          ev.stopPropagation();
          onPasteImages(images, { start: selRef.current.start, end: selRef.current.end });
          return;
        }
        ev.preventDefault();
        const text = readMarkdownFromClipboardData(ev.clipboardData);
        if (!text) return;
        const curRaw = lastRawRef.current;
        const cls = activeBlockClass(curRaw);
        const fence = !revealHighlightSyntax && !isFenceDraft
          ? inspectActiveCodeFenceBounds(curRaw) ?? inspectActiveMathFenceBounds(curRaw)
          : null;
        const s = fence
          ? Math.max(fence.bodyStart, Math.min(selRef.current.start, fence.bodyEnd))
          : selRef.current.start;
        const e = fence
          ? Math.max(s, Math.min(selRef.current.end, fence.bodyEnd))
          : selRef.current.end;

        // Indented 4-space code block: ensure subsequent pasted non-empty lines keep 4-space indent.
        let prepared = text;
        if (cls === 'code' && !fence) {
          const lineStart = curRaw.lastIndexOf('\n', s - 1) + 1;
          prepared = formatPasteForIndentedCode(text, curRaw.slice(lineStart, s));
        }

        const extra =
          fence?.closeNeedsLeadingNewline && s === fence.bodyStart && e === fence.bodyEnd
            ? `${prepared}\n`
            : prepared;
        let nextRaw = curRaw.slice(0, s) + extra + curRaw.slice(e);
        let nextCaret = s + prepared.length;

        // Dynamic Fence Escalation: pasting text containing ` ``` ` (or longer fence) upgrades outer fences!
        if (fence && 'marker' in fence && cls === 'code') {
          const escalated = escalateFencedBlock(nextRaw);
          if (escalated.changed) {
            nextRaw = escalated.raw;
            nextCaret += escalated.deltaStart;
          }
        }

        applyEdit(nextRaw, nextCaret, nextCaret, 'boundary');
      }}
    />
  );
}
