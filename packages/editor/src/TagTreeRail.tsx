import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  EDITOR_SYS_TRIE_PATHS,
  USER_TAG_TRIE_PREFIX,
  fromUserTagTriePath,
  parseMySharesMountTriePath,
  parseSharedMountTriePath,
  type TaxonomyTrie,
  type TaxonomyTrieNode,
} from '@qipao/taxonomy';
import {
  getOverlayNodeTopStackZ,
  isSurfaceOverlayOccluded,
} from './elements/useElementSurfacePortal.ts';
import {
  DEFAULT_TAG_RAIL_LABELS,
  type TagNodeShareState,
  type TagTreeRailLabels,
} from './types.ts';

export interface TagTreeRailProps {
  trie: TaxonomyTrie;
  loading?: boolean;
  selectedTriePath: string;
  onSelectTriePath: (triePath: string) => void;
  getNodeShareState?: (triePath: string) => TagNodeShareState;
  onShareTag?: (tagPath: string, anchorEl?: HTMLElement | null) => void;
  onShareSettings?: (triePath: string, anchorEl?: HTMLElement | null) => void;
  onStopShare?: (triePath: string) => void;
  onLeaveShare?: (triePath: string) => void;
  onRenameTag?: (tagPath: string, anchorEl?: HTMLElement | null) => void;
  onDeleteTag?: (tagPath: string) => void;
  side?: 'left' | 'right';
  onToggleSide?: () => void;
  collapsed?: boolean;
  /** Disable width transition while the user actively drags a column resize handle. */
  resizing?: boolean;
  onCollapse?: () => void;
  variant?: 'rail' | 'drawer';
  /** `split`: 文档/标签分栏（默认）；`unified`: 纯统一标签树（无分栏/分割线，仅渲染有文档的虚拟标签） */
  mode?: 'split' | 'unified';
  /** Whether to show numeric resource counts on each rail row (default: true). */
  showCounts?: boolean;
  /** Optional status indicator or control placed inside the rail header before collapse/swap buttons. */
  headerTrailing?: ReactNode;
  onCloseDrawer?: () => void;
  onOpenSettings?: (opener?: HTMLElement | null) => void;
  labels?: TagTreeRailLabels;
}

type CtxMenuNamespace = 'user-tag' | 'my-shares-mount' | 'shared-incoming';

function getDisplayText(node: TaxonomyTrieNode): string {
  return node.displayLabel ?? node.label;
}

function getSortedChildren(node: TaxonomyTrieNode | null): TaxonomyTrieNode[] {
  if (!node || node.children.size === 0) return [];
  return Array.from(node.children.values()).sort((a, b) =>
    getDisplayText(a).localeCompare(getDisplayText(b), 'zh-CN'),
  );
}

function collectSubtreePaths(node: TaxonomyTrieNode): string[] {
  const out: string[] = [node.path];
  for (const child of node.children.values()) {
    out.push(...collectSubtreePaths(child));
  }
  return out;
}

function isMountSysPath(path: string): boolean {
  return (
    path === EDITOR_SYS_TRIE_PATHS.SHARED || path === EDITOR_SYS_TRIE_PATHS.MY_SHARES
  );
}

function ChevronSvg({ open }: { open: boolean }) {
  return (
    <svg
      className="qe-tree-chev-svg"
      data-open={open ? 'true' : 'false'}
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
    >
      <path d="M4.5 2.5L8 6L4.5 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PencilSvg() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M11.5 2.5L13.5 4.5L5.5 12.5H3.5V10.5L11.5 2.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

function TrashSvg() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 4.5H13M6 4.5V3H10V4.5M5 4.5L5.5 13H10.5L11 4.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ShareLinkSvg({ size = 12.5, withDot = false }: { size?: number; withDot?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.8 9.2a2.5 2.5 0 0 0 3.54 0l2-2a2.5 2.5 0 0 0-3.54-3.54L7.7 4.75M9.2 6.8a2.5 2.5 0 0 0-3.54 0l-2 2a2.5 2.5 0 0 0 3.54 3.54l1.08-1.08"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {withDot && <circle className="qe-tree-share-dot" cx="12.6" cy="12.2" r="2.1" />}
    </svg>
  );
}

function ShareUsersSvg({ size = 12.5 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="6.2" cy="5.4" r="2.2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M2.2 12.8a4 4 0 0 1 8 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M11 3.8a2 2 0 0 1 0 3.6M12.2 9.4a3.2 3.2 0 0 1 2 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function LeaveSvg() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1H6M10.5 5l3 3-3 3M13.5 8h-7" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CloseSvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4L12 12M12 4L4 12" />
    </svg>
  );
}

function SwapSvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 5.5H13M10.5 3L13 5.5L10.5 8M13 10.5H3M5.5 8L3 10.5L5.5 13" />
    </svg>
  );
}

function SettingsSvg() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01A1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

function ShareBadge({ state }: { state: TagNodeShareState }) {
  if (!state) return null;
  if (state === 'direct-public') {
    return (
      <span
        className="qe-tree-share-badge is-public"
        data-share-state="direct-public"
        title="已开启免登录公开链接"
        aria-label="已开启免登录公开链接"
      >
        <ShareLinkSvg withDot />
      </span>
    );
  }
  if (state === 'direct-collab') {
    return (
      <span
        className="qe-tree-share-badge is-collab"
        data-share-state="direct-collab"
        title="已与指定账号协作共享"
        aria-label="已与指定账号协作共享"
      >
        <ShareUsersSvg />
      </span>
    );
  }
  return (
    <span
      className="qe-tree-share-badge is-inherited"
      data-share-state="inherited"
      title="继承上级或包含共享子标签"
      aria-label="继承共享"
    >
      <ShareLinkSvg />
    </span>
  );
}

export const TagTreeRail = memo(function TagTreeRail({
  trie,
  loading = false,
  selectedTriePath,
  onSelectTriePath,
  getNodeShareState,
  onShareTag,
  onShareSettings,
  onStopShare,
  onLeaveShare,
  onRenameTag,
  onDeleteTag,
  side = 'left',
  onToggleSide,
  collapsed = false,
  resizing = false,
  onCollapse,
  variant = 'rail',
  mode = 'split',
  showCounts = true,
  headerTrailing,
  onCloseDrawer,
  onOpenSettings,
  labels = DEFAULT_TAG_RAIL_LABELS,
}: TagTreeRailProps) {
  const isDrawer = variant === 'drawer';
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [ctxMenu, setCtxMenu] = useState<{
    namespace: CtxMenuNamespace;
    node: TaxonomyTrieNode;
    userTagPath: string | null;
    isExactMountRoot: boolean;
    hasChildren: boolean;
    label: string;
    x: number;
    y: number;
    rowEl: HTMLElement | null;
  } | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const items = () =>
      Array.from(
        ctxMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [],
      );
    const raf = window.requestAnimationFrame(() => {
      items()[0]?.focus();
    });
    const onPointerDown = (ev: MouseEvent) => {
      if (ctxMenuRef.current?.contains(ev.target as Node | null)) return;
      setCtxMenu(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || ev.isComposing || ev.keyCode === 229) return;
      if (
        ctxMenuRef.current &&
        isSurfaceOverlayOccluded(
          ctxMenuRef.current,
          getOverlayNodeTopStackZ(ctxMenuRef.current) || 10095,
          { ignoreTransientMenus: true },
        )
      ) {
        return;
      }
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        const prevRow = ctxMenu.rowEl;
        setCtxMenu(null);
        prevRow?.querySelector<HTMLButtonElement>('.qe-tree-main')?.focus();
        return;
      }
      if (ev.key === 'Tab') {
        const prevRow = ctxMenu.rowEl;
        setCtxMenu(null);
        prevRow?.querySelector<HTMLButtonElement>('.qe-tree-main')?.focus();
        return;
      }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Home' || ev.key === 'End') {
        const list = items();
        if (list.length === 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        const idx = list.indexOf(document.activeElement as HTMLButtonElement);
        if (ev.key === 'Home') list[0]?.focus();
        else if (ev.key === 'End') list[list.length - 1]?.focus();
        else if (ev.key === 'ArrowDown') list[idx < 0 ? 0 : (idx + 1) % list.length]?.focus();
        else list[idx < 0 ? list.length - 1 : (idx - 1 + list.length) % list.length]?.focus();
      }
    };
    const onDismiss = () => setCtxMenu(null);
    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('resize', onDismiss);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
    };
  }, [ctxMenu]);

  useEffect(() => {
    const el = asideRef.current;
    if (!el || isDrawer) return;
    if (collapsed) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }, [collapsed, isDrawer]);

  // Derive expanded set with ancestors of currently selected path always visible.
  const effectiveExpanded = useMemo(() => {
    const parts = selectedTriePath.split('/').filter(Boolean);
    if (parts.length <= 2) return expanded;
    const next = new Set(expanded);
    for (let i = 2; i < parts.length; i += 1) {
      next.add(parts.slice(0, i).join('/'));
    }
    return next;
  }, [expanded, selectedTriePath]);

  const userTagRoot = useMemo(() => trie.navigate([USER_TAG_TRIE_PREFIX]), [trie]);
  const userTagChildren = useMemo(() => getSortedChildren(userTagRoot), [userTagRoot]);

  const sysItems = useMemo(
    () => [
      { path: EDITOR_SYS_TRIE_PATHS.ALL, label: labels.all },
      { path: EDITOR_SYS_TRIE_PATHS.MY_SHARES, label: labels.myShares },
      { path: EDITOR_SYS_TRIE_PATHS.SHARED, label: labels.shared },
      { path: EDITOR_SYS_TRIE_PATHS.PINNED, label: labels.pinned },
      { path: EDITOR_SYS_TRIE_PATHS.UNCLASSIFIED, label: labels.unclassified },
      { path: EDITOR_SYS_TRIE_PATHS.ARCHIVE, label: labels.archive },
      { path: EDITOR_SYS_TRIE_PATHS.TRASH, label: labels.trash },
    ],
    [labels],
  );

  const visibleSysItems = useMemo(
    () =>
      sysItems.flatMap((item) => {
        const node = trie.navigate(item.path.split('/'));
        if (!node) return [];
        const isEmpty = node.resourceCounts.size === 0 && node.children.size === 0;
        if (isMountSysPath(item.path) && isEmpty) return [];
        if (mode === 'unified' && isEmpty && selectedTriePath !== item.path) return [];
        return [{ ...item, node }];
      }),
    [mode, selectedTriePath, sysItems, trie],
  );

  const toggleExpanded = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const expandSubtree = useCallback((node: TaxonomyTrieNode) => {
    const paths = collectSubtreePaths(node);
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const p of paths) next.add(p);
      return next;
    });
  }, []);

  const collapseSubtree = useCallback((node: TaxonomyTrieNode) => {
    const paths = new Set(collectSubtreePaths(node));
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const p of paths) next.delete(p);
      return next;
    });
  }, []);

  const handleTreeKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) {
      return;
    }
    const isRtl =
      typeof window !== 'undefined' &&
      window.getComputedStyle(ev.currentTarget).direction === 'rtl';
    const expandKey = isRtl ? 'ArrowLeft' : 'ArrowRight';
    const collapseKey = isRtl ? 'ArrowRight' : 'ArrowLeft';
    const mainButtons = Array.from(
      ev.currentTarget.querySelectorAll<HTMLButtonElement>('.qe-tree-main'),
    );
    if (mainButtons.length === 0) return;
    const idx = mainButtons.indexOf(document.activeElement as HTMLButtonElement);

    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      mainButtons[idx < 0 ? 0 : Math.min(idx + 1, mainButtons.length - 1)]?.focus();
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      mainButtons[idx < 0 ? mainButtons.length - 1 : Math.max(idx - 1, 0)]?.focus();
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      mainButtons[0]?.focus();
    } else if (ev.key === 'End') {
      ev.preventDefault();
      mainButtons[mainButtons.length - 1]?.focus();
    } else if (idx >= 0 && (ev.key === expandKey || ev.key === collapseKey)) {
      const row = mainButtons[idx]?.closest<HTMLElement>('.qe-tree-row');
      const rowPath = row?.dataset.triePath;
      if (!rowPath) return;
      const isExpandable = row.hasAttribute('aria-expanded');
      const isOpen = row.getAttribute('aria-expanded') === 'true';
      if (ev.key === expandKey && isExpandable && !isOpen) {
        ev.preventDefault();
        toggleExpanded(rowPath);
      } else if (ev.key === collapseKey && isExpandable && isOpen) {
        ev.preventDefault();
        toggleExpanded(rowPath);
      }
    }
  };

  const resolveMenuDescriptor = (
    node: TaxonomyTrieNode,
    hasChildren: boolean,
  ): { namespace: CtxMenuNamespace; userTagPath: string | null; isExactMountRoot: boolean; hasActions: boolean } | null => {
    const userTagPath = fromUserTagTriePath(node.path);
    if (userTagPath) {
      const hasActions = Boolean(hasChildren || onShareTag || onRenameTag || onDeleteTag);
      return hasActions
        ? { namespace: 'user-tag', userTagPath, isExactMountRoot: false, hasActions }
        : null;
    }
    const myMount = parseMySharesMountTriePath(node.path);
    if (myMount) {
      const isExactMountRoot = myMount.subParts.length === 0;
      const hasActions = Boolean(hasChildren || onShareSettings || (isExactMountRoot && onStopShare));
      return hasActions
        ? { namespace: 'my-shares-mount', userTagPath: null, isExactMountRoot, hasActions }
        : null;
    }
    const sharedMount = parseSharedMountTriePath(node.path);
    if (sharedMount) {
      const isExactMountRoot =
        sharedMount.kind === 'owner' ||
        (sharedMount.kind === 'mount' && sharedMount.subParts.length === 0);
      const hasActions = Boolean(hasChildren || (isExactMountRoot && onLeaveShare));
      return hasActions
        ? { namespace: 'shared-incoming', userTagPath: null, isExactMountRoot, hasActions }
        : null;
    }
    return null;
  };

  const renderNode = (
    node: TaxonomyTrieNode,
    depth: number,
    overrideLabel?: string,
    isSystem = false,
  ) => {
    const children = isSystem && !isMountSysPath(node.path) ? [] : getSortedChildren(node);
    const hasChildren = children.length > 0;
    const isOpen = effectiveExpanded.has(node.path);
    const isSelected = selectedTriePath === node.path;
    const userTagPath = fromUserTagTriePath(node.path);
    const titleLabel = overrideLabel ?? node.displayLabel ?? node.label;
    const shareState = getNodeShareState?.(node.path) ?? null;
    const count = node.resourceCounts.size;
    const menuDesc = resolveMenuDescriptor(node, hasChildren);

    const openContextMenuAt = (x: number, y: number, rowEl: HTMLElement | null) => {
      if (!menuDesc) return;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const estW = 176;
      const estH = (hasChildren ? 72 : 0) + 120;
      setCtxMenu({
        namespace: menuDesc.namespace,
        node,
        userTagPath: menuDesc.userTagPath,
        isExactMountRoot: menuDesc.isExactMountRoot,
        hasChildren,
        label: userTagPath ?? titleLabel,
        x: Math.max(8, Math.min(vw - estW - 8, x)),
        y: Math.max(8, Math.min(vh - estH - 8, y)),
        rowEl,
      });
    };

    return (
      <div key={node.path} role="none">
        <div
          className="qe-tree-row"
          role="treeitem"
          data-trie-path={node.path}
          aria-selected={isSelected}
          aria-expanded={hasChildren ? isOpen : undefined}
          style={{ paddingInlineStart: 4 + depth * 14 }}
          onContextMenu={(ev) => {
            if (!menuDesc) return;
            ev.preventDefault();
            ev.stopPropagation();
            openContextMenuAt(ev.clientX, ev.clientY, ev.currentTarget);
          }}
        >
          {hasChildren ? (
            <button
              type="button"
              className="qe-tree-chev-btn"
              aria-label={isOpen ? labels.collapse : labels.expand}
              tabIndex={-1}
              onClick={(ev) => {
                ev.stopPropagation();
                toggleExpanded(node.path);
              }}
            >
              <ChevronSvg open={isOpen} />
            </button>
          ) : (
            <span className="qe-tree-chev-spacer" />
          )}
          <button
            type="button"
            className="qe-tree-main"
            tabIndex={isSelected ? 0 : -1}
            title={userTagPath ?? titleLabel}
            onClick={() => {
              // Clicking an outer collapsed node immediately opens its immediate child layer (1 level only).
              if (hasChildren && !isOpen) {
                toggleExpanded(node.path);
              }
              onSelectTriePath(node.path);
              if (isDrawer) onCloseDrawer?.();
            }}
            onKeyDown={(ev) => {
              if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
              if ((ev.shiftKey && ev.key === 'F10') || ev.key === 'ContextMenu') {
                const rowEl = ev.currentTarget.closest<HTMLElement>('.qe-tree-row');
                if (!rowEl || !menuDesc) return;
                ev.preventDefault();
                const rect = rowEl.getBoundingClientRect();
                const isRtl =
                  typeof window !== 'undefined' &&
                  window.getComputedStyle(rowEl).direction === 'rtl';
                const estW = 200;
                const rawX = isRtl ? rect.right - estW : rect.left + 24;
                const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
                const clampedX = Math.max(8, Math.min(rawX, vw - 8));
                openContextMenuAt(clampedX, rect.bottom + 4, rowEl);
              }
            }}
          >
            <span className="qe-tree-label">{titleLabel}</span>
            <span className="qe-tree-tail">
              <ShareBadge state={shareState} />
              {showCounts && <span className="qe-tree-count">{count}</span>}
            </span>
          </button>
        </div>
        {hasChildren && isOpen && (
          <div role="group">
            {children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      ref={asideRef}
      className={`qe-root qe-rail${collapsed && !isDrawer ? ' is-collapsed' : ''}`}
      data-side={side}
      data-resizing={resizing ? 'true' : undefined}
      aria-label={labels.treeAria}
      aria-hidden={collapsed && !isDrawer ? true : undefined}
    >
      <div className="qe-rail-inner">
        <div className="qe-rail-head">
          <span className="qe-rail-brand">{labels.brandName}</span>
          <span className="qe-rail-tools">
            {headerTrailing}
            {!isDrawer && onToggleSide && (
              <button
                type="button"
                className="qe-rail-icon-btn"
                aria-label={labels.moveSide}
                title={labels.moveSide}
                onClick={onToggleSide}
              >
                <SwapSvg />
              </button>
            )}
            {!isDrawer && onCollapse && (
              <button
                type="button"
                className="qe-rail-icon-btn"
                aria-label={labels.collapseRail}
                title={labels.collapseRail}
                onClick={onCollapse}
              >
                <CloseSvg />
              </button>
            )}
            {isDrawer && onCloseDrawer && (
              <button
                type="button"
                className="qe-rail-icon-btn"
                aria-label={labels.closeDrawer}
                title={labels.closeDrawer}
                onClick={onCloseDrawer}
              >
                <CloseSvg />
              </button>
            )}
          </span>
        </div>

      <div className="qe-tree-scroll">
        <div role="tree" aria-label={labels.treeAria} onKeyDown={handleTreeKeyDown}>
          {mode !== 'unified' ? (
            <>
              <div className="qe-tree-section" aria-hidden="true">
                {labels.systemSection}
              </div>
              <div role="group" aria-label={labels.systemSection}>
                {visibleSysItems.map((item) => renderNode(item.node, 0, item.label, true))}
              </div>
              <div className="qe-tree-sep" aria-hidden="true" />
              <div className="qe-tree-section" aria-hidden="true">
                {labels.tagsSection}
              </div>
              <div role="group" aria-label={labels.tagsSection}>
                {userTagChildren.map((node) => renderNode(node, 0))}
              </div>
            </>
          ) : (
            <>
              {visibleSysItems.map((item) => renderNode(item.node, 0, item.label, true))}
              {userTagChildren.map((node) => renderNode(node, 0))}
            </>
          )}
        </div>
        {(mode === 'unified'
          ? visibleSysItems.length === 0 && userTagChildren.length === 0
          : userTagChildren.length === 0) && (
          <div className="qe-tree-empty" role="status">
            {loading ? (
              <span>{labels.loading}</span>
            ) : (
              <>
                <span>{labels.emptyTags}</span>
                <span>{labels.emptyTagsHint}</span>
              </>
            )}
          </div>
        )}
      </div>

      {onOpenSettings && (
        <div className="qe-rail-bottom">
          <button
            type="button"
            className="qe-rail-icon-btn qe-rail-settings-btn"
            aria-label={labels.settings}
            title={labels.settings}
            onClick={(ev) => onOpenSettings(ev.currentTarget)}
          >
            <SettingsSvg />
          </button>
        </div>
      )}
      </div>
      {ctxMenu && typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={ctxMenuRef}
            className="qe-root qe-tree-ctx-menu"
            role="menu"
            aria-label={`标签操作：${ctxMenu.label}`}
            data-tag-context-menu=""
            data-menu-namespace={ctxMenu.namespace}
            style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }}
          >
            {ctxMenu.hasChildren && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="qe-tree-ctx-item"
                  onClick={() => {
                    const row = ctxMenu.rowEl;
                    expandSubtree(ctxMenu.node);
                    setCtxMenu(null);
                    row?.querySelector<HTMLElement>('.qe-tree-main')?.focus({ preventScroll: true });
                  }}
                >
                  <span>展开全部子级</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="qe-tree-ctx-item"
                  onClick={() => {
                    const row = ctxMenu.rowEl;
                    collapseSubtree(ctxMenu.node);
                    setCtxMenu(null);
                    row?.querySelector<HTMLElement>('.qe-tree-main')?.focus({ preventScroll: true });
                  }}
                >
                  <span>折叠全部子级</span>
                </button>
                {(ctxMenu.namespace === 'user-tag'
                  ? Boolean(onShareTag || onRenameTag || onDeleteTag)
                  : ctxMenu.namespace === 'my-shares-mount'
                    ? Boolean(onShareSettings || (ctxMenu.isExactMountRoot && onStopShare))
                    : Boolean(ctxMenu.isExactMountRoot && onLeaveShare)) && (
                  <div className="qe-tree-ctx-sep" role="separator" />
                )}
              </>
            )}

            {ctxMenu.namespace === 'user-tag' && ctxMenu.userTagPath && (
              <>
                {onShareTag && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      className="qe-tree-ctx-item"
                      onClick={() => {
                        const target = ctxMenu.userTagPath!;
                        const el = ctxMenu.rowEl;
                        setCtxMenu(null);
                        onShareTag(target, el);
                      }}
                    >
                      <ShareUsersSvg size={12} />
                      <span>{labels.shareTag}</span>
                    </button>
                    {(onRenameTag || onDeleteTag) && (
                      <div className="qe-tree-ctx-sep" role="separator" />
                    )}
                  </>
                )}
                {onRenameTag && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-tree-ctx-item"
                    onClick={() => {
                      const target = ctxMenu.userTagPath!;
                      const el = ctxMenu.rowEl;
                      setCtxMenu(null);
                      onRenameTag(target, el);
                    }}
                  >
                    <PencilSvg />
                    <span>{labels.renameTag}</span>
                  </button>
                )}
                {onDeleteTag && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-tree-ctx-item is-danger"
                    onClick={() => {
                      const target = ctxMenu.userTagPath!;
                      const row = ctxMenu.rowEl;
                      setCtxMenu(null);
                      row?.querySelector<HTMLElement>('.qe-tree-main')?.focus({ preventScroll: true });
                      onDeleteTag(target);
                    }}
                  >
                    <TrashSvg />
                    <span>{labels.deleteTag}</span>
                  </button>
                )}
              </>
            )}

            {ctxMenu.namespace === 'my-shares-mount' && (
              <>
                {onShareSettings && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-tree-ctx-item"
                    onClick={() => {
                      const target = ctxMenu.node.path;
                      const el = ctxMenu.rowEl;
                      setCtxMenu(null);
                      onShareSettings(target, el);
                    }}
                  >
                    <ShareUsersSvg size={12} />
                    <span>{labels.shareSettings}</span>
                  </button>
                )}
                {ctxMenu.isExactMountRoot && onStopShare && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qe-tree-ctx-item is-danger"
                    onClick={() => {
                      const target = ctxMenu.node.path;
                      const row = ctxMenu.rowEl;
                      setCtxMenu(null);
                      row?.querySelector<HTMLElement>('.qe-tree-main')?.focus({ preventScroll: true });
                      onStopShare(target);
                    }}
                  >
                    <TrashSvg />
                    <span>{labels.stopShare}</span>
                  </button>
                )}
              </>
            )}

            {ctxMenu.namespace === 'shared-incoming' && ctxMenu.isExactMountRoot && onLeaveShare && (
              <button
                type="button"
                role="menuitem"
                className="qe-tree-ctx-item is-danger"
                onClick={() => {
                  const target = ctxMenu.node.path;
                  const row = ctxMenu.rowEl;
                  setCtxMenu(null);
                  row?.querySelector<HTMLElement>('.qe-tree-main')?.focus({ preventScroll: true });
                  onLeaveShare(target);
                }}
              >
                <LeaveSvg />
                <span>{labels.leaveShare}</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </aside>
  );
});
