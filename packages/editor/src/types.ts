import type { HeadingLevel } from '@qipao/markdown';

export type EditorMode = 'live' | 'source';

export interface WikiLinkSuggestion {
  id: string;
  title: string;
  subtitle?: string;
}

export type AnnotationTargetKind =
  | 'text'
  | 'image'
  | 'block'
  | 'composite'
  | (string & {});

export interface AnnotationAnchorRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Polymorphic W3C Web Annotation–inspired selector.
 * Supports inline text, images, tables/code/future blocks, and heterogeneous composite ranges
 * while keeping body Markdown 100% pure and Bear-compatible.
 */
export interface AnnotationSelector {
  kind: AnnotationTargetKind;
  /** Full-document UTF-16 offset span for fast anchoring & CSS Custom Highlight rendering. */
  startOffset?: number;
  endOffset?: number;
  /** Exact raw Markdown excerpt for text/block/composite targets. */
  exact?: string;
  /** Surrounding context (~32 chars) so anchors stay resilient across edits elsewhere in the doc. */
  prefix?: string;
  suffix?: string;
  /** Stable asset/element identifier (e.g. image URL/key or future embed URI). */
  resourceRef?: string;
  /** Block kind (`paragraph`, `quote`, `image`, `table`, `code`, future element types). */
  blockKind?: string;
}

export interface EditorAnnotation {
  id: string;
  docId: string;
  tags: string[];
  kind: AnnotationTargetKind;
  excerpt: string;
  selectors: AnnotationSelector[];
  meta?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface DbFloatingPanelParams {
  id: string;
  title: string;
  anchor: HTMLElement | null;
  width?: number;
  isFullscreen?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

export interface AnnotationDraft {
  kind: AnnotationTargetKind;
  excerpt: string;
  selectors: AnnotationSelector[];
}

export interface EditorLabels {
  placeholder: string;
  emptyBlockAria: string;
  headingBadgeAria: (level: HeadingLevel) => string;
  headingMenuAria: string;
  headingLevel: (level: HeadingLevel) => string;
  headingParagraph: string;
  foldSection: string;
  expandSection: string;
  copyCode: string;
  copiedCode: string;
  addRow: string;
  addColumn: string;
  removeRow: string;
  removeColumn: string;
  resizeImage: string;
  deleteImage?: string;
  tagImage?: string;
  todoAria: (checked: boolean) => string;
  readOnlyHint: string;
  sourcePlaceholder: string;
}

export const DEFAULT_EDITOR_LABELS: EditorLabels = {
  placeholder: '从这里开始写下想法，或输入 # 创建标题、#标签 分类…',
  emptyBlockAria: '空白段落',
  headingBadgeAria: (level) => `${level} 级标题，点击切换层级`,
  headingMenuAria: '切换标题层级',
  headingLevel: (level) => `标题 ${level}`,
  headingParagraph: '正文段落',
  foldSection: '折叠此节',
  expandSection: '展开此节',
  copyCode: '复制',
  copiedCode: '已复制',
  addRow: '添加行',
  addColumn: '添加列',
  removeRow: '删除行',
  removeColumn: '删除列',
  resizeImage: '拖动调整图片宽度',
  deleteImage: '删除图片',
  tagImage: '给图片贴标签',
  todoAria: (checked) => (checked ? '已完成待办' : '未完成待办'),
  readOnlyHint: '只读模式',
  sourcePlaceholder: '输入 Markdown 源码…',
};

export type TagNodeShareState = 'direct-public' | 'direct-collab' | 'inherited' | null;

export interface TagTreeRailLabels {
  brandName: string;
  treeAria: string;
  systemSection: string;
  tagsSection: string;
  all: string;
  myShares: string;
  shared: string;
  pinned: string;
  unclassified: string;
  archive: string;
  trash: string;
  emptyTags: string;
  emptyTagsHint: string;
  expand: string;
  collapse: string;
  shareTag: string;
  shareSettings: string;
  stopShare: string;
  leaveShare: string;
  renameTag: string;
  deleteTag: string;
  closeDrawer: string;
  collapseRail: string;
  moveSide: string;
  settings: string;
  loading: string;
}

export const DEFAULT_TAG_RAIL_LABELS: TagTreeRailLabels = {
  brandName: '气泡笔记',
  treeAria: '标签导航',
  systemSection: '文档',
  tagsSection: '标签',
  all: '全部文档',
  myShares: '我的共享',
  shared: '与我共享',
  pinned: '置顶',
  unclassified: '未分类',
  archive: '归档',
  trash: '废纸篓',
  emptyTags: '暂无标签',
  emptyTagsHint: '在正文里写 #标签 或 #多词 标签# 自动归类',
  expand: '展开',
  collapse: '收起',
  shareTag: '共享标签…',
  shareSettings: '共享设置…',
  stopShare: '停止共享',
  leaveShare: '退出此共享',
  renameTag: '重命名标签',
  deleteTag: '删除标签',
  closeDrawer: '关闭菜单',
  collapseRail: '收起侧栏',
  moveSide: '切换侧栏左右',
  settings: '设置',
  loading: '加载中…',
};
