/// <reference lib="webworker" />
/**
 * Tier C dedicated Blob Web Worker for `.step` / `.stp` / `.iges` / `.igs` CAD tessellation
 * via `occt-import-js@0.0.23` WASM. Supports quality presets (`draft` / `standard` / `fine`)
 * and preserves the assembly part hierarchy (`root` + `meshes`).
 */

import occtimportjs from 'occt-import-js';

interface StepDecodeRequest {
  wasmBinary: ArrayBuffer;
  fileBuffer: ArrayBuffer;
  ext: string;
  quality: 'draft' | 'standard' | 'fine';
}

const DEFLECTION_PRESET = {
  draft: { linearDeflection: 0.012, angularDeflection: 0.8 },
  standard: { linearDeflection: 0.004, angularDeflection: 0.45 },
  fine: { linearDeflection: 0.0012, angularDeflection: 0.2 },
} as const;

self.onmessage = async (ev: MessageEvent<StepDecodeRequest>) => {
  try {
    const { wasmBinary, fileBuffer, ext, quality } = ev.data;
    self.postMessage({ type: 'progress', pct: 15, stage: '正在初始化 OpenCascade CAD 内核…' });
    const occt = await (occtimportjs as unknown as (cfg: { wasmBinary: ArrayBuffer }) => Promise<{
      ReadStepFile: (buf: Uint8Array, params: Record<string, unknown>) => OcctResult;
      ReadIgesFile: (buf: Uint8Array, params: Record<string, unknown>) => OcctResult;
    }>)({ wasmBinary });

    self.postMessage({ type: 'progress', pct: 45, stage: '正在执行参数化曲面离散化…' });
    const params = {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: DEFLECTION_PRESET[quality].linearDeflection,
      angularDeflection: DEFLECTION_PRESET[quality].angularDeflection,
    };
    const content = new Uint8Array(fileBuffer);
    const res =
      ext === 'iges' || ext === 'igs'
        ? occt.ReadIgesFile(content, params)
        : occt.ReadStepFile(content, params);
    if (!res?.success || !Array.isArray(res.meshes) || res.meshes.length === 0) {
      throw new Error('CAD 模型解析失败或未包含可渲染实体（0 个网格）');
    }

    self.postMessage({ type: 'progress', pct: 85, stage: '正在归一化装配体坐标系…' });
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const m of res.meshes) {
      const p = m.attributes.position.array;
      for (let i = 0; i + 2 < p.length; i += 3) {
        const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
    const cx = Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
    const cy = Number.isFinite(minY) ? (minY + maxY) * 0.5 : 0;
    const cz = Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0;

    const transfers: Transferable[] = [];
    const meshes = res.meshes.map((m, idx) => {
      const srcPos = m.attributes.position.array;
      const positions = new Float32Array(srcPos.length);
      for (let i = 0; i + 2 < srcPos.length; i += 3) {
        positions[i] = srcPos[i]! - cx;
        positions[i + 1] = srcPos[i + 1]! - cy;
        positions[i + 2] = srcPos[i + 2]! - cz;
      }
      transfers.push(positions.buffer);
      let normals: ArrayBuffer | null = null;
      if (m.attributes.normal?.array) {
        const nArr = new Float32Array(m.attributes.normal.array);
        normals = nArr.buffer;
        transfers.push(normals);
      }
      const indices = new Uint32Array(m.index.array);
      transfers.push(indices.buffer);
      return {
        name: m.name || `零件 ${idx + 1}`,
        color: m.color ?? [0.72, 0.76, 0.82],
        positions: positions.buffer,
        normals,
        indices: indices.buffer,
      };
    });

    const size = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
    self.postMessage(
      {
        type: 'done',
        meshes,
        bounds: {
          min: { x: minX, y: minY, z: minZ },
          max: { x: maxX, y: maxY, z: maxZ },
          center: { x: cx, y: cy, z: cz },
          size,
          radius: Math.max(1e-6, Math.hypot(size.x, size.y, size.z) * 0.5),
        },
      },
      transfers,
    );
  } catch (err) {
    self.postMessage({ type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
};

interface OcctMesh {
  name?: string;
  color?: [number, number, number];
  attributes: {
    position: { array: ArrayLike<number> };
    normal?: { array: ArrayLike<number> };
  };
  index: { array: ArrayLike<number> };
}

interface OcctResult {
  success: boolean;
  meshes: OcctMesh[];
}
