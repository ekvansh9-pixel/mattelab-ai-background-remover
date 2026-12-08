import { preload, segmentForeground, type Config } from '@imgly/background-removal';
import {
  SegmentationError,
  type ComputeDevice,
  type ModelDescriptor,
  type SegmentationInput,
  type SegmentationOptions,
  type SegmentationOutput,
  type SegmentationProgress,
  type SegmentationProvider,
} from '../types';

type ImglyModelVariant = 'isnet_fp16' | 'isnet_quint8';

const CDN_PUBLIC_PATH = 'https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/';

const IMGLY_MODELS: readonly ModelDescriptor[] = [
  {
    id: 'isnet_fp16',
    label: 'IS-Net FP16 · Studio Quality',
    shortLabel: 'Studio FP16',
    description: 'Half-precision neural matting (~84 MB). Best for hair, fur, translucent edges, and fine clothing.',
    approxSizeMb: 84,
    precision: 'fp16',
    default: true,
  },
  {
    id: 'isnet_quint8',
    label: 'IS-Net INT8 · Fast Mode',
    shortLabel: 'Fast INT8',
    description: '8-bit quantized model (~42 MB). Faster download and lower memory footprint.',
    approxSizeMb: 42,
    precision: 'int8',
  },
];

let cachedAssetResolution: Promise<{ publicPath: string; source: 'local' | 'cdn' }> | null = null;

async function resolveAssetPublicPath(): Promise<{ publicPath: string; source: 'local' | 'cdn' }> {
  if (cachedAssetResolution) {
    return cachedAssetResolution;
  }

  cachedAssetResolution = (async () => {
    if (typeof window === 'undefined') {
      return { publicPath: CDN_PUBLIC_PATH, source: 'cdn' as const };
    }

    const baseUrl = import.meta.env.BASE_URL ?? '/';
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const localPublicPath = `${window.location.origin}${normalizedBase}models/imgly/`;

    try {
      const response = await fetch(`${localPublicPath}resources.json`, { cache: 'force-cache' });
      if (response.ok) {
        return { publicPath: localPublicPath, source: 'local' as const };
      }
    } catch {
      // Fall through to CDN if local models are not present
    }

    return { publicPath: CDN_PUBLIC_PATH, source: 'cdn' as const };
  })();

  return cachedAssetResolution;
}

export async function supportsWebGPU(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } };
  if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') {
    return false;
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function normalizeModelId(modelId?: string): ImglyModelVariant {
  if (modelId === 'isnet_quint8') return 'isnet_quint8';
  return 'isnet_fp16';
}

function createProgressTracker(onProgress?: (p: SegmentationProgress) => void) {
  const chunkTotals = new Map<string, { loaded: number; total: number }>();
  let maxReported = 4;

  return (key: string, current: number, total: number) => {
    if (!onProgress) return;

    if (key.startsWith('fetch:')) {
      chunkTotals.set(key, {
        loaded: Math.max(0, current),
        total: Math.max(1, total),
      });

      let bytesLoaded = 0;
      let bytesTotal = 0;
      for (const entry of chunkTotals.values()) {
        bytesLoaded += entry.loaded;
        bytesTotal += entry.total;
      }

      const ratio = bytesTotal > 0 ? Math.min(1, bytesLoaded / bytesTotal) : 0;
      const pct = Math.max(maxReported, Math.min(76, Math.round(6 + ratio * 70)));
      maxReported = pct;

      const label = key.includes('onnxruntime')
        ? 'Loading ONNX inference runtime...'
        : 'Loading AI segmentation weights...';

      onProgress({
        phase: 'downloading',
        progress: pct,
        message: label,
        bytesLoaded,
        bytesTotal,
      });
      return;
    }

    if (key.startsWith('compute:')) {
      const ratio = total > 0 ? Math.min(1, current / total) : 0.5;
      const pct = Math.max(maxReported, Math.min(96, Math.round(78 + ratio * 18)));
      maxReported = pct;
      onProgress({
        phase: 'inferring',
        progress: pct,
        message: 'Segmenting foreground & refining edge alpha...',
      });
    }
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new SegmentationError('ABORTED', 'Segmentation cancelled by user.');
  }
}

export class ImglyBackgroundRemovalProvider implements SegmentationProvider {
  public readonly id = 'imgly-isnet';
  public readonly name = 'IMG.LY IS-Net (Client-Side ONNX)';
  public readonly description =
    'Runs IS-Net dichotomous segmentation locally via ONNX Runtime Web (WebGPU / WASM SIMD) with full-resolution alpha rescaling.';
  public readonly license = {
    spdx: 'AGPL-3.0',
    summary: 'Open-source under GNU AGPL-3.0 (commercial license required for closed-source network deployments).',
    commercialNotice:
      '@imgly/background-removal is licensed under GNU AGPL-3.0. Public network deployments must either share source code under AGPL-3.0 or obtain a commercial license from IMG.LY (support@img.ly). onnxruntime-web is MIT licensed.',
    url: 'https://github.com/imgly/background-removal-js/blob/main/LICENSE.md',
  };
  public readonly models = IMGLY_MODELS;

  public async preload(
    modelId?: string,
    device: ComputeDevice = 'auto',
    onProgress?: (progress: SegmentationProgress) => void
  ): Promise<void> {
    const model = normalizeModelId(modelId);
    const { publicPath } = await resolveAssetPublicPath();
    const targetDevice =
      device === 'gpu' || (device === 'auto' && (await supportsWebGPU())) ? 'gpu' : 'cpu';

    onProgress?.({
      phase: 'initializing',
      progress: 4,
      message: `Preloading ${model} (${targetDevice === 'gpu' ? 'WebGPU' : 'WASM'})...`,
    });

    const config: Config = {
      publicPath,
      model,
      device: targetDevice,
      rescale: true,
      progress: createProgressTracker(onProgress),
    };

    try {
      await preload(config);
      onProgress?.({
        phase: 'postprocessing',
        progress: 100,
        message: 'AI model cached and ready.',
      });
    } catch (error) {
      throw new SegmentationError(
        'MODEL_LOAD_FAILED',
        `Failed to preload ${model} assets. Verify local model files or network connectivity.`,
        error
      );
    }
  }

  public async segment(
    input: SegmentationInput,
    options: SegmentationOptions = {},
    onProgress?: (progress: SegmentationProgress) => void
  ): Promise<SegmentationOutput> {
    const { signal } = options;
    throwIfAborted(signal);

    const model = normalizeModelId(options.modelId);
    const requestedDevice = options.device ?? 'auto';
    const { publicPath, source } = await resolveAssetPublicPath();

    onProgress?.({
      phase: 'initializing',
      progress: 4,
      message:
        source === 'local'
          ? 'Initializing local ONNX AI engine...'
          : 'Initializing ONNX AI engine...',
    });

    const webGpuAvailable = requestedDevice === 'cpu' ? false : await supportsWebGPU();
    throwIfAborted(signal);

    const runWithDevice = async (target: 'gpu' | 'cpu'): Promise<Blob> => {
      const config: Config = {
        publicPath,
        model,
        device: target,
        rescale: true,
        proxyToWorker: false,
        output: {
          // Request raw unencoded RGBA8 mask tensor so we never incur PNG/canvas quantization
          // and never mix AI-processed RGB pixels with the final output.
          format: 'image/x-rgba8',
          quality: 1,
        },
        progress: createProgressTracker(onProgress),
      };

      onProgress?.({
        phase: 'preprocessing',
        progress: Math.max(10, target === 'gpu' ? 12 : 10),
        message: `Running ${model} mask inference on ${target === 'gpu' ? 'WebGPU' : 'WASM SIMD'}...`,
      });

      return segmentForeground(input.blob, config);
    };

    const startedAt = performance.now();
    let rawRgbaBlob: Blob;
    let deviceUsed: 'webgpu' | 'wasm' = 'wasm';

    try {
      if (requestedDevice === 'gpu' || (requestedDevice === 'auto' && webGpuAvailable)) {
        try {
          rawRgbaBlob = await runWithDevice('gpu');
          deviceUsed = 'webgpu';
        } catch (gpuError) {
          throwIfAborted(signal);
          if (requestedDevice === 'gpu') {
            throw gpuError;
          }
          // Automatic graceful fallback to WASM CPU when WebGPU fails on a device/browser
          onProgress?.({
            phase: 'initializing',
            progress: 14,
            message: 'WebGPU unavailable for this session; switching to WASM SIMD...',
          });
          rawRgbaBlob = await runWithDevice('cpu');
          deviceUsed = 'wasm';
        }
      } else {
        rawRgbaBlob = await runWithDevice('cpu');
        deviceUsed = 'wasm';
      }
    } catch (error) {
      if (error instanceof SegmentationError) {
        throw error;
      }
      throwIfAborted(signal);

      const message = error instanceof Error ? error.message : String(error);
      if (/memory|allocation|oom/i.test(message)) {
        throw new SegmentationError(
          'MEMORY_LIMIT',
          'Browser ran out of memory processing this image. Try Fast INT8 mode or a smaller resolution.',
          error
        );
      }
      if (/resource|fetch|404|network|module|wasm|session/i.test(message)) {
        throw new SegmentationError(
          'MODEL_LOAD_FAILED',
          `Could not load AI model weights or WASM runtime (${message}).`,
          error
        );
      }
      throw new SegmentationError(
        'INFERENCE_FAILED',
        `AI segmentation failed: ${message}`,
        error
      );
    }

    throwIfAborted(signal);

    const rgbaBytes = new Uint8Array(await rawRgbaBlob.arrayBuffer());
    const pixelCount = input.width * input.height;
    const rawMask = new Uint8Array(pixelCount);

    if (rgbaBytes.length >= pixelCount * 4) {
      for (let i = 0; i < pixelCount; i++) {
        rawMask[i] = rgbaBytes[i * 4 + 3];
      }
    } else {
      throw new SegmentationError(
        'INFERENCE_FAILED',
        `Unexpected segmentation mask buffer size (${rgbaBytes.length} bytes for ${input.width}x${input.height}).`
      );
    }

    onProgress?.({
      phase: 'postprocessing',
      progress: 100,
      message: 'Segmentation mask extracted.',
    });

    const inferenceMs = Math.round(performance.now() - startedAt);

    return {
      rawMask,
      width: input.width,
      height: input.height,
      originalWidth: input.originalWidth,
      originalHeight: input.originalHeight,
      wasDownscaledForSafety: input.wasDownscaledForSafety,
      modelId: model,
      providerId: this.id,
      deviceUsed,
      inferenceMs,
      assetSource: source,
    };
  }
}
