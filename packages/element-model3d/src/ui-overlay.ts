/**
 * Sleek zero-framework frosted capsule toolbar & drawers for `qipao.model3d`.
 * Adapts to all 14 Bear themes via `--el-*` CSS variables pushed from `ThemeTokenSnapshot`.
 */

import { formatDimension } from './float64-normalize.ts';
import type {
  CameraBookmark,
  LazQuality,
  MeshRenderMode,
  Model3dPersistedState,
  Model3dStats,
  OrthoView,
  SectionAxis,
  SpatialPin,
  StepQuality,
  UpAxis,
} from './model3d-types.ts';
import type { ElevationRamp, PointColorMode } from './point-cloud-material.ts';

export interface OverlayActions {
  onOrthoView: (v: OrthoView) => void;
  onFit: () => void;
  onUpAxis: (up: UpAxis) => void;
  onMeshMode: (mode: MeshRenderMode) => void;
  onPointMode: (mode: PointColorMode) => void;
  onPointRamp: (ramp: ElevationRamp) => void;
  onPointSize: (size: number) => void;
  onAttenuation: (on: boolean) => void;
  onEdl: (on: boolean) => void;
  onSection: (axis: SectionAxis, offset: number, flip: boolean) => void;
  onToolMode: (tool: 'orbit' | 'caliper' | 'pin') => void;
  onAddBookmark: () => void;
  onSelectBookmark: (bm: CameraBookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onSelectPin: (pin: SpatialPin) => void;
  onAnnotatePin: (pin: SpatialPin) => void;
  onTogglePart: (name: string) => void;
  onLazQuality: (q: LazQuality) => void;
  onStepQuality: (q: StepQuality) => void;
  onCancelLoad: () => void;
}

export class Model3dOverlay {
  private readonly root: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly progressBar: HTMLElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly statsPill: HTMLElement;
  private readonly toolbar: HTMLElement;
  private readonly drawer: HTMLElement;
  private readonly caliperPill: HTMLElement;
  private readonly actions: OverlayActions;
  private openDrawer: 'none' | 'style' | 'section' | 'parts' | 'marks' = 'none';
  private stats: Model3dStats | null = null;
  private state: Model3dPersistedState = {};
  private readOnly = false;
  private isLaz = false;
  private isStep = false;
  private toolMode: 'orbit' | 'caliper' | 'pin' = 'orbit';

  constructor(container: HTMLElement, actions: OverlayActions) {
    this.actions = actions;
    this.root = document.createElement('div');
    this.root.className = 'm3d-ui';
    container.appendChild(this.root);

    this.statusEl = el('div', 'm3d-status');
    const progWrap = el('div', 'm3d-progress');
    this.progressBar = el('div', 'm3d-progress-fill');
    progWrap.appendChild(this.progressBar);
    this.cancelBtn = btn('取消', 'm3d-cancel-btn', () => this.actions.onCancelLoad());
    const statusText = el('div', 'm3d-status-text');
    this.statusEl.append(statusText, progWrap, this.cancelBtn);
    this.statusEl.dataset.role = 'status';
    this.statusEl.setAttribute('role', 'status');
    this.statusEl.setAttribute('aria-live', 'polite');
    this.statusEl.hidden = true;

    this.caliperPill = el('div', 'm3d-caliper-pill');
    this.caliperPill.hidden = true;

    this.statsPill = el('div', 'm3d-stats-pill');
    this.toolbar = el('div', 'm3d-toolbar');
    this.drawer = el('div', 'm3d-drawer');
    this.drawer.hidden = true;

    this.root.append(this.statusEl, this.caliperPill, this.drawer, this.toolbar, this.statsPill);
  }

  setStatus(message: string | null, pct?: number, cancellable = false): void {
    if (!message) {
      this.statusEl.hidden = true;
      return;
    }
    this.statusEl.hidden = false;
    const text = this.statusEl.firstElementChild as HTMLElement;
    text.textContent = message;
    this.progressBar.style.width = `${Math.max(4, Math.min(100, pct ?? 20))}%`;
    this.cancelBtn.hidden = !cancellable;
  }

  setCaliperReadout(distance: number | null): void {
    if (distance === null) {
      this.caliperPill.hidden = true;
      return;
    }
    this.caliperPill.hidden = false;
    this.caliperPill.textContent = `测距 ${formatDimension(distance)}`;
  }

  update(params: {
    stats: Model3dStats | null;
    state: Model3dPersistedState;
    readOnly: boolean;
    isLaz: boolean;
    isStep: boolean;
    skipDrawerRebuild?: boolean;
  }): void {
    this.stats = params.stats;
    this.state = params.state;
    this.readOnly = params.readOnly;
    this.isLaz = params.isLaz;
    this.isStep = params.isStep;
    this.renderStats();
    this.renderToolbar();
    if (!params.skipDrawerRebuild) {
      this.renderDrawer();
    }
  }

  private renderStats(): void {
    if (!this.stats) {
      this.statsPill.textContent = '';
      return;
    }
    const { bounds, kind, faceCount, displayedPoints, totalSourcePoints } = this.stats;
    const dim = `${formatDimension(bounds.size.x)} × ${formatDimension(bounds.size.y)} × ${formatDimension(bounds.size.z)}`;
    if (kind === 'pointcloud') {
      this.statsPill.textContent =
        totalSourcePoints > displayedPoints
          ? `${dim}  ·  已显示 ${displayedPoints.toLocaleString()} / 总计 ${totalSourcePoints.toLocaleString()} 点`
          : `${dim}  ·  ${displayedPoints.toLocaleString()} 点`;
    } else {
      this.statsPill.textContent = `${dim}  ·  ${faceCount.toLocaleString()} 面`;
    }
  }

  private renderToolbar(): void {
    this.toolbar.replaceChildren();
    const addGroup = (...nodes: HTMLElement[]) => {
      const g = el('div', 'm3d-group');
      nodes.forEach((n) => g.appendChild(n));
      this.toolbar.appendChild(g);
    };

    const views: Array<[OrthoView, string]> = [
      ['front', '前'], ['back', '后'], ['left', '左'], ['right', '右'], ['top', '顶'], ['iso', '等轴'],
    ];
    addGroup(
      ...views.map(([v, label]) => btn(label, 'm3d-btn', () => this.actions.onOrthoView(v))),
      btn('适应', 'm3d-btn', () => this.actions.onFit()),
    );

    const up = this.state.up ?? 'z';
    addGroup(
      btn(up === 'z' ? 'Z-up' : 'Y-up', 'm3d-btn', () =>
        this.actions.onUpAxis(up === 'z' ? 'y' : 'z'),
      ),
    );

    const toggle = (id: typeof this.openDrawer, label: string) => {
      const b = btn(label, this.openDrawer === id ? 'm3d-btn is-active' : 'm3d-btn', () => {
        this.openDrawer = this.openDrawer === id ? 'none' : id;
        this.renderToolbar();
        this.renderDrawer();
      });
      b.setAttribute('aria-expanded', String(this.openDrawer === id));
      return b;
    };

    const toolBtn = (tool: typeof this.toolMode, label: string) => {
      const b = btn(label, this.toolMode === tool ? 'm3d-btn is-active' : 'm3d-btn', () => {
        this.toolMode = this.toolMode === tool && tool !== 'orbit' ? 'orbit' : tool;
        this.actions.onToolMode(this.toolMode);
        this.renderToolbar();
      });
      b.setAttribute('aria-pressed', String(this.toolMode === tool));
      return b;
    };

    addGroup(
      toggle('style', this.stats?.kind === 'pointcloud' ? '点云' : '着色'),
      toggle('section', '剖切'),
      toolBtn('caliper', '测距'),
      ...(this.readOnly ? [] : [toolBtn('pin', '标注')]),
      toggle('marks', '视角'),
      ...((this.stats?.partNames.length ?? 0) > 1 ? [toggle('parts', '零件')] : []),
    );
  }

  private renderDrawer(): void {
    if (this.openDrawer === 'none' || !this.stats) {
      this.drawer.hidden = true;
      return;
    }
    this.drawer.hidden = false;
    this.drawer.replaceChildren();

    if (this.openDrawer === 'style') {
      if (this.stats.kind === 'mesh') {
        const modes: Array<[MeshRenderMode, string]> = [
          ['shaded', '实体'], ['edges', '实体+边'], ['wireframe', '线框'], ['xray', '透视'],
        ];
        const cur = this.state.mode ?? 'shaded';
        this.drawer.appendChild(row('渲染', modes.map(([m, l]) =>
          btn(l, cur === m ? 'm3d-btn is-active' : 'm3d-btn', () => this.actions.onMeshMode(m)),
        )));
        if (this.isStep) {
          const sq = this.state.stepQuality ?? 'standard';
          this.drawer.appendChild(row('CAD 精度', ([
            ['draft', '草稿'], ['standard', '标准'], ['fine', '精细'],
          ] as Array<[StepQuality, string]>).map(([q, l]) =>
            btn(l, sq === q ? 'm3d-btn is-active' : 'm3d-btn', () => this.actions.onStepQuality(q)),
          )));
        }
      } else {
        const pm = this.state.pointMode ?? (this.stats.hasRgb ? 'rgb' : 'elevation');
        this.drawer.appendChild(row('着色', ([
          ['rgb', 'RGB'], ['intensity', '强度'], ['elevation', '高程'], ['classification', '分类'],
        ] as Array<[PointColorMode, string]>).map(([m, l]) =>
          btn(l, pm === m ? 'm3d-btn is-active' : 'm3d-btn', () => this.actions.onPointMode(m)),
        )));
        if (pm === 'elevation') {
          const ramp = this.state.pointRamp ?? 'turbo';
          this.drawer.appendChild(row('色带', ([
            ['turbo', 'Turbo'], ['viridis', 'Viridis'],
          ] as Array<[ElevationRamp, string]>).map(([r, l]) =>
            btn(l, ramp === r ? 'm3d-btn is-active' : 'm3d-btn', () => this.actions.onPointRamp(r)),
          )));
        }
        const sizeSlider = slider(1, 8, 0.2, this.state.pointSize ?? 2.2, (v) =>
          this.actions.onPointSize(v),
          '点云点径',
        );
        this.drawer.appendChild(row('点径', [sizeSlider]));
        this.drawer.appendChild(row('增强', [
          btn(
            '距离衰减',
            (this.state.attenuation ?? true) ? 'm3d-btn is-active' : 'm3d-btn',
            () => this.actions.onAttenuation(!(this.state.attenuation ?? true)),
          ),
          btn(
            'EDL 轮廓',
            this.state.edl ? 'm3d-btn is-active' : 'm3d-btn',
            () => this.actions.onEdl(!this.state.edl),
          ),
        ]));
        if (this.isLaz) {
          const lq = this.state.lazQuality ?? 'balanced';
          this.drawer.appendChild(row('点数上限', ([
            ['perf', '性能 1M'], ['balanced', '均衡 2M'], ['fine', '精细 5M'],
          ] as Array<[LazQuality, string]>).map(([q, l]) =>
            btn(l, lq === q ? 'm3d-btn is-active' : 'm3d-btn', () => this.actions.onLazQuality(q)),
          )));
        }
      }
      return;
    }

    if (this.openDrawer === 'section') {
      const axis = this.state.sectionAxis ?? 'none';
      const off = this.state.sectionOffset ?? 0;
      const flip = Boolean(this.state.sectionFlip);
      this.drawer.appendChild(row('剖切轴', ([
        ['none', '关闭'], ['x', 'X'], ['y', 'Y'], ['z', 'Z'],
      ] as Array<[SectionAxis, string]>).map(([a, l]) =>
        btn(l, axis === a ? 'm3d-btn is-active' : 'm3d-btn', () => this.actions.onSection(a, off, flip)),
      )));
      if (axis !== 'none') {
        this.drawer.appendChild(row('位置', [
          slider(-1, 1, 0.02, off, (v) => this.actions.onSection(axis, v, flip), '剖切位置'),
          btn(flip ? '已反转' : '反转', flip ? 'm3d-btn is-active' : 'm3d-btn', () =>
            this.actions.onSection(axis, off, !flip),
          ),
        ]));
      }
      return;
    }

    if (this.openDrawer === 'parts') {
      const hidden = new Set(this.state.hiddenParts ?? []);
      const list = el('div', 'm3d-list');
      for (const name of this.stats.partNames) {
        const b = btn(
          `${hidden.has(name) ? '○' : '●'} ${name}`,
          hidden.has(name) ? 'm3d-list-item is-muted' : 'm3d-list-item',
          () => this.actions.onTogglePart(name),
        );
        list.appendChild(b);
      }
      this.drawer.appendChild(list);
      return;
    }

    if (this.openDrawer === 'marks') {
      if (!this.readOnly) {
        this.drawer.appendChild(row('视角书签', [
          btn('+ 保存当前视角', 'm3d-btn is-primary', () => this.actions.onAddBookmark()),
        ]));
      }
      const list = el('div', 'm3d-list');
      for (const bm of this.state.bookmarks ?? []) {
        const item = el('div', 'm3d-list-row');
        item.appendChild(btn(bm.name, 'm3d-list-item', () => this.actions.onSelectBookmark(bm)));
        if (!this.readOnly) {
          const delBtn = btn('×', 'm3d-btn', () => this.actions.onDeleteBookmark(bm.id));
          delBtn.setAttribute('aria-label', `删除视角书签 ${bm.name}`);
          delBtn.title = '删除视角书签';
          item.appendChild(delBtn);
        }
        list.appendChild(item);
      }
      for (const pin of this.state.pins ?? []) {
        const item = el('div', 'm3d-list-row');
        item.appendChild(btn(`📍 ${pin.label}`, 'm3d-list-item', () => this.actions.onSelectPin(pin)));
        item.appendChild(btn('#批注', 'm3d-btn', () => this.actions.onAnnotatePin(pin)));
        list.appendChild(item);
      }
      if (!list.childElementCount) {
        const empty = el('div', 'm3d-empty');
        empty.textContent = '暂无视角书签或空间标注';
        list.appendChild(empty);
      }
      this.drawer.appendChild(list);
    }
  }
}

function el(tag: string, className: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function btn(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function row(label: string, controls: HTMLElement[]): HTMLElement {
  const r = el('div', 'm3d-row');
  const lbl = el('span', 'm3d-row-label');
  lbl.textContent = label;
  r.appendChild(lbl);
  controls.forEach((c) => r.appendChild(c));
  return r;
}

function slider(
  min: number,
  max: number,
  step: number,
  value: number,
  onInput: (val: number) => void,
  ariaLabel: string,
): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.className = 'm3d-slider';
  input.setAttribute('aria-label', ariaLabel);
  input.addEventListener('input', () => onInput(Number(input.value)));
  return input;
}
