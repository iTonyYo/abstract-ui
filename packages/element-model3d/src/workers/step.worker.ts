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
    const MAX_MESHES = 2_000;
    const MAX_TOTAL_VERTICES = 5_000_000;
    const MAX_TOTAL_INDICES = 15_000_000;
    const MAX_TOTAL_BYTES = 160 * 1024 * 1024;
    if (res.meshes.length > MAX_MESHES) {
      throw new Error(`CAD 网格数量过多（${res.meshes.length} > ${MAX_MESHES}），请切换草稿精度`);
    }
    let totalVertices = 0;
    let totalIndices = 0;
    let totalBytes = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const m of res.meshes) {
      const p = m?.attributes?.position?.array;
      const idxArr = m?.index?.array;
      if (!p || !idxArr || p.length % 3 !== 0 || idxArr.length % 3 !== 0) {
        throw new Error('CAD 网格几何数据异常（缺少顶点/索引或长度非 3 的倍数）');
      }
      const nArr = m.attributes.normal?.array;
      if (nArr && nArr.length !== p.length) {
        throw new Error('CAD 网格法线数量与顶点不匹配');
      }
      const vCount = p.length / 3;
      totalVertices += vCount;
      totalIndices += idxArr.length;
      totalBytes += p.length * 4 + (nArr ? nArr.length * 4 : 0) + idxArr.length * 4;
      if (
        totalVertices > MAX_TOTAL_VERTICES ||
        totalIndices > MAX_TOTAL_INDICES ||
        totalBytes > MAX_TOTAL_BYTES
      ) {
        throw new Error('CAD 模型离散化后体量超出浏览器安全上限，请切换草稿精度或简化模型');
      }
      for (let i = 0; i + 2 < p.length; i += 3) {
        const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          throw new Error('CAD 网格包含非法顶点坐标（NaN/Infinity）');
        }
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      if (nArr) {
        for (let i = 0; i < nArr.length; i += 1) {
          const nv = nArr[i]!;
          if (!Number.isFinite(nv) || Math.abs(nv) > 3.4e38) {
            throw new Error('CAD 网格包含非法法线数据（NaN/Infinity）');
          }
        }
      }
      for (let i = 0; i < idxArr.length; i += 1) {
        const vi = idxArr[i]!;
        if (!Number.isInteger(vi) || vi < 0 || vi >= vCount) {
          throw new Error('CAD 网格三角面索引越界或非法');
        }
      }
    }
    const cx = Number.isFinite(minX) ? minX * 0.5 + maxX * 0.5 : 0;
    const cy = Number.isFinite(minY) ? minY * 0.5 + maxY * 0.5 : 0;
    const cz = Number.isFinite(minZ) ? minZ * 0.5 + maxZ * 0.5 : 0;
    const sizeX = maxX - minX;
    const sizeY = maxY - minY;
    const sizeZ = maxZ - minZ;
    const radius = Math.hypot(sizeX, sizeY, sizeZ) * 0.5;
    if (
      !Number.isFinite(cx) ||
      !Number.isFinite(cy) ||
      !Number.isFinite(cz) ||
      !Number.isFinite(sizeX) ||
      !Number.isFinite(sizeY) ||
      !Number.isFinite(sizeZ) ||
      !Number.isFinite(radius)
    ) {
      throw new Error('CAD 网格包围盒溢出浮点数上限');
    }
    const MAX_F32 = 3.4e38;

    const transfers: Transferable[] = [];
    const meshes = res.meshes.map((m, idx) => {
      const srcPos = m.attributes.position.array;
      const positions = new Float32Array(srcPos.length);
      for (let i = 0; i + 2 < srcPos.length; i += 3) {
        const px = srcPos[i]! - cx;
        const py = srcPos[i + 1]! - cy;
        const pz = srcPos[i + 2]! - cz;
        if (
          !Number.isFinite(px) ||
          !Number.isFinite(py) ||
          !Number.isFinite(pz) ||
          Math.abs(px) > MAX_F32 ||
          Math.abs(py) > MAX_F32 ||
          Math.abs(pz) > MAX_F32
        ) {
          throw new Error('CAD 网格居中坐标溢出 Float32 有限范围');
        }
        positions[i] = px;
        positions[i + 1] = py;
        positions[i + 2] = pz;
      }
      transfers.push(positions.buffer);
      let normals: ArrayBuffer | null = null;
      if (m.attributes.normal?.array && m.attributes.normal.array.length === srcPos.length) {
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
