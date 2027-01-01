/**
 * Inline Database Table block facade (`TableBlockEditor` — 100% backwards compatible).
 * Upgrades any GFM pipe table seamlessly into 12 interactive views powered by `uplot@1.6.32`,
 * zero-dependency SVG pie/donut, KPI sparkline cards, pointer-capture Kanban, cards, list,
 * split-table preview, wide/fullscreen mode, Keynote dual-tab inspector, and @2x PNG/CSV export.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './elements/table.css';
import {
  getOverlayNodeTopStackZ,
  isSurfaceOverlayOccluded,
} from './elements/useElementSurfacePortal.ts';
import {
  addTableColumn,
  addTableRow,
  applyFiltersAndSort,
  buildChartSeriesData,
  buildDefaultViewForType,
  DB_VIEW_LABELS,
  findSmartQuickLogTarget,
  generateDbViewId,
  getActiveDbView,
  insertTableRowAt,
  parsePipeTable,
  removeTableColumn,
  removeTableRow,
  serializePipeTable,
  serializeTableToCsv,
  setTableColumnWidths,
  setTableDbMeta,
  type DbTableMeta,
  type DbTableViewConfig,
  type DbViewType,
} from '@qipao/markdown';
import { triggerBlobDownload, type ImageExportMetadata } from './whiteboard-export.ts';
import { DEFAULT_EDITOR_LABELS, type DbFloatingPanelParams, type EditorLabels } from './types.ts';
import { resolveDbPalette } from './database/db-palettes.ts';
import {
  copyChartCardPngToClipboard,
  exportChartCardImage,
} from './database/db-chart-export.ts';
import { DbChartView } from './database/DbChartView.tsx';
import { DbPieChartView } from './database/DbPieChartView.tsx';
import { DbKpiView } from './database/DbKpiView.tsx';
import { DbCardsView, DbKanbanView, DbListView } from './database/DbCollectionViews.tsx';
import { DbTableGrid } from './database/DbTableGrid.tsx';
import { DbViewBar } from './database/DbViewBar.tsx';
import { DbDataFieldEditor } from './database/DbDataFieldEditor.tsx';

export interface TableBlockChangeMeta {
  undoKind?: 'typing' | 'boundary';
  coalesceKey?: string;
}

export interface TableBlockEditorProps {
  raw: string;
  blockIndex?: number;
  readOnly?: boolean;
  revealHighlightSyntax?: boolean;
  colorScheme?: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
  exportMetaDefaults?: ImageExportMetadata;
  hasLivePeers?: boolean;
  renderFloatingPanel?: (params: DbFloatingPanelParams) => React.ReactNode;
  labels?: EditorLabels;
  onChange: (nextRaw: string, meta?: TableBlockChangeMeta) => void;
  /** Called when Enter or Cmd/Ctrl+Enter advances past the last row of the table. */
  onExitBelow?: () => void;
  /** Called when Shift+Cmd/Ctrl+Enter requests a new line above the table. */
  onExitAbove?: () => void;
  onTagClick?: (tagPath: string) => void;
  onWikiLinkClick?: (
    target: string,
    meta?: { inPopup?: boolean; anchor?: Element | null },
  ) => void;
}

function syncFullscreenPortalHost(params: {
  slot: HTMLDivElement | null;
  rootEl: HTMLDivElement | null;
  portalEl: HTMLDivElement | null;
  outerScrollerRef: React.MutableRefObject<{ el: HTMLElement; scrollTop: number } | null>;
  isFullscreen: boolean;
  effectiveScheme: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
}): void {
  const {
    slot,
    rootEl,
    portalEl,
    outerScrollerRef,
    isFullscreen,
    effectiveScheme,
    themePalette,
    editorStyle,
  } = params;
  const hostEl = rootEl?.parentElement;
  if (!portalEl || !slot || !hostEl || hostEl !== portalEl) return;
  const activeEl =
    document.activeElement instanceof HTMLElement && hostEl.contains(document.activeElement)
      ? document.activeElement
      : null;
  const scrollSnapshots = Array.from(
    hostEl.querySelectorAll<HTMLElement>('.qe-table-scroll, .qe-db-kanban-board'),
  ).map((el) => ({ el, left: el.scrollLeft, top: el.scrollTop }));

  if (isFullscreen) {
    if (hostEl.parentNode !== document.body) {
      const h = rootEl?.getBoundingClientRect().height ?? 0;
      if (h > 0) slot.style.height = `${Math.round(h)}px`;
      let sc: HTMLElement | null = slot.parentElement;
      while (sc) {
        const ov = getComputedStyle(sc).overflowY;
        if ((ov === 'auto' || ov === 'scroll') && sc.scrollHeight > sc.clientHeight) {
          outerScrollerRef.current = { el: sc, scrollTop: sc.scrollTop };
          break;
        }
        sc = sc.parentElement;
      }
      hostEl.className = 'qe-root qe-db-fullscreen-portal';
      document.body.appendChild(hostEl);
    }
    hostEl.dataset.colorScheme = effectiveScheme;
    if (themePalette) hostEl.dataset.themePalette = themePalette;
    else delete hostEl.dataset.themePalette;
    if (editorStyle) hostEl.dataset.editorStyle = editorStyle;
    else delete hostEl.dataset.editorStyle;
  } else if (hostEl.parentNode !== slot) {
    slot.style.height = '';
    hostEl.className = '';
    delete hostEl.dataset.colorScheme;
    delete hostEl.dataset.themePalette;
    delete hostEl.dataset.editorStyle;
    slot.appendChild(hostEl);
    const savedOuter = outerScrollerRef.current;
    outerScrollerRef.current = null;
    if (savedOuter && savedOuter.el.isConnected) {
      savedOuter.el.scrollTop = savedOuter.scrollTop;
    }
  }

  for (const s of scrollSnapshots) {
    if (s.el.isConnected) {
      s.el.scrollLeft = s.left;
      s.el.scrollTop = s.top;
    }
  }
  if (activeEl && activeEl.isConnected) {
    activeEl.focus({ preventScroll: true });
  }
}

export function TableBlockEditor({
  raw,
  blockIndex = 0,
  readOnly = false,
  revealHighlightSyntax = false,
  colorScheme,
  themePalette,
  editorStyle,
  exportMetaDefaults,
  hasLivePeers = false,
  renderFloatingPanel,
  labels = DEFAULT_EDITOR_LABELS,
  onChange,
  onExitBelow,
  onExitAbove,
  onTagClick,
  onWikiLinkClick,
}: TableBlockEditorProps) {
  const table = useMemo(() => parsePipeTable(raw), [raw]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inlineHostRef = useRef<HTMLDivElement | null>(null);
  const outerScrollerRef = useRef<{ el: HTMLElement; scrollTop: number } | null>(null);
  const [portalEl] = useState<HTMLDivElement | null>(() =>
    typeof document !== 'undefined' ? document.createElement('div') : null,
  );
  const chartCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pieSvgRef = useRef<SVGSVGElement | null>(null);

  const [localViewId, setLocalViewId] = useState<string | null>(null);
  const [localTempView, setLocalTempView] = useState<DbTableViewConfig | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [inspectorAnchor, setInspectorAnchor] = useState<HTMLElement | null>(null);
  const [tableEditingCell, setTableEditingCell] = useState<{ row: number; col: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string>('');
  const flashTimerRef = useRef<number | null>(null);
  const blockKeyPrefix = `db:${blockIndex}`;

  const flash = useCallback((msg: string) => {
    setToastMsg(msg);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setToastMsg((cur) => (cur === msg ? '' : cur));
    }, 2000);
  }, []);

  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape' && !inspectorOpen) {
        if (
          rootRef.current &&
          isSurfaceOverlayOccluded(
            rootRef.current,
            getOverlayNodeTopStackZ(rootRef.current) || 10010,
          )
        ) {
          return;
        }
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectorOpen, isFullscreen]);

  const palette = useMemo(
    () =>
      resolveDbPalette({
        colorScheme,
        themePalette,
        editorStyle,
      }),
    [colorScheme, editorStyle, themePalette],
  );

  const persistedViews = useMemo<DbTableViewConfig[]>(() => {
    if (!table) return [];
    const list = table.db?.views;
    if (list && list.length > 0) return list;
    return [{ id: 'default-table', type: 'table', name: '表格' }];
  }, [table]);

  const activeView = useMemo<DbTableViewConfig>(() => {
    if (!table) return { id: 'default-table', type: 'table', name: '表格' };
    if (readOnly && localTempView) return localTempView;
    return getActiveDbView(table, readOnly || hasLivePeers ? localViewId : null);
  }, [hasLivePeers, localTempView, localViewId, readOnly, table]);

  const compiled = useMemo(() => {
    if (!table) return null;
    if (activeView.type === 'table') return null;
    return buildChartSeriesData(table, activeView);
  }, [activeView, table]);

  const filteredRowIndices = useMemo(() => {
    if (!table) return [];
    if (compiled) return compiled.filteredRowIndices;
    return applyFiltersAndSort(table, activeView).rowIndices;
  }, [activeView, compiled, table]);

  const effectiveScheme: 'dark' | 'light' =
    colorScheme ??
    (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light'
      ? 'light'
      : 'dark');

  // Zero-unmount DOM reparenting: moving the portal host between inline slot and `document.body`
  // preserves the exact React Fiber subtree (uPlot instance, scrollLeft, focus, inspector anchor).
  useLayoutEffect(() => {
    syncFullscreenPortalHost({
      slot: inlineHostRef.current,
      rootEl: rootRef.current,
      portalEl,
      outerScrollerRef,
      isFullscreen,
      effectiveScheme,
      themePalette,
      editorStyle,
    });
  }, [editorStyle, effectiveScheme, isFullscreen, portalEl, themePalette]);

  useEffect(() => {
    if (!portalEl) return;
    return () => {
      portalEl.remove();
    };
  }, [portalEl]);

  if (!table) {
    return <pre className="qe-code-pre">{raw}</pre>;
  }

  const commitTable = (nextRaw: string, meta?: TableBlockChangeMeta) => {
    if (readOnly) return;
    onChange(nextRaw, meta);
  };

  const commitDbMeta = (nextDb: DbTableMeta, meta?: TableBlockChangeMeta) => {
    if (readOnly) return;
    commitTable(serializePipeTable(setTableDbMeta(table, nextDb)), meta);
  };

  const ensureViewsArray = (): DbTableViewConfig[] => {
    const existing = table.db?.views;
    if (existing && existing.length > 0) return existing.map((v) => ({ ...v }));
    return [{ id: 'default-table', type: 'table', name: '表格' }];
  };

  const handleSelectView = (viewId: string) => {
    setLocalTempView(null);
    if (readOnly) {
      setLocalViewId(viewId);
      return;
    }
    if (hasLivePeers) {
      // Anti-Ping-Pong: never hijack peers' active view during live multiplayer collaboration.
      setLocalViewId(viewId);
      return;
    }
    setLocalViewId(null);
    const views = ensureViewsArray();
    if (views.length === 1 && views[0]!.id === 'default-table' && !table.db?.views) {
      return;
    }
    commitDbMeta({ ...table.db, views, activeViewId: viewId }, { undoKind: 'boundary' });
  };

  const handlePinDefaultView = (viewId: string) => {
    if (readOnly) return;
    const views = ensureViewsArray();
    commitDbMeta({ ...table.db, views, activeViewId: viewId }, { undoKind: 'boundary' });
    setLocalViewId(null);
    flash('已设为默认打开视图');
  };

  const handleAddView = (type: DbViewType) => {
    if (readOnly) return;
    const baseViews = ensureViewsArray();
    const newId = generateDbViewId(baseViews);
    const newView = {
      ...buildDefaultViewForType(table, type),
      id: newId,
      name: DB_VIEW_LABELS[type],
    };
    const nextViews = [...baseViews, newView];
    if (hasLivePeers) {
      commitDbMeta(
        {
          ...table.db,
          views: nextViews,
          activeViewId: table.db?.activeViewId ?? baseViews[0]!.id,
        },
        { undoKind: 'boundary' },
      );
      setLocalViewId(newId);
    } else {
      commitDbMeta(
        { ...table.db, views: nextViews, activeViewId: newId },
        { undoKind: 'boundary' },
      );
      setLocalViewId(null);
    }
  };

  const handleUpdateView = (
    nextView: DbTableViewConfig,
    opts?: TableBlockChangeMeta,
  ) => {
    if (readOnly) {
      setLocalTempView(nextView);
      return;
    }
    const baseViews = ensureViewsArray();
    const hasMatch = baseViews.some((v) => v.id === nextView.id);
    const nextViews = hasMatch
      ? baseViews.map((v) => (v.id === nextView.id ? nextView : v))
      : [...baseViews, nextView];
    const nextActiveId = hasLivePeers
      ? (table.db?.activeViewId ?? baseViews[0]!.id)
      : nextView.id;
    commitDbMeta(
      { ...table.db, views: nextViews, activeViewId: nextActiveId },
      opts ?? { undoKind: 'boundary' },
    );
  };

  const handleRenameView = (viewId: string, nextName: string) => {
    if (readOnly) return;
    const baseViews = ensureViewsArray();
    const nextViews = baseViews.map((v) => (v.id === viewId ? { ...v, name: nextName } : v));
    commitDbMeta({ ...table.db, views: nextViews }, { undoKind: 'boundary' });
  };

  const handleRemoveView = (viewId: string) => {
    if (readOnly) return;
    const baseViews = ensureViewsArray();
    if (baseViews.length <= 1) return;
    const nextViews = baseViews.filter((v) => v.id !== viewId);
    const nextActiveId =
      table.db?.activeViewId === viewId ? nextViews[0]!.id : table.db?.activeViewId;
    if (localViewId === viewId) setLocalViewId(nextViews[0]!.id);
    commitDbMeta(
      { ...table.db, views: nextViews, activeViewId: nextActiveId },
      { undoKind: 'boundary' },
    );
  };

  const focusInlineTableForEdit = (focusTarget: { row: number; col: number }) => {
    setTableEditingCell(focusTarget);
    if (activeView.type === 'table' || activeView.splitTable) return;
    const views = ensureViewsArray();
    const tableView = views.find((v) => v.type === 'table');
    if (tableView) {
      handleSelectView(tableView.id);
      return;
    }
    const nextViews: DbTableViewConfig[] = [
      { id: 'default-table', type: 'table', name: '表格' },
      ...views,
    ];
    commitDbMeta(
      {
        ...table.db,
        views: nextViews,
        activeViewId: hasLivePeers
          ? (table.db?.activeViewId ?? views[0]!.id)
          : 'default-table',
      },
      { undoKind: 'boundary' },
    );
    if (hasLivePeers) setLocalViewId('default-table');
  };

  const handleQuickLog = () => {
    if (readOnly) return;
    const target = findSmartQuickLogTarget(table, activeView);
    let focusTarget: { row: number; col: number };
    if (target.kind === 'focus-empty') {
      focusTarget = { row: target.rowIndex, col: target.colIndex };
    } else {
      const values = table.headers.map((_, ci) =>
        ci === target.xCol && target.prefillDate ? target.prefillDate : '',
      );
      commitTable(serializePipeTable(insertTableRowAt(table, target.insertAt, values)), {
        undoKind: 'boundary',
      });
      focusTarget = { row: target.insertAt, col: target.focusCol };
    }
    focusInlineTableForEdit(focusTarget);
  };

  const buildExportInput = () => {
    const legend =
      compiled?.series
        .filter((s) => !s.hidden)
        .map((s, idx) => ({
          label: s.label,
          color: s.color || palette.series[idx % palette.series.length]!,
        })) ?? [];
    return {
      title: activeView.title || table.db?.name || activeView.name,
      subtitle: activeView.subtitle,
      canvas: chartCanvasRef.current,
      svg: pieSvgRef.current,
      legend,
      palette,
      meta: exportMetaDefaults,
    };
  };

  const handleExportImage = async () => {
    try {
      await exportChartCardImage(buildExportInput());
      flash('已导出图表图片');
    } catch (err) {
      flash(err instanceof Error ? err.message : '导出图片失败');
    }
  };

  const handleCopyImage = async () => {
    try {
      const ok = await copyChartCardPngToClipboard(buildExportInput());
      flash(ok ? '已复制图表图片到剪贴板' : '当前环境不支持复制图片');
    } catch {
      flash('复制图片失败');
    }
  };

  const handleExportCsv = () => {
    const csv = serializeTableToCsv(table);
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const baseName = (table.db?.name || activeView.title || 'qipao-table').replace(/[\\/:*?"<>|]/g, '-');
    triggerBlobDownload(blob, `${baseName}.csv`);
    flash('已导出 CSV 表格');
  };

  const chartHeight = previewHeight ?? activeView.height ?? 280;
  const toggleInspector = (anchor: HTMLElement | null) => {
    if (anchor) setInspectorAnchor(anchor);
    setInspectorOpen((v) => !v);
  };
  const openInlineData = () => {
    const firstEmptyRow = table.rows.findIndex((r) =>
      r.every((c, ci) => ci === (activeView.xCol ?? 0) || !c.trim()),
    );
    focusInlineTableForEdit({
      row: firstEmptyRow >= 0 ? firstEmptyRow : 0,
      col: Math.min(1, table.headers.length - 1),
    });
  };

  const renderActiveVisualization = () => {
    if (activeView.type === 'table') {
      return (
        <DbTableGrid
          table={table}
          raw={raw}
          view={activeView}
          rowIndices={filteredRowIndices}
          readOnly={readOnly}
          revealHighlightSyntax={revealHighlightSyntax}
          labels={labels}
          blockKeyPrefix={blockKeyPrefix}
          editingCell={tableEditingCell}
          onEditingCellChange={setTableEditingCell}
          showFilters={filtersOpen}
          onShowFiltersChange={setFiltersOpen}
          onUpdateView={(patch) => handleUpdateView({ ...activeView, ...patch })}
          onChange={commitTable}
          onExitBelow={onExitBelow}
          onExitAbove={onExitAbove}
          onTagClick={onTagClick}
          onWikiLinkClick={onWikiLinkClick}
        />
      );
    }
    if (!compiled) return null;
    if (activeView.type === 'pie' || activeView.type === 'donut') {
      return (
        <DbPieChartView
          table={table}
          view={activeView}
          compiled={compiled}
          palette={palette}
          height={chartHeight}
          readOnly={readOnly}
          svgRef={pieSvgRef}
          onOpenDataEditor={openInlineData}
          onOpenInspector={() => toggleInspector(rootRef.current)}
        />
      );
    }
    if (activeView.type === 'kpi') {
      return (
        <DbKpiView
          view={activeView}
          compiled={compiled}
          palette={palette}
          readOnly={readOnly}
          onOpenDataEditor={openInlineData}
          onOpenInspector={() => toggleInspector(rootRef.current)}
        />
      );
    }
    if (activeView.type === 'cards') {
      return (
        <DbCardsView
          table={table}
          view={activeView}
          rowIndices={filteredRowIndices}
          palette={palette}
          readOnly={readOnly}
          onCommitTable={commitTable}
          blockKeyPrefix={blockKeyPrefix}
        />
      );
    }
    if (activeView.type === 'kanban') {
      return (
        <DbKanbanView
          table={table}
          view={activeView}
          rowIndices={filteredRowIndices}
          palette={palette}
          readOnly={readOnly}
          onCommitTable={commitTable}
          blockKeyPrefix={blockKeyPrefix}
        />
      );
    }
    if (activeView.type === 'list') {
      return (
        <DbListView
          table={table}
          view={activeView}
          rowIndices={filteredRowIndices}
          palette={palette}
          readOnly={readOnly}
          onCommitTable={commitTable}
          blockKeyPrefix={blockKeyPrefix}
        />
      );
    }
    return (
      <DbChartView
        table={table}
        view={activeView}
        compiled={compiled}
        palette={palette}
        height={chartHeight}
        readOnly={readOnly}
        canvasRef={chartCanvasRef}
        onOpenDataEditor={openInlineData}
        onOpenInspector={() => toggleInspector(rootRef.current)}
      />
    );
  };

  const containerCls = `qe-db-block${activeView.wide ? ' is-wide' : ''}${isFullscreen ? ' is-fullscreen' : ''}${activeView.type === 'table' ? ' is-table-mode' : ' is-view-mode'}`;

  const hasCustomColWidths = Boolean(
    table.colWidths?.some((w) => typeof w === 'number' && Number.isFinite(w) && w >= 52),
  );
  const activeFilterCount = activeView.filters?.length ?? 0;

  const blockNode = (
    <div ref={rootRef} className={containerCls} data-db-block="" data-db-view={activeView.type}>
      <DbViewBar
        views={persistedViews}
        activeView={activeView}
        persistedActiveViewId={table.db?.activeViewId}
        hasLivePeers={hasLivePeers}
        readOnly={readOnly}
        inspectorOpen={inspectorOpen}
        isFullscreen={isFullscreen}
        tableRowCount={table.rows.length}
        tableColCount={table.headers.length}
        hasCustomColWidths={hasCustomColWidths}
        activeFilterCount={activeFilterCount}
        filtersOpen={filtersOpen}
        onSelectView={handleSelectView}
        onPinDefaultView={handlePinDefaultView}
        onAddView={handleAddView}
        onRenameView={handleRenameView}
        onRemoveView={handleRemoveView}
        onToggleSplitTable={() => handleUpdateView({ ...activeView, splitTable: !activeView.splitTable })}
        onToggleWide={() => handleUpdateView({ ...activeView, wide: !activeView.wide })}
        onToggleFullscreen={() => setIsFullscreen((v) => !v)}
        onQuickLog={handleQuickLog}
        onToggleInspector={toggleInspector}
        onToggleFilters={() => {
          if (filtersOpen && activeFilterCount === 0) {
            setFiltersOpen(false);
          } else {
            setFiltersOpen(true);
            if (activeFilterCount === 0) {
              handleUpdateView({
                ...activeView,
                filters: [{ col: 0, op: 'not_empty', value: '' }],
              });
            }
          }
        }}
        onAddRow={() => commitTable(serializePipeTable(addTableRow(table)), { undoKind: 'boundary' })}
        onAddColumn={() =>
          commitTable(
            serializePipeTable(addTableColumn(table, `列 ${table.headers.length + 1}`)),
            { undoKind: 'boundary' },
          )
        }
        onRemoveLastRow={() => {
          if (table.rows.length > 0) {
            commitTable(serializePipeTable(removeTableRow(table, table.rows.length - 1)), {
              undoKind: 'boundary',
            });
          }
        }}
        onRemoveLastColumn={() => {
          if (table.headers.length > 1) {
            commitTable(serializePipeTable(removeTableColumn(table, table.headers.length - 1)), {
              undoKind: 'boundary',
            });
          }
        }}
        onResetColWidths={() =>
          commitTable(serializePipeTable(setTableColumnWidths(table, null)), {
            undoKind: 'boundary',
          })
        }
        onExportImage={() => void handleExportImage()}
        onCopyImage={() => void handleCopyImage()}
        onExportCsv={handleExportCsv}
      />

      <div className="qe-db-stage">{renderActiveVisualization()}</div>

      {activeView.type !== 'table' && activeView.splitTable && (
        <div className="qe-db-split-table">
          <DbTableGrid
            table={table}
            raw={raw}
            view={activeView}
            rowIndices={filteredRowIndices}
            readOnly={readOnly}
            revealHighlightSyntax={revealHighlightSyntax}
            labels={labels}
            blockKeyPrefix={blockKeyPrefix}
            editingCell={tableEditingCell}
            onEditingCellChange={setTableEditingCell}
            showFilters={filtersOpen}
            onShowFiltersChange={setFiltersOpen}
            onUpdateView={(patch) => handleUpdateView({ ...activeView, ...patch })}
            onChange={commitTable}
            onExitBelow={onExitBelow}
            onExitAbove={onExitAbove}
            onTagClick={onTagClick}
            onWikiLinkClick={onWikiLinkClick}
          />
        </div>
      )}

      {toastMsg && (
        <div className="qe-db-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}

      {!readOnly && inspectorOpen && (
        <DbDataFieldEditor
          id={`${blockIndex}-${activeView.id}`}
          table={table}
          view={activeView}
          palette={palette}
          anchor={inspectorAnchor}
          blockKeyPrefix={blockKeyPrefix}
          isFullscreen={isFullscreen}
          renderFloatingPanel={renderFloatingPanel}
          onUpdateView={handleUpdateView}
          onPreviewHeight={setPreviewHeight}
          onClose={() => {
            setInspectorOpen(false);
            setPreviewHeight(null);
          }}
        />
      )}
    </div>
  );

  return (
    <div ref={inlineHostRef} className="qe-db-host-slot">
      {portalEl ? createPortal(blockNode, portalEl) : blockNode}
    </div>
  );
}
