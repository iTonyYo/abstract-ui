/**
 * Tier A lightweight mesh & universal point-cloud loader dispatcher using tree-shaken
 * `three/examples/jsm/loaders/*` with Float64 centroid origin shifting.
 */

import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { PCDLoader } from 'three/examples/jsm/loaders/PCDLoader.js';
import {
  computeBoundsFromFloat64Positions,
  finalizeBounds,
  shiftToLocalFloat32,
  type Float64Bounds,
} from '../float64-normalize.ts';
import { parseXyzOrPts, type ParsedPointCloud } from './xyz-pts.ts';

export interface LoadedModelPart {
  name: string;
  object: THREE.Object3D;
}

export interface LoadedSceneAsset {
  kind: 'mesh' | 'pointcloud';
  root: THREE.Group;
  bounds: Float64Bounds;
  faceCount: number;
  pointCount: number;
  totalSourcePoints: number;
  parts: LoadedModelPart[];
  pointMeta?: {
    hasRgb: boolean;
    hasIntensity: boolean;
    hasClassification: boolean;
  };
}

function makeDefaultMeshMaterial(vertexColors = false): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: vertexColors ? 0xffffff : 0xb8c2d0,
    vertexColors,
    metalness: 0.16,
    roughness: 0.56,
    side: THREE.DoubleSide,
  });
}

const MAX_TIER_A_MESHES = 2_000;
const MAX_TIER_A_VERTICES = 5_000_000;
const MAX_TIER_A_INDICES = 15_000_000;
const MAX_TIER_A_ZIP_ENTRIES = 2_000;
const MAX_TIER_A_ZIP_UNCOMPRESSED_BYTES = 160 * 1024 * 1024;
const HARD_POINT_LIMIT = 20_000_000;

const MATERIAL_TEXTURE_KEYS = [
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
] as const;

function disposeMaterialAndTextures(
  mat: THREE.Material | undefined,
  seenMaterials: Set<THREE.Material>,
  seenTextures: Set<THREE.Texture>,
): void {
  if (!mat || seenMaterials.has(mat)) return;
  seenMaterials.add(mat);
  const rec = mat as unknown as Record<string, unknown>;
  for (const key of MATERIAL_TEXTURE_KEYS) {
    const tex = rec[key];
    if (tex instanceof THREE.Texture && !seenTextures.has(tex)) {
      seenTextures.add(tex);
      tex.dispose();
    }
  }
  mat.dispose?.();
}

function disposeObjectHierarchy(root: THREE.Object3D): void {
  const seenMaterials = new Set<THREE.Material>();
  const seenTextures = new Set<THREE.Texture>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
      obj.geometry?.dispose?.();
      const mat = obj.material;
      if (Array.isArray(mat)) {
        for (const m of mat) disposeMaterialAndTextures(m, seenMaterials, seenTextures);
      } else {
        disposeMaterialAndTextures(mat, seenMaterials, seenTextures);
      }
    }
  });
}

function validate3mfZipBudget(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocdOffset = -1;
  const searchStart = Math.max(0, bytes.byteLength - 65_557);
  for (let i = bytes.byteLength - 22; i >= searchStart; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  let entries = 0;
  let totalUncompressed = 0;
  if (eocdOffset >= 0) {
    if (eocdOffset >= 20 && view.getUint32(eocdOffset - 20, true) === 0x07064b50) {
      throw new Error('不支持 Zip64 3MF 压缩包（防压缩炸弹）');
    }
    const eocdCommentLen = view.getUint16(eocdOffset + 20, true);
    if (eocdOffset + 22 + eocdCommentLen !== bytes.byteLength) {
      throw new Error('3MF ZIP 尾部结构无效');
    }
    const diskEntries = view.getUint16(eocdOffset + 8, true);
    const cdEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (diskEntries === 0xffff || cdEntries === 0xffff || diskEntries !== cdEntries) {
      throw new Error('不支持 Zip64 或分卷 3MF 压缩包');
    }
    if (cdEntries > MAX_TIER_A_ZIP_ENTRIES) {
      throw new Error(`3MF 压缩包条目数超出上限 (${cdEntries} > ${MAX_TIER_A_ZIP_ENTRIES})`);
    }
    if (cdOffset === 0xffffffff || (cdEntries > 0 && cdOffset + 46 > bytes.byteLength)) {
      throw new Error('不支持 Zip64 或损坏的 3MF 中央目录');
    }
    let pos = cdOffset;
    while (entries < cdEntries) {
      if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== 0x02014b50) {
        throw new Error('3MF ZIP 中央目录损坏或偏移伪造');
      }
      const compSize = view.getUint32(pos + 20, true);
      const uncompSize = view.getUint32(pos + 24, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localOff = view.getUint32(pos + 42, true);
      const extraStart = pos + 46 + nameLen;
      const extraEnd = extraStart + extraLen;
      if (extraEnd + commentLen > bytes.byteLength) {
        throw new Error('3MF ZIP 条目越界');
      }
      if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOff === 0xffffffff) {
        throw new Error('不支持 Zip64 3MF 条目（防压缩炸弹）');
      }
      let ep = extraStart;
      while (ep + 4 <= extraEnd) {
        const headerId = view.getUint16(ep, true);
        const dataSize = view.getUint16(ep + 2, true);
        if (headerId === 0x0001) {
          throw new Error('不支持 Zip64 扩展字段 3MF 条目');
        }
        ep += 4 + dataSize;
      }
      totalUncompressed += uncompSize;
      entries += 1;
      if (totalUncompressed > MAX_TIER_A_ZIP_UNCOMPRESSED_BYTES) {
        throw new Error('3MF 解压总体积超出安全上限 (160 MiB)');
      }
      pos = extraEnd + commentLen;
    }
    if (entries !== cdEntries) {
      throw new Error('3MF ZIP 条目数与中央目录不一致');
    }
    return;
  }
  // Fallback scan of Local File Headers if EOCD missing/truncated.
  let pos = 0;
  while (pos + 30 <= bytes.byteLength && view.getUint32(pos, true) === 0x04034b50) {
    const flags = view.getUint16(pos + 6, true);
    const compSize = view.getUint32(pos + 18, true);
    const uncompSize = view.getUint32(pos + 22, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    if ((flags & 0x08) !== 0 || uncompSize === 0xffffffff || compSize === 0xffffffff) {
      throw new Error('不支持流式未知长度或 Zip64 3MF 条目');
    }
    entries += 1;
    totalUncompressed += uncompSize;
    if (entries > MAX_TIER_A_ZIP_ENTRIES) {
      throw new Error(`3MF 压缩包条目数超出上限 (${entries} > ${MAX_TIER_A_ZIP_ENTRIES})`);
    }
    if (totalUncompressed > MAX_TIER_A_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('3MF 解压总体积超出安全上限 (160 MiB)');
    }
    pos += 30 + nameLen + extraLen + compSize;
  }
}

function validateStlBinaryBudget(bytes: Uint8Array): void {
  if (bytes.byteLength < 84) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = view.getUint32(80, true);
  // Mirror Three.js STLLoader.isBinary: search ASCII "solid" at offsets 0..4 (handles UTF-8 BOM).
  let isAsciiPrefix = false;
  for (let off = 0; off <= 4 && off + 5 <= bytes.byteLength; off += 1) {
    if (
      bytes[off] === 0x73 &&
      bytes[off + 1] === 0x6f &&
      bytes[off + 2] === 0x6c &&
      bytes[off + 3] === 0x69 &&
      bytes[off + 4] === 0x64
    ) {
      isAsciiPrefix = true;
      break;
    }
  }
  if (84 + triCount * 50 === bytes.byteLength || !isAsciiPrefix) {
    if (triCount * 3 > MAX_TIER_A_VERTICES) {
      throw new Error(`STL 顶点数超出安全上限 (${triCount * 3} > ${MAX_TIER_A_VERTICES})`);
    }
    if (84 + triCount * 50 > bytes.byteLength) {
      throw new Error('STL 二进制三角形数量超出文件长度');
    }
  }
}

function validateAsciiHeaderCount(bytes: Uint8Array, ext: 'ply' | 'pcd'): boolean {
  const MAX_ASCII_HEADER_BYTES = 64 * 1024;
  const scanLen = Math.min(bytes.byteLength, MAX_ASCII_HEADER_BYTES);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, scanLen));
  const lines = head.split(/\r\n|\r|\n/);
  let sawTerminator = false;
  if (ext === 'ply') {
    const MAX_PLY_FACES = Math.floor(MAX_TIER_A_INDICES / 6);
    const MAX_ZERO_PROP_ELEMENT_COUNT = 10_000;
    let totalVertices = 0;
    let totalFaces = 0;
    let totalElements = 0;
    let hasFace = false;
    let faceHasPerFaceAttr = false;
    let currentEl: { name: string; count: number; propCount: number } | null = null;
    const finishEl = () => {
      if (currentEl && currentEl.propCount === 0 && currentEl.count > MAX_ZERO_PROP_ELEMENT_COUNT) {
        throw new Error(`PLY 零属性元素数量超出安全上限 (${currentEl.name}: ${currentEl.count})`);
      }
    };
    for (const rawLine of lines) {
      // Three.js PLYLoader.extractHeaderText stops strictly on untrimmed `line === 'end_header'`.
      if (rawLine === 'end_header') {
        finishEl();
        sawTerminator = true;
        break;
      }
      if (rawLine.trim().toLowerCase() === 'end_header') {
        throw new Error('PLY end_header 行包含非法空白或大小写不规范');
      }
      const line = rawLine.trim();
      const em = /^element\s+(\S+)\s+(\S+)/.exec(line);
      if (em) {
        finishEl();
        const elName = em[1]!.toLowerCase();
        const count = Number.parseInt(em[2]!, 10);
        if (!/^\d+$/.test(em[2]!) || !Number.isFinite(count) || count < 0 || count > HARD_POINT_LIMIT) {
          throw new Error(`PLY 元素数量无效或超出安全上限 (${em[1]}: ${em[2]})`);
        }
        totalElements += count;
        if (totalElements > HARD_POINT_LIMIT) {
          throw new Error(`PLY 元素总数超出安全上限 (${totalElements} > ${HARD_POINT_LIMIT})`);
        }
        if (elName === 'vertex') {
          totalVertices += count;
          if (totalVertices > HARD_POINT_LIMIT) {
            throw new Error(`PLY 顶点数超出安全上限 (${totalVertices} > ${HARD_POINT_LIMIT})`);
          }
        } else if (elName === 'face') {
          totalFaces += count;
          if (totalFaces > MAX_PLY_FACES) {
            throw new Error(`PLY 面数超出安全上限 (${totalFaces} > ${MAX_PLY_FACES})`);
          }
          if (count > 0) hasFace = true;
        }
        currentEl = { name: elName, count, propCount: 0 };
        continue;
      }
      if (/^property\s+/i.test(line) && currentEl) {
        currentEl.propCount += 1;
        if (currentEl.name === 'face') {
          const propTokens = line.split(/\s+/);
          // Mirror Three.js PLYLoader.make_ply_element_property: slot 4 for `property list`, slot 2 for scalar.
          const propName =
            propTokens[1]?.toLowerCase() === 'list'
              ? (propTokens[4] ?? '')
              : (propTokens[2] ?? '');
          if (
            /^(?:red|diffuse_red|r|diffuse_r|green|diffuse_green|g|diffuse_g|blue|diffuse_blue|b|diffuse_b|alpha|a|diffuse_alpha|texcoord)$/i.test(
              propName,
            ) ||
            /color|texcoord/i.test(propName)
          ) {
            faceHasPerFaceAttr = true;
          }
        }
      }
    }
    if (!sawTerminator) {
      finishEl();
      if (bytes.byteLength > MAX_ASCII_HEADER_BYTES) {
        throw new Error('PLY 文件头超出 64 KiB 安全上限');
      }
    }
    if (faceHasPerFaceAttr && totalFaces * 6 > MAX_TIER_A_VERTICES) {
      throw new Error(`PLY 非索引展开顶点数超出安全上限 (${totalFaces * 6} > ${MAX_TIER_A_VERTICES})`);
    }
    if (hasFace && totalVertices > MAX_TIER_A_VERTICES) {
      throw new Error(`PLY 网格顶点数超出安全上限 (${totalVertices} > ${MAX_TIER_A_VERTICES})`);
    }
    return hasFace;
  } else {
    const decoder = new TextDecoder('latin1');
    let points: number | null = null;
    let width: number | null = null;
    let height: number | null = null;
    let dataMode: string | null = null;
    let dataBodyOffset = -1;
    let dataLineTermLen = 0;
    let dataLineFirstTermByte = 0;
    let pos = 0;
    while (pos < scanLen) {
      let lineEnd = pos;
      while (lineEnd < scanLen && bytes[lineEnd] !== 10 && bytes[lineEnd] !== 13) {
        lineEnd += 1;
      }
      const rawLine = decoder.decode(bytes.subarray(pos, lineEnd));
      let nextPos = lineEnd;
      let termLen = 0;
      const firstTermByte = nextPos < scanLen ? bytes[nextPos]! : 0;
      if (nextPos < scanLen) {
        if (bytes[nextPos] === 13 && nextPos + 1 < bytes.byteLength && bytes[nextPos + 1] === 10) {
          nextPos += 2;
          termLen = 2;
        } else {
          nextPos += 1;
          termLen = 1;
        }
      }
      if (/^\s*DATA\b/i.test(rawLine)) {
        const strictDm = /^DATA (ascii|binary|binary_compressed)$/i.exec(rawLine);
        if (!strictDm) {
          throw new Error('PCD DATA 头格式非法（拒绝尾随参数或空白）');
        }
        sawTerminator = true;
        dataMode = strictDm[1]!.toLowerCase();
        dataBodyOffset = nextPos;
        dataLineTermLen = termLen;
        dataLineFirstTermByte = firstTermByte;
        break;
      }
      // Three.js PCDLoader matches column-0 single-space /^POINTS (.*)/im etc.
      if (/^\s*POINTS\b/i.test(rawLine)) {
        if (points !== null) {
          throw new Error('PCD 头包含重复的 POINTS 声明');
        }
        const pm = /^POINTS (\d+)$/i.exec(rawLine);
        if (!pm) {
          throw new Error('PCD POINTS 声明格式非法');
        }
        const val = Number.parseInt(pm[1]!, 10);
        if (!Number.isFinite(val) || val < 0 || val > HARD_POINT_LIMIT) {
          throw new Error(`PCD 点数超出安全上限 (${val} > ${HARD_POINT_LIMIT})`);
        }
        points = val;
      }
      if (/^\s*WIDTH\b/i.test(rawLine)) {
        if (width !== null) {
          throw new Error('PCD 头包含重复的 WIDTH 声明');
        }
        const wm = /^WIDTH (\d+)$/i.exec(rawLine);
        if (!wm) {
          throw new Error('PCD WIDTH 声明格式非法');
        }
        const val = Number.parseInt(wm[1]!, 10);
        if (!Number.isFinite(val) || val < 0 || val > HARD_POINT_LIMIT) {
          throw new Error(`PCD WIDTH 无效 (${wm[1]})`);
        }
        width = val;
      }
      if (/^\s*HEIGHT\b/i.test(rawLine)) {
        if (height !== null) {
          throw new Error('PCD 头包含重复的 HEIGHT 声明');
        }
        const hm = /^HEIGHT (\d+)$/i.exec(rawLine);
        if (!hm) {
          throw new Error('PCD HEIGHT 声明格式非法');
        }
        const val = Number.parseInt(hm[1]!, 10);
        if (!Number.isFinite(val) || val < 0 || val > HARD_POINT_LIMIT) {
          throw new Error(`PCD HEIGHT 无效 (${hm[1]})`);
        }
        height = val;
      }
      pos = nextPos;
    }
    if (!sawTerminator && bytes.byteLength > MAX_ASCII_HEADER_BYTES) {
      throw new Error('PCD 文件头超出 64 KiB 安全上限');
    }
    if (width !== null && height !== null) {
      const total = width * height;
      if (!Number.isFinite(total) || total > HARD_POINT_LIMIT) {
        throw new Error(`PCD 点数超出安全上限 (${total} > ${HARD_POINT_LIMIT})`);
      }
    }
    if (dataMode === 'binary' || dataMode === 'binary_compressed') {
      // Three.js PCDLoader matches `/[\r\n]DATA\s(\S*)\s/i`, which breaks by 1 byte on CRLF
      // and shifts past trailing tokens. Enforce exact LF terminator & offset parity.
      if (dataLineTermLen !== 1 || dataLineFirstTermByte !== 10) {
        throw new Error(`PCD ${dataMode} 仅支持 LF 行尾以防解析偏移`);
      }
      const loaderMatch = /[\r\n]DATA\s(\S*)\s/i.exec(head);
      if (!loaderMatch || loaderMatch.index + loaderMatch[0].length !== dataBodyOffset) {
        throw new Error(`PCD ${dataMode} 头偏移校验失败`);
      }
      if (dataMode === 'binary_compressed') {
        if (dataBodyOffset < 0 || bytes.byteLength < dataBodyOffset + 8) {
          throw new Error('PCD binary_compressed 文件头不完整');
        }
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const compressedSize = view.getUint32(dataBodyOffset, true);
        const decompressedSize = view.getUint32(dataBodyOffset + 4, true);
        if (compressedSize > bytes.byteLength - dataBodyOffset - 8) {
          throw new Error('PCD binary_compressed 压缩体长度越界');
        }
        if (decompressedSize > MAX_TIER_A_ZIP_UNCOMPRESSED_BYTES) {
          throw new Error('PCD binary_compressed 解压体积超出安全上限 (160 MiB)');
        }
      }
    }
    return false;
  }
}

function centerGeometryWithFloat64(
  geometry: THREE.BufferGeometry,
  maxVertexLimit: number = MAX_TIER_A_VERTICES,
  computeNormals: boolean = true,
): Float64Bounds {
  const pos = geometry.getAttribute('position');
  if (!pos) return finalizeBounds({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 });
  if (pos.count > maxVertexLimit) {
    geometry.dispose();
    throw new Error(`模型顶点数超出安全上限 (${pos.count} > ${maxVertexLimit})`);
  }
  if (geometry.index && geometry.index.count > MAX_TIER_A_INDICES) {
    geometry.dispose();
    throw new Error(`模型索引数超出安全上限 (${geometry.index.count} > ${MAX_TIER_A_INDICES})`);
  }
  const bounds = computeBoundsFromFloat64Positions(pos.array);
  const shifted = shiftToLocalFloat32(pos.array, bounds.center);
  geometry.setAttribute('position', new THREE.BufferAttribute(shifted, 3));
  if (computeNormals && !geometry.getAttribute('normal')) geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return bounds;
}

function ensurePointAttributes(
  geometry: THREE.BufferGeometry,
  defaults?: { intensities?: Float32Array; classifications?: Float32Array; colors?: Float32Array },
): { hasRgb: boolean; hasIntensity: boolean; hasClassification: boolean } {
  const count = geometry.getAttribute('position')?.count ?? 0;
  let hasRgb = false;
  const col = geometry.getAttribute('color');
  if (col) {
    hasRgb = true;
    geometry.setAttribute('aColor', col);
  } else if (defaults?.colors) {
    hasRgb = true;
    geometry.setAttribute('aColor', new THREE.BufferAttribute(defaults.colors, 3));
  } else {
    const fill = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      fill[i * 3] = 0.68;
      fill[i * 3 + 1] = 0.78;
      fill[i * 3 + 2] = 0.92;
    }
    geometry.setAttribute('aColor', new THREE.BufferAttribute(fill, 3));
  }

  let hasIntensity = false;
  const intensityAttr = geometry.getAttribute('intensity');
  if (intensityAttr) {
    hasIntensity = true;
    geometry.setAttribute('aIntensity', intensityAttr);
  } else if (defaults?.intensities) {
    geometry.setAttribute('aIntensity', new THREE.BufferAttribute(defaults.intensities, 1));
    hasIntensity = true;
  } else {
    geometry.setAttribute('aIntensity', new THREE.BufferAttribute(new Float32Array(count).fill(0.75), 1));
  }

  let hasClassification = false;
  const clsAttr = geometry.getAttribute('classification');
  if (clsAttr) {
    hasClassification = true;
    geometry.setAttribute('aClass', clsAttr);
  } else if (defaults?.classifications) {
    hasClassification = true;
    geometry.setAttribute('aClass', new THREE.BufferAttribute(defaults.classifications, 1));
  } else {
    geometry.setAttribute('aClass', new THREE.BufferAttribute(new Float32Array(count), 1));
  }

  return { hasRgb, hasIntensity, hasClassification };
}

export function buildPointCloudSceneAsset(
  pc: ParsedPointCloud,
  name: string,
  material: THREE.Material,
): LoadedSceneAsset {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pc.positions, 3));
  geom.setAttribute('aColor', new THREE.BufferAttribute(pc.colors, 3));
  geom.setAttribute('aIntensity', new THREE.BufferAttribute(pc.intensities, 1));
  geom.setAttribute('aClass', new THREE.BufferAttribute(pc.classifications, 1));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  const pts = new THREE.Points(geom, material);
  pts.name = name;
  const root = new THREE.Group();
  root.add(pts);
  return {
    kind: 'pointcloud',
    root,
    bounds: pc.bounds,
    faceCount: 0,
    pointCount: pc.displayedPoints,
    totalSourcePoints: pc.totalPoints,
    parts: [{ name, object: pts }],
    pointMeta: {
      hasRgb: pc.hasRgb,
      hasIntensity: pc.hasIntensity,
      hasClassification: pc.hasClassification,
    },
  };
}

function centerObjectHierarchyFloat64(root: THREE.Group): {
  bounds: Float64Bounds;
  faceCount: number;
  parts: LoadedModelPart[];
} {
  root.updateMatrixWorld(true);
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const v = new THREE.Vector3();
  const parts: LoadedModelPart[] = [];
  let faceCount = 0;
  let totalVertices = 0;
  let totalIndices = 0;
  let limitError: Error | null = null;

  root.traverse((obj) => {
    if (limitError || !(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    if (parts.length >= MAX_TIER_A_MESHES) {
      limitError = new Error(`模型网格数量超出安全上限 (${MAX_TIER_A_MESHES})`);
      return;
    }
    totalVertices += pos.count;
    if (totalVertices > MAX_TIER_A_VERTICES) {
      limitError = new Error(`模型总顶点数超出安全上限 (${totalVertices} > ${MAX_TIER_A_VERTICES})`);
      return;
    }
    if (geom.index) {
      totalIndices += geom.index.count;
      if (totalIndices > MAX_TIER_A_INDICES) {
        limitError = new Error(`模型总索引数超出安全上限 (${totalIndices} > ${MAX_TIER_A_INDICES})`);
        return;
      }
    }
    parts.push({ name: obj.name || `零件 ${parts.length + 1}`, object: obj });
    faceCount += geom.index ? Math.floor(geom.index.count / 3) : Math.floor(pos.count / 3);
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      if (v.x < min.x) min.x = v.x;
      if (v.y < min.y) min.y = v.y;
      if (v.z < min.z) min.z = v.z;
      if (v.x > max.x) max.x = v.x;
      if (v.y > max.y) max.y = v.y;
      if (v.z > max.z) max.z = v.z;
    }
  });
  if (limitError) {
    disposeObjectHierarchy(root);
    throw limitError;
  }
  const bounds = finalizeBounds(min, max);
  root.position.set(-bounds.center.x, -bounds.center.y, -bounds.center.z);
  return { bounds, faceCount, parts };
}

export async function loadTierAModel(
  bytes: Uint8Array,
  ext: string,
  fileName: string,
  pointMaterial: THREE.Material,
  maxPoints = 2_000_000,
): Promise<LoadedSceneAsset> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  if (ext === 'stl') {
    validateStlBinaryBudget(bytes);
    const geom = new STLLoader().parse(buf);
    const bounds = centerGeometryWithFloat64(geom);
    const mesh = new THREE.Mesh(geom, makeDefaultMeshMaterial(Boolean(geom.getAttribute('color'))));
    mesh.name = fileName;
    const root = new THREE.Group();
    root.add(mesh);
    const posCount = geom.getAttribute('position')?.count ?? 0;
    return {
      kind: 'mesh',
      root,
      bounds,
      faceCount: Math.floor(posCount / 3),
      pointCount: posCount,
      totalSourcePoints: posCount,
      parts: [{ name: fileName, object: mesh }],
    };
  }

  if (ext === 'glb' || ext === 'gltf') {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      if (/^blob:/i.test(url)) return url;
      throw new Error('禁止加载外部或内联 URI 资源');
    });
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      new GLTFLoader(manager).parse(buf, '', (res) => resolve(res), (err) => reject(err));
    });
    const info = centerObjectHierarchyFloat64(gltf.scene);
    return {
      kind: 'mesh',
      root: gltf.scene,
      bounds: info.bounds,
      faceCount: info.faceCount,
      pointCount: 0,
      totalSourcePoints: 0,
      parts: info.parts,
    };
  }

  if (ext === 'obj') {
    const text = new TextDecoder('utf-8').decode(bytes);
    const group = new OBJLoader().parse(text);
    const seenMaterials = new Set<THREE.Material>();
    const seenTextures = new Set<THREE.Texture>();
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const oldMat = obj.material;
        if (Array.isArray(oldMat)) {
          for (const m of oldMat) disposeMaterialAndTextures(m, seenMaterials, seenTextures);
        } else {
          disposeMaterialAndTextures(oldMat, seenMaterials, seenTextures);
        }
        obj.material = makeDefaultMeshMaterial();
      }
    });
    const info = centerObjectHierarchyFloat64(group);
    return {
      kind: 'mesh',
      root: group,
      bounds: info.bounds,
      faceCount: info.faceCount,
      pointCount: 0,
      totalSourcePoints: 0,
      parts: info.parts,
    };
  }

  if (ext === '3mf') {
    validate3mfZipBudget(bytes);
    const group = new ThreeMFLoader().parse(buf);
    const info = centerObjectHierarchyFloat64(group);
    return {
      kind: 'mesh',
      root: group,
      bounds: info.bounds,
      faceCount: info.faceCount,
      pointCount: 0,
      totalSourcePoints: 0,
      parts: info.parts,
    };
  }

  if (ext === 'ply') {
    const headerHasFace = validateAsciiHeaderCount(bytes, 'ply');
    const geom = new PLYLoader().parse(buf);
    const posCount = geom.getAttribute('position')?.count ?? 0;
    const hasFaces = Boolean(
      (geom.index && geom.index.count > 0) || (headerHasFace && posCount > 0),
    );
    const pointLimit = Math.min(HARD_POINT_LIMIT, Math.max(maxPoints, 5_000_000));
    const bounds = centerGeometryWithFloat64(
      geom,
      hasFaces ? MAX_TIER_A_VERTICES : pointLimit,
      hasFaces,
    );
    const root = new THREE.Group();
    if (hasFaces) {
      const mesh = new THREE.Mesh(geom, makeDefaultMeshMaterial(Boolean(geom.getAttribute('color'))));
      mesh.name = fileName;
      root.add(mesh);
      return {
        kind: 'mesh',
        root,
        bounds,
        faceCount:
          geom.index && geom.index.count > 0
            ? Math.floor(geom.index.count / 3)
            : Math.floor(posCount / 3),
        pointCount: posCount,
        totalSourcePoints: posCount,
        parts: [{ name: fileName, object: mesh }],
      };
    }
    const meta = ensurePointAttributes(geom);
    const pts = new THREE.Points(geom, pointMaterial);
    pts.name = fileName;
    root.add(pts);
    const count = geom.getAttribute('position')?.count ?? 0;
    return {
      kind: 'pointcloud',
      root,
      bounds,
      faceCount: 0,
      pointCount: count,
      totalSourcePoints: count,
      parts: [{ name: fileName, object: pts }],
      pointMeta: meta,
    };
  }

  if (ext === 'pcd') {
    validateAsciiHeaderCount(bytes, 'pcd');
    const loaded = new PCDLoader().parse(buf);
    try {
      const geom = loaded.geometry;
      const pointLimit = Math.min(HARD_POINT_LIMIT, Math.max(maxPoints, 5_000_000));
      const bounds = centerGeometryWithFloat64(geom, pointLimit, false);
      const meta = ensurePointAttributes(geom);
      const pts = new THREE.Points(geom, pointMaterial);
      pts.name = fileName;
      const root = new THREE.Group();
      root.add(pts);
      const count = geom.getAttribute('position')?.count ?? 0;
      return {
        kind: 'pointcloud',
        root,
        bounds,
        faceCount: 0,
        pointCount: count,
        totalSourcePoints: count,
        parts: [{ name: fileName, object: pts }],
        pointMeta: meta,
      };
    } finally {
      const seenMaterials = new Set<THREE.Material>();
      const seenTextures = new Set<THREE.Texture>();
      const mat = loaded.material;
      if (Array.isArray(mat)) {
        for (const m of mat) disposeMaterialAndTextures(m, seenMaterials, seenTextures);
      } else {
        disposeMaterialAndTextures(mat, seenMaterials, seenTextures);
      }
    }
  }

  if (ext === 'xyz' || ext === 'pts') {
    const pc = parseXyzOrPts(bytes, ext === 'pts', maxPoints);
    return buildPointCloudSceneAsset(pc, fileName, pointMaterial);
  }

  throw new Error(`暂不支持的模型格式: .${ext}`);
}
