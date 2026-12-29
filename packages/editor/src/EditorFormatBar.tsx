import { createDbTableTemplate } from '@qipao/markdown';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditorMode } from './types.ts';
import {
  BEAR_HIGHLIGHT_SWATCHES,
  BEAR_TEXT_COLOR_SWATCHES,
  type BearHighlightColor,
  type MarkdownFormatCommand,
} from './editor/model/format-commands.ts';

export interface FormatBarPos {
  x: number;
  y: number;
}

export interface EditorFormatBarProps {
  open: boolean;
  editorMode: EditorMode;
  canEdit: boolean;
  colorScheme?: 'dark' | 'light';
  storageKey?: string;
  initialPos?: FormatBarPos | null;
  onPosChange?: (pos: FormatBarPos | null) => void;
  canAiPolish?: boolean;
  aiLoading?: boolean;
  onApplyFormat: (cmd: MarkdownFormatCommand, highlightColor?: BearHighlightColor | null) => void;
  onInsertSnippet: (snippet: string, kind?: 'block' | 'inline') => void;
  onInsertMedia?: () => void;
  onInsertWhiteboard?: () => void;
  onInsertModel3d?: () => void;
  enabledElements?: ReadonlySet<string>;
  onToggleSourceMode?: () => void;
  onTriggerAiPolish?: (opener: HTMLElement) => void;
  onClose?: () => void;
}

type FormatMenuKind = 'heading' | 'list' | 'inline' | 'table' | 'more' | null;

const TABLE_SNIPPET = '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |';
const EDGE_MARGIN = 8;

function readStoredPos(storageKey: string): FormatBarPos | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (
      typeof parsed.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.y)
    ) {
      return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeStoredPos(storageKey: string, pos: FormatBarPos | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!pos) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }));
  } catch {
    // ignore storage errors
  }
}

function clampToViewport(pos: FormatBarPos, el: HTMLElement | null): FormatBarPos {
  if (typeof window === 'undefined') return pos;
  const w = el?.offsetWidth || 440;
  const h = el?.offsetHeight || 42;
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - w - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - h - EDGE_MARGIN);
  return {
    x: Math.round(Math.max(EDGE_MARGIN, Math.min(maxX, pos.x))),
    y: Math.round(Math.max(EDGE_MARGIN, Math.min(maxY, pos.y))),
  };
}

/**
 * Toggleable, draggable Bear-style frosted formatting toolbar for `@qipao/editor`.
 * Hidden by default; callers keep it calm and summon it via topbar button or shortcut.
 */
export function EditorFormatBar({
  open,
  editorMode,
  canEdit,
  colorScheme = 'dark',
  storageKey = 'qipao-format-bar-pos',
  initialPos,
  onPosChange,
  canAiPolish = false,
  aiLoading = false,
  onApplyFormat,
  onInsertSnippet,
  onInsertMedia,
  onInsertWhiteboard,
  onInsertModel3d,
  enabledElements,
  onToggleSourceMode,
  onTriggerAiPolish,
  onClose,
}: EditorFormatBarProps) {
  const [menu, setMenu] = useState<FormatMenuKind>(null);
  const [pos, setPos] = useState<FormatBarPos | null>(initialPos ?? null);
  const [dragging, setDragging] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const posRef = useRef<FormatBarPos | null>(pos);
  posRef.current = pos;

  // Hydrate saved position once on client mount (prefers explicit initialPos from remote prefs).
  useLayoutEffect(() => {
    if (initialPos && Number.isFinite(initialPos.x) && Number.isFinite(initialPos.y)) {
      const clamped = clampToViewport(initialPos, rootRef.current);
      setPos(clamped);
      writeStoredPos(storageKey, clamped);
      return;
    }
    const stored = readStoredPos(storageKey);
    if (stored) setPos(clampToViewport(stored, rootRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  // Keep synced when remote prefs update `initialPos` (e.g. SSE prefs.updated).
  useEffect(() => {
    if (initialPos === undefined) return;
    if (initialPos === null) {
      setPos(null);
      writeStoredPos(storageKey, null);
      return;
    }
    const clamped = clampToViewport(initialPos, rootRef.current);
    setPos((prev) => (prev && prev.x === clamped.x && prev.y === clamped.y ? prev : clamped));
    writeStoredPos(storageKey, clamped);
  }, [initialPos, storageKey]);

  // Re-clamp custom position on viewport resize or toolbar size change.
  const hasCustomPos = pos !== null;
  useEffect(() => {
    if (!open || !hasCustomPos) return;
    const sync = () => {
      setPos((prev) => {
        if (!prev) return prev;
        const clamped = clampToViewport(prev, rootRef.current);
        return clamped.x === prev.x && clamped.y === prev.y ? prev : clamped;
      });
    };
    sync();
    window.addEventListener('resize', sync);
    const ro = typeof ResizeObserver !== 'undefined' && rootRef.current ? new ResizeObserver(sync) : null;
    if (rootRef.current) ro?.observe(rootRef.current);
    return () => {
      window.removeEventListener('resize', sync);
      ro?.disconnect();
    };
  }, [open, hasCustomPos]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (ev: MouseEvent) => {
      if (rootRef.current?.contains(ev.target as Node)) return;
      setMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  useEffect(() => {
    if (!open) setMenu(null);
  }, [open]);

  const startDrag = useCallback(
    (ev: React.PointerEvent<HTMLElement>) => {
      if (ev.button !== 0) return;
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      ev.preventDefault();
      ev.stopPropagation();
      dragRef.current = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        origX: rect.left,
        origY: rect.top,
        moved: false,
      };
      setDragging(true);

      const onMove = (moveEv: PointerEvent) => {
        const d = dragRef.current;
        if (!d || moveEv.pointerId !== d.pointerId) return;
        const dx = moveEv.clientX - d.startX;
        const dy = moveEv.clientY - d.startY;
        if (!d.moved && Math.hypot(dx, dy) < 2) return;
        d.moved = true;
        const next = clampToViewport({ x: d.origX + dx, y: d.origY + dy }, rootRef.current);
        posRef.current = next;
        setPos(next);
      };

      const onEnd = (endEv: PointerEvent) => {
        const d = dragRef.current;
        if (!d || endEv.pointerId !== d.pointerId) return;
        dragRef.current = null;
        setDragging(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
        if (d.moved && posRef.current) {
          writeStoredPos(storageKey, posRef.current);
          onPosChange?.(posRef.current);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
    },
    [onPosChange, storageKey],
  );

  const resetPos = useCallback(() => {
    posRef.current = null;
    setPos(null);
    writeStoredPos(storageKey, null);
    onPosChange?.(null);
  }, [onPosChange, storageKey]);

  if (!open) return null;

  const keepFocus = (ev: React.MouseEvent) => ev.preventDefault();
  const runCmd = (cmd: MarkdownFormatCommand, highlightColor?: BearHighlightColor | null) => {
    onApplyFormat(cmd, highlightColor);
    setMenu(null);
  };
  const openMenuDown = Boolean(
    pos && (typeof window === 'undefined' ? pos.y < 320 : pos.y < 340 && window.innerHeight - pos.y > pos.y),
  );
  const renderDropdown = (cfg: {
    id: 'heading' | 'list' | 'inline' | 'more';
    ariaLabel: string;
    title: string;
    wide?: boolean;
    menuEnd?: boolean;
    trigger: React.ReactNode;
    items: ReadonlyArray<readonly [MarkdownFormatCommand, string, string, string?]>;
    footer?: React.ReactNode;
  }) => (
    <div className="qe-fmt-anchor">
      <button
        type="button"
        className={`qe-fmt-btn${cfg.wide ? ' qe-fmt-btn--wide' : ''}${menu === cfg.id ? ' is-active' : ''}`}
        aria-label={cfg.ariaLabel}
        aria-haspopup="menu"
        aria-expanded={menu === cfg.id}
        title={cfg.title}
        onMouseDown={keepFocus}
        onClick={() => setMenu((cur) => (cur === cfg.id ? null : cfg.id))}
      >
        {cfg.trigger}
        {cfg.wide && (
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m3 4.5 3 3 3-3" />
          </svg>
        )}
      </button>
      {menu === cfg.id && (
        <div className={`qe-fmt-menu${cfg.menuEnd ? ' qe-fmt-menu--end' : ''}`} role="menu">
          {cfg.items.map(([cmd, tag, label, kbd]) => (
            <button key={cmd} type="button" role="menuitem" className="qe-fmt-menu-item" onMouseDown={keepFocus} onClick={() => runCmd(cmd)}>
              <span className="qe-fmt-menu-tag">{tag}</span>
              <span className="qe-fmt-menu-label">{label}</span>
              {kbd && <kbd className="qe-fmt-menu-kbd">{kbd}</kbd>}
            </button>
          ))}
          {cfg.footer}
        </div>
      )}
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={`qe-format-bar qe-root${pos ? ' is-custom-pos' : ''}${dragging ? ' is-dragging' : ''}${openMenuDown ? ' is-menu-down' : ''}`}
      data-color-scheme={colorScheme}
      data-qe-format-bar=""
      role="toolbar"
      aria-label="格式工具栏"
      style={pos ? { left: `${pos.x}px`, top: `${pos.y}px` } : undefined}
      onPointerDown={(ev) => {
        const target = ev.target as HTMLElement | null;
        if (target?.closest('button, .qe-fmt-menu')) return;
        startDrag(ev);
      }}
    >
      {canEdit && (
        <>
          {renderDropdown({
            id: 'heading',
            wide: true,
            ariaLabel: '标题与引用',
            title: '标题与引用',
            trigger: <span className="qe-fmt-glyph">H</span>,
            items: [
              ['h1', 'H1', '一级标题'],
              ['h2', 'H2', '二级标题'],
              ['h3', 'H3', '三级标题'],
              ['quote', '>', '引用块'],
            ],
          })}

          <button
            type="button"
            className="qe-fmt-btn"
            aria-label="待办清单"
            title="待办清单"
            onMouseDown={keepFocus}
            onClick={() => runCmd('todo')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="3.5" />
              <path d="m8.5 12 2.4 2.5 4.8-5" />
            </svg>
          </button>

          {renderDropdown({
            id: 'list',
            wide: true,
            ariaLabel: '列表与分割线',
            title: '列表与分割线',
            trigger: (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" aria-hidden="true">
                <circle cx="5" cy="7" r="1.2" fill="currentColor" stroke="none" />
                <circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" />
                <circle cx="5" cy="17" r="1.2" fill="currentColor" stroke="none" />
                <path d="M9.5 7h10M9.5 12h10M9.5 17h10" />
              </svg>
            ),
            items: [
              ['list', '•', '无序列表'],
              ['ol', '1.', '有序列表'],
              ['hr', '—', '分割线'],
            ],
          })}

          <span className="qe-fmt-sep" aria-hidden="true" />

          <button
            type="button"
            className="qe-fmt-btn"
            aria-label="加粗"
            title="加粗 (⌘B)"
            onMouseDown={keepFocus}
            onClick={() => runCmd('bold')}
          >
            <span className="qe-fmt-glyph qe-fmt-glyph--bold">B</span>
          </button>
          <button
            type="button"
            className="qe-fmt-btn"
            aria-label="斜体"
            title="斜体 (⌘I)"
            onMouseDown={keepFocus}
            onClick={() => runCmd('italic')}
          >
            <span className="qe-fmt-glyph qe-fmt-glyph--italic">I</span>
          </button>

          {renderDropdown({
            id: 'inline',
            wide: true,
            ariaLabel: '标记与行内样式',
            title: '高亮 / 下划线 / 删除线 / 代码',
            trigger: (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 11-6 6v3h9l3-3" />
                <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
              </svg>
            ),
            items: [
              ['highlight', '==', '高亮马克笔', '⇧⌘M'],
              ['underline', 'U', '下划线', '⌘U'],
              ['strike', 'S', '删除线', '⇧⌘U'],
              ['code', '` `', '行内代码', '⌥⌘C'],
            ],
            footer: (
              <>
                <div className="qe-fmt-menu-sep" />
                <div className="qe-fmt-color-section">
                  <div className="qe-fmt-color-heading">文字颜色</div>
                  <div className="qe-fmt-color-grid" role="group" aria-label="文字颜色">
                    <button
                      type="button"
                      className="qe-fmt-color-tile is-text"
                      data-fmt-text-color-clear=""
                      aria-label="默认文字"
                      title="默认文字（清除颜色）"
                      onMouseDown={keepFocus}
                      onClick={() => runCmd('textColor', null)}
                    >
                      A
                    </button>
                    {BEAR_TEXT_COLOR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch.color}
                        type="button"
                        className="qe-fmt-color-tile is-text"
                        data-fmt-text-color={swatch.color}
                        aria-label={swatch.label}
                        title={swatch.label}
                        style={{
                          ['--qe-swatch-dark' as string]: swatch.swatchBg,
                          ['--qe-swatch-light' as string]: swatch.swatchBgLight,
                        }}
                        onMouseDown={keepFocus}
                        onClick={() => runCmd('textColor', swatch.color)}
                      >
                        A
                      </button>
                    ))}
                  </div>
                </div>
                <div className="qe-fmt-menu-sep" />
                <div className="qe-fmt-color-section">
                  <div className="qe-fmt-color-heading">马克笔背景</div>
                  <div className="qe-fmt-color-grid" role="group" aria-label="马克笔背景颜色">
                    <button
                      type="button"
                      className="qe-fmt-color-tile is-bg-default"
                      data-fmt-highlight-clear=""
                      aria-label="默认背景"
                      title="默认背景（清除高亮）"
                      onMouseDown={keepFocus}
                      onClick={() => runCmd('highlight', null)}
                    >
                      A
                    </button>
                    {BEAR_HIGHLIGHT_SWATCHES.map((swatch) => (
                      <button
                        key={swatch.color}
                        type="button"
                        className="qe-fmt-color-tile is-bg"
                        data-fmt-highlight-color={swatch.color}
                        aria-label={swatch.label}
                        title={swatch.label}
                        style={{
                          ['--qe-swatch-dark' as string]: swatch.swatchBg,
                          ['--qe-swatch-light' as string]: swatch.swatchBgLight,
                        }}
                        onMouseDown={keepFocus}
                        onClick={() => runCmd('highlight', swatch.color)}
                      >
                        A
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ),
          })}

          <span className="qe-fmt-sep" aria-hidden="true" />

          <button
            type="button"
            className="qe-fmt-btn"
            aria-label="插入链接"
            title="插入链接"
            onMouseDown={keepFocus}
            onClick={() => runCmd('link')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
          </button>

          <button
            type="button"
            className="qe-fmt-btn"
            aria-label="插入表格"
            title="插入表格"
            onMouseDown={keepFocus}
            onClick={() => {
              onInsertSnippet(TABLE_SNIPPET, 'block');
              setMenu(null);
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M3 10h18M9 4v16M15 4v16" />
            </svg>
          </button>

          <div className="qe-fmt-anchor">
            <button
              type="button"
              className={`qe-fmt-btn qe-fmt-btn--wide${menu === 'table' ? ' is-active' : ''}`}
              aria-label="插入数据图表"
              aria-haspopup="menu"
              aria-expanded={menu === 'table'}
              title="插入数据图表"
              onMouseDown={keepFocus}
              onClick={() => setMenu((cur) => (cur === 'table' ? null : 'table'))}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 19h16M7 15l4-4 3 3 5-6" />
              </svg>
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m3 4.5 3 3 3-3" />
              </svg>
            </button>
            {menu === 'table' && (
              <div className="qe-fmt-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="qe-fmt-menu-item"
                  onMouseDown={keepFocus}
                  onClick={() => {
                    onInsertSnippet(createDbTableTemplate('line'), 'block');
                    setMenu(null);
                  }}
                >
                  <span className="qe-fmt-menu-tag">折</span>
                  <span className="qe-fmt-menu-label">折线走势图</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="qe-fmt-menu-item"
                  onMouseDown={keepFocus}
                  onClick={() => {
                    onInsertSnippet(createDbTableTemplate('kpi'), 'block');
                    setMenu(null);
                  }}
                >
                  <span className="qe-fmt-menu-tag">卡</span>
                  <span className="qe-fmt-menu-label">指标卡</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="qe-fmt-menu-item"
                  onMouseDown={keepFocus}
                  onClick={() => {
                    onInsertSnippet(createDbTableTemplate('kanban'), 'block');
                    setMenu(null);
                  }}
                >
                  <span className="qe-fmt-menu-tag">板</span>
                  <span className="qe-fmt-menu-label">状态看板</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="qe-fmt-menu-item"
                  onMouseDown={keepFocus}
                  onClick={() => {
                    onInsertSnippet(TABLE_SNIPPET, 'block');
                    setMenu(null);
                  }}
                >
                  <span className="qe-fmt-menu-tag">表</span>
                  <span className="qe-fmt-menu-label">空白表格</span>
                </button>
              </div>
            )}
          </div>

          {onInsertMedia && (
            <button
              type="button"
              className="qe-fmt-btn"
              data-fmt-action="media"
              aria-label="插入图片、视频或附件"
              title="插入图片、视频或附件（PDF / 音频 / 压缩包 / 文档）"
              onMouseDown={keepFocus}
              onClick={onInsertMedia}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" />
                <path d="m10 9.5 5 2.5-5 2.5v-5Z" fill="currentColor" stroke="none" />
              </svg>
            </button>
          )}

          {onInsertWhiteboard && (!enabledElements || enabledElements.has('qipao.whiteboard')) && (
            <button
              type="button"
              className="qe-fmt-btn"
              data-fmt-action="whiteboard"
              aria-label="插入白板"
              title="插入手绘白板"
              onMouseDown={keepFocus}
              onClick={onInsertWhiteboard}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 19l7-7 3 3-7 7-3-3z" />
                <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
                <path d="M2 2l7.586 7.586" />
              </svg>
            </button>
          )}

          {onInsertModel3d && enabledElements?.has('qipao.model3d') && (
            <button
              type="button"
              className="qe-fmt-btn"
              data-fmt-action="model3d"
              aria-label="插入 3D 模型"
              title="插入 3D / CAD / 点云模型"
              onMouseDown={keepFocus}
              onClick={onInsertModel3d}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
                <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
              </svg>
            </button>
          )}
        </>
      )}

      {(onToggleSourceMode || (canEdit && canAiPolish && onTriggerAiPolish)) && (
        <>
          {canEdit && <span className="qe-fmt-sep" aria-hidden="true" />}
          {onToggleSourceMode && (
            <button
              type="button"
              className={`qe-fmt-btn${editorMode === 'source' ? ' is-active' : ''}`}
              data-fmt-action="source"
              aria-label={editorMode === 'live' ? '切换到源码模式' : '切换到实时预览'}
              aria-pressed={editorMode === 'source'}
              title={editorMode === 'live' ? '源码模式' : '实时预览'}
              onMouseDown={keepFocus}
              onClick={onToggleSourceMode}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m16 18 6-6-6-6M8 6l-6 6 6 6" />
              </svg>
            </button>
          )}
          {canEdit && canAiPolish && onTriggerAiPolish && (
            <button
              type="button"
              className="qe-fmt-btn"
              data-fmt-action="ai-polish"
              aria-label="AI 润色"
              title="AI 润色（DeepSeek）"
              disabled={aiLoading}
              onMouseDown={keepFocus}
              onClick={(ev) => onTriggerAiPolish(ev.currentTarget)}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
                <path d="M19 3v3M20.5 4.5h-3M5 17v3M6.5 18.5h-3" />
              </svg>
            </button>
          )}
        </>
      )}

      {canEdit &&
        renderDropdown({
          id: 'more',
          menuEnd: true,
          ariaLabel: '更多插入选项',
          title: '更多',
          trigger: (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="12" cy="5.5" r="1.6" />
              <circle cx="12" cy="12" r="1.6" />
              <circle cx="12" cy="18.5" r="1.6" />
            </svg>
          ),
          items: [
            ['underline', 'U', '下划线', '⌘U'],
            ['strike', 'S', '删除线', '⇧⌘U'],
            ['footnote', '[^]', '脚注', '⇧⌘E'],
            ['code', '` `', '代码', '⌥⌘C'],
            ['codeBlock', '{}', '代码区块', '⌃⌘C'],
            ['inlineMath', '$x$', '行内公式'],
            ['mathBlock', '$$', '行间公式'],
            ['wikilink', '[[', '维基链接', '⌘D'],
          ],
          footer: onClose && (
            <>
              <div className="qe-fmt-menu-sep" />
              <button
                type="button"
                role="menuitem"
                className="qe-fmt-menu-item"
                onMouseDown={keepFocus}
                onClick={() => {
                  setMenu(null);
                  onClose();
                }}
              >
                <span className="qe-fmt-menu-tag">×</span>
                <span className="qe-fmt-menu-label">隐藏样式栏</span>
                <kbd className="qe-fmt-menu-kbd">⇧⌘Y</kbd>
              </button>
            </>
          ),
        })}

      <button
        type="button"
        className="qe-fmt-grip"
        data-fmt-drag-handle=""
        aria-label="拖动格式工具栏"
        title="拖动移动位置（双击重置居中）"
        onMouseDown={keepFocus}
        onPointerDown={startDrag}
        onDoubleClick={resetPos}
      >
        <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor" aria-hidden="true">
          <circle cx="2" cy="2.5" r="1.05" />
          <circle cx="6" cy="2.5" r="1.05" />
          <circle cx="2" cy="7" r="1.05" />
          <circle cx="6" cy="7" r="1.05" />
          <circle cx="2" cy="11.5" r="1.05" />
          <circle cx="6" cy="11.5" r="1.05" />
        </svg>
      </button>
    </div>
  );
}
