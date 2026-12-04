import {describe, it, expect} from 'vitest';
import {computeSpineCropRect} from './spineCropper';

describe('spineCropper', () => {
  it('computes upright crop dimensions with inward margin trim for vertical shelf spines', () => {
    const rect = computeSpineCropRect(
      [100, 200, 850, 260],
      'vertical',
      1200,
      900,
    );
    expect(rect).not.toBeNull();
    expect(rect?.rotate90Ccw).toBe(false);
    expect(rect?.targetHeight).toBe(320);
    expect(rect?.targetWidth).toBeGreaterThanOrEqual(20);
    expect(rect?.targetWidth).toBeLessThanOrEqual(68);
    // 2.5% inward horizontal trim on x=240..312 -> sx > 240 and sw < 72
    expect(rect?.sx).toBeGreaterThan(240);
    expect(rect?.sw).toBeLessThan(72);
  });

  it('flags 90-degree counterclockwise rotation for horizontally stacked book spines', () => {
    const rect = computeSpineCropRect(
      [420, 120, 485, 760],
      'horizontal',
      1200,
      900,
    );
    expect(rect).not.toBeNull();
    expect(rect?.rotate90Ccw).toBe(true);
    expect(rect?.targetHeight).toBe(320);
    expect(rect?.targetWidth).toBeGreaterThanOrEqual(20);
    expect(rect?.targetWidth).toBeLessThanOrEqual(68);
  });

  it('rejects face-out covers, square/wide regions, and tiny unreadable slivers', () => {
    // Explicit face-out cover orientation
    expect(
      computeSpineCropRect([100, 100, 800, 600], 'cover', 1000, 1000),
    ).toBeNull();

    // Wide 2:3 book front cover masquerading as vertical
    expect(
      computeSpineCropRect([100, 100, 700, 520], 'vertical', 1000, 1000),
    ).toBeNull();

    // Sub-10px sliver
    expect(
      computeSpineCropRect([100, 100, 400, 104], 'vertical', 1000, 1000),
    ).toBeNull();
  });
});
