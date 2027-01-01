export * from './types.ts';
export * from './asset-url-resolver.ts';
export * from './HeadingLevelBadge.tsx';
export * from './image-prefetch.ts';
export * from './image-wasm-opt.ts';
export * from './ImageBlock.tsx';
export * from './AttachmentBlock.tsx';
export * from './ImageGalleryCarousel.tsx';
export * from './ActiveLiveBlock.tsx';
export * from './MarkdownEditor.tsx';
export * from './EditorFormatBar.tsx';
export * from './TagTreeRail.tsx';
export * from './SlidingDrawerPane.tsx';
export * from './NoteInspector.tsx';
export * from './ScrollAssist.tsx';
export * from './ScrollRail.tsx';
export { matchExistingAnnotationForDraft } from './editor/dom/annotation-locator.ts';

// Microkernel zero-cost element shell, loaders & pure classifiers (zero static heavy imports!)
export * from './elements/element-media-utils.ts';
export { clearMermaidMemoryCaches, purgeMermaidDocCaches } from './elements/mermaid-cache.ts';
export * from './elements/element-host-context.tsx';
export * from './elements/ElementSurfaceFrame.tsx';
export * from './elements/ElementBlockSlot.tsx';
export * from './elements/tier1-loaders.tsx';
export { Tier2SandboxWidget, type Tier2SandboxWidgetProps } from './elements/Tier2SandboxWidget.tsx';

// Type-only exports for heavy Tier-1 modules so core bundle never pulls them in.
export type { WhiteboardBlockProps, WhiteboardData, WhiteboardViewMode } from './WhiteboardBlock.tsx';
export type { ImageExportMetadata, WhiteboardExportFormat, WhiteboardExportBackground } from './whiteboard-export.ts';
export type { TableBlockEditorProps } from './TableBlockEditor.tsx';
export type { MathBlockProps, MathFormulaProps } from './MathFormula.tsx';
export type { VideoBlockProps } from './VideoBlock.tsx';
export type { PdfReaderProps, PdfReaderViewMode } from './PdfReader.tsx';
