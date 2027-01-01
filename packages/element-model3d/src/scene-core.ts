/**
 * Three.js WebGL2 scene core for `qipao.model3d`:
 * - Soft 3-point lighting, theme-adaptive background & ground grid (14 Bear palettes)
 * - OrbitControls, orthogonal 6-views, fit-to-view & smooth camera fly-to
 * - Mesh render modes (`shaded`, `wireframe`, `edges`, `xray`)
 * - Point-cloud custom shader modes, point size, distance attenuation & optional EDL post-pass
 * - XYZ real-time section plane slicing (with flip & normalized offset)
 * - Two-point Float64 caliper (mesh vertex/face raycast & point-cloud nearest-point pick)
 * - Explicit synchronous `capturePoster()` snapshot & complete WebGL disposal (`forceContextLoss`)
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ThemeTokenSnapshot } from '@qipao/element-sdk';
import { distanceFloat64, type Vec3d } from './float64-normalize.ts';
import {
  createEdlPostMaterial,
  createPointCloudMaterial,
  updatePointCloudMaterial,
  type ElevationRamp,
  type PointColorMode,
} from './point-cloud-material.ts';
import type { LoadedSceneAsset } from './parsers/tier-a-loaders.ts';
import type {
  MeshRenderMode,
  Model3dPersistedState,
  OrthoView,
  SectionAxis,
  SpatialPin,
  UpAxis,
} from './model3d-types.ts';

export interface SceneCallbacks {
  onCameraSettled?: (cam: [number, number, number], target: [number, number, number]) => void;
  onCaliperUpdate?: (distance: number | null, p1: Vec3d | null, p2: Vec3d | null) => void;
  onPinPicked?: (point: Vec3d, cam: [number, number, number], target: [number, number, number]) => void;
  onPinSelect?: (pin: SpatialPin) => void;
}

interface FlyState {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  t0: number;
  duration: number;
}

export class Model3dScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly pointMaterial: THREE.ShaderMaterial;

  private readonly pivot = new THREE.Group();
  private readonly helperGroup = new THREE.Group();
  private readonly caliperGroup = new THREE.Group();
  private readonly pinGroup = new THREE.Group();
  private readonly edgeLines: THREE.LineSegments[] = [];
  private readonly origMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private readonly transientMaterials = new Set<THREE.Material>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private grid: THREE.GridHelper | null = null;
  private clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  private asset: LoadedSceneAsset | null = null;
  private upAxis: UpAxis = 'z';
  private meshMode: MeshRenderMode = 'shaded';
  private sectionAxis: SectionAxis = 'none';
  private sectionOffset = 0;
  private sectionFlip = false;
  private edlEnabled = false;
  private toolMode: 'orbit' | 'caliper' | 'pin' = 'orbit';
  private caliperPts: THREE.Vector3[] = [];
  private fly: FlyState | null = null;
  private resizeObs: ResizeObserver;
  private edlTarget: THREE.WebGLRenderTarget | null = null;
  private edlScene: THREE.Scene | null = null;
  private edlCam: THREE.OrthographicCamera | null = null;
  private edlMat: THREE.ShaderMaterial | null = null;
  private rafId = 0;
  private dirty = true;
  private disposed = false;
  private cameraSettleTimer = 0;
  private pointerDownPos: { x: number; y: number } | null = null;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly callbacks: SceneCallbacks;
  private readonly hostEl: HTMLElement;

  constructor(hostEl: HTMLElement, theme: ThemeTokenSnapshot, callbacks: SceneCallbacks = {}) {
    this.hostEl = hostEl;
    this.callbacks = callbacks;
    const w = Math.max(1, hostEl.clientWidth || 640);
    const h = Math.max(1, hostEl.clientHeight || 420);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.localClippingEnabled = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    hostEl.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 5000);
    this.camera.position.set(3, 2.2, 3.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.addEventListener('change', () => {
      this.dirty = true;
      window.clearTimeout(this.cameraSettleTimer);
      this.cameraSettleTimer = window.setTimeout(() => {
        if (this.disposed) return;
        this.callbacks.onCameraSettled?.(
          [this.camera.position.x, this.camera.position.y, this.camera.position.z],
          [this.controls.target.x, this.controls.target.y, this.controls.target.z],
        );
      }, 280);
    });

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x3b4252, 0.9);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    this.keyLight.position.set(5, 8, 6);
    this.fillLight = new THREE.DirectionalLight(0xc8dcf8, 0.55);
    this.fillLight.position.set(-6, 3, -4);
    this.rimLight = new THREE.DirectionalLight(0xffe8cc, 0.4);
    this.rimLight.position.set(0, -4, -6);

    this.scene.add(
      this.hemiLight,
      this.keyLight,
      this.fillLight,
      this.rimLight,
      this.pivot,
      this.helperGroup,
      this.caliperGroup,
      this.pinGroup,
    );

    this.pointMaterial = createPointCloudMaterial({
      pointSize: 2.2,
      attenuation: true,
      colorMode: 'rgb',
      ramp: 'turbo',
      zMin: -1,
      zMax: 1,
      hasRgb: true,
      hasIntensity: true,
      hasClassification: false,
      clipPlane: null,
    });

    this.applyTheme(theme);

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);

    this.resizeObs = new ResizeObserver(() => this.handleResize());
    this.resizeObs.observe(hostEl);
    this.startLoop();
  }

  private startLoop(): void {
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      if (this.fly) {
        const u = Math.min(1, (now - this.fly.t0) / this.fly.duration);
        const ease = 1 - Math.pow(1 - u, 3);
        this.camera.position.lerpVectors(this.fly.startPos, this.fly.endPos, ease);
        this.controls.target.lerpVectors(this.fly.startTarget, this.fly.endTarget, ease);
        this.dirty = true;
        if (u >= 1) this.fly = null;
      }
      const changed = this.controls.update();
      if (changed || this.dirty) {
        this.dirty = false;
        this.renderFrame();
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private ensureEdlPipeline(w: number, h: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rw = Math.max(1, Math.floor(w * dpr));
    const rh = Math.max(1, Math.floor(h * dpr));
    if (this.edlTarget && this.edlTarget.width === rw && this.edlTarget.height === rh) return;
    this.edlTarget?.depthTexture?.dispose();
    this.edlTarget?.dispose();
    this.edlTarget = new THREE.WebGLRenderTarget(rw, rh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthTexture: new THREE.DepthTexture(rw, rh),
    });
    if (!this.edlScene || !this.edlCam || !this.edlMat) {
      this.edlScene = new THREE.Scene();
      this.edlCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.edlMat = createEdlPostMaterial(rw, rh);
      this.edlScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.edlMat));
    }
    this.edlMat.uniforms.tColor!.value = this.edlTarget.texture;
    this.edlMat.uniforms.tDepth!.value = this.edlTarget.depthTexture;
    (this.edlMat.uniforms.uResolution!.value as THREE.Vector2).set(rw, rh);
  }

  renderFrame(): void {
    if (this.disposed) return;
    if (this.edlEnabled && this.asset?.kind === 'pointcloud') {
      const sz = new THREE.Vector2();
      this.renderer.getSize(sz);
      this.ensureEdlPipeline(sz.x, sz.y);
      this.edlMat!.uniforms.uNear!.value = this.camera.near;
      this.edlMat!.uniforms.uFar!.value = this.camera.far;
      this.renderer.setRenderTarget(this.edlTarget);
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.edlScene!, this.edlCam!);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.hostEl.clientWidth);
    const h = Math.max(1, this.hostEl.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.dirty = true;
  }

  applyTheme(theme: ThemeTokenSnapshot): void {
    const isDark = theme.colorScheme === 'dark';
    this.scene.background = new THREE.Color(theme.bg || (isDark ? '#181a1f' : '#f4f6f9'));
    this.hemiLight.color.set(isDark ? 0xdbe5f4 : 0xffffff);
    this.hemiLight.groundColor.set(isDark ? 0x262930 : 0xb8c0cc);
    this.keyLight.intensity = isDark ? 1.45 : 1.2;
    if (this.pointMaterial.uniforms.uFallbackColor) {
      (this.pointMaterial.uniforms.uFallbackColor.value as THREE.Color).set(theme.accent || '#6aa8f8');
    }
    this.rebuildGrid(isDark);
    this.dirty = true;
  }

  private rebuildGrid(isDark = true): void {
    if (this.grid) {
      this.helperGroup.remove(this.grid);
      this.grid.geometry.dispose();
      (this.grid.material as THREE.Material).dispose();
      this.grid = null;
    }
    const r = this.asset?.bounds.radius ?? 2;
    const size = Math.max(2, Math.pow(10, Math.ceil(Math.log10(r * 2.8))));
    const g = new THREE.GridHelper(
      size,
      20,
      isDark ? 0x4b5563 : 0x9ca3af,
      isDark ? 0x2a2f3a : 0xd7dce3,
    );
    const box = this.asset ? new THREE.Box3().setFromObject(this.pivot) : null;
    g.position.y = box && Number.isFinite(box.min.y) ? box.min.y - r * 0.01 : 0;
    this.grid = g;
    this.helperGroup.add(g);
  }

  setAsset(asset: LoadedSceneAsset, state: Model3dPersistedState, defaultUp: UpAxis): void {
    this.clearCurrentAsset();
    this.asset = asset;
    this.pivot.add(asset.root);
    asset.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) this.origMaterials.set(obj, obj.material);
    });
    this.setUpAxis(state.up ?? defaultUp, false);
    this.setHiddenParts(state.hiddenParts ?? []);
    if (asset.kind === 'mesh') this.setMeshRenderMode(state.mode ?? 'shaded');
    this.setPointStyle({
      colorMode: state.pointMode ?? (asset.pointMeta?.hasRgb ? 'rgb' : 'elevation'),
      ramp: state.pointRamp ?? 'turbo',
      pointSize: state.pointSize ?? 2.2,
      attenuation: state.attenuation ?? true,
      edl: state.edl ?? false,
    });
    this.setSectionPlane(state.sectionAxis ?? 'none', state.sectionOffset ?? 0, state.sectionFlip ?? false);
    this.setPins(state.pins ?? []);
    this.fitCameraToAsset(state.cam, state.target);
    this.dirty = true;
  }

  private disposeMaterialWithTextures(
    mat: THREE.Material,
    seen: Set<THREE.Material>,
    seenTextures: Set<THREE.Texture>,
  ): void {
    if (mat === this.pointMaterial || seen.has(mat)) return;
    seen.add(mat);
    const rec = mat as unknown as Record<string, unknown>;
    for (const key of [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'emissiveMap',
      'aoMap',
      'alphaMap',
      'bumpMap',
      'displacementMap',
      'lightMap',
      'envMap',
      'matcap',
      'gradientMap',
      'clearcoatMap',
      'clearcoatNormalMap',
      'clearcoatRoughnessMap',
      'sheenColorMap',
      'sheenRoughnessMap',
      'specularIntensityMap',
      'specularColorMap',
      'transmissionMap',
      'thicknessMap',
      'iridescenceMap',
      'iridescenceThicknessMap',
      'anisotropyMap',
    ]) {
      const tex = rec[key];
      if (tex instanceof THREE.Texture && !seenTextures.has(tex)) {
        seenTextures.add(tex);
        tex.dispose();
      }
    }
    mat.dispose();
  }

  private clearTransientMaterials(): void {
    const seen = new Set<THREE.Material>();
    const seenTextures = new Set<THREE.Texture>();
    for (const tm of this.transientMaterials) {
      this.disposeMaterialWithTextures(tm, seen, seenTextures);
    }
    this.transientMaterials.clear();
  }

  private clearCurrentAsset(): void {
    this.clearEdges();
    this.clearTransientMaterials();
    const seenMats = new Set<THREE.Material>();
    const seenTextures = new Set<THREE.Texture>();
    this.pivot.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Points ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.LineSegments ||
        obj instanceof THREE.LineLoop
      ) {
        obj.geometry?.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => this.disposeMaterialWithTextures(m, seenMats, seenTextures));
        } else if (mat) {
          this.disposeMaterialWithTextures(mat, seenMats, seenTextures);
        }
      }
    });
    for (const orig of this.origMaterials.values()) {
      if (Array.isArray(orig)) {
        orig.forEach((m) => this.disposeMaterialWithTextures(m, seenMats, seenTextures));
      } else {
        this.disposeMaterialWithTextures(orig, seenMats, seenTextures);
      }
    }
    this.origMaterials.clear();
    this.pivot.clear();
    this.clearCaliper();
  }

  private clearEdges(): void {
    for (const ln of this.edgeLines) {
      ln.parent?.remove(ln);
      ln.geometry.dispose();
      (ln.material as THREE.Material).dispose();
    }
    this.edgeLines.length = 0;
  }

  setUpAxis(up: UpAxis, refit = true): void {
    this.upAxis = up;
    this.pivot.rotation.set(up === 'z' ? -Math.PI / 2 : 0, 0, 0);
    this.pivot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.pivot);
    if (Number.isFinite(box.min.y) && Number.isFinite(box.max.y)) {
      updatePointCloudMaterial(this.pointMaterial, { zMin: box.min.y, zMax: box.max.y });
    }
    this.rebuildGrid((this.scene.background as THREE.Color | null)?.getHex() ? ((this.scene.background as THREE.Color).r < 0.5) : true);
    this.updateClipPlane();
    if (refit) this.fitCameraToAsset();
    this.dirty = true;
  }

  fitCameraToAsset(savedCam?: [number, number, number], savedTarget?: [number, number, number]): void {
    const r = Math.max(0.1, this.asset?.bounds.radius ?? 2);
    this.camera.near = Math.max(0.001, r * 0.002);
    this.camera.far = Math.max(100, r * 80);
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = r * 0.05;
    this.controls.maxDistance = r * 20;
    if (savedCam && savedTarget) {
      this.camera.position.set(savedCam[0], savedCam[1], savedCam[2]);
      this.controls.target.set(savedTarget[0], savedTarget[1], savedTarget[2]);
    } else {
      const dist = r * 2.55;
      this.camera.position.set(dist * 0.72, dist * 0.58, dist * 0.76);
      this.controls.target.set(0, 0, 0);
    }
    this.controls.update();
    this.dirty = true;
  }

  flyTo(cam: [number, number, number], target: [number, number, number], duration = 420): void {
    this.fly = {
      startPos: this.camera.position.clone(),
      endPos: new THREE.Vector3(cam[0], cam[1], cam[2]),
      startTarget: this.controls.target.clone(),
      endTarget: new THREE.Vector3(target[0], target[1], target[2]),
      t0: performance.now(),
      duration,
    };
  }

  setOrthoView(view: OrthoView): void {
    const r = Math.max(0.1, this.asset?.bounds.radius ?? 2);
    const d = r * 2.55;
    const map: Record<OrthoView, [number, number, number]> = {
      front: [0, 0, d],
      back: [0, 0, -d],
      left: [-d, 0, 0],
      right: [d, 0, 0],
      top: [0.001, d, 0.001],
      iso: [d * 0.72, d * 0.58, d * 0.76],
    };
    this.flyTo(map[view], [0, 0, 0], 340);
  }

  setMeshRenderMode(mode: MeshRenderMode): void {
    this.meshMode = mode;
    if (!this.asset || this.asset.kind !== 'mesh') return;
    this.clearEdges();
    this.clearTransientMaterials();
    const planeArr = this.sectionAxis === 'none' ? [] : [this.clipPlane];
    this.pivot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const orig = this.origMaterials.get(obj) ?? obj.material;
      if (mode === 'shaded' || mode === 'edges') {
        obj.material = orig;
        const list = Array.isArray(orig) ? orig : [orig];
        list.forEach((m) => { m.clippingPlanes = planeArr; m.needsUpdate = true; });
        if (mode === 'edges') {
          const edgeGeom = new THREE.EdgesGeometry(obj.geometry, 28);
          const line = new THREE.LineSegments(
            edgeGeom,
            new THREE.LineBasicMaterial({ color: 0x111827, clippingPlanes: planeArr }),
          );
          obj.add(line);
          this.edgeLines.push(line);
        }
      } else if (mode === 'wireframe') {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x6aa8f8,
          wireframe: true,
          clippingPlanes: planeArr,
        });
        this.transientMaterials.add(mat);
        obj.material = mat;
      } else if (mode === 'xray') {
        const mat = new THREE.MeshStandardMaterial({
          color: 0x7ab8ff,
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
          side: THREE.DoubleSide,
          clippingPlanes: planeArr,
        });
        this.transientMaterials.add(mat);
        obj.material = mat;
      }
    });
    this.dirty = true;
  }

  setPointStyle(opts: {
    colorMode?: PointColorMode;
    ramp?: ElevationRamp;
    pointSize?: number;
    attenuation?: boolean;
    edl?: boolean;
  }): void {
    if (opts.edl !== undefined) this.edlEnabled = opts.edl;
    updatePointCloudMaterial(this.pointMaterial, opts);
    this.dirty = true;
  }

  setSectionPlane(axis: SectionAxis, offset: number, flip: boolean): void {
    const prevAxis = this.sectionAxis;
    this.sectionAxis = axis;
    this.sectionOffset = Math.max(-1, Math.min(1, offset));
    this.sectionFlip = flip;
    this.updateClipPlane();
    if (this.asset?.kind === 'mesh') {
      if ((prevAxis === 'none') !== (axis === 'none')) {
        this.setMeshRenderMode(this.meshMode);
      } else {
        const planeArr = axis === 'none' ? [] : [this.clipPlane];
        this.pivot.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const list = Array.isArray(obj.material) ? obj.material : [obj.material];
            list.forEach((m) => {
              if (m) m.clippingPlanes = planeArr;
            });
          }
        });
        for (const ln of this.edgeLines) {
          (ln.material as THREE.Material).clippingPlanes = planeArr;
        }
      }
    }
    this.dirty = true;
  }

  private updateClipPlane(): void {
    if (this.sectionAxis === 'none') {
      updatePointCloudMaterial(this.pointMaterial, { clipPlane: null });
      return;
    }
    const sign = this.sectionFlip ? 1 : -1;
    const normal =
      this.sectionAxis === 'x'
        ? new THREE.Vector3(sign, 0, 0)
        : this.sectionAxis === 'y'
          ? new THREE.Vector3(0, sign, 0)
          : new THREE.Vector3(0, 0, sign);
    const box = new THREE.Box3().setFromObject(this.pivot);
    const ext = box.getSize(new THREE.Vector3());
    const span = this.sectionAxis === 'x' ? ext.x : this.sectionAxis === 'y' ? ext.y : ext.z;
    const half = Math.max(0.1, span * 0.52);
    const pos = this.sectionOffset * half;
    this.clipPlane.set(normal, -sign * pos);
    updatePointCloudMaterial(this.pointMaterial, { clipPlane: this.clipPlane });
  }

  setHiddenParts(hidden: string[]): void {
    if (!this.asset) return;
    const set = new Set(hidden);
    for (const part of this.asset.parts) {
      part.object.visible = !set.has(part.name);
    }
    this.dirty = true;
  }

  setToolMode(mode: 'orbit' | 'caliper' | 'pin'): void {
    this.toolMode = mode;
    this.renderer.domElement.style.cursor = mode === 'orbit' ? 'grab' : 'crosshair';
    if (mode !== 'caliper') this.clearCaliper();
  }

  clearCaliper(): void {
    this.caliperPts = [];
    this.caliperGroup.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.caliperGroup.clear();
    this.callbacks.onCaliperUpdate?.(null, null, null);
    this.dirty = true;
  }

  setPins(pins: SpatialPin[]): void {
    this.pinGroup.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.pinGroup.clear();
    const r = Math.max(0.02, (this.asset?.bounds.radius ?? 2) * 0.022);
    for (const pin of pins) {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(r, 14, 14),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b }),
      );
      marker.position.set(pin.pos[0], pin.pos[1], pin.pos[2]);
      marker.userData.pin = pin;
      this.pinGroup.add(marker);
    }
    this.dirty = true;
  }

  private onPointerDown = (ev: PointerEvent): void => {
    this.pointerDownPos = { x: ev.clientX, y: ev.clientY };
  };

  private onPointerUp = (ev: PointerEvent): void => {
    if (!this.pointerDownPos || !this.asset) return;
    if (Math.hypot(ev.clientX - this.pointerDownPos.x, ev.clientY - this.pointerDownPos.y) > 5) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    if (this.toolMode === 'orbit') {
      const pinHits = this.raycaster.intersectObjects(this.pinGroup.children, false);
      const pin = pinHits[0]?.object.userData.pin as SpatialPin | undefined;
      if (pin) this.callbacks.onPinSelect?.(pin);
      return;
    }

    const r = this.asset.bounds.radius;
    this.raycaster.params.Points = { threshold: Math.max(0.01, r * 0.025) };
    const hits = this.raycaster.intersectObject(this.pivot, true);
    const hitPt = hits[0]?.point;
    if (!hitPt) return;

    if (this.toolMode === 'pin') {
      this.callbacks.onPinPicked?.(
        { x: hitPt.x, y: hitPt.y, z: hitPt.z },
        [this.camera.position.x, this.camera.position.y, this.camera.position.z],
        [this.controls.target.x, this.controls.target.y, this.controls.target.z],
      );
      return;
    }

    if (this.caliperPts.length >= 2) this.clearCaliper();
    this.caliperPts.push(hitPt.clone());
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.01, r * 0.016), 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x10b981, depthTest: false }),
    );
    dot.position.copy(hitPt);
    dot.renderOrder = 999;
    this.caliperGroup.add(dot);
    if (this.caliperPts.length === 2) {
      const [a, b] = this.caliperPts;
      const lineGeom = new THREE.BufferGeometry().setFromPoints([a!, b!]);
      const line = new THREE.Line(
        lineGeom,
        new THREE.LineBasicMaterial({ color: 0x10b981, depthTest: false }),
      );
      line.renderOrder = 998;
      this.caliperGroup.add(line);
      const dist = distanceFloat64(
        { x: a!.x, y: a!.y, z: a!.z },
        { x: b!.x, y: b!.y, z: b!.z },
        this.asset.bounds.center,
      );
      this.callbacks.onCaliperUpdate?.(dist, a!, b!);
    }
    this.dirty = true;
  };

  getCameraPose(): { cam: [number, number, number]; target: [number, number, number] } {
    return {
      cam: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      target: [this.controls.target.x, this.controls.target.y, this.controls.target.z],
    };
  }

  getUpAxis(): UpAxis {
    return this.upAxis;
  }

  async capturePoster(): Promise<{ buffer: ArrayBuffer; mimeType: string } | null> {
    if (this.disposed) return null;
    this.renderFrame();
    const canvas = this.renderer.domElement;
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.82);
    }).then(async (b) => b ?? new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png')));
    if (!blob) return null;
    return { buffer: await blob.arrayBuffer(), mimeType: blob.type || 'image/webp' };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.cameraSettleTimer);
    this.resizeObs.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.clearCurrentAsset();
    if (this.grid) {
      this.grid.geometry?.dispose();
      const mats = Array.isArray(this.grid.material) ? this.grid.material : [this.grid.material];
      for (const m of mats) m?.dispose();
    }
    for (const grp of [this.caliperGroup, this.pinGroup]) {
      grp?.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose?.();
        const m = mesh.material;
        if (Array.isArray(m)) m.forEach((mm) => mm?.dispose?.());
        else m?.dispose?.();
      });
    }
    this.edlScene?.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose?.();
    });
    this.controls.dispose();
    this.pointMaterial.dispose();
    this.edlTarget?.depthTexture?.dispose();
    this.edlTarget?.dispose();
    this.edlMat?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
