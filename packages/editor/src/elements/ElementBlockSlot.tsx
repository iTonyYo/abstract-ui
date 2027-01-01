/**
 * Three-gate element slot orchestrating:
 * - Gate 0 (enabled/entitled check): renders calm downgrade card with 1-click re-enable or temp preview + raw download.
 * - Gate 2 (viewport + guest policy + ErrorBoundary): defers heavy runtimes via `IntersectionObserver`,
 *   honors `guestViewerPolicy` (`auto` | `click-to-load` | `poster-only`), and catches runtime crashes gracefully.
 */

import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { isSafeLiveUrl } from '@qipao/markdown';
import {
  OFFICIAL_ELEMENT_MANIFESTS,
  type ElementGuestPolicy,
} from '@qipao/element-sdk';
import { useResolvedAssetUrl } from '../asset-url-resolver.ts';
import { isElementEnabledInHost, useElementHost } from './element-host-context.tsx';

const MANIFEST_BY_ID = new Map(OFFICIAL_ELEMENT_MANIFESTS.map((m) => [m.id, m]));

export class ElementErrorBoundary extends Component<
  { fallbackTitle: string; onRetry?: () => void; children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(err: Error) {
    return { hasError: true, message: err?.message || '组件渲染异常' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="qe-el-slot-card" role="alert">
          <div className="qe-el-slot-title">{this.props.fallbackTitle} 加载失败</div>
          <div className="qe-el-slot-desc">{this.state.message}</div>
          <button
            type="button"
            className="qe-el-slot-btn"
            onClick={() => {
              this.setState({ hasError: false, message: '' });
              this.props.onRetry?.();
            }}
          >
            重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface ElementBlockSlotProps {
  elementId: string;
  title?: string;
  minHeight?: number;
  posterUrl?: string | null;
  downloadHref?: string;
  downloadName?: string;
  guestPolicyOverride?: ElementGuestPolicy;
  deferViewport?: boolean;
  readOnly?: boolean;
  onDownload?: () => void;
  onDelete?: () => void;
  children: ReactNode | (() => ReactNode);
}

export function ElementBlockSlot({
  elementId,
  title,
  minHeight = 140,
  posterUrl,
  downloadHref,
  downloadName,
  guestPolicyOverride,
  deferViewport = false,
  readOnly = false,
  onDownload,
  onDelete,
  children,
}: ElementBlockSlotProps) {
  const host = useElementHost();
  const manifest = MANIFEST_BY_ID.get(elementId);
  const displayName = title || manifest?.name || elementId;
  const enabled = isElementEnabledInHost(host, elementId);
  const isGuest = Boolean(host?.isGuest);
  const guestPolicy: ElementGuestPolicy =
    guestPolicyOverride ?? manifest?.guestViewerPolicy ?? 'auto';
  const requiresClick =
    (isGuest && (guestPolicy === 'click-to-load' || guestPolicy === 'poster-only')) ||
    (manifest?.runtimeTier === 'sandbox' && guestPolicy === 'click-to-load' && isGuest);

  const [tempPreview, setTempPreview] = useState(false);
  const [clickedLoad, setClickedLoad] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [inView, setInView] = useState(
    () => !deferViewport || typeof IntersectionObserver === 'undefined',
  );
  const hostRef = useRef<HTMLDivElement | null>(null);
  const safePosterUrl =
    posterUrl && isSafeLiveUrl(posterUrl) ? posterUrl : null;
  const posterGuard = host?.isAssetRefAllowed;
  const [posterCheck, setPosterCheck] = useState<{
    url: string;
    guard: typeof posterGuard;
    allowed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!safePosterUrl || !posterGuard) return;
    let alive = true;
    void Promise.resolve(posterGuard(safePosterUrl))
      .then((ok) => {
        if (alive) setPosterCheck({ url: safePosterUrl, guard: posterGuard, allowed: Boolean(ok) });
      })
      .catch(() => {
        if (alive) setPosterCheck({ url: safePosterUrl, guard: posterGuard, allowed: false });
      });
    return () => {
      alive = false;
    };
  }, [posterGuard, safePosterUrl]);
  const allowedPosterUrl =
    safePosterUrl &&
    (!posterGuard ||
      (posterCheck?.url === safePosterUrl &&
        posterCheck.guard === posterGuard &&
        posterCheck.allowed))
      ? safePosterUrl
      : null;
  const resolvedPoster = useResolvedAssetUrl(allowedPosterUrl);

  useEffect(() => {
    if (inView || !deferViewport) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin: '280px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [deferViewport, inView]);

  const posterNode = resolvedPoster.url ? (
    <img className="qe-el-slot-poster" src={resolvedPoster.url} alt={`${displayName} 预览`} />
  ) : null;

  const safeDownloadHref =
    downloadHref && isSafeLiveUrl(downloadHref) && !posterGuard ? downloadHref : undefined;
  const downloadBtn = onDownload ? (
    <button type="button" className="qe-el-slot-btn" onClick={onDownload}>
      下载原文件
    </button>
  ) : safeDownloadHref ? (
    <a className="qe-el-slot-btn" href={safeDownloadHref} download={downloadName}>
      下载原文件
    </a>
  ) : null;

  // Gate 0: Disabled / uninstalled graceful downgrade (never locks user data!).
  if (!enabled && !tempPreview) {
    return (
      <div
        ref={hostRef}
        className="qe-el-slot-card"
        style={{ minHeight: `${Math.max(112, Math.min(minHeight, 260))}px` }}
        data-element-disabled={elementId}
      >
        {posterNode}
        <div className="qe-el-slot-scrim">
          <div className="qe-el-slot-title">{displayName} 未启用</div>
          <div className="qe-el-slot-desc">
            {manifest?.description ?? '该扩展元件当前处于关闭状态，原始数据与附件仍完整保留。'}
          </div>
          <div className="qe-el-slot-actions">
            {!readOnly && !isGuest && host?.onEnableElement && (
              <button
                type="button"
                className="qe-el-slot-btn is-primary"
                onClick={() => host.onEnableElement?.(elementId)}
              >
                启用元件
              </button>
            )}
            {(!isGuest || guestPolicy !== 'poster-only') && (
              <button
                type="button"
                className="qe-el-slot-btn"
                onClick={() => setTempPreview(true)}
              >
                临时只读预览
              </button>
            )}
            {downloadBtn}
            {!readOnly && onDelete && (
              <button type="button" className="qe-el-slot-btn" onClick={onDelete}>
                删除
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Gate 2a: Guest click-to-load / poster-only guard for heavy WASM & WebGL elements.
  if (requiresClick && !clickedLoad && !tempPreview) {
    return (
      <div
        ref={hostRef}
        className="qe-el-slot-card"
        style={{ minHeight: `${minHeight}px` }}
        data-element-click-load={elementId}
      >
        {posterNode}
        <div className="qe-el-slot-scrim">
          <div className="qe-el-slot-title">{displayName}</div>
          <div className="qe-el-slot-desc">
            {guestPolicy === 'poster-only'
              ? '当前访客链接仅展示静态预览图，可下载原文件查看。'
              : '点击后按需加载交互式引擎（保护移动流量与显存）。'}
          </div>
          <div className="qe-el-slot-actions">
            {guestPolicy !== 'poster-only' && (
              <button
                type="button"
                className="qe-el-slot-btn is-primary"
                onClick={() => setClickedLoad(true)}
              >
                点击加载交互视图
              </button>
            )}
            {downloadBtn}
          </div>
        </div>
      </div>
    );
  }

  // Gate 2b: Offscreen lazy mount placeholder preserving exact height (0 CLS).
  if (!inView) {
    return (
      <div
        ref={hostRef}
        className="qe-el-slot-skeleton"
        style={{ minHeight: `${minHeight}px` }}
        data-element-lazy-wait={elementId}
      >
        {posterNode}
        <span>{displayName}…</span>
      </div>
    );
  }

  return (
    <div ref={hostRef} data-element-id={elementId}>
      <ElementErrorBoundary
        fallbackTitle={displayName}
        onRetry={() => setRetryNonce((n) => n + 1)}
      >
        <Suspense
          key={retryNonce}
          fallback={
            <div className="qe-el-slot-skeleton" style={{ minHeight: `${minHeight}px` }}>
              正在加载 {displayName}…
            </div>
          }
        >
          {typeof children === 'function' ? children() : children}
        </Suspense>
      </ElementErrorBoundary>
    </div>
  );
}
