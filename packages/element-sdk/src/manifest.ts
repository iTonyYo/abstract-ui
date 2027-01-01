/**
 * Lightweight pure-JSON element manifest metadata (< 5 KB total for all official elements).
 * Gate 0 invariant: booting the host loads ONLY these descriptors — 0 bytes of element JS/CSS/WASM.
 */

export type ElementRuntimeTier = 'esm' | 'sandbox';
export type ElementResourceClass = 'light' | 'heavy-wasm' | 'webgl';
export type ElementGuestPolicy = 'auto' | 'click-to-load' | 'poster-only';
export type ElementCategory = 'basic' | 'pro';
export type ElementViewMode = 'note' | 'editor' | 'fullscreen';

export interface ElementMatchers {
  /** Fenced code block info strings (e.g. `['whiteboard', 'qipao:whiteboard']`). */
  fences?: ReadonlyArray<string>;
  /** Lowercase file extensions without leading dot (e.g. `['step', 'stl', 'ply']`). */
  extensions?: ReadonlyArray<string>;
  /** Lowercase MIME type prefixes or exact values (e.g. `['model/', 'video/']`). */
  mimeTypes?: ReadonlyArray<string>;
  /** Markdown AST block kinds handled by this element (e.g. `['table']`, `['math']`). */
  blockKinds?: ReadonlyArray<string>;
  /** Fast inline substring probe (e.g. `'$'` for inline LaTeX). */
  inlineProbe?: string;
}

export interface ElementInsertCommand {
  id: string;
  label: string;
  description?: string;
  keywords?: ReadonlyArray<string>;
  snippet?: string;
  kind?: 'block' | 'inline' | 'action';
}

export interface ElementArtifactDescriptor {
  /** Immutable relative path or CDN URL. */
  path: string;
  /** Optional Subresource Integrity digest (`sha256-<base64>`). */
  integrity?: string;
  /** Approximate transfer size in bytes (for UI cache/download transparency). */
  sizeBytes?: number;
}

export interface ElementCapabilities {
  canEdit?: boolean;
  canExport?: boolean;
  canCapturePoster?: boolean;
  canSubAnnotate?: boolean;
  supportsThreeStateExpand?: boolean;
}

export interface ElementManifest {
  /** Namespaced ID: `<vendor>.<name>` (e.g. `qipao.model3d`). */
  id: string;
  /** SemVer string (e.g. `1.0.0`). */
  version: string;
  name: string;
  description: string;
  icon: string;
  category: ElementCategory;
  defaultEnabled: boolean;
  runtimeTier: ElementRuntimeTier;
  resourceClass: ElementResourceClass;
  guestViewerPolicy: ElementGuestPolicy;
  matchers: ElementMatchers;
  insertCommands: ReadonlyArray<ElementInsertCommand>;
  searchAliases: ReadonlyArray<string>;
  entries: {
    viewer: ElementArtifactDescriptor;
    editor?: ElementArtifactDescriptor;
  };
  capabilities: ElementCapabilities;
  /** Optional allowlisted static runtime artifacts (WASM / Worker) for Tier-2 sandboxes. */
  runtimeArtifacts?: Readonly<Record<string, ElementArtifactDescriptor>>;
}

export const OFFICIAL_ELEMENT_MANIFESTS: ReadonlyArray<ElementManifest> = [
  {
    id: 'qipao.whiteboard',
    version: '1.0.0',
    name: '手绘白板',
    description: '内嵌手绘自由画布，支持笔触、图形、图片贴入与三态全屏绘制。',
    icon: 'whiteboard',
    category: 'basic',
    defaultEnabled: true,
    runtimeTier: 'esm',
    resourceClass: 'light',
    guestViewerPolicy: 'auto',
    matchers: {
      fences: ['whiteboard', 'qipao:whiteboard'],
    },
    insertCommands: [
      {
        id: 'insert:whiteboard',
        label: '插入手绘白板',
        description: '插入可缩放的三态手绘白板区块',
        keywords: ['whiteboard', '白板', '画板', '手绘', 'sketch'],
        kind: 'action',
      },
    ],
    searchAliases: ['@whiteboard', '@白板'],
    entries: {
      viewer: { path: 'tier1:whiteboard' },
      editor: { path: 'tier1:whiteboard' },
    },
    capabilities: {
      canEdit: true,
      canExport: true,
      canCapturePoster: true,
      supportsThreeStateExpand: true,
    },
  },
  {
    id: 'qipao.pdf',
    version: '1.0.0',
    name: 'PDF 阅读与标注',
    description: '内嵌加密 PDF 预览、缩放与中文便签批注，导出时按需加载 pdf-lib。',
    icon: 'pdf',
    category: 'basic',
    defaultEnabled: true,
    runtimeTier: 'esm',
    resourceClass: 'heavy-wasm',
    guestViewerPolicy: 'auto',
    matchers: {
      extensions: ['pdf'],
      mimeTypes: ['application/pdf'],
    },
    insertCommands: [],
    searchAliases: ['@pdf'],
    entries: {
      viewer: { path: 'tier1:pdf' },
      editor: { path: 'tier1:pdf' },
    },
    capabilities: {
      canEdit: true,
      canExport: true,
      canSubAnnotate: true,
      supportsThreeStateExpand: true,
    },
  },
  {
    id: 'qipao.math',
    version: '1.0.0',
    name: '数学公式 (LaTeX)',
    description: '按需加载 KaTeX JS 与样式，渲染行内 $...$ 与行间 $$...$$ 公式。',
    icon: 'math',
    category: 'basic',
    defaultEnabled: true,
    runtimeTier: 'esm',
    resourceClass: 'light',
    guestViewerPolicy: 'auto',
    matchers: {
      blockKinds: ['math'],
      inlineProbe: '$',
    },
    insertCommands: [
      {
        id: 'insert:math-block',
        label: '插入公式块',
        description: '插入 LaTeX 行间公式',
        keywords: ['math', 'latex', 'katex', '公式'],
        snippet: '$$\nE = mc^2\n$$',
        kind: 'block',
      },
    ],
    searchAliases: ['@math', '@公式'],
    entries: {
      viewer: { path: 'tier1:math' },
      editor: { path: 'tier1:math' },
    },
    capabilities: {
      canEdit: true,
    },
  },
  {
    id: 'qipao.table',
    version: '1.0.0',
    name: '内嵌数据库表',
    description: '支持零抖动表格、12 类数据视图、uPlot 双轴图表、看板与 CSV/PNG 导出。',
    icon: 'table',
    category: 'basic',
    defaultEnabled: true,
    runtimeTier: 'esm',
    resourceClass: 'light',
    guestViewerPolicy: 'auto',
    matchers: {
      blockKinds: ['table'],
    },
    insertCommands: [
      {
        id: 'insert:table',
        label: '插入表格',
        description: '插入基础 Markdown 表格',
        keywords: ['table', '表格'],
        snippet: '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |',
        kind: 'block',
      },
      {
        id: 'insert:db-line',
        label: '插入折线走势图',
        description: '零知识内嵌数据库折线视图',
        keywords: ['chart', 'line', '图表', '折线'],
        kind: 'action',
      },
      {
        id: 'insert:db-kpi',
        label: '插入指标卡',
        description: '零知识内嵌数据库 KPI 卡片',
        keywords: ['kpi', '指标卡'],
        kind: 'action',
      },
      {
        id: 'insert:db-kanban',
        label: '插入状态看板',
        description: '零知识内嵌数据库看板视图',
        keywords: ['kanban', '看板'],
        kind: 'action',
      },
    ],
    searchAliases: ['@table', '@表格', '@chart', '@图表', '@kanban', '@看板'],
    entries: {
      viewer: { path: 'tier1:table' },
      editor: { path: 'tier1:table' },
    },
    capabilities: {
      canEdit: true,
      canExport: true,
      supportsThreeStateExpand: true,
    },
  },
  {
    id: 'qipao.video',
    version: '1.0.0',
    name: '加密视频播放器',
    description: '配合 QPE1 2 MiB 分块加密与 HTTP Range 实现流式播放。',
    icon: 'video',
    category: 'basic',
    defaultEnabled: true,
    runtimeTier: 'esm',
    resourceClass: 'light',
    guestViewerPolicy: 'auto',
    matchers: {
      extensions: ['mp4', 'mov', 'webm', 'm4v'],
      mimeTypes: ['video/'],
    },
    insertCommands: [],
    searchAliases: ['@video', '@视频'],
    entries: {
      viewer: { path: 'tier1:video' },
    },
    capabilities: {
      canEdit: false,
      canExport: true,
    },
  },
  {
    id: 'qipao.mermaid',
    version: '1.0.0',
    name: 'Mermaid 图表',
    description: '标准 Mermaid 代码块在隔离沙箱内渲染手绘风与经典锐利图表，支持双栏编辑、左右互换与 SVG/PNG 导出。',
    icon: 'mermaid',
    category: 'basic',
    defaultEnabled: true,
    runtimeTier: 'sandbox',
    resourceClass: 'light',
    guestViewerPolicy: 'auto',
    matchers: {
      fences: ['mermaid', 'mmd'],
    },
    insertCommands: [
      {
        id: 'insert:mermaid',
        label: '插入 Mermaid 图表',
        description: '插入标准 ```mermaid 流程图/时序图/架构图',
        keywords: ['mermaid', 'diagram', 'flowchart', 'sequence', '流程图', '时序图', '架构图'],
        kind: 'action',
      },
    ],
    searchAliases: ['@mermaid', '@流程图', '@时序图', '@架构图', '@diagram'],
    entries: {
      viewer: { path: '/element-sandbox/mermaid/index.html' },
      editor: { path: '/element-sandbox/mermaid/index.html' },
    },
    capabilities: {
      canEdit: true,
      canExport: true,
      canCapturePoster: true,
      supportsThreeStateExpand: true,
    },
    runtimeArtifacts: {},
  },
  {
    id: 'qipao.model3d',
    version: '1.0.0',
    name: '3D / CAD / 点云检视器',
    description: '隔离沙箱内按需加载 Three.js、laz-perf（LAS/LAZ）与 OpenCascade（STEP/IGES），支持剖切、测距、书签与空间批注。',
    icon: 'model3d',
    category: 'pro',
    defaultEnabled: false,
    runtimeTier: 'sandbox',
    resourceClass: 'webgl',
    guestViewerPolicy: 'click-to-load',
    matchers: {
      fences: ['qipao:model3d'],
      extensions: [
        'step', 'stp', 'iges', 'igs',
        'stl', 'glb', 'gltf', 'obj', '3mf',
        'ply', 'pcd', 'las', 'laz', 'xyz', 'pts',
      ],
      mimeTypes: ['model/', 'application/step', 'application/sla'],
    },
    insertCommands: [
      {
        id: 'insert:model3d',
        label: '插入 3D / CAD 模型块',
        description: '上传或绑定 STEP / STL / GLB / 点云文件',
        keywords: ['3d', 'cad', 'step', 'stl', 'glb', 'ply', 'laz', '模型', '点云'],
        kind: 'action',
      },
    ],
    searchAliases: ['@3d', '@模型', '@cad', '@点云'],
    entries: {
      viewer: { path: '/element-sandbox/model3d/index.html' },
      editor: { path: '/element-sandbox/model3d/index.html' },
    },
    capabilities: {
      canEdit: true,
      canExport: true,
      canCapturePoster: true,
      canSubAnnotate: true,
      supportsThreeStateExpand: true,
    },
    runtimeArtifacts: {
      'tier-b-laz.worker.js': { path: '/element-sandbox/model3d/tier-b-laz.worker.js' },
      'laz-perf.wasm': { path: '/element-sandbox/model3d/laz-perf.wasm' },
      'tier-c-step.worker.js': { path: '/element-sandbox/model3d/tier-c-step.worker.js' },
      'occt-import-js.wasm': { path: '/element-sandbox/model3d/occt-import-js.wasm' },
    },
  },
];

export const OFFICIAL_ELEMENT_IDS = OFFICIAL_ELEMENT_MANIFESTS.map((m) => m.id);
