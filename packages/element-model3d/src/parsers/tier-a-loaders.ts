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

function centerGeometryWithFloat64(geometry: THREE.BufferGeometry): Float64Bounds {
  const pos = geometry.getAttribute('position');
  if (!pos) return finalizeBounds({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 });
  const bounds = computeBoundsFromFloat64Positions(pos.array);
  const shifted = shiftToLocalFloat32(pos.array, bounds.center);
  geometry.setAttribute('position', new THREE.BufferAttribute(shifted, 3));
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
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

  const clsAttr = geometry.getAttribute('classification');
  if (clsAttr) {
    geometry.setAttribute('aClass', clsAttr);
  } else if (defaults?.classifications) {
    geometry.setAttribute('aClass', new THREE.BufferAttribute(defaults.classifications, 1));
  } else {
    geometry.setAttribute('aClass', new THREE.BufferAttribute(new Float32Array(count), 1));
  }

  return { hasRgb, hasIntensity, hasClassification: Boolean(clsAttr) };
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

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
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
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      new GLTFLoader().parse(buf, '', (res) => resolve(res), (err) => reject(err));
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
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.material = makeDefaultMeshMaterial();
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
    const geom = new PLYLoader().parse(buf);
    const bounds = centerGeometryWithFloat64(geom);
    const hasFaces = Boolean(geom.index && geom.index.count > 0);
    const root = new THREE.Group();
    if (hasFaces) {
      const mesh = new THREE.Mesh(geom, makeDefaultMeshMaterial(Boolean(geom.getAttribute('color'))));
      mesh.name = fileName;
      root.add(mesh);
      return {
        kind: 'mesh',
        root,
        bounds,
        faceCount: Math.floor((geom.index?.count ?? 0) / 3),
        pointCount: geom.getAttribute('position')?.count ?? 0,
        totalSourcePoints: geom.getAttribute('position')?.count ?? 0,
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
    const loaded = new PCDLoader().parse(buf);
    const geom = loaded.geometry;
    const bounds = centerGeometryWithFloat64(geom);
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
  }

  if (ext === 'xyz' || ext === 'pts') {
    const pc = parseXyzOrPts(bytes, ext === 'pts', maxPoints);
    return buildPointCloudSceneAsset(pc, fileName, pointMaterial);
  }

  throw new Error(`暂不支持的模型格式: .${ext}`);
}
