import { describe, expect, it } from 'vitest';
import {
  buildExportFileName,
  computeBackgroundRect,
  computeCropForPreset,
  computeSubjectRect,
  resolvePixelCrop,
  sliceRgbaRegion,
} from '../editor/compositor';

describe('compositor geometry, crop & lossless slice helpers', () => {
  it('computes cover and contain rects accurately for custom backgrounds', () => {
    const coverWide = computeBackgroundRect(1600, 900, 1000, 1000, 'cover');
    expect(coverWide.height).toBe(1000);
    expect(coverWide.width).toBeGreaterThan(1000);
    expect(coverWide.x).toBeLessThan(0);

    const containWide = computeBackgroundRect(1600, 900, 1000, 1000, 'contain');
    expect(containWide.width).toBe(1000);
    expect(containWide.height).toBeCloseTo(562.5, 1);
    expect(containWide.y).toBeCloseTo(218.75, 1);
  });

  it('aligns foreground 1:1 in contain mode with zero offset and scale 1', () => {
    const rect = computeSubjectRect(1200, 800, 1200, 800, {
      fit: 'contain',
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    });
    expect(rect).toEqual({ x: 0, y: 0, width: 1200, height: 800 });
  });

  it('auto-frames subject bounds in cover mode and applies offsets', () => {
    const rect = computeSubjectRect(
      1000,
      1000,
      1000,
      1000,
      { fit: 'cover', scale: 1, offsetX: 0.1, offsetY: 0 },
      { x: 250, y: 250, width: 500, height: 500 }
    );
    expect(rect.width).toBeCloseTo(1800, 1);
    expect(rect.x).toBeCloseTo(-300, 1);
  });

  it('computes centered social aspect ratio crops without resampling', () => {
    const square = computeCropForPreset(1200, 896, '1:1');
    const px = resolvePixelCrop(1200, 896, square);
    expect(px.width).toBe(896);
    expect(px.height).toBe(896);
    expect(px.x).toBe(152);
    expect(px.y).toBe(0);

    const wide = computeCropForPreset(1200, 896, '16:9');
    const widePx = resolvePixelCrop(1200, 896, wide);
    expect(widePx.width).toBe(1200);
    expect(widePx.height).toBe(675);
  });

  it('slices exact RGBA pixel regions cleanly', () => {
    const src = new Uint8ClampedArray([
      1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255,
      10, 11, 12, 255, 13, 14, 15, 255, 16, 17, 18, 255,
    ]);
    const sliced = sliceRgbaRegion(src, 3, { x: 1, y: 0, width: 2, height: 2 });
    expect(Array.from(sliced)).toEqual([
      4, 5, 6, 255, 7, 8, 9, 255,
      13, 14, 15, 255, 16, 17, 18, 255,
    ]);
  });

  it('formats PNG export filenames cleanly', () => {
    expect(buildExportFileName('portrait.jpg', 'transparent')).toBe('portrait-transparent.png');
    expect(buildExportFileName('product.shot.webp', 'cutout')).toBe('product.shot-cutout.png');
  });
});
