/**
 * Subtle, Bear-aligned micro toolbar sitting above an inline database table block.
 * Supports multi-view tabs (double-click rename, `+` create, pin default view in live collab),
 * split table toggle, wide/fullscreen toggle, quick log, data editor, inspector, and export menu.
 */

import { useEffect, useRef, useState } from 'react';
import {
  DB_VIEW_LABELS,
  DB_VIEW_TYPES,
  type DbTableViewConfig,
  type DbViewType,
} from '@qipao/markdown';
import { DbViewIcon, IconClose, IconFilter, IconMore, IconPlus } from './DbIcons.tsx';

export interface DbViewBarProps {
  views: ReadonlyArray<DbTableViewConfig>;
  activeView: DbTableViewConfig;
  persistedActiveViewId?: string;
  hasLivePeers: boolean;
  readOnly: boolean;
  inspectorOpen: boolean;
  isFullscreen: boolean;
  tableRowCount?: number;
  tableColCount?: number;
  hasCustomColWidths?: boolean;
  activeFilterCount?: number;
  filtersOpen?: boolean;
  onSelectView: (viewId: string) => void;
  onPinDefaultView: (viewId: string) => void;
  onAddView: (type: DbViewType) => void;
  onRenameView: (viewId: string, nextName: string) => void;
  onRemoveView: (viewId: string) => void;
  onToggleSplitTable: () => void;
  onToggleWide: () => void;
  onToggleFullscreen: () => void;
  onQuickLog: () => void;
  onToggleInspector: (anchor: HTMLElement | null) => void;
  onToggleFilters?: () => void;
  onAddRow?: () => void;
  onAddColumn?: () => void;
  onRemoveLastRow?: () => void;
  onRemoveLastColumn?: () => void;
  onResetColWidths?: () => void;
  onExportImage: () => void;
  onCopyImage: () => void;
  onExportCsv: () => void;
}

export function DbViewBar({
  views,
  activeView,
  persistedActiveViewId,
  hasLivePeers,
  readOnly,
  inspectorOpen,
  isFullscreen,
  tableRowCount = 0,
  tableColCount = 1,
  hasCustomColWidths = false,
  activeFilterCount = 0,
  filtersOpen = false,
  onSelectView,
  onPinDefaultView,
  onAddView,
  onRenameView,
  onRemoveView,
  onToggleSplitTable,
  onToggleWide,
  onToggleFullscreen,
  onQuickLog,
  onToggleInspector,
  onToggleFilters,
  onAddRow,
  onAddColumn,
  onRemoveLastRow,
  onRemoveLastColumn,
  onResetColWidths,
  onExportImage,
  onCopyImage,
  onExportCsv,
}: DbViewBarProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!addOpen && !exportOpen && !moreOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (barRef.current?.contains(ev.target as Node)) return;
      setAddOpen(false);
      setExportOpen(false);
      setMoreOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setAddOpen(false);
        setExportOpen(false);
        setMoreOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [addOpen, exportOpen, moreOpen]);

  const showPinButton =
    !readOnly && hasLivePeers && activeView.id !== 'default-table' && activeView.id !== persistedActiveViewId;
  const isChartLike =
    activeView.type === 'line' ||
    activeView.type === 'area' ||
    activeView.type === 'bar' ||
    activeView.type === 'barh' ||
    activeView.type === 'scatter' ||
    activeView.type === 'pie' ||
    activeView.type === 'donut';

  return (
    <div
      ref={barRef}
      className={`qe-db-viewbar${inspectorOpen ? ' is-pinned-visible' : ''}`}
      data-db-ui=""
      role="toolbar"
      aria-label="数据视图工具条"
    >
      <div className="qe-db-tabs" role="tablist" aria-label="视图切换">
        {views.map((v) => {
          const isActive = v.id === activeView.id;
          const isRenaming = renamingId === v.id;
          if (isRenaming) {
            return (
              <input
                key={v.id}
                type="text"
                className="qe-db-tab-rename"
                data-db-local-input=""
                value={renameDraft}
                autoFocus
                aria-label="重命名视图"
                onChange={(ev) => setRenameDraft(ev.currentTarget.value)}
                onBlur={() => {
                  const trimmed = renameDraft.trim();
                  if (trimmed) onRenameView(v.id, trimmed);
                  setRenamingId(null);
                }}
                onKeyDown={(ev) => {
                  if (ev.nativeEvent.isComposing || ev.keyCode === 229) return;
                  if (ev.key === 'Enter') {
                    ev.preventDefault();
                    const trimmed = renameDraft.trim();
                    if (trimmed) onRenameView(v.id, trimmed);
                    setRenamingId(null);
                  } else if (ev.key === 'Escape') {
                    ev.preventDefault();
                    setRenamingId(null);
                  }
                }}
              />
            );
          }
          return (
            <div key={v.id} className={`qe-db-tab-wrap${isActive ? ' is-active' : ''}`}>
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`qe-db-tab${isActive ? ' is-active' : ''}`}
                title={readOnly ? v.name || DB_VIEW_LABELS[v.type] : '点击切换，双击重命名'}
                onClick={() => onSelectView(v.id)}
                onDoubleClick={() => {
                  if (readOnly || v.id === 'default-table') return;
                  setRenameDraft(v.name || DB_VIEW_LABELS[v.type]);
                  setRenamingId(v.id);
                }}
              >
                <span className="qe-db-tab-badge" aria-hidden="true">
                  <DbViewIcon type={v.type} size={13} />
                </span>
                <span className="qe-db-tab-text">{v.name || DB_VIEW_LABELS[v.type]}</span>
              </button>
              {!readOnly && views.length > 1 && (
                <button
                  type="button"
                  className="qe-db-tab-close"
                  aria-label={`移除视图 ${v.name || DB_VIEW_LABELS[v.type]}`}
                  title="移除此视图"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onRemoveView(v.id);
                  }}
                >
                  <IconClose size={10} />
                </button>
              )}
            </div>
          );
        })}

        {!readOnly && (
          <div className="qe-db-menu-anchor">
            <button
              type="button"
              className="qe-db-icon-btn"
              aria-label="添加视图"
              title="新建视图"
              aria-expanded={addOpen}
              onClick={() => {
                setExportOpen(false);
                setMoreOpen(false);
                setAddOpen((v) => !v);
              }}
            >
              <IconPlus size={12} />
            </button>
            {addOpen && (
              <div className="qe-db-popover qe-db-add-view-menu" role="menu">
                {DB_VIEW_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="menuitem"
                    className="qe-db-menu-item"
                    onClick={() => {
                      onAddView(type);
                      setAddOpen(false);
                    }}
                  >
                    <span className="qe-db-tab-badge" aria-hidden="true">
                      <DbViewIcon type={type} size={13} />
                    </span>
                    <span>{DB_VIEW_LABELS[type]}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {showPinButton && (
          <button
            type="button"
            className="qe-db-chip-btn is-accent"
            aria-label="设为默认视图"
            title="多人协同中：点击将此视图设为所有人默认打开视图"
            onClick={() => onPinDefaultView(activeView.id)}
          >
            设为默认
          </button>
        )}
      </div>

      <div className="qe-db-actions">
        {!readOnly && (
          <button
            type="button"
            className={`qe-db-chip-btn${activeView.type !== 'table' && activeView.splitTable ? ' is-active' : ''}`}
            disabled={activeView.type === 'table'}
            aria-pressed={activeView.type !== 'table' && Boolean(activeView.splitTable)}
            title={
              activeView.type === 'table'
                ? '切换到图表或集合视图后可启用分屏'
                : '切换上图下表分屏联动'
            }
            onClick={onToggleSplitTable}
          >
            分屏
          </button>
        )}

        {!readOnly && (
          <button
            type="button"
            className={`qe-db-chip-btn${activeView.wide ? ' is-active' : ''}`}
            aria-pressed={Boolean(activeView.wide)}
            title="切换宽幅展示"
            onClick={onToggleWide}
          >
            宽幅
          </button>
        )}

        <button
          type="button"
          className={`qe-db-chip-btn${isFullscreen ? ' is-active' : ''}`}
          aria-pressed={isFullscreen}
          title={isFullscreen ? '退出全屏' : '全屏放大查看'}
          onClick={onToggleFullscreen}
        >
          {isFullscreen ? '还原' : '放大'}
        </button>

        {!readOnly && (
          <>
            <button
              type="button"
              className="qe-db-chip-btn"
              title="智能记一笔（优先聚焦预留空行或预填下一天）"
              onClick={onQuickLog}
            >
              + 记一笔
            </button>
            <button
              type="button"
              data-db-inspector-trigger=""
              className={`qe-db-chip-btn${inspectorOpen ? ' is-active' : ''}`}
              onClick={(ev) => onToggleInspector(ev.currentTarget)}
            >
              字段与样式
            </button>
          </>
        )}

        <div className="qe-db-menu-anchor">
          <button
            type="button"
            className="qe-db-chip-btn"
            aria-label="导出数据或图表"
            aria-expanded={exportOpen}
            onClick={() => {
              setAddOpen(false);
              setMoreOpen(false);
              setExportOpen((v) => !v);
            }}
          >
            导出
          </button>
          {exportOpen && (
            <div className="qe-db-popover qe-db-export-menu" role="menu">
              {isChartLike && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-db-menu-item"
                    onClick={() => {
                      setExportOpen(false);
                      onExportImage();
                    }}
                  >
                    导出高清图片
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-db-menu-item"
                    onClick={() => {
                      setExportOpen(false);
                      onCopyImage();
                    }}
                  >
                    复制图片到剪贴板
                  </button>
                </>
              )}
              <button
                type="button"
                role="menuitem"
                className="qe-db-menu-item"
                onClick={() => {
                  setExportOpen(false);
                  onExportCsv();
                }}
              >
                导出 CSV 表格
              </button>
            </div>
          )}
        </div>

        {!readOnly && (
          <div className="qe-db-menu-anchor">
            <button
              type="button"
              className={`qe-db-icon-btn${moreOpen || filtersOpen || activeFilterCount > 0 ? ' is-active' : ''}`}
              aria-label="表格更多操作"
              title="筛选与行列操作"
              aria-expanded={moreOpen}
              onClick={() => {
                setAddOpen(false);
                setExportOpen(false);
                setMoreOpen((v) => !v);
              }}
            >
              <IconMore size={13} />
            </button>
            {moreOpen && (
              <div className="qe-db-popover qe-db-export-menu" role="menu" aria-label="表格操作菜单">
                {onToggleFilters && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-db-menu-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onToggleFilters();
                    }}
                  >
                    <IconFilter size={12} />
                    <span>
                      筛选条件{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                    </span>
                  </button>
                )}
                <div className="qe-db-menu-sep" role="separator" />
                {onAddRow && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-db-menu-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onAddRow();
                    }}
                  >
                    添加一行
                  </button>
                )}
                {onAddColumn && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-db-menu-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onAddColumn();
                    }}
                  >
                    添加一列
                  </button>
                )}
                {tableRowCount > 0 && onRemoveLastRow && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-db-menu-item is-danger"
                    onClick={() => {
                      setMoreOpen(false);
                      onRemoveLastRow();
                    }}
                  >
                    删除末行
                  </button>
                )}
                {tableColCount > 1 && onRemoveLastColumn && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-db-menu-item is-danger"
                    onClick={() => {
                      setMoreOpen(false);
                      onRemoveLastColumn();
                    }}
                  >
                    删除末列
                  </button>
                )}
                {hasCustomColWidths && onResetColWidths && (
                  <>
                    <div className="qe-db-menu-sep" role="separator" />
                    <button
                      type="button"
                      role="menuitem"
                      className="qe-db-menu-item"
                      aria-label="重置列宽"
                      onClick={() => {
                        setMoreOpen(false);
                        onResetColWidths();
                      }}
                    >
                      自适应列宽
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
