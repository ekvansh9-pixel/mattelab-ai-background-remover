import { describe, expect, it } from 'vitest';
import {
  applyMaskPatch,
  buildMaskedRgba,
  extractMaskPatch,
  paintMaskSegment,
  refineAlphaMask,
} from '../editor/maskRefinement';
import { DEFAULT_MASK_REFINEMENT } from '../editor/types';

describe('maskRefinement & RGB pixel preservation', () => {
  it('preserves 100% bit-exact original RGB pixels when decontamination is disabled', () => {
    const w = 4;
    const h = 4;
    const orig = new Uint8ClampedArray(w * h * 4);
    const mask = new Uint8Array(w * h);

    for (let i = 0; i < w * h; i++) {
      orig[i * 4] = (i * 17) % 256;
      orig[i * 4 + 1] = (i * 53 + 40) % 256;
      orig[i * 4 + 2] = (i * 97 + 10) % 256;
      orig[i * 4 + 3] = 255;
      mask[i] = i < 4 ? 0 : i < 10 ? 128 : 255;
    }

    const out = buildMaskedRgba(orig, mask, w, h, false, 0);
    for (let i = 0; i < w * h; i++) {
      expect(out[i * 4]).toBe(orig[i * 4]);
      expect(out[i * 4 + 1]).toBe(orig[i * 4 + 1]);
      expect(out[i * 4 + 2]).toBe(orig[i * 4 + 2]);
      expect(out[i * 4 + 3]).toBe(mask[i]);
    }
  });

  it('restricts optional edge color decontamination strictly to edge pixels (1..240) and leaves opaque RGB untouched', () => {
    const w = 8;
    const h = 8;
    const orig = new Uint8ClampedArray(w * h * 4);
    const mask = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const p = i * 4;
        if (x < 4) {
          // Opaque subject interior: vivid saturated coral red
          orig[p] = 240;
          orig[p + 1] = 35;
          orig[p + 2] = 60;
          orig[p + 3] = 255;
          mask[i] = 255;
        } else if (x === 4) {
          // Semi-transparent edge pixel contaminated by green screen bleed
          orig[p] = 40;
          orig[p + 1] = 220;
          orig[p + 2] = 60;
          orig[p + 3] = 255;
          mask[i] = 100;
        } else {
          // Transparent background
          orig[p] = 0;
          orig[p + 1] = 255;
          orig[p + 2] = 0;
          orig[p + 3] = 255;
          mask[i] = 0;
        }
      }
    }

    const out = buildMaskedRgba(orig, mask, w, h, true, 80);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const p = i * 4;
        if (x < 4) {
          // Opaque subject RGB MUST be 100% bit-exact
          expect(out[p]).toBe(240);
          expect(out[p + 1]).toBe(35);
          expect(out[p + 2]).toBe(60);
          expect(out[p + 3]).toBe(255);
        } else if (x === 4) {
          // Edge pixel should shift toward clean coral red (higher R, lower G)
          expect(out[p]).toBeGreaterThan(orig[p]);
          expect(out[p + 1]).toBeLessThan(orig[p + 1]);
          expect(out[p + 3]).toBe(100);
        }
      }
    }
  });

  it('supports morphological expand/contract, threshold, contrast, smooth, and feather on the mask', () => {
    const w = 11;
    const h = 11;
    const base = new Uint8Array(w * h);
    base[5 * w + 5] = 255;

    const expanded = refineAlphaMask(base, w, h, {
      ...DEFAULT_MASK_REFINEMENT,
      edgePreservation: 0,
      shiftEdge: 1,
    });
    expect(expanded[4 * w + 4]).toBe(255);
    expect(expanded[6 * w + 6]).toBe(255);
    expect(expanded[0]).toBe(0);

    const contracted = refineAlphaMask(expanded, w, h, {
      ...DEFAULT_MASK_REFINEMENT,
      edgePreservation: 0,
      shiftEdge: -1,
    });
    expect(contracted[5 * w + 5]).toBe(255);
    expect(contracted[4 * w + 4]).toBe(0);

    const feathered = refineAlphaMask(expanded, w, h, {
      ...DEFAULT_MASK_REFINEMENT,
      edgePreservation: 0,
      feather: 2,
    });
    expect(feathered[5 * w + 5]).toBeGreaterThan(0);
    expect(feathered[3 * w + 5]).toBeGreaterThan(0);
    expect(feathered[3 * w + 5]).toBeLessThan(255);
  });

  it('paints manual brush strokes and restores exact bytes with undo/redo patches', () => {
    const w = 16;
    const h = 16;
    const mask = new Uint8Array(w * h);
    const beforeMask = mask.slice();

    const box = paintMaskSegment(mask, w, h, 4, 4, 10, 4, 2, 100, 'add');
    expect(box).not.toBeNull();
    expect(mask[4 * w + 7]).toBe(255);

    const bw = box!.maxX - box!.minX + 1;
    const bh = box!.maxY - box!.minY + 1;
    const patch = {
      x: box!.minX,
      y: box!.minY,
      width: bw,
      height: bh,
      before: extractMaskPatch(beforeMask, w, box!.minX, box!.minY, bw, bh),
      after: extractMaskPatch(mask, w, box!.minX, box!.minY, bw, bh),
    };

    applyMaskPatch(mask, w, patch, 'undo');
    expect(mask[4 * w + 7]).toBe(0);

    applyMaskPatch(mask, w, patch, 'redo');
    expect(mask[4 * w + 7]).toBe(255);
  });
});
