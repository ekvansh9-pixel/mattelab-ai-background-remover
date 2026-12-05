import { describe, expect, it } from 'vitest';
import {
  computeSafeDimensions,
  MAX_FILE_SIZE_BYTES,
  validateImageFile,
} from '../utils/imageLoader';

describe('validateImageFile', () => {
  it('accepts JPG, JPEG, PNG, and WEBP files', () => {
    expect(validateImageFile({ name: 'photo.jpg', type: 'image/jpeg', size: 1024 })).toEqual({
      valid: true,
    });
    expect(validateImageFile({ name: 'photo.jpeg', type: 'image/jpeg', size: 1024 })).toEqual({
      valid: true,
    });
    expect(validateImageFile({ name: 'cutout.png', type: 'image/png', size: 2048 })).toEqual({
      valid: true,
    });
    expect(validateImageFile({ name: 'banner.webp', type: 'image/webp', size: 4096 })).toEqual({
      valid: true,
    });
  });

  it('rejects unsupported formats like SVG, GIF, or PDF', () => {
    const svg = validateImageFile({ name: 'icon.svg', type: 'image/svg+xml', size: 512 });
    expect(svg.valid).toBe(false);

    const pdf = validateImageFile({ name: 'doc.pdf', type: 'application/pdf', size: 512 });
    expect(pdf.valid).toBe(false);
  });

  it('rejects empty or oversized files', () => {
    expect(validateImageFile({ name: 'empty.png', type: 'image/png', size: 0 }).valid).toBe(false);
    expect(
      validateImageFile({ name: 'huge.jpg', type: 'image/jpeg', size: MAX_FILE_SIZE_BYTES + 1 }).valid
    ).toBe(false);
  });
});

describe('computeSafeDimensions', () => {
  it('preserves dimensions within safe 24MP / 8K bounds', () => {
    expect(computeSafeDimensions(4000, 3000)).toEqual({
      width: 4000,
      height: 3000,
      downscaled: false,
    });
  });

  it('proportionally downscales images exceeding 24MP ceiling', () => {
    const res = computeSafeDimensions(8000, 6000); // 48MP
    expect(res.downscaled).toBe(true);
    expect(res.width * res.height).toBeLessThanOrEqual(24_000_000);
    expect(res.width / res.height).toBeCloseTo(8000 / 6000, 2);
  });

  it('downscales ultra-wide panoramas exceeding 8192px edge', () => {
    const res = computeSafeDimensions(12000, 1000);
    expect(res.downscaled).toBe(true);
    expect(res.width).toBe(8192);
  });
});
