import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isSafeLiveUrl,
  parseBearImageLine,
  setBearImageWidth,
  type BearImageAlign,
} from '@qipao/markdown';
import { useResolvedAssetUrl } from './asset-url-resolver.ts';
import { DEFAULT_EDITOR_LABELS, type EditorLabels } from './types.ts';

const VIDEO_EXT_RE = /\.(?:mp4|mov|webm|m4v)$/i;
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
const SNAP_TOLERANCE_PX = 10;

export function isVideoMediaUrl(src: string): boolean {
  if (!src) return false;
  const clean = src.split(/[?#]/)[0] ?? '';
  return VIDEO_EXT_RE.test(clean);
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface VideoBlockProps {
  raw: string;
  readOnly?: boolean;
  snapWidths?: ReadonlyArray<number>;
  labels?: EditorLabels;
  onChange: (nextRaw: string) => void;
  onDelete?: () => void;
  onTag?: (anchorEl: HTMLElement) => void;
  tagCount?: number;
  onTagBadgeClick?: (anchorEl: HTMLElement) => void;
}

/**
 * Shared Bear-compatible inline video block with a refined frosted-glass control pill
 * that remains strictly hidden until pointer hover, keyboard focus, or scrubbing.
 */
export function VideoBlock({
  raw,
  readOnly = false,
  snapWidths = [],
  labels = DEFAULT_EDITOR_LABELS,
  onChange,
  onDelete,
  onTag,
  tagCount = 0,
  onTagBadgeClick,
}: VideoBlockProps) {
  const parsed = parseBearImageLine(raw);
  const src = parsed && isSafeLiveUrl(parsed.src) ? parsed.src : null;
  const resolvedMedia = useResolvedAssetUrl(src);
  const effectiveSrc = resolvedMedia.url;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [rateIdx, setRateIdx] = useState(1); // 1×
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [errored, setErrored] = useState(false);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [prevEffectiveSrc, setPrevEffectiveSrc] = useState(effectiveSrc);
  if (effectiveSrc !== prevEffectiveSrc) {
    setPrevEffectiveSrc(effectiveSrc);
    setErrored(false);
    setPlaying(false);
    setRateIdx(1);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
  }
  const scrubCleanupRef = useRef<(() => void) | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      scrubCleanupRef.current?.();
      scrubCleanupRef.current = null;
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = PLAYBACK_RATES[rateIdx]!;
    }
  }, [effectiveSrc, rateIdx]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(boxRef.current && document.fullscreenElement === boxRef.current));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || errored) return;
    if (v.paused || v.ended) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [errored]);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  }, []);

  const cycleRate = useCallback(() => {
    const v = videoRef.current;
    const nextIdx = (rateIdx + 1) % PLAYBACK_RATES.length;
    setRateIdx(nextIdx);
    if (v) v.playbackRate = PLAYBACK_RATES[nextIdx]!;
  }, [rateIdx]);

  const toggleFullscreen = useCallback(() => {
    const box = boxRef.current;
    if (!box) return;
    if (document.fullscreenElement === box) {
      void document.exitFullscreen?.().catch(() => {});
    } else if (typeof box.requestFullscreen === 'function') {
      void box.requestFullscreen().catch(() => {});
    } else {
      // Safari iOS fallback
      const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
      v?.webkitEnterFullscreen?.();
    }
  }, []);

  const seekFromClientX = useCallback((clientX: number) => {
    const track = trackRef.current;
    const v = videoRef.current;
    if (!track || !v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    const rect = track.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
    const nextTime = ratio * v.duration;
    v.currentTime = nextTime;
    setCurrentTime(nextTime);
  }, []);

  if (!parsed || !src) {
    return <span className="qe-syntax">{raw}</span>;
  }

  const align: BearImageAlign = parsed.fullWidth ? 'left' : (parsed.align ?? 'center');
  const isFullWidth = parsed.fullWidth === true;
  const displayWidth = dragWidth ?? (isFullWidth ? undefined : parsed.width);
  const styleWidth =
    dragWidth !== null
      ? `${dragWidth}px`
      : isFullWidth
        ? '100%'
        : displayWidth
          ? `${displayWidth}px`
          : undefined;
  const progressPct = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.max(0, Math.min(100, (bufferedEnd / duration) * 100)) : 0;
  const rate = PLAYBACK_RATES[rateIdx]!;

  const startResize = (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (readOnly || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    resizeCleanupRef.current?.();
    const pointerId = ev.pointerId;
    const handle = ev.currentTarget;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events
    }
    const startX = ev.clientX;
    const initialW = videoRef.current?.getBoundingClientRect().width || parsed.width || 560;
    const isRtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    let latest = Math.round(initialW);
    setDragWidth(latest);
    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      const rawDx = isRtl ? startX - moveEv.clientX : moveEv.clientX - startX;
      const dx = align === 'right' ? -rawDx : align === 'center' ? rawDx * 2 : rawDx;
      let nextW = Math.max(220, Math.min(1200, Math.round(initialW + dx)));
      for (const candidate of snapWidths) {
        if (Math.abs(nextW - candidate) <= SNAP_TOLERANCE_PX) {
          nextW = candidate;
          break;
        }
      }
      latest = nextW;
      setDragWidth(nextW);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      } catch {
        // ignore synthetic events
      }
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
    };
    const onCancel = (cancelEv: PointerEvent) => {
      if (cancelEv.pointerId !== pointerId) return;
      cleanup();
      setDragWidth(null);
    };
    const onUp = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      cleanup();
      setDragWidth(null);
      onChange(setBearImageWidth(raw, latest));
    };
    resizeCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  return (
    <div
      ref={boxRef}
      className={`qe-video-box${dragWidth !== null ? ' is-resizing' : ''}${scrubbing ? ' is-scrubbing' : ''}${playing ? ' is-playing' : ''}${isFullscreen ? ' is-fullscreen' : ''}`}
      data-md-video=""
      data-align={align}
      data-full-width={isFullWidth ? 'true' : undefined}
      style={styleWidth ? { width: styleWidth } : undefined}
      tabIndex={0}
      aria-label={parsed.alt ? `视频：${parsed.alt}` : '内嵌视频'}
      onKeyDown={(ev) => {
        if (
          ev.target !== ev.currentTarget &&
          ev.target instanceof Element &&
          ev.target.closest('button, [role="slider"], input, select, textarea')
        ) {
          return;
        }
        if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) {
          return;
        }
        if (ev.key === ' ' || ev.key === 'k') {
          ev.preventDefault();
          togglePlay();
        } else if (ev.key === 'm') {
          ev.preventDefault();
          toggleMute();
        } else if (ev.key === 'f') {
          ev.preventDefault();
          toggleFullscreen();
        } else if (ev.key === 'ArrowLeft' && videoRef.current) {
          ev.preventDefault();
          videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 5);
        } else if (ev.key === 'ArrowRight' && videoRef.current) {
          ev.preventDefault();
          videoRef.current.currentTime = Math.min(duration || Infinity, videoRef.current.currentTime + 5);
        }
      }}
    >
      {errored ? (
        <div className="qe-video-fallback" role="img" aria-label={parsed.alt || '视频加载失败'}>
          <span>{parsed.alt || '视频暂不可用'}</span>
        </div>
      ) : effectiveSrc ? (
        <video
          ref={videoRef}
          src={effectiveSrc}
          className="qe-video-el"
          controls={false}
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onDoubleClick={toggleFullscreen}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onLoadedMetadata={(ev) => {
            const v = ev.currentTarget;
            v.playbackRate = PLAYBACK_RATES[rateIdx]!;
            if (Number.isFinite(v.duration)) setDuration(v.duration);
          }}
          onTimeUpdate={(ev) => {
            const v = ev.currentTarget;
            setCurrentTime(v.currentTime);
            if (v.buffered.length > 0) {
              setBufferedEnd(v.buffered.end(v.buffered.length - 1));
            }
          }}
          onProgress={(ev) => {
            const v = ev.currentTarget;
            if (v.buffered.length > 0) {
              setBufferedEnd(v.buffered.end(v.buffered.length - 1));
            }
          }}
          onError={() => setErrored(true)}
        />
      ) : (
        <div className="qe-video-fallback" role="img" aria-label={parsed.alt || '视频加载中'}>
          <span>{resolvedMedia.resolving ? '正在解密视频…' : parsed.alt || '视频暂不可用'}</span>
        </div>
      )}

      {tagCount > 0 && (
        <button
          type="button"
          className="qe-image-tag-chip"
          data-md-video-tag-chip=""
          aria-label={`查看视频标签（${tagCount}）`}
          title={`已关联 ${tagCount} 组标签`}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            (onTagBadgeClick ?? onTag)?.(ev.currentTarget);
          }}
        >
          <span aria-hidden="true">#</span>
          <span>{tagCount}</span>
        </button>
      )}

      {!readOnly && onTag && (
        <button
          type="button"
          className={`qe-image-tag-btn${onDelete ? ' has-delete' : ''}`}
          data-md-video-tag=""
          aria-label="给视频贴标签"
          title="给视频贴标签"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            onTag(ev.currentTarget);
          }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.5 8.5V3a.5.5 0 0 1 .5-.5h5.5L13.5 7.5a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 0 1-1.4 0L2.5 8.5Z" />
            <circle cx="5.75" cy="5.75" r="0.9" fill="currentColor" stroke="none" />
          </svg>
        </button>
      )}

      {!readOnly && onDelete && (
        <button
          type="button"
          className="qe-image-delete-btn"
          data-md-video-delete=""
          aria-label="删除视频"
          title="删除视频"
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            onDelete();
          }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      )}

      {!errored && (
        <div
          className="qe-video-controls"
          dir="ltr"
          role="toolbar"
          aria-label="视频播放控制"
          data-md-video-controls=""
          onClick={(ev) => ev.stopPropagation()}
        >
          <button
            type="button"
            className="qe-video-btn"
            data-md-video-toggle=""
            aria-label={playing ? '暂停' : '播放'}
            title={playing ? '暂停 (Space)' : '播放 (Space)'}
            onClick={togglePlay}
          >
            {playing ? (
              <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <rect x="3.5" y="2.5" width="3.2" height="11" rx="1" />
                <rect x="9.3" y="2.5" width="3.2" height="11" rx="1" />
              </svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M4.2 2.4c0-.66.72-1.06 1.28-.72l8.2 5.06a.84.84 0 0 1 0 1.44l-8.2 5.06A.84.84 0 0 1 4.2 12.5V2.4Z" />
              </svg>
            )}
          </button>

          <span className="qe-video-time">{formatDuration(currentTime)}</span>

          <div
            ref={trackRef}
            className="qe-video-scrub"
            role="slider"
            tabIndex={0}
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            onKeyDown={(ev) => {
              if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) {
                return;
              }
              const v = videoRef.current;
              const step = ev.shiftKey ? 15 : 5;
              if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
                ev.preventDefault();
                ev.stopPropagation();
                if (!v) return;
                const next = Math.max(0, v.currentTime - step);
                v.currentTime = next;
                setCurrentTime(next);
              } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
                ev.preventDefault();
                ev.stopPropagation();
                if (!v) return;
                const maxTime = duration > 0 && Number.isFinite(duration) ? duration : Infinity;
                const next = Math.min(maxTime, v.currentTime + step);
                v.currentTime = next;
                setCurrentTime(next);
              } else if (ev.key === 'Home') {
                ev.preventDefault();
                ev.stopPropagation();
                if (!v) return;
                v.currentTime = 0;
                setCurrentTime(0);
              } else if (ev.key === 'End') {
                ev.preventDefault();
                ev.stopPropagation();
                if (!v || !(duration > 0) || !Number.isFinite(duration)) return;
                v.currentTime = duration;
                setCurrentTime(duration);
              } else if (ev.key === ' ' || ev.key === 'Enter') {
                ev.preventDefault();
                ev.stopPropagation();
                togglePlay();
              }
            }}
            onPointerDown={(ev) => {
              if (ev.button !== 0) return;
              ev.preventDefault();
              ev.stopPropagation();
              scrubCleanupRef.current?.();
              const pointerId = ev.pointerId;
              const targetEl = ev.currentTarget;
              setScrubbing(true);
              try {
                targetEl.setPointerCapture(pointerId);
              } catch {
                // ignore synthetic pointer events
              }
              seekFromClientX(ev.clientX);
              const onMove = (moveEv: PointerEvent) => {
                if (moveEv.pointerId !== pointerId) return;
                seekFromClientX(moveEv.clientX);
              };
              const onUp = (upEv: PointerEvent) => {
                if (upEv.pointerId !== pointerId) return;
                cleanup();
              };
              const cleanup = () => {
                setScrubbing(false);
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                try {
                  if (targetEl.hasPointerCapture?.(pointerId)) {
                    targetEl.releasePointerCapture(pointerId);
                  }
                } catch {
                  // ignore synthetic events
                }
                if (scrubCleanupRef.current === cleanup) scrubCleanupRef.current = null;
              };
              scrubCleanupRef.current = cleanup;
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
              window.addEventListener('pointercancel', onUp);
            }}
          >
            <div className="qe-video-rail">
              <div className="qe-video-buffered" style={{ width: `${bufferedPct}%` }} />
              <div className="qe-video-played" style={{ width: `${progressPct}%` }} />
            </div>
            <span className="qe-video-thumb" style={{ left: `${progressPct}%` }} aria-hidden="true" />
          </div>

          <span className="qe-video-time is-muted">{formatDuration(duration)}</span>

          <button
            type="button"
            className="qe-video-btn"
            aria-label={muted ? '取消静音' : '静音'}
            title={muted ? '取消静音 (M)' : '静音 (M)'}
            onClick={toggleMute}
          >
            {muted ? (
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2.5 6h2.4l3.3-2.8v9.6L4.9 10H2.5a.8.8 0 0 1-.8-.8V6.8a.8.8 0 0 1 .8-.8Z" />
                <path d="m11 6 3 4m0-4-3 4" />
              </svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2.5 6h2.4l3.3-2.8v9.6L4.9 10H2.5a.8.8 0 0 1-.8-.8V6.8a.8.8 0 0 1 .8-.8Z" />
                <path d="M10.8 5.4a3.5 3.5 0 0 1 0 5.2M12.8 3.6a6 6 0 0 1 0 8.8" />
              </svg>
            )}
          </button>

          <button
            type="button"
            className="qe-video-rate"
            aria-label={`播放速度 ${rate} 倍`}
            title="切换倍速"
            onClick={cycleRate}
          >
            {rate}×
          </button>

          <button
            type="button"
            className="qe-video-btn"
            aria-label={isFullscreen ? '退出全屏' : '全屏播放'}
            title={isFullscreen ? '退出全屏 (F)' : '全屏播放 (F)'}
            onClick={toggleFullscreen}
          >
            {isFullscreen ? (
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5.5 2.5v3h-3M10.5 2.5v3h3M5.5 13.5v-3h-3M10.5 13.5v-3h3" />
              </svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2.5 6V2.5H6M13.5 6V2.5H10M2.5 10v3.5H6M13.5 10v3.5H10" />
              </svg>
            )}
          </button>
        </div>
      )}

      {!readOnly && !isFullscreen && (
        <button
          type="button"
          className="qe-image-resize-handle"
          aria-label={labels.resizeImage}
          title={labels.resizeImage}
          onPointerDown={startResize}
        />
      )}
      {dragWidth !== null && (
        <span className="qe-image-width-badge">{dragWidth}px</span>
      )}
    </div>
  );
}
