/**
 * Renders Tier-2 sandboxed elements (both Form A ` ```qipao:<slug> ` fences and
 * Form B `[file.ext](url)<!-- {"embed":"true","element":"..."} -->` attachments)
 * through `ElementBlockSlot` (three zero-load gates) and `ElementSurfaceFrame` (three-state expand).
 */

import { useState } from 'react';
import { isSafeLiveUrl } from '@qipao/markdown';
import {
  collectAllowedElementAssetRefs,
  OFFICIAL_ELEMENT_MANIFESTS,
  serializeElementAttachmentLine,
  serializeElementFencedBlock,
  type ElementBlockPayload,
  type ElementViewMode,
  type ParsedElementBlock,
} from '@qipao/element-sdk';
import { useAssetUrlResolver } from '../asset-url-resolver.ts';
import { ElementBlockSlot } from './ElementBlockSlot.tsx';
import { ElementSurfaceFrame } from './ElementSurfaceFrame.tsx';
import { captureThemeTokenSnapshot, useElementHost } from './element-host-context.tsx';

const MANIFEST_MAP = new Map(OFFICIAL_ELEMENT_MANIFESTS.map((m) => [m.id, m]));

export interface Tier2SandboxWidgetProps {
  parsed: ParsedElementBlock;
  blockIndex: number;
  blockKey: string;
  readOnly: boolean;
  colorScheme?: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
  tagCount?: number;
  onTag?: (anchorEl: HTMLElement) => void;
  onChange: (nextRaw: string, undoKind?: 'typing' | 'boundary', coalesceKey?: string) => void;
  onDelete?: () => void;
}

export function Tier2SandboxWidget({
  parsed,
  blockIndex,
  blockKey,
  readOnly,
  colorScheme,
  themePalette,
  editorStyle,
  tagCount = 0,
  onTag,
  onChange,
  onDelete,
}: Tier2SandboxWidgetProps) {
  const host = useElementHost();
  const { onDownloadAsset } = useAssetUrlResolver();
  const manifest = MANIFEST_MAP.get(parsed.elementId);
  const displayTitle =
    parsed.payload.title ||
    (parsed.form === 'attachment' ? parsed.name : manifest?.name || parsed.elementId);
  const hostViewMode = host?.elementViewModes?.[blockKey] ?? 'note';
  const [viewMode, setViewMode] = useState<ElementViewMode>(hostViewMode);
  const [prevHostViewMode, setPrevHostViewMode] = useState<ElementViewMode>(hostViewMode);
  if (hostViewMode !== prevHostViewMode) {
    setPrevHostViewMode(hostViewMode);
    setViewMode(hostViewMode);
  }
  const isCorrupted = Boolean(parsed.corrupted);
  const [prevCorrupted, setPrevCorrupted] = useState(isCorrupted);
  const [showSource, setShowSource] = useState(isCorrupted);
  const [draftSource, setDraftSource] = useState(parsed.raw);
  if (isCorrupted !== prevCorrupted) {
    setPrevCorrupted(isCorrupted);
    if (isCorrupted) {
      setShowSource(true);
      setDraftSource(parsed.raw);
    } else {
      setShowSource(false);
      setDraftSource(parsed.raw);
    }
  }
  const preferredHeight = parsed.payload.h ?? 420;
  const rawPrimaryHref =
    parsed.form === 'attachment'
      ? parsed.href
      : parsed.payload.assets?.main;
  const primaryHref =
    rawPrimaryHref && isSafeLiveUrl(rawPrimaryHref) ? rawPrimaryHref : undefined;
  const primaryName =
    parsed.form === 'attachment' ? parsed.name : parsed.payload.title;
  const allowedAssetRefs = collectAllowedElementAssetRefs(parsed);

  const handleViewMode = (next: ElementViewMode) => {
    setViewMode(next);
    if (!host?.isProtected) host?.onElementViewModeChange?.(blockKey, next);
  };

  const handleDownload = async () => {
    if (!primaryHref || !isSafeLiveUrl(primaryHref)) return;
    if (host?.isAssetRefAllowed) {
      const ok = await Promise.resolve(host.isAssetRefAllowed(primaryHref)).catch(() => false);
      if (!ok) {
        host.onToast?.('无权下载非当前文档的附件引用');
        return;
      }
    }
    if (onDownloadAsset && primaryHref.startsWith('/api/')) {
      void onDownloadAsset(primaryHref, primaryName || 'file');
      return;
    }
    const a = document.createElement('a');
    if (primaryHref.startsWith('/api/')) {
      const hashIdx = primaryHref.indexOf('#');
      const base = hashIdx >= 0 ? primaryHref.slice(0, hashIdx) : primaryHref;
      const frag = hashIdx >= 0 ? primaryHref.slice(hashIdx) : '';
      a.href = `${base}${base.includes('?') ? '&' : '?'}download=1${frag}`;
    } else {
      a.href = primaryHref;
    }
    a.download = primaryName || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleCommitPayload = (
    nextPayload: ElementBlockPayload,
    undoKind: 'typing' | 'boundary' = 'boundary',
    coalesceKey?: string,
  ) => {
    if (readOnly) return;
    try {
      const nextRaw =
        parsed.form === 'attachment'
          ? serializeElementAttachmentLine({
              indent: parsed.indent,
              name: parsed.name,
              href: parsed.href,
              elementId: parsed.elementId,
              payload: nextPayload,
            })
          : serializeElementFencedBlock(parsed.slug, nextPayload);
      onChange(nextRaw, undoKind, coalesceKey);
    } catch {
      host?.onToast?.('元件状态超出 256 KB 体积限制，未能写回');
    }
  };

  if (parsed.corrupted || showSource) {
    return (
      <div className="qe-el-slot-card" style={{ alignItems: 'stretch', textAlign: 'left' }} data-element-source={parsed.elementId}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span className="qe-el-slot-title">
            {parsed.corrupted ? `${displayTitle}（数据损坏，已安全降级为源码）` : `${displayTitle} · 源码`}
          </span>
          <div className="qe-el-slot-actions">
            {!parsed.corrupted && (
              <button type="button" className="qe-el-slot-btn" onClick={() => setShowSource(false)}>
                返回视图
              </button>
            )}
            {!readOnly && (
              <button
                type="button"
                className="qe-el-slot-btn is-primary"
                onClick={() => {
                  onChange(draftSource, 'boundary');
                  setShowSource(false);
                }}
              >
                应用修复
              </button>
            )}
            {primaryHref && (
              <button type="button" className="qe-el-slot-btn" onClick={handleDownload}>
                下载原文件
              </button>
            )}
          </div>
        </div>
        {parsed.error && <div className="qe-el-slot-desc">{parsed.error}</div>}
        <textarea
          data-db-local-input=""
          aria-label={`${displayTitle} 源码`}
          readOnly={readOnly}
          value={draftSource}
          rows={6}
          onChange={(ev) => setDraftSource(ev.currentTarget.value)}
          style={{
            width: '100%',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: 12,
            padding: 8,
            borderRadius: 8,
            border: '1px solid var(--qe-border-strong)',
            background: 'var(--qe-bg)',
            color: 'var(--qe-ink)',
            boxSizing: 'border-box',
          }}
        />
      </div>
    );
  }

  const renderSandboxNode = () => {
    const theme = captureThemeTokenSnapshot({ colorScheme, themePalette, editorStyle });
    const slug = parsed.form === 'fence' ? parsed.slug : parsed.elementId.replace(/^qipao\./, '');
    const sandboxNode = host?.renderSandboxElement?.({
      elementId: parsed.elementId,
      slug,
      blockIndex,
      blockKey,
      primaryHref,
      primaryName,
      payload: parsed.payload,
      allowedAssetRefs,
      readOnly,
      isGuest: Boolean(host?.isGuest),
      isProtected: Boolean(host?.isProtected),
      viewMode,
      theme,
      sandboxOrigin: host?.sandboxOrigin,
      privateConfig: host?.privateElementConfigs?.[parsed.elementId],
      onCommitPayload: handleCommitPayload,
      onRequestViewMode: handleViewMode,
      onRequestDelete: !readOnly ? onDelete : undefined,
      onRequestSubAnnotation: host?.onRequestSubAnnotation,
      onDownloadAsset: primaryHref ? handleDownload : undefined,
      onToast: host?.onToast,
    });
    return (
      <ElementSurfaceFrame
        title={displayTitle}
        height={preferredHeight}
        viewMode={viewMode}
        onChangeViewMode={handleViewMode}
        colorScheme={colorScheme}
        isProtected={Boolean(host?.isProtected)}
        readOnly={readOnly}
        tagCount={tagCount}
        onTag={onTag}
        onDownload={primaryHref ? handleDownload : undefined}
        onDelete={!readOnly ? onDelete : undefined}
        onToggleSource={
          !readOnly
            ? () => {
                setDraftSource(parsed.raw);
                setShowSource(true);
              }
            : undefined
        }
      >
        {sandboxNode ? (
          (sandboxNode as React.ReactNode)
        ) : (
          <div className="qe-el-slot-card" style={{ height: '100%', border: 0 }}>
            <div className="qe-el-slot-title">{displayTitle}</div>
            <div className="qe-el-slot-desc">宿主未挂载隔离沙箱桥，可直接下载原文件查看。</div>
            {primaryHref && (
              <button type="button" className="qe-el-slot-btn is-primary" onClick={handleDownload}>
                下载原文件
              </button>
            )}
          </div>
        )}
      </ElementSurfaceFrame>
    );
  };

  return (
    <ElementBlockSlot
      elementId={parsed.elementId}
      title={displayTitle}
      minHeight={preferredHeight}
      posterUrl={parsed.payload.poster ?? null}
      downloadHref={primaryHref}
      downloadName={primaryName}
      deferViewport
      readOnly={readOnly}
      onDownload={primaryHref ? handleDownload : undefined}
      onDelete={!readOnly ? onDelete : undefined}
    >
      {renderSandboxNode}
    </ElementBlockSlot>
  );
}
