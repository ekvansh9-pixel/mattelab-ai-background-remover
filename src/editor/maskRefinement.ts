import type { MaskPatch, MaskRefinementSettings } from './types';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

/**
 * Separable O(W * H) sliding-window morphological dilation (isMax=true) or erosion (isMax=false).
 */
function morphSeparable(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number,
  isMax: boolean
): Uint8Array {
  if (radius <= 0) return src;
  const r = Math.min(radius, 32);
  const horiz = new Uint8Array(src.length);
  const deque = new Int32Array(width > height ? width : height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let head = 0;
    let tail = 0;
    for (let x = 0; x < width + r; x++) {
      if (x < width) {
        const val = src[row + x];
        while (tail > head) {
          const backVal = src[row + deque[tail - 1]];
          if (isMax ? backVal <= val : backVal >= val) tail--;
          else break;
        }
        deque[tail++] = x;
      }
      const outX = x - r;
      if (outX >= 0) {
        while (head < tail && deque[head] < outX - r) head++;
        horiz[row + outX] = src[row + deque[head]];
      }
    }
  }

  // Vertical pass
  const out = new Uint8Array(src.length);
  for (let x = 0; x < width; x++) {
    let head = 0;
    let tail = 0;
    for (let y = 0; y < height + r; y++) {
      if (y < height) {
        const val = horiz[y * width + x];
        while (tail > head) {
          const backVal = horiz[deque[tail - 1] * width + x];
          if (isMax ? backVal <= val : backVal >= val) tail--;
          else break;
        }
        deque[tail++] = y;
      }
      const outY = y - r;
      if (outY >= 0) {
        while (head < tail && deque[head] < outY - r) head++;
        out[outY * width + x] = horiz[deque[head] * width + x];
      }
    }
  }

  return out;
}

/**
 * Separable O(W * H) box blur using a sliding accumulator.
 */
function boxBlurSeparable(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  if (radius <= 0) return src;
  const r = Math.min(radius, 40);
  const horiz = new Uint8Array(src.length);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(r, width - 1); x++) {
      sum += src[row + x];
      count++;
    }
    for (let x = 0; x < width; x++) {
      horiz[row + x] = (sum / count + 0.5) | 0;
      const removeIdx = x - r;
      if (removeIdx >= 0) {
        sum -= src[row + removeIdx];
        count--;
      }
      const addIdx = x + r + 1;
      if (addIdx < width) {
        sum += src[row + addIdx];
        count++;
      }
    }
  }

  const out = new Uint8Array(src.length);
  for (let x = 0; x < width; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(r, height - 1); y++) {
      sum += horiz[y * width + x];
      count++;
    }
    for (let y = 0; y < height; y++) {
      out[y * width + x] = (sum / count + 0.5) | 0;
      const removeIdx = y - r;
      if (removeIdx >= 0) {
        sum -= horiz[removeIdx * width + x];
        count--;
      }
      const addIdx = y + r + 1;
      if (addIdx < height) {
        sum += horiz[addIdx * width + x];
        count++;
      }
    }
  }

  return out;
}

/**
 * 3-pass separable box blur approximating a true Gaussian blur on the alpha channel.
 */
function gaussianBlurMask(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  if (radius <= 0) return src;
  const r1 = Math.max(1, Math.round(radius * 0.55));
  const r2 = Math.max(1, Math.round(radius * 0.45));
  let cur = boxBlurSeparable(src, width, height, r1);
  cur = boxBlurSeparable(cur, width, height, r2);
  cur = boxBlurSeparable(cur, width, height, Math.max(1, Math.round(radius * 0.35)));
  return cur;
}

/**
 * Edge-aware fine detail & interior opacity preservation.
 * Only refines pixels in the transition band or near-opaque/near-zero noise,
 * locking solid subject interiors to 255 so original RGB remains 100% opaque.
 */
function applyEdgePreservation(
  mask: Uint8Array,
  sourceRgba: Uint8ClampedArray | null,
  width: number,
  height: number,
  amountPct: number
): Uint8Array {
  if (amountPct <= 0) return mask;
  const strength = Math.min(1, Math.max(0, amountPct / 100));
  const out = new Uint8Array(mask.length);

  // Interior opacity lock threshold: values >= 242..249 snap cleanly to 255
  // so model under-confidence never washes out opaque clothing or skin.
  const highSnap = Math.round(252 - strength * 10); // 252 -> 242
  const lowSnap = Math.round(3 + strength * 7); // 3 -> 10

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      const a = mask[idx];

      if (a >= highSnap) {
        out[idx] = 255;
        continue;
      }
      if (a <= lowSnap) {
        out[idx] = 0;
        continue;
      }

      // Soft-edge transition band: use local source luminance contrast to keep hair/fur crisp
      if (sourceRgba && x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        const pL = (idx - 1) * 4;
        const pR = (idx + 1) * 4;
        const pU = (idx - width) * 4;
        const pD = (idx + width) * 4;

        const lumL = 0.299 * sourceRgba[pL] + 0.587 * sourceRgba[pL + 1] + 0.114 * sourceRgba[pL + 2];
        const lumR = 0.299 * sourceRgba[pR] + 0.587 * sourceRgba[pR + 1] + 0.114 * sourceRgba[pR + 2];
        const lumU = 0.299 * sourceRgba[pU] + 0.587 * sourceRgba[pU + 1] + 0.114 * sourceRgba[pU + 2];
        const lumD = 0.299 * sourceRgba[pD] + 0.587 * sourceRgba[pD + 1] + 0.114 * sourceRgba[pD + 2];

        const edgeMag = Math.min(1, (Math.abs(lumL - lumR) + Math.abs(lumU - lumD)) / 90);
        // Where image has strong hair/edge detail, preserve subtle mid-alpha;
        // where gradient is flat, gently tighten contrast to reduce background halo.
        const flatTighten = (1 - edgeMag) * strength * 0.45;
        const norm = a / 255;
        const tightened = norm < 0.5
          ? norm * (1 - flatTighten)
          : 1 - (1 - norm) * (1 - flatTighten);
        out[idx] = clampByte(Math.round(tightened * 255));
      } else {
        out[idx] = a;
      }
    }
  }

  return out;
}

/**
 * Runs the non-destructive Photoshop-style mask refinement pipeline.
 * Operates strictly on the single-channel alpha mask; never mutates original RGB pixels.
 */
export function refineAlphaMask(
  baseMask: Uint8Array,
  width: number,
  height: number,
  settings: MaskRefinementSettings,
  sourceRgba: Uint8ClampedArray | null = null
): Uint8Array {
  if (baseMask.length !== width * height) {
    throw new Error('Mask length does not match image dimensions.');
  }

  let current: Uint8Array = baseMask;

  // 1. Shift Edge (Expand / Contract)
  const shift = Math.round(settings.shiftEdge);
  if (shift > 0) {
    current = morphSeparable(current, width, height, shift, true);
  } else if (shift < 0) {
    current = morphSeparable(current, width, height, -shift, false);
  }

  // 2. Smooth contour jaggies (blur + edge-preserving contrast restoration)
  const smoothR = Math.round(settings.smooth);
  if (smoothR > 0) {
    const blurred = boxBlurSeparable(current, width, height, smoothR);
    const smoothed = new Uint8Array(blurred.length);
    for (let i = 0; i < blurred.length; i++) {
      // S-curve contrast recovery to eliminate stair-stepping without blurring boundary
      const x = blurred[i] / 255;
      const y = x * x * (3 - 2 * x);
      smoothed[i] = clampByte(Math.round(y * 255));
    }
    current = smoothed;
  }

  // 3. Edge Preservation & Interior Opacity Lock
  if (settings.edgePreservation > 0) {
    current = applyEdgePreservation(
      current,
      sourceRgba,
      width,
      height,
      settings.edgePreservation
    );
  }

  // 4. Threshold & Mask Contrast
  if (settings.threshold !== 50 || settings.contrast > 0) {
    const midpoint = Math.max(0.02, Math.min(0.98, settings.threshold / 100));
    const slope = 1 + (Math.max(0, Math.min(100, settings.contrast)) / 100) * 14;
    const adjusted = new Uint8Array(current.length);
    for (let i = 0; i < current.length; i++) {
      const x = current[i] / 255;
      const y = (x - midpoint) * slope + 0.5;
      const clamped = y < 0 ? 0 : y > 1 ? 1 : y;
      adjusted[i] = clampByte(Math.round(clamped * 255));
    }
    current = adjusted;
  }

  // 5. Feather (Gaussian alpha softness)
  const featherR = Math.round(settings.feather);
  if (featherR > 0) {
    current = gaussianBlurMask(current, width, height, featherR);
  }

  // Return a dedicated array if no pass copied yet
  return current === baseMask ? baseMask.slice() : current;
}

/**
 * Applies the refined alpha mask onto the original decoded RGB pixels,
 * producing an unpremultiplied RGBA8 buffer.
 *
 * Guarantee: Every pixel with mask[i] === 255 (or > 240 even with decontamination on)
 * retains the EXACT original R, G, B values from originalRgba.
 */
export function buildMaskedRgba(
  originalRgba: Uint8ClampedArray,
  refinedMask: Uint8Array,
  width: number,
  height: number,
  decontaminateColors = false,
  decontaminateAmount = 60
): Uint8ClampedArray {
  const pixelCount = width * height;
  if (originalRgba.length !== pixelCount * 4 || refinedMask.length !== pixelCount) {
    throw new Error('Source RGBA and mask dimensions do not match.');
  }

  const out = new Uint8ClampedArray(originalRgba.length);

  if (!decontaminateColors || decontaminateAmount <= 0) {
    for (let i = 0; i < pixelCount; i++) {
      const p = i * 4;
      const a = refinedMask[i];
      out[p] = originalRgba[p];
      out[p + 1] = originalRgba[p + 1];
      out[p + 2] = originalRgba[p + 2];
      out[p + 3] = a;
    }
    return out;
  }

  // Optional Edge-Only Color Decontamination:
  // Step 1: Seed clean foreground colors ONLY from fully opaque subject pixels (alpha >= 242).
  const fgR = new Float32Array(pixelCount);
  const fgG = new Float32Array(pixelCount);
  const fgB = new Float32Array(pixelCount);
  const fgW = new Float32Array(pixelCount);

  for (let i = 0; i < pixelCount; i++) {
    if (refinedMask[i] >= 242) {
      const p = i * 4;
      fgR[i] = originalRgba[p];
      fgG[i] = originalRgba[p + 1];
      fgB[i] = originalRgba[p + 2];
      fgW[i] = 1;
    }
  }

  // Step 2: Propagate clean interior colors outward into semi-transparent hair/edge zones
  const tmpR = new Float32Array(pixelCount);
  const tmpG = new Float32Array(pixelCount);
  const tmpB = new Float32Array(pixelCount);
  const tmpW = new Float32Array(pixelCount);

  for (let pass = 0; pass < 4; pass++) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const idx = row + x;
        if (fgW[idx] > 0.99) {
          tmpR[idx] = fgR[idx];
          tmpG[idx] = fgG[idx];
          tmpB[idx] = fgB[idx];
          tmpW[idx] = fgW[idx];
          continue;
        }
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sw = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          const nRow = ny * width;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = nRow + nx;
            const w = fgW[nIdx];
            if (w > 0) {
              sr += fgR[nIdx] * w;
              sg += fgG[nIdx] * w;
              sb += fgB[nIdx] * w;
              sw += w;
            }
          }
        }
        if (sw > 0) {
          tmpR[idx] = sr / sw;
          tmpG[idx] = sg / sw;
          tmpB[idx] = sb / sw;
          tmpW[idx] = Math.min(1, sw / 4);
        }
      }
    }
    fgR.set(tmpR);
    fgG.set(tmpG);
    fgB.set(tmpB);
    fgW.set(tmpW);
  }

  // Step 3: Blend ONLY edge pixels (1 <= alpha <= 240).
  // Pixels with alpha > 240 keep 100% untouched original RGB!
  const strength = Math.min(1, Math.max(0, decontaminateAmount / 100));
  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    const a = refinedMask[i];

    if (a > 240 || a === 0 || fgW[i] <= 0.01) {
      out[p] = originalRgba[p];
      out[p + 1] = originalRgba[p + 1];
      out[p + 2] = originalRgba[p + 2];
      out[p + 3] = a;
      continue;
    }

    const edgeFactor = strength * (1 - a / 255);
    out[p] = clampByte(Math.round(originalRgba[p] * (1 - edgeFactor) + fgR[i] * edgeFactor));
    out[p + 1] = clampByte(Math.round(originalRgba[p + 1] * (1 - edgeFactor) + fgG[i] * edgeFactor));
    out[p + 2] = clampByte(Math.round(originalRgba[p + 2] * (1 - edgeFactor) + fgB[i] * edgeFactor));
    out[p + 3] = a;
  }

  return out;
}

/**
 * Paints a circular brush stroke segment onto a mutable mask buffer and returns the affected bounding box.
 */
export function paintMaskSegment(
  mask: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  hardnessPct: number,
  mode: 'add' | 'erase'
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const r = Math.max(1, radius);
  const targetVal = mode === 'add' ? 255 : 0;
  const hardness = Math.max(0, Math.min(1, hardnessPct / 100));
  const innerR = r * hardness;

  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const step = Math.max(1, r * 0.25);
  const steps = Math.max(1, Math.ceil(dist / step));

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = x0 + dx * t;
    const cy = y0 + dy * t;

    const bx0 = Math.max(0, Math.floor(cx - r));
    const bx1 = Math.min(width - 1, Math.ceil(cx + r));
    const by0 = Math.max(0, Math.floor(cy - r));
    const by1 = Math.min(height - 1, Math.ceil(cy + r));

    if (bx0 <= bx1 && by0 <= by1) {
      if (bx0 < minX) minX = bx0;
      if (bx1 > maxX) maxX = bx1;
      if (by0 < minY) minY = by0;
      if (by1 > maxY) maxY = by1;
    }

    for (let y = by0; y <= by1; y++) {
      const row = y * width;
      const py = y - cy;
      for (let x = bx0; x <= bx1; x++) {
        const px = x - cx;
        const d = Math.hypot(px, py);
        if (d > r) continue;

        let alphaWeight = 1;
        if (d > innerR && r > innerR) {
          const edgeT = (d - innerR) / (r - innerR);
          // Smoothstep falloff
          alphaWeight = 1 - edgeT * edgeT * (3 - 2 * edgeT);
        }

        const idx = row + x;
        const cur = mask[idx];
        const next = Math.round(cur + (targetVal - cur) * alphaWeight);
        mask[idx] = mode === 'add' ? Math.max(cur, next) : Math.min(cur, next);
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return { minX, minY, maxX, maxY };
}

export function extractMaskPatch(
  mask: Uint8Array,
  imgWidth: number,
  x: number,
  y: number,
  patchWidth: number,
  patchHeight: number
): Uint8Array {
  const patch = new Uint8Array(patchWidth * patchHeight);
  for (let row = 0; row < patchHeight; row++) {
    const srcStart = (y + row) * imgWidth + x;
    patch.set(mask.subarray(srcStart, srcStart + patchWidth), row * patchWidth);
  }
  return patch;
}

export function applyMaskPatch(
  mask: Uint8Array,
  imgWidth: number,
  patch: MaskPatch,
  direction: 'undo' | 'redo'
): void {
  const data = direction === 'undo' ? patch.before : patch.after;
  for (let row = 0; row < patch.height; row++) {
    const dstStart = (patch.y + row) * imgWidth + patch.x;
    mask.set(data.subarray(row * patch.width, (row + 1) * patch.width), dstStart);
  }
}

/**
 * Generates an ImageData for Photoshop-style B&W Alpha Matte preview or Ruby Overlay preview.
 */
export function renderMaskDiagnosticImageData(
  refinedMask: Uint8Array,
  originalRgba: Uint8ClampedArray | null,
  width: number,
  height: number,
  mode: 'bw' | 'ruby-overlay'
): ImageData {
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(pixelCount * 4);

  if (mode === 'bw') {
    for (let i = 0; i < pixelCount; i++) {
      const m = refinedMask[i];
      const p = i * 4;
      out[p] = m;
      out[p + 1] = m;
      out[p + 2] = m;
      out[p + 3] = 255;
    }
  } else {
    // Ruby Red overlay: masked-out background gets 55% crimson tint over original pixels
    for (let i = 0; i < pixelCount; i++) {
      const p = i * 4;
      const bgFactor = (1 - refinedMask[i] / 255) * 0.58;
      const r = originalRgba ? originalRgba[p] : 128;
      const g = originalRgba ? originalRgba[p + 1] : 128;
      const b = originalRgba ? originalRgba[p + 2] : 128;
      out[p] = clampByte(Math.round(r * (1 - bgFactor) + 225 * bgFactor));
      out[p + 1] = clampByte(Math.round(g * (1 - bgFactor) + 29 * bgFactor));
      out[p + 2] = clampByte(Math.round(b * (1 - bgFactor) + 72 * bgFactor));
      out[p + 3] = 255;
    }
  }

  if (typeof ImageData !== 'undefined') {
    return new ImageData(out, width, height);
  }
  return { data: out, width, height } as ImageData;
}
