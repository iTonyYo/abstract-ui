import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { extractNoteOutline } from './NoteInspector.tsx';
import { observeScrollContainerGeometry } from './ScrollRail.tsx';
import {
  getOverlayNodeTopStackZ,
  isSurfaceOverlayOccluded,
} from './elements/useElementSurfacePortal.ts';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export type ScrollAssistDirection = 'down' | 'up';

export interface ScrollAssistHandle {
  scrollToTop: () => void;
  scrollToBottom: () => void;
  scrollByPage: (direction: ScrollAssistDirection) => void;
  startAutoScroll: (direction?: ScrollAssistDirection) => void;
  stopAutoScroll: () => void;
  toggleAutoScroll: (direction?: ScrollAssistDirection) => void;
}

export interface ScrollAssistProps {
  scrollContainerRef: RefObject<HTMLElement | null>;
  markdown?: string;
  onSelectHeading?: (blockIndex: number) => void;
  speed?: number;
  onSpeedChange?: (speed: number) => void;
  direction?: ScrollAssistDirection;
  onDirectionChange?: (direction: ScrollAssistDirection) => void;
  /** Percentage of viewport height moved by ↑/↓ page buttons (25–100, default 85). */
  stepPct?: number;
  onStepPctChange?: (stepPct: number) => void;
  docKey?: string | null;
  assistRef?: Ref<ScrollAssistHandle>;
  onAutoScrollChange?: (running: boolean, direction: ScrollAssistDirection) => void;
  /** Minimum scrollHeight / clientHeight ratio required to reveal the pill (default 1.5). */
  overflowRatio?: number;
  hidden?: boolean;
  storageKey?: string;
  /** Optional SSR-supplied initial state to guarantee zero refresh flicker/shift. */
  initialOverflowing?: boolean;
  initialProgress?: number;
  /** 'floating' renders a standalone corner pill; 'inline' embeds seamlessly inside an existing capsule toolbar. */
  variant?: 'floating' | 'inline';
  panelOpen?: boolean;
  onPanelOpenChange?: (open: boolean) => void;
  /** Optional wrapper (e.g. `@qipao/piece-window` `PieceWindow`) to host the expanded panel controls. */
  renderPanel?: (ctx: {
    anchor: HTMLElement | null;
    close: () => void;
    content: ReactNode;
  }) => ReactNode;
}

export const SCROLL_ASSIST_MIN_SPEED = 10;
export const SCROLL_ASSIST_MAX_SPEED = 240;
export const SCROLL_ASSIST_DEFAULT_SPEED = 48;

export const SCROLL_ASSIST_MIN_STEP_PCT = 25;
export const SCROLL_ASSIST_MAX_STEP_PCT = 100;
export const SCROLL_ASSIST_DEFAULT_STEP_PCT = 85;

const SPEED_PRESETS: ReadonlyArray<{ label: string; value: number }> = [
  { label: '慢', value: 24 },
  { label: '适中', value: 48 },
  { label: '快', value: 96 },
  { label: '极速', value: 160 },
];

const STEP_PRESETS: ReadonlyArray<{ label: string; value: number }> = [
  { label: '50%', value: 50 },
  { label: '75%', value: 75 },
  { label: '85%', value: 85 },
  { label: '100%', value: 100 },
];

const MIN_OVERFLOW_PX = 24;
const RING_RADIUS = 6.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function clampScrollAssistSpeed(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SCROLL_ASSIST_DEFAULT_SPEED;
  return Math.round(Math.max(SCROLL_ASSIST_MIN_SPEED, Math.min(SCROLL_ASSIST_MAX_SPEED, value)));
}

export function clampScrollAssistStepPct(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SCROLL_ASSIST_DEFAULT_STEP_PCT;
  return Math.round(Math.max(SCROLL_ASSIST_MIN_STEP_PCT, Math.min(SCROLL_ASSIST_MAX_STEP_PCT, value)));
}

function readLocalAssistPrefs(storageKey: string): {
  speed?: number;
  dir?: ScrollAssistDirection;
  stepPct?: number;
} {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { speed?: unknown; dir?: unknown; stepPct?: unknown };
    const out: { speed?: number; dir?: ScrollAssistDirection; stepPct?: number } = {};
    if (typeof parsed.speed === 'number' && Number.isFinite(parsed.speed)) {
      out.speed = clampScrollAssistSpeed(parsed.speed);
    }
    if (parsed.dir === 'down' || parsed.dir === 'up') out.dir = parsed.dir;
    if (typeof parsed.stepPct === 'number' && Number.isFinite(parsed.stepPct)) {
      out.stepPct = clampScrollAssistStepPct(parsed.stepPct);
    }
    return out;
  } catch {
    return {};
  }
}

function writeLocalAssistPrefs(
  storageKey: string,
  speed: number,
  dir: ScrollAssistDirection,
  stepPct: number,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({
        speed: clampScrollAssistSpeed(speed),
        dir,
        stepPct: clampScrollAssistStepPct(stepPct),
      }),
    );
  } catch {
    // ignore storage errors
  }
}

const subscribeNoop = () => () => {};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function hasWhiteboardOverlay(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('[data-wb-editor-overlay], [data-wb-fullscreen-overlay]'));
}

function ScrollMetricHeaderAndPresets({
  isEditing,
  label,
  value,
  unit,
  dblClickTitle,
  inputAria,
  presetsAria,
  presets,
  draft,
  attachInput,
  onBeginEdit,
  onDraftChange,
  onCommitEdit,
  onCancelEdit,
  onPickPreset,
}: {
  isEditing: boolean;
  label: string;
  value: number;
  unit: string;
  dblClickTitle: string;
  inputAria: string;
  presetsAria: string;
  presets: ReadonlyArray<{ label: string; value: number }>;
  draft: string;
  attachInput: (el: HTMLInputElement | null) => void;
  onBeginEdit: () => void;
  onDraftChange: (next: string) => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onPickPreset: (v: number) => void;
}) {
  return (
    <>
      <div className="qe-sa-row">
        <span className="qe-sa-label">{label}</span>
        <span className="qe-sa-val">
          <span className="qe-sa-val-slot">
            <span
              className={`qe-sa-val-display${isEditing ? ' is-hidden' : ''}`}
              title={dblClickTitle}
              onDoubleClick={onBeginEdit}
            >
              {value}
            </span>
            {isEditing && (
              <input
                ref={attachInput}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={3}
                className="qe-sa-val-input"
                data-qpw-inline-edit="true"
                aria-label={inputAria}
                value={draft}
                onChange={(e) => onDraftChange(e.currentTarget.value.replace(/\D+/g, '').slice(0, 3))}
                onKeyDown={(e) => {
                  if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    onCommitEdit();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    onCancelEdit();
                  }
                }}
                onBlur={onCommitEdit}
              />
            )}
          </span>
          <span className="qe-sa-val-unit">{unit}</span>
        </span>
      </div>
      <div className="qe-sa-presets" role="group" aria-label={presetsAria}>
        {presets.map((p) => (
          <button
            key={p.value}
            type="button"
            className={`qe-sa-chip${value === p.value ? ' is-active' : ''}`}
            aria-pressed={value === p.value}
            onClick={() => onPickPreset(p.value)}
          >
            {p.label}
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * Compact frosted-glass reading & scroll-assist capsule for long notes.
 * Auto-hides on short notes, scrolls smoothly with sub-pixel rAF accumulation,
 * and yields immediately on manual wheel, touch, scrollbar drag, or typing.
 */
export function ScrollAssist({
  scrollContainerRef,
  markdown,
  onSelectHeading,
  speed: controlledSpeed,
  onSpeedChange,
  direction: controlledDir,
  onDirectionChange,
  stepPct: controlledStepPct,
  onStepPctChange,
  docKey,
  assistRef,
  onAutoScrollChange,
  overflowRatio = 1.5,
  hidden = false,
  storageKey = 'qipao-editor-scroll-assist',
  initialOverflowing = false,
  initialProgress = 0,
  variant = 'floating',
  panelOpen: controlledPanelOpen,
  onPanelOpenChange,
  renderPanel,
}: ScrollAssistProps) {
  const clampedInitProgress = Math.max(0, Math.min(1, Number.isFinite(initialProgress) ? initialProgress : 0));
  const rawStoredPrefs = useSyncExternalStore(
    subscribeNoop,
    () => {
      try {
        return window.localStorage.getItem(storageKey) ?? '';
      } catch {
        return '';
      }
    },
    () => '',
  );
  const storedPrefs = useMemo(
    () => (rawStoredPrefs ? readLocalAssistPrefs(storageKey) : {}),
    [rawStoredPrefs, storageKey],
  );
  const [innerSpeed, setInnerSpeed] = useState<number | null>(null);
  const [innerDir, setInnerDir] = useState<ScrollAssistDirection | null>(null);
  const [innerStepPct, setInnerStepPct] = useState<number | null>(null);
  const [isOverflowing, setIsOverflowing] = useState(initialOverflowing);
  const [progress, setProgress] = useState(clampedInitProgress);
  const [atTop, setAtTop] = useState(clampedInitProgress <= 0.005);
  const [atBottom, setAtBottom] = useState(clampedInitProgress >= 0.995);
  const [running, setRunning] = useState(false);
  const [innerPanelOpen, setInnerPanelOpen] = useState(false);
  const [panelAnchor, setPanelAnchor] = useState<HTMLButtonElement | null>(null);
  const [activeEditField, setActiveEditField] = useState<'speed' | 'step' | null>(null);
  const [numericDraft, setNumericDraft] = useState('');

  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelOpen = controlledPanelOpen ?? innerPanelOpen;
  const closePanel = useCallback(() => {
    if (controlledPanelOpen === undefined) setInnerPanelOpen(false);
    onPanelOpenChange?.(false);
  }, [controlledPanelOpen, onPanelOpenChange]);
  const setPanelOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === 'function' ? next(panelOpen) : next;
      if (controlledPanelOpen === undefined) setInnerPanelOpen(resolved);
      onPanelOpenChange?.(resolved);
    },
    [controlledPanelOpen, onPanelOpenChange, panelOpen],
  );
  const focusAndSelectInput = useCallback((el: HTMLInputElement | null) => {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, []);
  const activeEditFieldRef = useRef<'speed' | 'step' | null>(null);
  const cancellingEditRef = useRef(false);
  const runningRef = useRef(false);
  const speedRef = useRef(SCROLL_ASSIST_DEFAULT_SPEED);
  const dirRef = useRef<ScrollAssistDirection>('down');
  const stepPctRef = useRef(SCROLL_ASSIST_DEFAULT_STEP_PCT);
  const accumRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const onAutoScrollChangeRef = useRef(onAutoScrollChange);

  const speed = clampScrollAssistSpeed(
    controlledSpeed ?? innerSpeed ?? storedPrefs.speed ?? SCROLL_ASSIST_DEFAULT_SPEED,
  );
  const direction: ScrollAssistDirection = controlledDir ?? innerDir ?? storedPrefs.dir ?? 'down';
  const stepPct = clampScrollAssistStepPct(
    controlledStepPct ?? innerStepPct ?? storedPrefs.stepPct ?? SCROLL_ASSIST_DEFAULT_STEP_PCT,
  );

  useLayoutEffect(() => {
    onAutoScrollChangeRef.current = onAutoScrollChange;
    speedRef.current = speed;
    dirRef.current = direction;
    stepPctRef.current = stepPct;
    activeEditFieldRef.current = activeEditField;
  }, [onAutoScrollChange, speed, direction, stepPct, activeEditField]);

  useEffect(() => {
    if (!panelOpen && activeEditFieldRef.current) {
      setActiveEditField(null);
    }
  }, [panelOpen]);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastTsRef.current = null;
    accumRef.current = 0;
  }, []);

  const stopAutoScroll = useCallback(() => {
    stopLoop();
    if (runningRef.current) {
      runningRef.current = false;
      setRunning(false);
      onAutoScrollChangeRef.current?.(false, dirRef.current);
    }
  }, [stopLoop]);

  const measure = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || hidden) {
      setIsOverflowing(false);
      return;
    }
    if (el.clientHeight <= 0) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const over =
      maxScroll >= MIN_OVERFLOW_PX &&
      el.scrollHeight > el.clientHeight * overflowRatio;
    setIsOverflowing(over);
    if (
      typeof document !== 'undefined' &&
      document.documentElement.dataset.restoringScroll === '1' &&
      el.scrollTop <= 1.5 &&
      clampedInitProgress > 0.005
    ) {
      return;
    }
    if (maxScroll <= 0) {
      setProgress(0);
      setAtTop(true);
      setAtBottom(true);
      return;
    }
    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    setProgress(ratio);
    setAtTop(el.scrollTop <= 1.5);
    setAtBottom(el.scrollTop >= maxScroll - 1.5);
  }, [scrollContainerRef, hidden, overflowRatio, clampedInitProgress]);

  const updateSpeed = useCallback(
    (next: number) => {
      const clamped = clampScrollAssistSpeed(next);
      speedRef.current = clamped;
      if (controlledSpeed === undefined) setInnerSpeed(clamped);
      writeLocalAssistPrefs(storageKey, clamped, dirRef.current, stepPctRef.current);
      onSpeedChange?.(clamped);
    },
    [controlledSpeed, onSpeedChange, storageKey],
  );

  const updateStepPct = useCallback(
    (next: number) => {
      const clamped = clampScrollAssistStepPct(next);
      stepPctRef.current = clamped;
      if (controlledStepPct === undefined) setInnerStepPct(clamped);
      writeLocalAssistPrefs(storageKey, speedRef.current, dirRef.current, clamped);
      onStepPctChange?.(clamped);
    },
    [controlledStepPct, onStepPctChange, storageKey],
  );

  const beginNumericEdit = useCallback((field: 'speed' | 'step') => {
    cancellingEditRef.current = false;
    setNumericDraft(String(field === 'speed' ? speedRef.current : stepPctRef.current));
    setActiveEditField(field);
  }, []);

  const commitNumericEdit = useCallback(
    (field: 'speed' | 'step') => {
      if (cancellingEditRef.current) {
        cancellingEditRef.current = false;
        setActiveEditField(null);
        return;
      }
      const trimmed = numericDraft.trim();
      if (trimmed.length > 0) {
        const parsed = Number.parseInt(trimmed, 10);
        if (Number.isFinite(parsed)) {
          if (field === 'speed') updateSpeed(parsed);
          else updateStepPct(parsed);
        }
      }
      setActiveEditField(null);
    },
    [numericDraft, updateSpeed, updateStepPct],
  );

  const cancelNumericEdit = useCallback(() => {
    cancellingEditRef.current = true;
    setActiveEditField(null);
  }, []);

  const updateDirection = useCallback(
    (next: ScrollAssistDirection) => {
      dirRef.current = next;
      accumRef.current = 0;
      if (controlledDir === undefined) setInnerDir(next);
      writeLocalAssistPrefs(storageKey, speedRef.current, next, stepPctRef.current);
      onDirectionChange?.(next);
      if (runningRef.current) {
        onAutoScrollChangeRef.current?.(true, next);
      }
    },
    [controlledDir, onDirectionChange, storageKey],
  );

  const startAutoScroll = useCallback(
    (requestedDir?: ScrollAssistDirection) => {
      const el = scrollContainerRef.current;
      if (!el || hidden || hasWhiteboardOverlay()) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (maxScroll < MIN_OVERFLOW_PX) return;
      let targetDir = requestedDir ?? dirRef.current;
      // Generic play at a boundary automatically reverses instead of doing nothing.
      if (!requestedDir) {
        if (targetDir === 'down' && el.scrollTop >= maxScroll - 1.5) {
          targetDir = 'up';
        } else if (targetDir === 'up' && el.scrollTop <= 1.5) {
          targetDir = 'down';
        }
      }
      if (targetDir !== dirRef.current) {
        updateDirection(targetDir);
      }
      // Explicit directional command already at its destination boundary — no-op.
      if (targetDir === 'down' && el.scrollTop >= maxScroll - 1.5) return;
      if (targetDir === 'up' && el.scrollTop <= 1.5) return;

      stopLoop();
      runningRef.current = true;
      setRunning(true);
      onAutoScrollChangeRef.current?.(true, targetDir);

      const tick = (ts: number) => {
        if (!runningRef.current) return;
        const container = scrollContainerRef.current;
        if (!container || hidden || hasWhiteboardOverlay()) {
          stopAutoScroll();
          return;
        }
        const maxS = Math.max(0, container.scrollHeight - container.clientHeight);
        const dir = dirRef.current;
        if (maxS <= 0 || (dir === 'down' && container.scrollTop >= maxS - 1) || (dir === 'up' && container.scrollTop <= 1)) {
          stopAutoScroll();
          return;
        }
        if (lastTsRef.current === null) {
          lastTsRef.current = ts;
        } else {
          const dt = Math.min(0.05, Math.max(0, (ts - lastTsRef.current) / 1000));
          lastTsRef.current = ts;
          accumRef.current += (dir === 'down' ? 1 : -1) * speedRef.current * dt;
          if (Math.abs(accumRef.current) >= 1) {
            const step = Math.trunc(accumRef.current);
            accumRef.current -= step;
            const nextTop = Math.max(0, Math.min(maxS, container.scrollTop + step));
            container.scrollTop = nextTop;
            if ((dir === 'down' && nextTop >= maxS - 0.5) || (dir === 'up' && nextTop <= 0.5)) {
              stopAutoScroll();
              return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [scrollContainerRef, hidden, stopLoop, stopAutoScroll, updateDirection],
  );

  const toggleAutoScroll = useCallback(
    (requestedDir?: ScrollAssistDirection) => {
      if (runningRef.current && (!requestedDir || requestedDir === dirRef.current)) {
        stopAutoScroll();
      } else {
        startAutoScroll(requestedDir);
      }
    },
    [startAutoScroll, stopAutoScroll],
  );

  const scrollToTop = useCallback(() => {
    stopAutoScroll();
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: 0, behavior: 'smooth' });
  }, [scrollContainerRef, stopAutoScroll]);

  const scrollToBottom = useCallback(() => {
    stopAutoScroll();
    const el = scrollContainerRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTo({ top: maxScroll, behavior: 'smooth' });
  }, [scrollContainerRef, stopAutoScroll]);

  const scrollByPage = useCallback(
    (dir: ScrollAssistDirection) => {
      stopAutoScroll();
      const el = scrollContainerRef.current;
      if (!el) return;
      const step = Math.max(80, Math.round(el.clientHeight * (stepPctRef.current / 100)));
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const next = Math.max(0, Math.min(maxScroll, el.scrollTop + (dir === 'down' ? step : -step)));
      el.scrollTo({ top: next, behavior: 'smooth' });
    },
    [scrollContainerRef, stopAutoScroll],
  );

  const jumpToHeading = useCallback(
    (blockIndex: number) => {
      stopAutoScroll();
      if (onSelectHeading) {
        onSelectHeading(blockIndex);
        return;
      }
      const el = scrollContainerRef.current;
      if (!el) return;
      const target = el.querySelector<HTMLElement>(`[data-block-index="${blockIndex}"]`);
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target.classList.remove('qe-flash-target');
      void target.offsetWidth;
      target.classList.add('qe-flash-target');
      window.setTimeout(() => target.classList.remove('qe-flash-target'), 1200);
    },
    [onSelectHeading, scrollContainerRef, stopAutoScroll],
  );

  useImperativeHandle(
    assistRef,
    () => ({
      scrollToTop,
      scrollToBottom,
      scrollByPage,
      startAutoScroll,
      stopAutoScroll,
      toggleAutoScroll,
    }),
    [scrollToTop, scrollToBottom, scrollByPage, startAutoScroll, stopAutoScroll, toggleAutoScroll],
  );

  // Stop auto-scroll cleanly when switching documents or hiding the container.
  // Measure synchronously before paint to avoid refresh pop-in or 0% flash.
  useIsomorphicLayoutEffect(() => {
    stopAutoScroll();
    if (controlledPanelOpen === undefined) {
      setInnerPanelOpen(false);
    }
    measure();
  }, [controlledPanelOpen, docKey, hidden, measure, stopAutoScroll]);

  // Re-measure when markdown content length changes (debounced via rAF).
  useEffect(() => {
    const id = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(id);
  }, [markdown, measure]);

  // Observe scroll, resize, and polite manual-yield interactions on the scroll container.
  // Use `useEffect` (not `useLayoutEffect`) so sibling refs declared after <ScrollAssist>
  // (e.g. inline toolbar inside <header> before `.ed-editor-scroll`) are guaranteed attached
  // in React 18/19 before we subscribe to scroll events.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const onManualYield = () => {
      if (runningRef.current) stopAutoScroll();
    };
    const onPointerDown = (ev: PointerEvent) => {
      if (!runningRef.current) return;
      const rect = el.getBoundingClientRect();
      if (ev.clientX >= rect.left + el.clientWidth - 2) {
        stopAutoScroll();
      }
    };
    const onKeyDownYield = (ev: KeyboardEvent) => {
      if (!runningRef.current) return;
      if (
        ev.key === 'PageUp' ||
        ev.key === 'PageDown' ||
        ev.key === 'Home' ||
        ev.key === 'End' ||
        (!ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown'))
      ) {
        stopAutoScroll();
      }
    };

    const detachGeometry = observeScrollContainerGeometry(el, measure);
    el.addEventListener('wheel', onManualYield, { passive: true });
    el.addEventListener('touchmove', onManualYield, { passive: true });
    el.addEventListener('pointerdown', onPointerDown, { passive: true });
    el.addEventListener('input', onManualYield, { passive: true });
    el.addEventListener('compositionstart', onManualYield, { passive: true });
    el.addEventListener('keydown', onKeyDownYield);
    el.addEventListener('load', measure, true);
    const settleTimer = window.setTimeout(measure, 180);

    return () => {
      window.clearTimeout(settleTimer);
      detachGeometry();
      el.removeEventListener('wheel', onManualYield);
      el.removeEventListener('touchmove', onManualYield);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('input', onManualYield);
      el.removeEventListener('compositionstart', onManualYield);
      el.removeEventListener('keydown', onKeyDownYield);
      el.removeEventListener('load', measure, true);
      stopLoop();
    };
  }, [scrollContainerRef, docKey, hidden, measure, stopAutoScroll, stopLoop]);

  // Conflict-free keyboard shortcuts (Alt+Arrow only when NOT editing text so macOS caret move stays intact).
  useEffect(() => {
    const onWindowKeyDown = (ev: KeyboardEvent) => {
      if (hidden) return;
      if (ev.defaultPrevented || ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape') {
        if (activeEditFieldRef.current) {
          cancelNumericEdit();
          return;
        }
        if (runningRef.current) {
          stopAutoScroll();
          return;
        }
        if (!renderPanel && panelOpen) {
          setPanelOpen(false);
        }
        return;
      }
      if (!isOverflowing || !ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
      if (isEditableTarget(ev.target)) return;
      const anchorEl = scrollContainerRef.current;
      if (
        isSurfaceOverlayOccluded(anchorEl, anchorEl ? getOverlayNodeTopStackZ(anchorEl) : 0, {
          ignoreTransientMenus: true,
        })
      ) {
        return;
      }
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        toggleAutoScroll('down');
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        toggleAutoScroll('up');
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [scrollContainerRef, hidden, isOverflowing, panelOpen, renderPanel, setPanelOpen, cancelNumericEdit, stopAutoScroll, toggleAutoScroll]);

  // Parse headings lazily only when the expanded panel is open.
  const headings = useMemo(() => {
    if (!panelOpen || !markdown) return [];
    return extractNoteOutline(markdown);
  }, [panelOpen, markdown]);

  const isInline = variant === 'inline';
  if (hidden || (!isInline && !isOverflowing)) return null;

  const pct = Math.round(progress * 100);
  const ringOffset = RING_CIRCUMFERENCE * (1 - progress);
  const effectivePlayDir: ScrollAssistDirection =
    direction === 'down' && atBottom ? 'up' : direction === 'up' && atTop ? 'down' : direction;

  const panelBody: ReactNode = (
    <div className="qe-sa-panel-body">
          <div className="qe-sa-row">
            <span className="qe-sa-label">自动方向</span>
            <div className="qe-sa-seg" role="group" aria-label="自动滚动方向">
              <button
                type="button"
                className={`qe-sa-seg-btn${direction === 'down' ? ' is-active' : ''}`}
                aria-pressed={direction === 'down'}
                onClick={() => updateDirection('down')}
              >
                向下 ↓
              </button>
              <button
                type="button"
                className={`qe-sa-seg-btn${direction === 'up' ? ' is-active' : ''}`}
                aria-pressed={direction === 'up'}
                onClick={() => updateDirection('up')}
              >
                向上 ↑
              </button>
            </div>
          </div>

          <div className="qe-sa-block">
            <ScrollMetricHeaderAndPresets
              isEditing={activeEditField === 'speed'}
              label="滚动速度"
              value={speed}
              unit="px/s"
              dblClickTitle="双击手动输入速度（10–240）"
              inputAria="自定义滚动速度数值（10–240）"
              presetsAria="滚动速度预设"
              presets={SPEED_PRESETS}
              draft={numericDraft}
              attachInput={focusAndSelectInput}
              onBeginEdit={() => beginNumericEdit('speed')}
              onDraftChange={setNumericDraft}
              onCommitEdit={() => commitNumericEdit('speed')}
              onCancelEdit={cancelNumericEdit}
              onPickPreset={updateSpeed}
            />
            <input
              type="range"
              className="qe-sa-range"
              min={SCROLL_ASSIST_MIN_SPEED}
              max={SCROLL_ASSIST_MAX_SPEED}
              step={2}
              value={speed}
              aria-label="自定义滚动速度（像素/秒）"
              onChange={(e) => updateSpeed(Number(e.currentTarget.value))}
            />
          </div>

          <div className="qe-sa-block">
            <ScrollMetricHeaderAndPresets
              isEditing={activeEditField === 'step'}
              label="按屏浏览"
              value={stepPct}
              unit="% 屏高"
              dblClickTitle="双击手动输入步进百分比（25–100）"
              inputAria="自定义按屏步进百分比（25–100）"
              presetsAria="按屏步进预设"
              presets={STEP_PRESETS}
              draft={numericDraft}
              attachInput={focusAndSelectInput}
              onBeginEdit={() => beginNumericEdit('step')}
              onDraftChange={setNumericDraft}
              onCommitEdit={() => commitNumericEdit('step')}
              onCancelEdit={cancelNumericEdit}
              onPickPreset={updateStepPct}
            />
            <div className="qe-sa-page-row">
              <button
                type="button"
                className="qe-sa-step-btn"
                title={`向上滚动 ${stepPct}% 屏高`}
                disabled={atTop}
                onClick={() => scrollByPage('up')}
              >
                ↑ 上一屏
              </button>
              <button
                type="button"
                className="qe-sa-step-btn"
                title={`向下滚动 ${stepPct}% 屏高`}
                disabled={atBottom}
                onClick={() => scrollByPage('down')}
              >
                ↓ 下一屏
              </button>
            </div>
          </div>

          {headings.length >= 2 && (
            <div className="qe-sa-outline">
              <div className="qe-sa-label">大纲快跳</div>
              <ul className="qe-sa-outline-list">
                {headings.map((h) => (
                  <li key={`${h.blockIndex}-${h.text}`}>
                    <button
                      type="button"
                      className="qe-sa-outline-btn"
                      style={{ paddingInlineStart: `${8 + Math.min(3, h.level - 1) * 10}px` }}
                      onClick={() => jumpToHeading(h.blockIndex)}
                    >
                      <span className="qe-sa-outline-lvl">H{h.level}</span>
                      <span className="qe-sa-outline-text">{h.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="qe-sa-hint" aria-hidden="true">
            <span><kbd>⌥↓</kbd> / <kbd>⌥↑</kbd> 启停或换向</span>
            <span><kbd>Esc</kbd> 暂停</span>
          </div>
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={`qe-scroll-assist${isInline ? ' is-inline' : ''}${!isOverflowing ? ' is-inactive' : ''}${running ? ' is-running' : ''}${panelOpen ? ' is-open' : ''}`}
      data-scroll-assist=""
      data-variant={variant}
      data-overflowing={isOverflowing ? '1' : '0'}
      data-running={running ? '1' : '0'}
      aria-label="滚动辅助"
    >
      {isOverflowing && panelOpen &&
        (renderPanel ? (
          renderPanel({
            anchor: panelAnchor,
            close: closePanel,
            content: panelBody,
          })
        ) : (
          <div
            className="qe-scroll-assist-panel"
            role="dialog"
            aria-label="滚动辅助设置"
          >
            {panelBody}
          </div>
        ))}

      <div className="qe-scroll-assist-pill" role="toolbar" aria-label="阅读与滚动控制">
        <button
          type="button"
          className="qe-sa-icon-btn"
          title="回到顶部"
          aria-label="回到顶部"
          disabled={!isOverflowing || atTop}
          onClick={scrollToTop}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 19V5" />
            <path d="m5 12 7-7 7 7" />
          </svg>
        </button>

        <button
          type="button"
          className="qe-sa-icon-btn"
          title="直达底部"
          aria-label="直达底部"
          disabled={!isOverflowing || atBottom}
          onClick={scrollToBottom}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 5v14" />
            <path d="m19 12-7 7-7-7" />
          </svg>
        </button>

        <span className="qe-sa-divider" aria-hidden="true" />

        <button
          type="button"
          className={`qe-sa-play-btn${running ? ' is-active' : ''}`}
          title={running ? '暂停自动滚动' : isOverflowing ? `自动${effectivePlayDir === 'down' ? '向下' : '向上'}滚动（${speed} px/s）` : '当前笔记无需滚动'}
          aria-label={running ? '暂停自动滚动' : `开始自动${effectivePlayDir === 'down' ? '向下' : '向上'}滚动`}
          aria-pressed={running}
          disabled={!isOverflowing}
          onClick={() => toggleAutoScroll()}
        >
          {running ? (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="4" width="4" height="16" rx="1.2" />
              <rect x="14" y="4" width="4" height="16" rx="1.2" />
            </svg>
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.9-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
            </svg>
          )}
          {running && (
            <span className="qe-sa-run-meta">
              {direction === 'down' ? '↓' : '↑'}
              {speed}
            </span>
          )}
        </button>

        <button
          ref={setPanelAnchor}
          type="button"
          className={`qe-sa-progress-btn${panelOpen ? ' is-active' : ''}`}
          title={isOverflowing ? '展开速度与大纲快跳' : '当前笔记无需滚动'}
          aria-label={`阅读进度 ${pct}%，展开滚动辅助设置`}
          aria-expanded={isOverflowing && panelOpen}
          disabled={!isOverflowing}
          onClick={() => setPanelOpen((v) => !v)}
        >
          <svg className="qe-sa-ring" width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
            <circle
              cx="9"
              cy="9"
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.34"
              strokeWidth="2"
            />
            {progress <= 0.01 && (
              <circle
                cx="9"
                cy="9"
                r="1.9"
                fill="currentColor"
                fillOpacity={isOverflowing ? '0.78' : '0.45'}
              />
            )}
            <circle
              cx="9"
              cy="9"
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={ringOffset}
              transform="rotate(-90 9 9)"
            />
          </svg>
          <span className="qe-sa-pct">{pct}%</span>
        </button>
        {isInline && <span className="qe-sa-divider qe-sa-inline-tail" aria-hidden="true" />}
      </div>
    </div>
  );
}
