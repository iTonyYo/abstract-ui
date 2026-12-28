/**
 * Code block view, code language selector portal, and list block view with continuation grouping.
 * Split from legacy `block-views.tsx`.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  inspectActiveCodeFenceBounds,
  parseListContinuationGroups,
  toggleTodoLineInBlock,
  tokenizeCodeLine,
} from '@qipao/markdown';
import type { EditorLabels } from '../../types.ts';
import { getCachedInlineLiveTokens } from '../model/render-meta.ts';
import { renderSafeInlineNodes, type InlineRenderHandlers } from './InlineNodeViews.tsx';

export function updateFencedCodeLanguage(raw: string, nextLang: string): string {
  const cleanLang = nextLang.replace(/[\s`~]/g, '');
  const nl = raw.indexOf('\n');
  const firstLine = nl < 0 ? raw : raw.slice(0, nl);
  const m = /^( {0,3}(?:`{3,}|~{3,}))(.*)$/.exec(firstLine);
  if (!m) return raw;
  const nextFirst = `${m[1]!}${cleanLang}`;
  return nl < 0 ? nextFirst : `${nextFirst}${raw.slice(nl)}`;
}

const CODE_LANGUAGE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'text' },
  { value: 'typescript', label: 'typescript' },
  { value: 'tsx', label: 'tsx' },
  { value: 'javascript', label: 'javascript' },
  { value: 'jsx', label: 'jsx' },
  { value: 'python', label: 'python' },
  { value: 'rust', label: 'rust' },
  { value: 'go', label: 'go' },
  { value: 'bash', label: 'bash' },
  { value: 'shell', label: 'shell' },
  { value: 'json', label: 'json' },
  { value: 'yaml', label: 'yaml' },
  { value: 'toml', label: 'toml' },
  { value: 'sql', label: 'sql' },
  { value: 'html', label: 'html' },
  { value: 'css', label: 'css' },
  { value: 'markdown', label: 'markdown' },
  { value: 'swift', label: 'swift' },
  { value: 'c', label: 'c' },
  { value: 'cpp', label: 'cpp' },
  { value: 'java', label: 'java' },
  { value: 'kotlin', label: 'kotlin' },
  { value: 'dockerfile', label: 'dockerfile' },
  { value: 'nginx', label: 'nginx' },
  { value: 'graphql', label: 'graphql' },
  { value: 'xml', label: 'xml' },
  { value: 'diff', label: 'diff' },
];

export function CodeLanguageSelect({
  value,
  colorScheme = 'dark',
  onChange,
}: {
  value: string;
  colorScheme?: 'light' | 'dark';
  onChange: (nextLang: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const normalized = value.trim();

  const options = useMemo(() => {
    if (!normalized || CODE_LANGUAGE_OPTIONS.some((o) => o.value === normalized)) {
      return CODE_LANGUAGE_OPTIONS;
    }
    return [{ value: normalized, label: normalized }, ...CODE_LANGUAGE_OPTIONS];
  }, [normalized]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(false);
      }
    };
    const onScrollOrResize = () => setOpen(false);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  const toggleMenu = (ev: React.MouseEvent<HTMLButtonElement>) => {
    ev.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    const r = ev.currentTarget.getBoundingClientRect();
    const menuW = 160;
    const menuH = 280;
    const top =
      r.bottom + 4 + menuH > window.innerHeight && r.top > menuH + 8
        ? Math.max(8, r.top - menuH - 4)
        : r.bottom + 4;
    const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, r.left));
    setPos({ top, left });
    setOpen(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="qe-code-lang-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="代码语言"
        data-md-code-lang-btn=""
        onMouseDown={(ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        }}
        onClick={toggleMenu}
      >
        <span>{normalized || 'text'}</span>
        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" />
        </svg>
      </button>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="qe-root qe-code-lang-menu"
          data-color-scheme={colorScheme}
          data-md-code-lang-menu=""
          role="listbox"
          aria-label="选择代码语言"
          style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
          onMouseDown={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          }}
        >
          {options.map((opt) => {
            const active = (normalized || '') === opt.value;
            return (
              <button
                key={opt.value || '__text__'}
                type="button"
                role="option"
                aria-selected={active}
                data-md-code-lang-option={opt.value || 'text'}
                className={`qe-code-lang-option${active ? ' is-active' : ''}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setOpen(false);
                  onChange(opt.value);
                }}
              >
                <span>{opt.label}</span>
                {active && (
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m3 8.5 3.2 3.2L13 4.8" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}

export function CodeBlockView({
  raw,
  labels,
  onClick,
  onDelete,
}: {
  raw: string;
  labels: EditorLabels;
  onClick: (ev: React.MouseEvent<HTMLElement>) => void;
  onDelete?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const fence = inspectActiveCodeFenceBounds(raw);
  const lang = fence?.lang ?? '';

  const lineEntries: Array<{ text: string; rawStart: number }> = [];
  if (fence) {
    const bodyRaw = raw.slice(fence.bodyStart, fence.bodyEnd);
    let cursor = fence.bodyStart;
    for (const l of bodyRaw.split('\n')) {
      lineEntries.push({ text: l, rawStart: cursor });
      cursor += l.length + 1;
    }
  } else {
    let cursor = 0;
    for (const l of raw.split('\n')) {
      const m = /^(?: {4}|\t)/.exec(l);
      const stripLen = m ? m[0].length : 0;
      lineEntries.push({ text: l.slice(stripLen), rawStart: cursor + stripLen });
      cursor += l.length + 1;
    }
  }
  const codeText = lineEntries.map((e) => e.text).join('\n');

  const handleCopy = (ev: React.MouseEvent) => {
    ev.stopPropagation();
    void navigator.clipboard?.writeText(codeText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="qe-code-wrap" onClick={onClick}>
      <div className="qe-code-header">
        <span>{lang || 'text'}</span>
        <div className="qe-code-actions">
          <button type="button" className="qe-code-copy" onClick={handleCopy}>
            {copied ? labels.copiedCode : labels.copyCode}
          </button>
          {onDelete && (
            <button
              type="button"
              className="qe-code-copy qe-block-delete-btn"
              aria-label="删除代码块"
              title="删除代码块"
              data-md-code-delete=""
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={(ev) => {
                ev.stopPropagation();
                onDelete();
              }}
            >
              删除
            </button>
          )}
        </div>
      </div>
      <pre className="qe-code-pre">
        <code>
          {lineEntries.map((entry, li) => {
            let tokCursor = entry.rawStart;
            const toks = tokenizeCodeLine(entry.text, lang);
            return (
              <div key={li}>
                {toks.map((tok, ti) => {
                  const rs = tokCursor;
                  const re = rs + tok.text.length;
                  tokCursor = re;
                  return tok.kind === 'plain' ? (
                    <span key={ti} data-rs={rs} data-re={re}>
                      {tok.text}
                    </span>
                  ) : (
                    <span key={ti} className={`qe-tok-${tok.kind}`} data-rs={rs} data-re={re}>
                      {tok.text}
                    </span>
                  );
                })}
                {entry.text.length === 0 ? (
                  <span data-rs={entry.rawStart} data-re={entry.rawStart}>
                    {'\u00A0'}
                  </span>
                ) : null}
              </div>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

export function ListBlockView({
  raw,
  ordered,
  readOnly,
  labels,
  inlineHandlers,
  onEnterBlock,
  onToggleTodo,
}: {
  raw: string;
  ordered?: boolean;
  readOnly: boolean;
  labels: EditorLabels;
  inlineHandlers: InlineRenderHandlers;
  onEnterBlock: (ev: React.MouseEvent<HTMLElement>) => void;
  onToggleTodo: (nextRaw: string) => void;
}) {
  const groups = parseListContinuationGroups(raw);
  const hasTodo = groups.some((g) => g.isTodo);

  const renderGroupContent = (
    group: ReturnType<typeof parseListContinuationGroups>[number],
    prefix: string,
  ): React.ReactNode[] => {
    const out: React.ReactNode[] = [
      ...renderSafeInlineNodes(
        group.body,
        getCachedInlineLiveTokens(group.body),
        inlineHandlers,
        `${prefix}-b`,
        group.bodyStartOffset,
      ),
    ];
    for (let ci = 0; ci < group.continuations.length; ci += 1) {
      const cont = group.continuations[ci]!;
      out.push(<br key={`${prefix}-br-${ci}`} />);
      out.push(
        ...renderSafeInlineNodes(
          cont.text,
          getCachedInlineLiveTokens(cont.text),
          inlineHandlers,
          `${prefix}-c${ci}`,
          cont.startOffset,
        ),
      );
    }
    return out;
  };

  if (hasTodo) {
    return (
      <ul className="qe-list is-todo">
        {groups.map((group) => {
          if (!group.isTodo) {
            return (
              <li key={group.lineIndex} onClick={onEnterBlock}>
                {renderGroupContent(group, `tl${group.lineIndex}`)}
              </li>
            );
          }
          return (
            <li
              key={group.lineIndex}
              className={`qe-todo-item${group.checked ? ' is-checked' : ''}`}
            >
              <input
                type="checkbox"
                className="qe-todo-checkbox"
                checked={group.checked}
                disabled={readOnly}
                aria-label={labels.todoAria(group.checked)}
                onClick={(ev) => ev.stopPropagation()}
                onChange={() => onToggleTodo(toggleTodoLineInBlock(raw, group.lineIndex))}
              />
              <span
                className="qe-todo-text"
                onClick={(ev) => {
                  ev.stopPropagation();
                  onEnterBlock(ev);
                }}
              >
                {renderGroupContent(group, `td${group.lineIndex}`)}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }

  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag className="qe-list">
      {groups.map((group) => (
        <li key={group.lineIndex}>{renderGroupContent(group, `li${group.lineIndex}`)}</li>
      ))}
    </Tag>
  );
}
