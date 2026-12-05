import type { ExtractedColorProfile } from '../utils/colorProfile';
import { encodeLosslessRgbaPng } from '../utils/pngEncoder';
import { buildMaskedRgba, renderMaskDiagnosticImageData } from './maskRefinement';
import type {
  AspectRatioPresetId,
  BackgroundFit,
  CropConfig,
  EditSnapshot,
  GradientConfig,
  SubjectTransform,
  ViewMode,
} from './types';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PixelCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SubjectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const ASPECT_RATIO_PRESETS: readonly {
  id: AspectRatioPresetId;
  label: string;
  subtitle: string;
  ratio: number | null;
}[] = [
  { id: 'original', label: 'Original', subtitle: 'Source ratio', ratio: null },
  { id: '1:1', label: '1:1', subtitle: 'Square · Profile', ratio: 1 },
  { id: '4:5', label: '4:5', subtitle: 'Portrait Post', ratio: 4 / 5 },
  { id: '16:9', label: '16:9', subtitle: 'Widescreen', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', subtitle: 'Story · Reel', ratio: 9 / 16 },
  { id: '4:3', label: '4:3', subtitle: 'Editorial', ratio: 4 / 3 },
];

export function computeCropForPreset(
  sourceWidth: number,
  sourceHeight: number,
  preset: AspectRatioPresetId
): CropConfig {
  if (preset === 'original' || sourceWidth <= 0 || sourceHeight <= 0) {
    return { preset: 'original', x: 0, y: 0, width: 1, height: 1 };
  }

  const entry = ASPECT_RATIO_PRESETS.find((p) => p.id === preset);
  const targetRatio = entry?.ratio;
  if (!targetRatio) {
    return { preset: 'original', x: 0, y: 0, width: 1, height: 1 };
  }

  const srcRatio = sourceWidth / sourceHeight;
  let normW = 1;
  let normH = 1;

  if (srcRatio > targetRatio) {
    // Source is wider than target -> crop width
    normW = (sourceHeight * targetRatio) / sourceWidth;
    normH = 1;
  } else {
    // Source is taller than target -> crop height
    normW = 1;
    normH = sourceWidth / targetRatio / sourceHeight;
  }

  return {
    preset,
    x: (1 - normW) / 2,
    y: (1 - normH) / 2,
    width: normW,
    height: normH,
  };
}

export function resolvePixelCrop(
  sourceWidth: number,
  sourceHeight: number,
  crop: CropConfig
): PixelCropRect {
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const x = Math.max(0, Math.min(sourceWidth - 1, Math.round(crop.x * sourceWidth)));
  const y = Math.max(0, Math.min(sourceHeight - 1, Math.round(crop.y * sourceHeight)));
  const width = Math.max(1, Math.min(sourceWidth - x, Math.round(crop.width * sourceWidth)));
  const height = Math.max(1, Math.min(sourceHeight - y, Math.round(crop.height * sourceHeight)));
  return { x, y, width, height };
}

export function isFullFrameCrop(crop: CropConfig): boolean {
  return (
    crop.x <= 1e-4 &&
    crop.y <= 1e-4 &&
    crop.width >= 1 - 1e-4 &&
    crop.height >= 1 - 1e-4
  );
}

export function computeBackgroundRect(
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
  fit: BackgroundFit
): Rect {
  if (srcWidth <= 0 || srcHeight <= 0 || dstWidth <= 0 || dstHeight <= 0) {
    return { x: 0, y: 0, width: dstWidth, height: dstHeight };
  }

  if (fit === 'stretch') {
    return { x: 0, y: 0, width: dstWidth, height: dstHeight };
  }

  const srcRatio = srcWidth / srcHeight;
  const dstRatio = dstWidth / dstHeight;

  let drawWidth = dstWidth;
  let drawHeight = dstHeight;

  if (fit === 'cover') {
    if (srcRatio > dstRatio) {
      drawHeight = dstHeight;
      drawWidth = dstHeight * srcRatio;
    } else {
      drawWidth = dstWidth;
      drawHeight = dstWidth / srcRatio;
    }
  } else {
    if (srcRatio > dstRatio) {
      drawWidth = dstWidth;
      drawHeight = dstWidth / srcRatio;
    } else {
      drawHeight = dstHeight;
      drawWidth = dstHeight * srcRatio;
    }
  }

  return {
    x: (dstWidth - drawWidth) / 2,
    y: (dstHeight - drawHeight) / 2,
    width: drawWidth,
    height: drawHeight,
  };
}

export function detectSubjectBoundsFromMask(
  mask: Uint8Array,
  width: number,
  height: number
): SubjectBounds | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[row + x] > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

export function computeSubjectRect(
  fgWidth: number,
  fgHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  transform: SubjectTransform,
  subjectBounds: SubjectBounds | null = null
): Rect {
  const { fit, scale, offsetX, offsetY } = transform;

  let baseScale = 1;
  let centerAnchorX = fgWidth / 2;
  let centerAnchorY = fgHeight / 2;

  if (fit === 'contain') {
    baseScale = Math.min(canvasWidth / fgWidth, canvasHeight / fgHeight);
  } else if (fit === 'cover') {
    if (subjectBounds && subjectBounds.width > 0 && subjectBounds.height > 0) {
      const targetFill = 0.9;
      baseScale = Math.min(
        (canvasWidth * targetFill) / subjectBounds.width,
        (canvasHeight * targetFill) / subjectBounds.height
      );
      centerAnchorX = subjectBounds.x + subjectBounds.width / 2;
      centerAnchorY = subjectBounds.y + subjectBounds.height / 2;
    } else {
      baseScale = Math.max(canvasWidth / fgWidth, canvasHeight / fgHeight);
    }
  } else {
    baseScale = 1;
  }

  const finalScale = baseScale * Math.max(0.1, scale);
  const drawWidth = fgWidth * finalScale;
  const drawHeight = fgHeight * finalScale;

  const targetCenterX = canvasWidth / 2 + offsetX * canvasWidth;
  const targetCenterY = canvasHeight / 2 + offsetY * canvasHeight;

  return {
    x: targetCenterX - centerAnchorX * finalScale,
    y: targetCenterY - centerAnchorY * finalScale,
    width: drawWidth,
    height: drawHeight,
  };
}

export function isDefaultIdentityTransform(transform: SubjectTransform): boolean {
  return (
    transform.fit === 'contain' &&
    Math.abs(transform.scale - 1) < 1e-4 &&
    Math.abs(transform.offsetX) < 1e-4 &&
    Math.abs(transform.offsetY) < 1e-4
  );
}

/**
 * Maps a DOM pointer position on the displayed canvas element back into
 * exact source image pixel coordinates (accounting for crop & subject transform).
 */
export function clientPointToMaskPixel(
  clientX: number,
  clientY: number,
  canvasRect: DOMRect,
  sourceWidth: number,
  sourceHeight: number,
  crop: CropConfig,
  transform: SubjectTransform,
  subjectBounds: SubjectBounds | null,
  applySubjectTransform: boolean
): { x: number; y: number } {
  if (canvasRect.width <= 0 || canvasRect.height <= 0) {
    return { x: 0, y: 0 };
  }

  const pixelCrop = resolvePixelCrop(sourceWidth, sourceHeight, crop);
  const normX = (clientX - canvasRect.left) / canvasRect.width;
  const normY = (clientY - canvasRect.top) / canvasRect.height;

  const viewX = normX * pixelCrop.width;
  const viewY = normY * pixelCrop.height;

  if (!applySubjectTransform) {
    return {
      x: pixelCrop.x + viewX,
      y: pixelCrop.y + viewY,
    };
  }

  const rect = computeSubjectRect(
    pixelCrop.width,
    pixelCrop.height,
    pixelCrop.width,
    pixelCrop.height,
    transform,
    subjectBounds
      ? {
          x: subjectBounds.x - pixelCrop.x,
          y: subjectBounds.y - pixelCrop.y,
          width: subjectBounds.width,
          height: subjectBounds.height,
        }
      : null
  );

  return {
    x: pixelCrop.x + ((viewX - rect.x) / rect.width) * pixelCrop.width,
    y: pixelCrop.y + ((viewY - rect.y) / rect.height) * pixelCrop.height,
  };
}

export interface CompositionSources {
  /** Full uncropped source width */
  width: number;
  /** Full uncropped source height */
  height: number;
  originalImage: CanvasImageSource | null;
  originalRgba: Uint8ClampedArray | null;
  refinedMask: Uint8Array | null;
  maskedRgba: Uint8ClampedArray | null;
  foregroundBitmapCanvas: HTMLCanvasElement | null;
  backgroundImage: CanvasImageSource | null;
  backgroundImageWidth: number;
  backgroundImageHeight: number;
  subjectBounds: SubjectBounds | null;
  colorProfile: ExtractedColorProfile | null;
  canvasColorSpace: 'srgb' | 'display-p3';
}

function getContextWithColorSpace(
  canvas: HTMLCanvasElement,
  colorSpace: 'srgb' | 'display-p3'
): CanvasRenderingContext2D | null {
  try {
    return canvas.getContext('2d', { colorSpace });
  } catch {
    return canvas.getContext('2d');
  }
}

export function buildForegroundStagingCanvas(
  maskedRgba: Uint8ClampedArray,
  width: number,
  height: number,
  colorSpace: 'srgb' | 'display-p3',
  reuseCanvas?: HTMLCanvasElement | null
): HTMLCanvasElement {
  const staging = reuseCanvas ?? document.createElement('canvas');
  if (staging.width !== width) staging.width = width;
  if (staging.height !== height) staging.height = height;
  const ctx = getContextWithColorSpace(staging, colorSpace);
  if (ctx) {
    const imgData = new ImageData(new Uint8ClampedArray(maskedRgba), width, height);
    ctx.putImageData(imgData, 0, 0);
  }
  return staging;
}

function drawLinearGradientBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  gradient: GradientConfig
): void {
  const rad = ((gradient.angle - 90) * Math.PI) / 180;
  const cx = width / 2;
  const cy = height / 2;
  const halfLen = (Math.abs(width * Math.cos(rad)) + Math.abs(height * Math.sin(rad))) / 2;
  const dx = Math.cos(rad) * halfLen;
  const dy = Math.sin(rad) * halfLen;

  const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  grad.addColorStop(0, gradient.from);
  grad.addColorStop(1, gradient.to);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Renders the composed foreground + background (or B&W/Ruby mask view) onto a target canvas.
 * When `ignoreCrop` is true (e.g. inside interactive Crop tool mode), renders full source bounds.
 */
export function renderCompositionToCanvas(
  canvas: HTMLCanvasElement,
  sources: CompositionSources,
  edit: EditSnapshot,
  viewMode: ViewMode = 'result',
  renderWidth?: number,
  renderHeight?: number,
  ignoreCrop = false
): void {
  if (sources.width <= 0 || sources.height <= 0) return;

  const pixelCrop = ignoreCrop
    ? { x: 0, y: 0, width: sources.width, height: sources.height }
    : resolvePixelCrop(sources.width, sources.height, edit.crop);

  const dstW = renderWidth ?? pixelCrop.width;
  const dstH = renderHeight ?? pixelCrop.height;
  if (dstW <= 0 || dstH <= 0) return;

  if (canvas.width !== dstW) canvas.width = dstW;
  if (canvas.height !== dstH) canvas.height = dstH;

  const ctx = getContextWithColorSpace(canvas, sources.canvasColorSpace);
  if (!ctx) return;

  ctx.clearRect(0, 0, dstW, dstH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Diagnostic Alpha Views (B&W Alpha Matte or Ruby Red Mask Overlay)
  if ((viewMode === 'mask-bw' || viewMode === 'mask-overlay') && sources.refinedMask) {
    const diag = renderMaskDiagnosticImageData(
      sources.refinedMask,
      sources.originalRgba,
      sources.width,
      sources.height,
      viewMode === 'mask-bw' ? 'bw' : 'ruby-overlay'
    );
    const staging = document.createElement('canvas');
    staging.width = diag.width;
    staging.height = diag.height;
    const sctx = getContextWithColorSpace(staging, sources.canvasColorSpace);
    if (sctx) {
      sctx.putImageData(diag, 0, 0);
      ctx.drawImage(
        staging,
        pixelCrop.x,
        pixelCrop.y,
        pixelCrop.width,
        pixelCrop.height,
        0,
        0,
        dstW,
        dstH
      );
    }
    return;
  }

  // Restore Original view
  if (edit.background.mode === 'original' && sources.originalImage) {
    ctx.drawImage(
      sources.originalImage,
      pixelCrop.x,
      pixelCrop.y,
      pixelCrop.width,
      pixelCrop.height,
      0,
      0,
      dstW,
      dstH
    );
    return;
  }

  // 1. Background layer
  if (edit.background.mode === 'color') {
    ctx.fillStyle = edit.background.color;
    ctx.fillRect(0, 0, dstW, dstH);
  } else if (edit.background.mode === 'gradient') {
    drawLinearGradientBackground(ctx, dstW, dstH, edit.background.gradient);
  } else if (
    edit.background.mode === 'image' &&
    sources.backgroundImage &&
    sources.backgroundImageWidth > 0 &&
    sources.backgroundImageHeight > 0
  ) {
    const bgRect = computeBackgroundRect(
      sources.backgroundImageWidth,
      sources.backgroundImageHeight,
      dstW,
      dstH,
      edit.background.imageFit
    );
    ctx.drawImage(
      sources.backgroundImage,
      bgRect.x,
      bgRect.y,
      bgRect.width,
      bgRect.height
    );
  }

  // 2. Foreground subject layer (original RGB + refined alpha mask)
  if (sources.foregroundBitmapCanvas) {
    const relativeBounds = sources.subjectBounds
      ? {
          x: Math.max(0, sources.subjectBounds.x - pixelCrop.x),
          y: Math.max(0, sources.subjectBounds.y - pixelCrop.y),
          width: Math.min(pixelCrop.width, sources.subjectBounds.width),
          height: Math.min(pixelCrop.height, sources.subjectBounds.height),
        }
      : null;

    const fgRect = computeSubjectRect(
      pixelCrop.width,
      pixelCrop.height,
      dstW,
      dstH,
      edit.transform,
      relativeBounds
    );
    ctx.drawImage(
      sources.foregroundBitmapCanvas,
      pixelCrop.x,
      pixelCrop.y,
      pixelCrop.width,
      pixelCrop.height,
      fgRect.x,
      fgRect.y,
      fgRect.width,
      fgRect.height
    );
  }
}

/**
 * Slices a bit-exact sub-rectangle from raw RGBA8 bytes (zero resampling).
 */
export function sliceRgbaRegion(
  rgba: Uint8ClampedArray,
  srcWidth: number,
  crop: PixelCropRect
): Uint8ClampedArray {
  if (crop.x === 0 && crop.y === 0 && crop.width === srcWidth) {
    const total = crop.width * crop.height * 4;
    return rgba.length === total ? rgba : rgba.subarray(0, total);
  }
  const out = new Uint8ClampedArray(crop.width * crop.height * 4);
  const rowBytes = crop.width * 4;
  for (let row = 0; row < crop.height; row++) {
    const srcOffset = ((crop.y + row) * srcWidth + crop.x) * 4;
    out.set(rgba.subarray(srcOffset, srcOffset + rowBytes), row * rowBytes);
  }
  return out;
}

/**
 * Exports a lossless PNG at full cropped/original resolution.
 */
export async function exportCompositionAsPng(
  sources: CompositionSources,
  edit: EditSnapshot
): Promise<Blob> {
  const { width, height, originalRgba, refinedMask } = sources;
  const pixelCrop = resolvePixelCrop(width, height, edit.crop);

  // Direct bit-exact path: transparent cutout with identity transform (with or without crop)
  if (
    edit.background.mode === 'transparent' &&
    isDefaultIdentityTransform(edit.transform) &&
    originalRgba &&
    refinedMask
  ) {
    const fullRgba =
      sources.maskedRgba ??
      buildMaskedRgba(
        originalRgba,
        refinedMask,
        width,
        height,
        edit.refinement.decontaminateColors,
        edit.refinement.decontaminateAmount
      );
    const sliced = sliceRgbaRegion(fullRgba, width, pixelCrop);
    return encodeLosslessRgbaPng(
      sliced,
      pixelCrop.width,
      pixelCrop.height,
      sources.colorProfile
    );
  }

  // Transformed or background-replaced composition path
  const exportCanvas = document.createElement('canvas');
  renderCompositionToCanvas(
    exportCanvas,
    sources,
    edit,
    'result',
    pixelCrop.width,
    pixelCrop.height,
    false
  );
  const ctx = getContextWithColorSpace(exportCanvas, sources.canvasColorSpace);
  if (ctx) {
    const imgData = ctx.getImageData(0, 0, pixelCrop.width, pixelCrop.height);
    return encodeLosslessRgbaPng(
      imgData.data,
      pixelCrop.width,
      pixelCrop.height,
      sources.colorProfile
    );
  }

  return new Promise((resolve, reject) => {
    exportCanvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to export PNG from canvas.'));
      },
      'image/png'
    );
  });
}

export async function exportTransparentCutoutPng(
  sources: CompositionSources,
  edit: EditSnapshot
): Promise<Blob> {
  const { width, height, originalRgba, refinedMask } = sources;
  if (!originalRgba || !refinedMask) {
    throw new Error('No source pixels or mask available for export.');
  }
  const pixelCrop = resolvePixelCrop(width, height, edit.crop);
  const fullRgba =
    sources.maskedRgba ??
    buildMaskedRgba(
      originalRgba,
      refinedMask,
      width,
      height,
      edit.refinement.decontaminateColors,
      edit.refinement.decontaminateAmount
    );
  const sliced = sliceRgbaRegion(fullRgba, width, pixelCrop);
  return encodeLosslessRgbaPng(
    sliced,
    pixelCrop.width,
    pixelCrop.height,
    sources.colorProfile
  );
}

export function buildExportFileName(originalName: string, suffix = 'cutout'): string {
  const baseOnly = originalName.split(/[/\\]/).pop() ?? 'image';
  const withoutExt = baseOnly.replace(/\.[^.]+$/, '');
  const sanitized = withoutExt.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[._]+/, '') || 'image';
  const safeSuffix = suffix.replace(/[^a-zA-Z0-9_-]+/g, '') || 'cutout';
  return `${sanitized}-${safeSuffix}.png`;
}
