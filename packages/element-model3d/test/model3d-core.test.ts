import { describe, expect, test } from 'bun:test';
import {
  computeBoundsFromFloat64Positions,
  distanceFloat64,
  formatDimension,
  shiftToLocalFloat32,
} from '../src/float64-normalize.ts';
import { parseXyzOrPts } from '../src/parsers/xyz-pts.ts';
import {
  defaultUpAxisForExt,
  detectFileExtension,
  isTierBLazExtension,
  isTierCStepExtension,
} from '../src/model3d-types.ts';

describe('qipao.model3d Float64 normalization & parsers', () => {
  test('preserves sub-millimeter distance precision on large UTM coordinates', () => {
    const raw = [
      500000.0, 4000000.0, 120.0,
      500000.003, 4000000.004, 120.0,
    ];
    const bounds = computeBoundsFromFloat64Positions(raw);
    const local = shiftToLocalFloat32(raw, bounds.center);
    expect(Math.abs(local[0]!)).toBeLessThan(1);
    expect(Math.abs(local[1]!)).toBeLessThan(1);
    const d = distanceFloat64(
      { x: local[0]!, y: local[1]!, z: local[2]! },
      { x: local[3]!, y: local[4]!, z: local[5]! },
      bounds.center,
    );
    expect(d).toBeCloseTo(0.005, 5);
    expect(formatDimension(bounds.size.x)).toBe('0.0030');
  });

  test('parses PTS point cloud with header count, intensity, RGB and decimation', () => {
    const text = [
      '4',
      '500001.0 4000001.0 10.0 -500 255 0 0',
      '500002.0 4000001.0 11.0 500 0 255 0',
      '500001.0 4000002.0 12.0 1000 0 0 255',
      '500002.0 4000002.0 13.0 1500 255 255 255',
    ].join('\n');
    const pc = parseXyzOrPts(new TextEncoder().encode(text), true, 100);
    expect(pc.totalPoints).toBe(4);
    expect(pc.displayedPoints).toBe(4);
    expect(pc.hasRgb).toBe(true);
    expect(pc.hasIntensity).toBe(true);
    expect(pc.bounds.size.x).toBeCloseTo(1, 6);
    expect(pc.bounds.size.z).toBeCloseTo(3, 6);
    // Shifted close to origin
    expect(Math.abs(pc.positions[0]!)).toBeLessThan(2);
    expect(pc.colors[0]).toBeCloseTo(1, 4);
    expect(pc.colors[1]).toBeCloseTo(0, 4);
  });

  test('dispatches extensions to Tier A/B/C and default up axis cleanly', () => {
    expect(detectFileExtension('housing.step.qpe')).toBe('step');
    expect(detectFileExtension('scan.LAZ?download=1')).toBe('laz');
    expect(isTierCStepExtension('stp')).toBe(true);
    expect(isTierCStepExtension('stl')).toBe(false);
    expect(isTierBLazExtension('las')).toBe(true);
    expect(isTierBLazExtension('ply')).toBe(false);
    expect(defaultUpAxisForExt('glb')).toBe('y');
    expect(defaultUpAxisForExt('step')).toBe('z');
  });

  test('R32: rejects crafted PCD DATA binary_compressed header bombs before LZF allocation', async () => {
    const THREE = await import('three');
    const { loadTierAModel } = await import('../src/parsers/tier-a-loaders.ts');
    const mat = new THREE.PointsMaterial();
    try {
      const hdr = new TextEncoder().encode(
        '# .PCD v0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 1\nHEIGHT 1\nPOINTS 1\nDATA binary_compressed\n',
      );
      // 1. Truncated (missing 8-byte LE compressed/decompressed header)
      await expect(loadTierAModel(hdr, 'pcd', 'trunc.pcd', mat)).rejects.toThrow(/不完整/);

      // 2. Oversized decompressedSize (200 MiB > 160 MiB cap)
      const bomb = new Uint8Array(hdr.byteLength + 12);
      bomb.set(hdr, 0);
      const dv = new DataView(bomb.buffer);
      dv.setUint32(hdr.byteLength, 4, true);
      dv.setUint32(hdr.byteLength + 4, 200 * 1024 * 1024, true);
      await expect(loadTierAModel(bomb, 'pcd', 'bomb.pcd', mat)).rejects.toThrow(/160 MiB/);

      // 3. compressedSize exceeds remaining file bytes
      const badComp = new Uint8Array(hdr.byteLength + 10);
      badComp.set(hdr, 0);
      const dv2 = new DataView(badComp.buffer);
      dv2.setUint32(hdr.byteLength, 999, true);
      dv2.setUint32(hdr.byteLength + 4, 16, true);
      await expect(loadTierAModel(badComp, 'pcd', 'comp.pcd', mat)).rejects.toThrow(/越界/);

      // 4. R33: trailing token on DATA line bypass rejected
      const trail = new TextEncoder().encode(
        '# .PCD v0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 1\nHEIGHT 1\nPOINTS 1\nDATA binary_compressed DECOY1234\n\x00\x00\x00\x00\x00\x00\x00\x00',
      );
      await expect(loadTierAModel(trail, 'pcd', 'trail.pcd', mat)).rejects.toThrow(/DATA 头格式非法/);

      // 5. R33: CRLF terminator on DATA binary_compressed rejected (prevents PCDLoader off-by-1)
      const crlfHdr = new TextEncoder().encode(
        '# .PCD v0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 1\nHEIGHT 1\nPOINTS 1\nDATA binary_compressed\r\n',
      );
      const crlf = new Uint8Array(crlfHdr.byteLength + 8);
      crlf.set(crlfHdr, 0);
      await expect(loadTierAModel(crlf, 'pcd', 'crlf.pcd', mat)).rejects.toThrow(/LF 行尾/);

      // 6. R33: PLY zero-property huge-count element DoS rejected
      const plyBomb = new TextEncoder().encode(
        'ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nelement fake 500000\nend_header\n0\n',
      );
      await expect(loadTierAModel(plyBomb, 'ply', 'bomb.ply', mat)).rejects.toThrow(/零属性/);

      // 7. R34: PLY padded `end_header ` bypass rejected
      const plyPad = new TextEncoder().encode(
        'ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header \nelement vertex 99999999\nend_header\n0\n',
      );
      await expect(loadTierAModel(plyPad, 'ply', 'pad.ply', mat)).rejects.toThrow(/end_header/);

      // 8. R34: PCD hex WIDTH and negative WIDTH*HEIGHT bypasses rejected
      const pcdHex = new TextEncoder().encode(
        '# .PCD v0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 0x10000000\nHEIGHT 1\nDATA binary\n',
      );
      await expect(loadTierAModel(pcdHex, 'pcd', 'hex.pcd', mat)).rejects.toThrow(/WIDTH/);

      const pcdNeg = new TextEncoder().encode(
        '# .PCD v0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH -1\nHEIGHT -100000000\nDATA binary\n',
      );
      await expect(loadTierAModel(pcdNeg, 'pcd', 'neg.pcd', mat)).rejects.toThrow(/WIDTH/);

      // 9. R35: PCD tab/double-space POINTS bypass rejected
      const pcdTab = new TextEncoder().encode(
        '# .PCD v0.7\nFIELDS foo\nSIZE 4\nTYPE F\nCOUNT 1\nWIDTH 10\nHEIGHT 10\nPOINTS\t1\nDATA binary\n',
      );
      await expect(loadTierAModel(pcdTab, 'pcd', 'tab.pcd', mat)).rejects.toThrow(/POINTS/);

      // 10. R35: non-exact-length 85-byte fake binary STL rejected
      const fakeStl = new Uint8Array(85);
      fakeStl.set(new TextEncoder().encode('XXXXX'), 0);
      new DataView(fakeStl.buffer).setUint32(80, 100_000_000, true);
      await expect(loadTierAModel(fakeStl, 'stl', 'fake.stl', mat)).rejects.toThrow(/STL/);

      // 11. R35: non-indexed PLY point cloud skips allocating garbage `normal` attribute
      const plyPc = new TextEncoder().encode(
        'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 0 0\n0 1 0\n',
      );
      const pcAsset = await loadTierAModel(plyPc, 'ply', 'pc.ply', mat);
      const pts = pcAsset.root.children[0] as {
        geometry?: { getAttribute: (n: string) => unknown; dispose?: () => void };
      };
      expect(pts.geometry?.getAttribute('normal')).toBeUndefined();
      pts.geometry?.dispose?.();

      // 12. R36: PLY face property `r/g/b` and `diffuse_r` trigger non-indexed vertex pre-budget check
      const plyRgb = new TextEncoder().encode(
        'ply\nformat binary_little_endian 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 1000000\nproperty list uchar int vertex_indices\nproperty uchar r\nproperty uchar g\nproperty uchar b\nend_header\n',
      );
      await expect(loadTierAModel(plyRgb, 'ply', 'rgb.ply', mat)).rejects.toThrow(/非索引展开顶点数超出安全上限/);
      const plyDiffR = new TextEncoder().encode(
        'ply\nformat binary_little_endian 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 1000000\nproperty list uchar int vertex_indices\nproperty uchar diffuse_r\nend_header\n',
      );
      await expect(loadTierAModel(plyDiffR, 'ply', 'dr.ply', mat)).rejects.toThrow(/非索引展开顶点数超出安全上限/);

      // 13. R36: non-indexed per-face colored ASCII PLY is classified as mesh with normals and faceCount > 0
      const plyQuadColored = new TextEncoder().encode(
        'ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nproperty uchar r\nproperty uchar g\nproperty uchar b\nend_header\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n4 0 1 2 3 255 0 0\n',
      );
      const quadAsset = await loadTierAModel(plyQuadColored, 'ply', 'quad.ply', mat);
      expect(quadAsset.kind).toBe('mesh');
      expect(quadAsset.faceCount).toBe(2);
      const qMesh = quadAsset.root.children[0] as {
        geometry?: { getAttribute: (n: string) => unknown; dispose?: () => void };
      };
      expect(qMesh.geometry?.getAttribute('normal')).toBeDefined();
      qMesh.geometry?.dispose?.();

      // 14. R36: PCD CRLF `DATA binary` is rejected to prevent 1-byte shift corruption
      const pcdCrlf = new TextEncoder().encode(
        '# .PCD v0.7\r\nVERSION 0.7\r\nFIELDS x y z\r\nSIZE 4 4 4\r\nTYPE F F F\r\nCOUNT 1 1 1\r\nWIDTH 1\r\nHEIGHT 1\r\nPOINTS 1\r\nDATA binary\r\n123456789012',
      );
      await expect(loadTierAModel(pcdCrlf, 'pcd', 'crlf.pcd', mat)).rejects.toThrow(/LF/);

      // 15. R36: UTF-8 BOM-prefixed ASCII STL is accepted (not misclassified as binary)
      const bomStl = new TextEncoder().encode(
        '\uFEFFsolid tri\n  facet normal 0 0 1\n    outer loop\n      vertex 0 0 0\n      vertex 1 0 0\n      vertex 0 1 0\n    endloop\n  endfacet\nendsolid tri\n',
      );
      const stlAsset = await loadTierAModel(bomStl, 'stl', 'bom.stl', mat);
      expect(stlAsset.kind).toBe('mesh');
      expect(stlAsset.faceCount).toBe(1);

      // 16. R37: PLY trailing token after property name (`property uchar red pad`) still triggers budget check
      const plyPropPad = new TextEncoder().encode(
        'ply\nformat binary_little_endian 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 1000000\nproperty list uchar int vertex_indices\nproperty uchar red pad\nproperty uchar green pad\nproperty uchar blue pad\nend_header\n',
      );
      await expect(loadTierAModel(plyPropPad, 'ply', 'pad.ply', mat)).rejects.toThrow(/非索引展开顶点数超出安全上限/);

      // 17. R41: uniform-intensity XYZ/PTS point clouds normalize to neutral 0.75 (matching LAZ worker)
      const uniformXyz = new TextEncoder().encode('0 0 0 100\n1 0 0 100\n');
      const xyzAsset = await loadTierAModel(uniformXyz, 'xyz', 'uniform.xyz', mat);
      expect(xyzAsset.kind).toBe('pointcloud');
      const pcObj = xyzAsset.root.children[0] as {
        geometry?: {
          getAttribute: (n: string) => { array: Float32Array } | undefined;
          dispose?: () => void;
        };
      };
      const intAttr = pcObj.geometry?.getAttribute('aIntensity');
      expect(intAttr?.array[0]).toBeCloseTo(0.75, 5);
      expect(intAttr?.array[1]).toBeCloseTo(0.75, 5);
      pcObj.geometry?.dispose?.();

      // 18. R42: PTS 7-column NaN intensity does not skew uniform-intensity normalization
      const ptsNan = new TextEncoder().encode('2\n0 0 0 100 255 0 0\n1 1 1 NaN 0 255 0\n');
      const ptsAsset = await loadTierAModel(ptsNan, 'pts', 'nan-int.pts', mat);
      expect(ptsAsset.kind).toBe('pointcloud');
      const pcPts = ptsAsset.root.children[0] as {
        geometry?: {
          getAttribute: (n: string) => { array: Float32Array } | undefined;
          dispose?: () => void;
        };
      };
      const ptsInt = pcPts.geometry?.getAttribute('aIntensity');
      expect(ptsInt?.array[0]).toBeCloseTo(0.75, 5);
      expect(ptsInt?.array[1]).toBeCloseTo(0.75, 5);
      pcPts.geometry?.dispose?.();

      // 19. R43: XYZ mixed-column rows without valid intensity do not pollute min/max normalization
      const xyzMix = new TextEncoder().encode(
        '0 0 0 100\n1 0 0 200\n2 0 0\n3 0 0 NaN\n4 0 0 255 0 0\n',
      );
      const xyzMixAsset = await loadTierAModel(xyzMix, 'xyz', 'mix-int.xyz', mat);
      const pcMix = xyzMixAsset.root.children[0] as {
        geometry?: {
          getAttribute: (n: string) => { array: Float32Array } | undefined;
          dispose?: () => void;
        };
      };
      const mixInt = pcMix.geometry?.getAttribute('aIntensity');
      expect(mixInt?.array[0]).toBeCloseTo(0, 5);
      expect(mixInt?.array[1]).toBeCloseTo(1, 5);
      expect(mixInt?.array[2]).toBeCloseTo(0.75, 5);
      expect(mixInt?.array[3]).toBeCloseTo(0.75, 5);
      expect(mixInt?.array[4]).toBeCloseTo(0.75, 5);
      pcMix.geometry?.dispose?.();

      // 20. R44: Extreme ±1e308 / ±1e40 coordinates and intensities remain strictly finite
      const extremeXyz = new TextEncoder().encode('-1e308 0 0 -1e308\n1e308 0 0 1e308\n');
      const extAsset = await loadTierAModel(extremeXyz, 'xyz', 'extreme.xyz', mat);
      expect(Number.isFinite(extAsset.bounds.center.x)).toBe(true);
      expect(Number.isFinite(extAsset.bounds.size.x)).toBe(true);
      expect(Number.isFinite(extAsset.bounds.radius)).toBe(true);
      const pcExt = extAsset.root.children[0] as {
        geometry?: {
          getAttribute: (n: string) => { array: Float32Array } | undefined;
          dispose?: () => void;
        };
      };
      const extPos = pcExt.geometry?.getAttribute('position')?.array;
      const extInt = pcExt.geometry?.getAttribute('aIntensity')?.array;
      expect(extPos && Array.from(extPos).every((v) => Number.isFinite(v))).toBe(true);
      expect(extInt && Array.from(extInt).every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(
        true,
      );
      pcExt.geometry?.dispose?.();
    } finally {
      mat.dispose();
    }
  });
});
