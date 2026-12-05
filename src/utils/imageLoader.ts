import { extractColorProfile, type ExtractedColorProfile } from './colorProfile';

export const ACCEPTED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ACCEPTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;
export const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_SAFE_PIXELS = 24_000_000; // 24 MP safe browser canvas ceiling
export const MAX_SAFE_DIMENSION = 8192; // 8K max edge

export type FileValidationResult =
  | { valid: true }
  | { valid: false; error: string };

export function validateImageFile(file: Pick<File, 'name' | 'type' | 'size'>): FileValidationResult {
  if (!file) {
    return { valid: false, error: 'No file selected.' };
  }
  if (file.size === 0) {
    return { valid: false, error: 'The selected file is empty.' };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `Image is ${mb} MB, which exceeds the 50 MB browser memory limit.`,
    };
  }

  const lowerName = file.name.toLowerCase();
  const hasValidExtension = ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const hasValidMime = ACCEPTED_MIME_TYPES.includes(
    file.type.toLowerCase() as (typeof ACCEPTED_MIME_TYPES)[number]
  );

  if (!hasValidMime && !hasValidExtension) {
    return {
      valid: false,
      error: 'Unsupported format. Please upload a JPG, JPEG, PNG, or WEBP image.',
    };
  }

  return { valid: true };
}

/**
 * Inspects actual binary magic bytes to block spoofed files (e.g., SVG/HTML renamed to .png).
 */
export async function validateImageMagicBytes(blob: Blob): Promise<FileValidationResult> {
  if (blob.size < 12) {
    return { valid: false, error: 'File is too small or corrupted to be a valid image.' };
  }

  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());

  // JPEG: FF D8 FF
  const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const isPng =
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a;

  // WEBP: "RIFF" .... "WEBP"
  const isWebp =
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46 &&
    header[8] === 0x57 &&
    header[9] === 0x45 &&
    header[10] === 0x42 &&
    header[11] === 0x50;

  if (!isJpeg && !isPng && !isWebp) {
    return {
      valid: false,
      error: 'Invalid or spoofed image header. Only genuine JPG, PNG, and WEBP binaries are allowed.',
    };
  }

  return { valid: true };
}

export interface PreparedImage {
  originalWidth: number;
  originalHeight: number;
  processingWidth: number;
  processingHeight: number;
  processingBlob: Blob;
  wasDownscaledForSafety: boolean;
}

export function computeSafeDimensions(
  width: number,
  height: number,
  maxPixels = MAX_SAFE_PIXELS,
  maxDimension = MAX_SAFE_DIMENSION
): { width: number; height: number; downscaled: boolean } {
  if (width <= 0 || height <= 0) {
    throw new Error('Image has invalid zero dimensions.');
  }

  let scale = 1;
  const maxEdge = Math.max(width, height);
  if (maxEdge > maxDimension) {
    scale = Math.min(scale, maxDimension / maxEdge);
  }

  const totalPixels = width * height;
  if (totalPixels * scale * scale > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / totalPixels));
  }

  if (scale >= 1) {
    return { width, height, downscaled: false };
  }

  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    downscaled: true,
  };
}

export async function loadBitmapFromBlob(blob: Blob): Promise<ImageBitmap> {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(blob);
  }
  throw new Error('Browser does not support ImageBitmap decoding.');
}

export async function getImageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    const dims = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dims;
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image dimensions.'));
    };
    img.src = url;
  });
}

export async function prepareImageForSegmentation(blob: Blob): Promise<PreparedImage> {
  const { width: originalWidth, height: originalHeight } = await getImageDimensions(blob);
  const safe = computeSafeDimensions(originalWidth, originalHeight);

  if (!safe.downscaled) {
    return {
      originalWidth,
      originalHeight,
      processingWidth: originalWidth,
      processingHeight: originalHeight,
      processingBlob: blob,
      wasDownscaledForSafety: false,
    };
  }

  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = safe.width;
    canvas.height = safe.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not allocate 2D canvas context for large image resize.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, safe.width, safe.height);

    const resizedBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Failed to encode downscaled image.'));
        },
        'image/png'
      );
    });

    return {
      originalWidth,
      originalHeight,
      processingWidth: safe.width,
      processingHeight: safe.height,
      processingBlob: resizedBlob,
      wasDownscaledForSafety: true,
    };
  } finally {
    bitmap.close();
  }
}

export function formatDimensions(width: number, height: number): string {
  return `${width.toLocaleString()} × ${height.toLocaleString()} px`;
}

export interface DecodedSourceImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  colorProfile: ExtractedColorProfile;
  canvasColorSpace: 'srgb' | 'display-p3';
}

async function createUntouchedBitmap(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });
  } catch {
    return createImageBitmap(blob);
  }
}

/**
 * Decodes the source image into raw RGBA pixels without lossy recompression,
 * preserving bit-exact source RGB values and extracting any embedded ICC profile.
 */
export async function decodeSourceImagePixels(
  blob: Blob,
  targetWidth?: number,
  targetHeight?: number
): Promise<DecodedSourceImage> {
  const [colorProfile, bitmap] = await Promise.all([
    extractColorProfile(blob),
    createUntouchedBitmap(blob),
  ]);

  try {
    const width = targetWidth ?? bitmap.width;
    const height = targetHeight ?? bitmap.height;
    const isP3 = /display\s*p3/i.test(colorProfile.profileLabel);
    const canvasColorSpace: 'srgb' | 'display-p3' = isP3 ? 'display-p3' : 'srgb';

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d', {
        colorSpace: canvasColorSpace,
        willReadFrequently: true,
      });
    } catch {
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }

    if (!ctx) {
      throw new Error('Could not allocate 2D canvas context to decode source pixels.');
    }

    if (width !== bitmap.width || height !== bitmap.height) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);

    return {
      width,
      height,
      rgba: imageData.data,
      colorProfile,
      canvasColorSpace,
    };
  } finally {
    bitmap.close();
  }
}
