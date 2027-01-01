import type { ElementViewMode } from '@qipao/element-sdk';

export interface ViewportTransform {
  x: number;
  y: number;
  scale: number;
}

const MIN_SCALE = 0.2;
const MAX_SCALE = 5;
const MAX_PAN = 20_000;

function clampScale(s: number, fallback = 1): number {
  if (!Number.isFinite(s) || s <= 0) return fallback;
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
}

function clampPan(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-MAX_PAN, Math.min(MAX_PAN, v));
}

export class MermaidViewportController {
  private readonly viewportEl: HTMLElement;
  private readonly canvasEl: HTMLElement;
  private readonly zoomReadout: HTMLElement;
  private tx = 0;
  private ty = 0;
  private scale = 1;
  private viewMode: ElementViewMode = 'note';
  private userMoved = false;
  private naturalW = 0;
  private naturalH = 0;
  private dragging = false;
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOriginX = 0;
  private dragOriginY = 0;
  private pinchDist = 0;
  private pinchMidX = 0;
  private pinchMidY = 0;
  private pinchStartScale = 1;
  private pinchStartTx = 0;
  private pinchStartTy = 0;
  private fitRaf = 0;
  private readonly ro: ResizeObserver | null;

  private readonly onWheel: (ev: WheelEvent) => void;
  private readonly onPointerDown: (ev: PointerEvent) => void;
  private readonly onPointerMove: (ev: PointerEvent) => void;
  private readonly onPointerEnd: (ev: PointerEvent) => void;
  private readonly onKeyDown: (ev: KeyboardEvent) => void;
  private readonly onGesturePrevent: (ev: Event) => void;

  constructor(viewportEl: HTMLElement, canvasEl: HTMLElement, zoomReadout: HTMLElement) {
    this.viewportEl = viewportEl;
    this.canvasEl = canvasEl;
    this.zoomReadout = zoomReadout;
    if (this.viewportEl.tabIndex < 0) {
      this.viewportEl.tabIndex = 0;
    }

    this.onWheel = (ev) => {
      const isPinchOrZoom = ev.ctrlKey || ev.metaKey;
      if (this.viewMode === 'note' && !isPinchOrZoom) {
        return;
      }
      ev.preventDefault();
      const mult = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      const dx = ev.deltaX * mult;
      const dy = ev.deltaY * mult;
      if (isPinchOrZoom) {
        const factor = Math.exp(-dy * 0.008);
        this.zoomBy(factor, ev.clientX, ev.clientY);
      } else {
        this.tx = clampPan(this.tx - (Number.isFinite(dx) ? dx : 0));
        this.ty = clampPan(this.ty - (Number.isFinite(dy) ? dy : 0));
        this.userMoved = true;
        this.apply();
      }
    };

    const beginPinch = () => {
      const pts = Array.from(this.activePointers.values());
      if (pts.length < 2) return;
      const [p0, p1] = pts;
      this.pinchDist = Math.max(1, Math.hypot(p1!.x - p0!.x, p1!.y - p0!.y));
      this.pinchMidX = (p0!.x + p1!.x) / 2;
      this.pinchMidY = (p0!.y + p1!.y) / 2;
      this.pinchStartScale = this.scale;
      this.pinchStartTx = this.tx;
      this.pinchStartTy = this.ty;
      this.dragPointerId = null;
    };

    this.onPointerDown = (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (this.viewMode === 'note' && ev.pointerType === 'touch') return;
      if (!Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) return;
      if (this.activePointers.size >= 2 && !this.activePointers.has(ev.pointerId)) return;
      this.activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      try {
        this.viewportEl.setPointerCapture(ev.pointerId);
      } catch {
        // ignore if unsupported
      }
      if (this.activePointers.size === 2) {
        this.dragging = true;
        beginPinch();
        this.viewportEl.classList.add('is-panning');
        return;
      }
      this.dragging = true;
      this.dragPointerId = ev.pointerId;
      this.dragStartX = ev.clientX;
      this.dragStartY = ev.clientY;
      this.dragOriginX = this.tx;
      this.dragOriginY = this.ty;
      this.viewportEl.classList.add('is-panning');
    };

    this.onPointerMove = (ev) => {
      if (!this.activePointers.has(ev.pointerId)) return;
      if (!Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) return;
      this.activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.activePointers.size >= 2) {
        const pts = Array.from(this.activePointers.values());
        const [p0, p1] = pts;
        const dist = Math.max(1, Math.hypot(p1!.x - p0!.x, p1!.y - p0!.y));
        const midX = (p0!.x + p1!.x) / 2;
        const midY = (p0!.y + p1!.y) / 2;
        const rect = this.viewportEl.getBoundingClientRect();
        const startLocalX = this.pinchMidX - rect.left;
        const startLocalY = this.pinchMidY - rect.top;
        const midLocalX = midX - rect.left;
        const midLocalY = midY - rect.top;
        const nextScale = clampScale(this.pinchStartScale * (dist / this.pinchDist), this.scale);
        const ratio = nextScale / this.pinchStartScale;
        this.scale = nextScale;
        this.tx = clampPan(midLocalX - (startLocalX - this.pinchStartTx) * ratio);
        this.ty = clampPan(midLocalY - (startLocalY - this.pinchStartTy) * ratio);
        this.userMoved = true;
        this.apply();
        return;
      }
      if (!this.dragging || ev.pointerId !== this.dragPointerId) return;
      this.tx = clampPan(this.dragOriginX + (ev.clientX - this.dragStartX));
      this.ty = clampPan(this.dragOriginY + (ev.clientY - this.dragStartY));
      this.userMoved = true;
      this.apply();
    };

    this.onPointerEnd = (ev) => {
      if (!this.activePointers.delete(ev.pointerId)) return;
      try {
        if (this.viewportEl.hasPointerCapture?.(ev.pointerId)) {
          this.viewportEl.releasePointerCapture(ev.pointerId);
        }
      } catch {
        // ignore
      }
      if (this.activePointers.size === 1) {
        const [[remainId, pt]] = Array.from(this.activePointers.entries());
        this.dragPointerId = remainId!;
        this.dragStartX = pt!.x;
        this.dragStartY = pt!.y;
        this.dragOriginX = this.tx;
        this.dragOriginY = this.ty;
        return;
      }
      this.dragging = false;
      this.dragPointerId = null;
      this.viewportEl.classList.remove('is-panning');
    };

    this.onKeyDown = (ev) => {
      if (
        ev.target !== this.viewportEl ||
        ev.metaKey ||
        ev.ctrlKey ||
        ev.altKey ||
        ev.isComposing ||
        ev.keyCode === 229
      ) {
        return;
      }
      const step = ev.shiftKey ? 96 : 48;
      if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        this.tx = clampPan(this.tx + step);
        this.userMoved = true;
        this.apply();
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        this.tx = clampPan(this.tx - step);
        this.userMoved = true;
        this.apply();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        this.ty = clampPan(this.ty + step);
        this.userMoved = true;
        this.apply();
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        this.ty = clampPan(this.ty - step);
        this.userMoved = true;
        this.apply();
      } else if (ev.key === '+' || ev.key === '=') {
        ev.preventDefault();
        this.zoomBy(1.2);
      } else if (ev.key === '-') {
        ev.preventDefault();
        this.zoomBy(1 / 1.2);
      } else if (ev.key === '0') {
        ev.preventDefault();
        this.fit(true);
      }
    };

    this.onGesturePrevent = (ev) => {
      ev.preventDefault();
    };

    this.bindEvents();
    this.ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (!this.userMoved) this.fit(false);
          })
        : null;
    this.ro?.observe(viewportEl);
  }

  private apply(): void {
    this.canvasEl.style.transform = `translate3d(${this.tx.toFixed(2)}px, ${this.ty.toFixed(2)}px, 0) scale(${this.scale.toFixed(4)})`;
    this.zoomReadout.textContent = `${Math.round(this.scale * 100)}%`;
  }

  setViewMode(mode: ElementViewMode): void {
    this.viewMode = mode;
    this.activePointers.clear();
    this.dragPointerId = null;
    this.dragging = false;
    this.viewportEl.classList.remove('is-panning');
    this.viewportEl.style.touchAction = mode === 'note' ? 'pan-y' : 'none';
    if (!this.userMoved) {
      if (this.fitRaf) cancelAnimationFrame(this.fitRaf);
      this.fitRaf = requestAnimationFrame(() => {
        this.fitRaf = 0;
        this.fit(false);
      });
    }
  }

  setContentSize(width: number, height: number, autoFit: boolean): void {
    this.naturalW = Math.max(1, width);
    this.naturalH = Math.max(1, height);
    if (autoFit || !this.userMoved) {
      this.fit(false);
    } else {
      this.apply();
    }
  }

  fit(markUserMoved = false): void {
    const svg = this.canvasEl.querySelector<SVGSVGElement>('svg');
    if (!svg && (this.naturalW <= 0 || this.naturalH <= 0)) return;
    const vw = this.viewportEl.clientWidth;
    const vh = this.viewportEl.clientHeight;
    if (vw <= 10 || vh <= 10) return;

    const cw = this.naturalW || svg?.getBoundingClientRect().width || vw;
    const ch = this.naturalH || svg?.getBoundingClientRect().height || vh;
    const padX = Math.min(24, vw * 0.04);
    const padY = Math.min(24, vh * 0.04);
    const availW = Math.max(40, vw - padX * 2);
    const availH = Math.max(40, vh - padY * 2);
    const fitScale = Math.min(1.5, Math.min(availW / cw, availH / ch));
    this.scale = clampScale(fitScale);
    this.tx = (vw - cw * this.scale) / 2;
    this.ty = (vh - ch * this.scale) / 2;
    this.userMoved = markUserMoved;
    this.apply();
  }

  resetOneToOne(): void {
    const vw = this.viewportEl.clientWidth;
    const vh = this.viewportEl.clientHeight;
    this.scale = 1;
    this.tx = Math.max(16, (vw - this.naturalW) / 2);
    this.ty = Math.max(16, (vh - this.naturalH) / 2);
    this.userMoved = true;
    this.apply();
  }

  zoomBy(factor: number, clientX?: number, clientY?: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const rect = this.viewportEl.getBoundingClientRect();
    const px = clientX !== undefined && Number.isFinite(clientX) ? clientX - rect.left : rect.width / 2;
    const py = clientY !== undefined && Number.isFinite(clientY) ? clientY - rect.top : rect.height / 2;
    const nextScale = clampScale(this.scale * factor, this.scale);
    const ratio = nextScale / this.scale;
    this.tx = clampPan(px - (px - this.tx) * ratio);
    this.ty = clampPan(py - (py - this.ty) * ratio);
    this.scale = nextScale;
    this.userMoved = true;
    this.apply();
  }

  getTransform(): ViewportTransform {
    return { x: this.tx, y: this.ty, scale: this.scale };
  }

  private bindEvents(): void {
    this.viewportEl.addEventListener('wheel', this.onWheel, { passive: false });
    this.viewportEl.addEventListener('pointerdown', this.onPointerDown);
    this.viewportEl.addEventListener('pointermove', this.onPointerMove);
    this.viewportEl.addEventListener('pointerup', this.onPointerEnd);
    this.viewportEl.addEventListener('pointercancel', this.onPointerEnd);
    this.viewportEl.addEventListener('lostpointercapture', this.onPointerEnd);
    this.viewportEl.addEventListener('keydown', this.onKeyDown);
    this.viewportEl.addEventListener('gesturestart', this.onGesturePrevent, { passive: false });
    this.viewportEl.addEventListener('gesturechange', this.onGesturePrevent, { passive: false });
  }

  dispose(): void {
    if (this.fitRaf) {
      cancelAnimationFrame(this.fitRaf);
      this.fitRaf = 0;
    }
    this.activePointers.clear();
    this.ro?.disconnect();
    this.viewportEl.removeEventListener('wheel', this.onWheel);
    this.viewportEl.removeEventListener('pointerdown', this.onPointerDown);
    this.viewportEl.removeEventListener('pointermove', this.onPointerMove);
    this.viewportEl.removeEventListener('pointerup', this.onPointerEnd);
    this.viewportEl.removeEventListener('pointercancel', this.onPointerEnd);
    this.viewportEl.removeEventListener('lostpointercapture', this.onPointerEnd);
    this.viewportEl.removeEventListener('keydown', this.onKeyDown);
    this.viewportEl.removeEventListener('gesturestart', this.onGesturePrevent);
    this.viewportEl.removeEventListener('gesturechange', this.onGesturePrevent);
  }
}
