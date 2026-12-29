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
});
