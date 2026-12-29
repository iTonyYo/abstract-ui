/**
 * DOM clipboard bridge converting browser selections inside `.qe-editor` into lossless
 * Markdown / Bear 2 syntax (zero raw HTML injection; handles single-block, cross-block,
 * blank-line, and `Cmd+A` / `selectNodeContents` selections).
 */

import type { ParsedDoc } from '@qipao/markdown';
import { extractRangeMarkdown, QIPAO_MARKDOWN_MIME } from '../model/clipboard-markdown.ts';
import type { SelectionEndpoint } from '../model/inline-ast-commands.ts';
import { resolveSelectionEndpoint } from './dom-coordinates.ts';

function endpointFromRowElement(el: HTMLElement, isEnd: boolean, doc: ParsedDoc): SelectionEndpoint | null {
  if (el.hasAttribute('data-md-blank-line')) {
    const insertAt = Number(el.getAttribute('data-blank-insert-at'));
    const slot = Number(el.getAttribute('data-blank-slot'));
    if (Number.isInteger(insertAt) && Number.isInteger(slot)) {
      return { kind: 'blank', insertAt, slot };
    }
    return null;
  }
  const attr = el.getAttribute('data-block-index') ?? el.getAttribute('data-active-block-index');
  if (attr === null) return null;
  const idx = Number(attr);
  const blk = doc.blocks[idx];
  if (!Number.isInteger(idx) || !blk) return null;
  return { kind: 'block', index: idx, offset: isEnd ? blk.raw.length : 0 };
}

function resolveEndpointOrFallback(
  root: HTMLElement,
  doc: ParsedDoc,
  node: Node,
  offset: number,
  range: Range,
  isEnd: boolean,
): SelectionEndpoint | null {
  const direct = resolveSelectionEndpoint(root, doc.blocks, node, offset);
  if (direct) return direct;
  const rows = Array.from(
    root.querySelectorAll<HTMLElement>('[data-block-index], [data-active-block-index], [data-md-blank-line]'),
  );
  if (rows.length === 0) return null;
  const intersecting = rows.filter((row) => {
    try {
      return range.intersectsNode(row);
    } catch {
      return false;
    }
  });
  if (intersecting.length === 0) return null;
  const targetRow = isEnd ? intersecting[intersecting.length - 1]! : intersecting[0]!;
  return endpointFromRowElement(targetRow, isEnd, doc);
}

const EMBEDDED_NON_MARKDOWN_SELECTOR =
  'input, textarea, select, [data-pdf-reader], [data-wb-root], [data-wb-editor-overlay], [data-wb-fullscreen-overlay], [data-db-ui], [data-db-inspector]';

function nodeElement(node: Node | EventTarget | null): Element | null {
  if (!node || typeof (node as Node).nodeType !== 'number') return null;
  const n = node as Node;
  return n.nodeType === Node.ELEMENT_NODE ? (n as Element) : n.parentElement;
}

/** True when a DOM target or selection range belongs to an embedded non-Markdown widget (PDF/Whiteboard/form control). */
export function isInsideEmbeddedNonMarkdownControl(
  target?: EventTarget | null,
  range?: Range | null,
): boolean {
  const tEl = nodeElement(target ?? null);
  if (tEl?.closest(EMBEDDED_NON_MARKDOWN_SELECTOR)) return true;
  if (range) {
    if (nodeElement(range.startContainer)?.closest(EMBEDDED_NON_MARKDOWN_SELECTOR)) return true;
    if (nodeElement(range.endContainer)?.closest(EMBEDDED_NON_MARKDOWN_SELECTOR)) return true;
  }
  return false;
}

export function extractSelectionMarkdownFromDom(
  root: HTMLElement | null,
  doc: ParsedDoc,
): string | null {
  if (!root || typeof window === 'undefined') return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) && !root.contains(range.endContainer)) {
    return null;
  }
  if (isInsideEmbeddedNonMarkdownControl(null, range)) return null;
  const ep1 = resolveEndpointOrFallback(root, doc, range.startContainer, range.startOffset, range, false);
  const ep2 = resolveEndpointOrFallback(root, doc, range.endContainer, range.endOffset, range, true);
  if (!ep1 || !ep2) return null;
  const md = extractRangeMarkdown(doc, ep1, ep2);
  return md.length > 0 ? md : null;
}

export function writeMarkdownToClipboardData(dt: DataTransfer | null | undefined, markdown: string): void {
  if (!dt) return;
  try {
    dt.setData(QIPAO_MARKDOWN_MIME, markdown);
  } catch {
    // Some minimal synthetic clipboardData mocks only expect text/plain
  }
  dt.setData('text/plain', markdown);
}

export function readMarkdownFromClipboardData(dt: DataTransfer | null | undefined): string {
  if (!dt) return '';
  let raw = '';
  try {
    raw = dt.getData(QIPAO_MARKDOWN_MIME) || '';
  } catch {
    raw = '';
  }
  if (!raw) {
    raw = dt.getData('text/plain') || '';
  }
  return raw.replace(/\r\n?/g, '\n');
}
