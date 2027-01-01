/**
 * Entrypoint for the isolated Tier-2 `qipao.model3d` sandbox page (`index.html`).
 * Zero access to host DOM/cookies/IndexedDB/`fetch()` — all bytes arrive via `QipaoElementBridge v1`.
 */

import * as THREE from 'three';
import { SandboxBridgeClient, type BridgeInitMessage, type ThemeTokenSnapshot } from '@qipao/element-sdk';
import {
  asVec3Tuple,
  defaultUpAxisForExt,
  detectFileExtension,
  isTierBLazExtension,
  isTierCStepExtension,
  LAZ_MAX_POINTS,
  worldToTuple,
  type CameraBookmark,
  type LazQuality,
  type Model3dPersistedState,
  type Model3dStats,
  type SpatialPin,
  type StepQuality,
} from './model3d-types.ts';
import {
  buildPointCloudSceneAsset,
  loadTierAModel,
  type LoadedSceneAsset,
} from './parsers/tier-a-loaders.ts';
import { Model3dScene } from './scene-core.ts';
import { Model3dOverlay } from './ui-overlay.ts';
import type { Float64Bounds } from './float64-normalize.ts';

function pickContrastInk(hex: string): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#111318';
  const raw = m[1]!;
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const toLin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  return lum > 0.34 ? '#111318' : '#ffffff';
}

function applyThemeCssVars(theme: ThemeTokenSnapshot): void {
  const root = document.documentElement.style;
  root.setProperty('--el-bg', theme.bg);
  root.setProperty('--el-surface', theme.surface);
  root.setProperty('--el-ink', theme.ink);
  root.setProperty('--el-muted', theme.inkMuted);
  root.setProperty('--el-accent', theme.accent);
  root.setProperty('--el-accent-ink', pickContrastInk(theme.accent));
  root.setProperty('--el-border', theme.border);
}

async function runWorkerDecode(
  workerScriptBytes: ArrayBuffer,
  payload: Record<string, unknown>,
  transfers: Transferable[],
  signal: AbortSignal,
  onProgress: (pct: number, stage?: string) => void,
): Promise<Record<string, unknown>> {
  if (signal.aborted) return Promise.reject(new Error('ABORTED'));
  const blobUrl = URL.createObjectURL(new Blob([workerScriptBytes], { type: 'text/javascript' }));
  let worker: Worker;
  try {
    worker = new Worker(blobUrl);
  } catch (err) {
    URL.revokeObjectURL(blobUrl);
    throw err;
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
    };
    const onAbort = () => {
      cleanup();
      reject(new Error('ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (ev) => {
      const msg = ev.data as Record<string, unknown>;
      if (msg.type === 'progress') onProgress(Number(msg.pct) || 0, msg.stage as string | undefined);
      else if (msg.type === 'done') { cleanup(); resolve(msg); }
      else if (msg.type === 'error') {
        cleanup();
        reject(new Error(typeof msg.error === 'string' && msg.error ? msg.error : '解析失败'));
      }
    };
    worker.onerror = (err) => { cleanup(); reject(new Error(err.message || 'Worker 执行异常')); };
    try {
      worker.postMessage(payload, transfers);
    } catch (err) {
      cleanup();
      reject(err);
    }
  });
}

async function bootstrap(): Promise<void> {
  const viewport = document.getElementById('viewport');
  if (!viewport) return;

  const bridge = new SandboxBridgeClient();
  let init: BridgeInitMessage;
  try {
    init = await bridge.initPromise;
  } catch {
    bridge.dispose();
    return;
  }
  applyThemeCssVars(init.theme);

  let state: Model3dPersistedState = (init.payload.state as Model3dPersistedState) ?? {};
  let stats: Model3dStats | null = null;
  let activeAbort: AbortController | null = null;
  let cachedBytes: Uint8Array | null = null;
  let posterCaptured = false;
  let commitTimer = 0;
  let posterTimer = 0;

  const primaryRef = init.primaryHref || init.payload.assets?.main || '';
  const primaryName = init.primaryName || init.payload.title || 'model';
  const ext = detectFileExtension(primaryName) || detectFileExtension(primaryRef);
  const isLaz = isTierBLazExtension(ext);
  const isStep = isTierCStepExtension(ext);

  const commitStatePatch = (
    patch: Partial<Model3dPersistedState>,
    undoKind: 'typing' | 'boundary' = 'boundary',
    coalesceKey?: string,
  ) => {
    const prevAxis = state.sectionAxis;
    const prevFlip = state.sectionFlip;
    state = { ...state, ...patch };
    const isContinuousSectionSlider =
      coalesceKey === 'm3d-sec' &&
      state.sectionAxis === prevAxis &&
      state.sectionFlip === prevFlip;
    overlay.update({
      stats,
      state,
      readOnly: init.readOnly,
      isLaz,
      isStep,
      skipDrawerRebuild: coalesceKey === 'm3d-pt-size' || isContinuousSectionSlider,
    });
    if (init.readOnly) return;
    window.clearTimeout(commitTimer);
    commitTimer = window.setTimeout(() => {
      void bridge.commitState({ state: state as Record<string, unknown>, undoKind, coalesceKey }).catch(() => {});
    }, coalesceKey ? 180 : 0);
  };

  const scene = new Model3dScene(viewport, init.theme, {
    onCameraSettled: (cam, target) => {
      if (init.readOnly) return;
      state = { ...state, cam: worldToTuple({ x: cam[0], y: cam[1], z: cam[2] }), target: worldToTuple({ x: target[0], y: target[1], z: target[2] }) };
    },
    onCaliperUpdate: (dist) => overlay.setCaliperReadout(dist),
    onPinPicked: (pt, cam, target) => {
      if (init.readOnly) return;
      const idx = (state.pins?.length ?? 0) + 1;
      const pin: SpatialPin = {
        id: `pin_${Date.now().toString(36)}`,
        label: `标注 ${idx}`,
        pos: worldToTuple(pt),
        cam: worldToTuple({ x: cam[0], y: cam[1], z: cam[2] }),
        target: worldToTuple({ x: target[0], y: target[1], z: target[2] }),
      };
      const pins = [...(state.pins ?? []), pin];
      scene.setPins(pins);
      commitStatePatch({ pins });
      bridge.toast(`已添加空间标注：${pin.label}`);
    },
    onPinSelect: (pin) => {
      scene.flyTo(pin.cam, pin.target);
    },
  });

  const maybeAutoPoster = async () => {
    if (posterCaptured || init.readOnly || init.payload.poster) return;
    posterCaptured = true;
    const snap = await scene.capturePoster();
    if (!snap) return;
    await bridge.uploadPoster(snap.buffer, snap.mimeType, `${primaryName}.poster.webp`).catch(() => {});
  };

  const loadModel = async (overrideQuality?: { laz?: LazQuality; step?: StepQuality }) => {
    if (!primaryRef) {
      overlay.setStatus('未关联 3D / 点云文件', 0, false);
      return;
    }
    activeAbort?.abort();
    window.clearTimeout(posterTimer);
    posterTimer = 0;
    const ac = new AbortController();
    activeAbort = ac;
    try {
      let bytes = cachedBytes;
      if (!bytes) {
        overlay.setStatus('正在流式解密 3D 资产…', 10, true);
        const loaded = await bridge.readAllAssetBytes(
          primaryRef,
          (loadedBytes, totalBytes) => {
            const pct = totalBytes > 0 ? Math.round((loadedBytes / totalBytes) * 45) : 25;
            overlay.setStatus(`正在解密 ${(loadedBytes / 1024 / 1024).toFixed(1)} MB…`, pct, true);
          },
          ac.signal,
        );
        bytes = loaded.bytes;
        if (activeAbort !== ac) return;
        cachedBytes = bytes;
      }

      let asset: LoadedSceneAsset;
      if (isLaz) {
        overlay.setStatus('正在按需加载 LAZ WASM 解码器…', 50, true);
        const [workerJs, wasmBin] = await Promise.all([
          bridge.fetchRuntimeArtifact('tier-b-laz.worker.js'),
          bridge.fetchRuntimeArtifact('laz-perf.wasm'),
        ]);
        const quality = overrideQuality?.laz ?? state.lazQuality ?? 'balanced';
        const copy = bytes.slice().buffer;
        const msg = await runWorkerDecode(
          workerJs,
          { wasmBinary: wasmBin, fileBuffer: copy, maxPoints: LAZ_MAX_POINTS[quality] },
          [wasmBin, copy],
          ac.signal,
          (pct) => overlay.setStatus(`正在解压 LiDAR 点云 (${pct}%)…`, 50 + pct * 0.45, true),
        );
        asset = buildPointCloudSceneAsset(
          {
            positions: new Float32Array(msg.positions as ArrayBuffer),
            colors: new Float32Array(msg.colors as ArrayBuffer),
            intensities: new Float32Array(msg.intensities as ArrayBuffer),
            classifications: new Float32Array(msg.classifications as ArrayBuffer),
            bounds: msg.bounds as Float64Bounds,
            totalPoints: Number(msg.totalPoints) || 0,
            displayedPoints: Number(msg.displayedPoints) || 0,
            hasRgb: Boolean(msg.hasRgb),
            hasIntensity: Boolean(msg.hasIntensity),
            hasClassification: Boolean(msg.hasClassification),
          },
          primaryName,
          scene.pointMaterial,
        );
      } else if (isStep) {
        overlay.setStatus('正在按需加载 OpenCascade CAD 内核…', 45, true);
        const [workerJs, wasmBin] = await Promise.all([
          bridge.fetchRuntimeArtifact('tier-c-step.worker.js'),
          bridge.fetchRuntimeArtifact('occt-import-js.wasm'),
        ]);
        const quality = overrideQuality?.step ?? state.stepQuality ?? 'standard';
        const copy = bytes.slice().buffer;
        const msg = await runWorkerDecode(
          workerJs,
          { wasmBinary: wasmBin, fileBuffer: copy, ext, quality },
          [wasmBin, copy],
          ac.signal,
          (pct, stage) => overlay.setStatus(stage || `正在离散化 CAD (${pct}%)…`, 45 + pct * 0.5, true),
        );
        const root = new THREE.Group();
        const parts: LoadedSceneAsset['parts'] = [];
        let faceCount = 0;
        for (const m of msg.meshes as Array<{
          name: string;
          color: [number, number, number];
          positions: ArrayBuffer;
          normals: ArrayBuffer | null;
          indices: ArrayBuffer;
        }>) {
          const geom = new THREE.BufferGeometry();
          geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.positions), 3));
          if (m.normals) geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(m.normals), 3));
          else geom.computeVertexNormals();
          const idxArr = new Uint32Array(m.indices);
          geom.setIndex(new THREE.BufferAttribute(idxArr, 1));
          faceCount += Math.floor(idxArr.length / 3);
          const col = new THREE.Color(m.color[0] ?? 0.72, m.color[1] ?? 0.76, m.color[2] ?? 0.82);
          const mesh = new THREE.Mesh(
            geom,
            new THREE.MeshStandardMaterial({ color: col, metalness: 0.22, roughness: 0.45, side: THREE.DoubleSide }),
          );
          mesh.name = m.name;
          root.add(mesh);
          parts.push({ name: m.name, object: mesh });
        }
        asset = {
          kind: 'mesh',
          root,
          bounds: msg.bounds as Float64Bounds,
          faceCount,
          pointCount: 0,
          totalSourcePoints: 0,
          parts,
        };
      } else {
        overlay.setStatus('正在解析 3D 模型…', 70, true);
        asset = await loadTierAModel(bytes, ext, primaryName, scene.pointMaterial, LAZ_MAX_POINTS.balanced);
        if (activeAbort === ac) cachedBytes = null;
      }

      if (ac.signal.aborted || activeAbort !== ac) {
        const seenMats = new Set<THREE.Material>();
        const seenTex = new Set<THREE.Texture>();
        asset.root.traverse((obj) => {
          if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line || obj instanceof THREE.LineSegments || obj instanceof THREE.LineLoop) {
            obj.geometry?.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
            for (const m of mats) {
              if (m === scene.pointMaterial || seenMats.has(m)) continue;
              seenMats.add(m);
              const rec = m as unknown as Record<string, unknown>;
              for (const k of Object.keys(rec)) {
                const v = rec[k];
                if (v instanceof THREE.Texture && !seenTex.has(v)) {
                  seenTex.add(v);
                  v.dispose();
                }
              }
              m.dispose();
            }
          }
        });
        return;
      }
      stats = {
        kind: asset.kind,
        bounds: asset.bounds,
        faceCount: asset.faceCount,
        displayedPoints: asset.pointCount,
        totalSourcePoints: asset.totalSourcePoints,
        partNames: asset.parts.map((p) => p.name),
        hasRgb: asset.pointMeta?.hasRgb ?? false,
        hasIntensity: asset.pointMeta?.hasIntensity ?? false,
        hasClassification: asset.pointMeta?.hasClassification ?? false,
      };
      scene.setAsset(asset, state, defaultUpAxisForExt(ext));
      overlay.setStatus(null);
      overlay.update({ stats, state, readOnly: init.readOnly, isLaz, isStep });
      window.clearTimeout(posterTimer);
      posterTimer = window.setTimeout(() => {
        posterTimer = 0;
        void maybeAutoPoster();
      }, 220);
    } catch (err) {
      if (activeAbort !== ac) return;
      if ((err as Error)?.message === 'ABORTED') {
        overlay.setStatus('已取消加载', 0, false);
        return;
      }
      overlay.setStatus(err instanceof Error ? err.message : '模型加载失败', 0, false);
    } finally {
      if (activeAbort === ac) activeAbort = null;
    }
  };

  const uiHost = document.getElementById('app') ?? viewport;
  const overlay = new Model3dOverlay(uiHost, {
    onOrthoView: (v) => scene.setOrthoView(v),
    onFit: () => scene.fitCameraToAsset(),
    onUpAxis: (up) => { scene.setUpAxis(up); commitStatePatch({ up }); },
    onMeshMode: (mode) => { scene.setMeshRenderMode(mode); commitStatePatch({ mode }); },
    onPointMode: (pointMode) => { scene.setPointStyle({ colorMode: pointMode }); commitStatePatch({ pointMode }); },
    onPointRamp: (pointRamp) => { scene.setPointStyle({ ramp: pointRamp }); commitStatePatch({ pointRamp }); },
    onPointSize: (pointSize) => { scene.setPointStyle({ pointSize }); commitStatePatch({ pointSize }, 'typing', 'm3d-pt-size'); },
    onAttenuation: (attenuation) => { scene.setPointStyle({ attenuation }); commitStatePatch({ attenuation }); },
    onEdl: (edl) => { scene.setPointStyle({ edl }); commitStatePatch({ edl }); },
    onSection: (sectionAxis, sectionOffset, sectionFlip) => {
      scene.setSectionPlane(sectionAxis, sectionOffset, sectionFlip);
      commitStatePatch({ sectionAxis, sectionOffset, sectionFlip }, 'typing', 'm3d-sec');
    },
    onToolMode: (tool) => scene.setToolMode(tool),
    onAddBookmark: () => {
      const pose = scene.getCameraPose();
      const bm: CameraBookmark = {
        id: `bm_${Date.now().toString(36)}`,
        name: `视角 ${(state.bookmarks?.length ?? 0) + 1}`,
        cam: worldToTuple({ x: pose.cam[0], y: pose.cam[1], z: pose.cam[2] }),
        target: worldToTuple({ x: pose.target[0], y: pose.target[1], z: pose.target[2] }),
      };
      commitStatePatch({ bookmarks: [...(state.bookmarks ?? []), bm] });
    },
    onSelectBookmark: (bm) => scene.flyTo(bm.cam, bm.target),
    onDeleteBookmark: (id) => commitStatePatch({ bookmarks: (state.bookmarks ?? []).filter((b) => b.id !== id) }),
    onSelectPin: (pin) => scene.flyTo(pin.cam, pin.target),
    onAnnotatePin: (pin) => {
      bridge.requestSubAnnotation({
        subKind: 'model3d-pin',
        excerpt: pin.label,
        meta: { pinId: pin.id, cam: pin.cam, target: pin.target },
      });
    },
    onTogglePart: (name) => {
      const set = new Set(state.hiddenParts ?? []);
      if (set.has(name)) set.delete(name); else set.add(name);
      const hiddenParts = Array.from(set);
      scene.setHiddenParts(hiddenParts);
      commitStatePatch({ hiddenParts });
    },
    onLazQuality: (lazQuality) => {
      commitStatePatch({ lazQuality });
      void loadModel({ laz: lazQuality });
    },
    onStepQuality: (stepQuality) => {
      commitStatePatch({ stepQuality });
      void loadModel({ step: stepQuality });
    },
    onCancelLoad: () => activeAbort?.abort(),
  });

  bridge.onEvent((ev) => {
    if (ev.type === 'theme:changed') {
      applyThemeCssVars(ev.theme);
      scene.applyTheme(ev.theme);
    } else if (ev.type === 'state:remoteUpdated') {
      state = (ev.payload.state as Model3dPersistedState) ?? {};
      scene.setHiddenParts(state.hiddenParts ?? []);
      scene.setPins(state.pins ?? []);
      overlay.update({ stats, state, readOnly: init.readOnly, isLaz, isStep });
    } else if (ev.type === 'lifecycle:capturePoster') {
      void (async () => {
        const snap = await scene.capturePoster();
        if (!snap || init.readOnly) {
          bridge.reportPosterCaptured(ev.requestId, null);
          return;
        }
        try {
          const uploaded = await bridge.uploadPoster(snap.buffer, snap.mimeType, `${primaryName}.poster.webp`);
          bridge.reportPosterCaptured(ev.requestId, uploaded.url);
        } catch {
          bridge.reportPosterCaptured(ev.requestId, null);
        }
      })();
    } else if (ev.type === 'lifecycle:focusAnnotation') {
      const cam = asVec3Tuple(ev.meta.cam);
      const target = asVec3Tuple(ev.meta.target);
      if (cam && target) scene.flyTo(cam, target);
    }
  });

  window.addEventListener('pagehide', (ev) => {
    if (ev.persisted) return;
    cachedBytes = null;
    window.clearTimeout(commitTimer);
    window.clearTimeout(posterTimer);
    posterTimer = 0;
    activeAbort?.abort();
    scene.dispose();
    bridge.dispose();
  });
  await loadModel();
}

void bootstrap();
