export type ComputeDevice = 'auto' | 'gpu' | 'cpu';

export type SegmentationPhase =
  | 'initializing'
  | 'downloading'
  | 'preprocessing'
  | 'inferring'
  | 'postprocessing';

export interface SegmentationProgress {
  phase: SegmentationPhase;
  /** Progress value between 0 and 100 */
  progress: number;
  message: string;
  bytesLoaded?: number;
  bytesTotal?: number;
}

export interface ModelDescriptor {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  approxSizeMb: number;
  precision: 'fp16' | 'int8' | 'fp32';
  default?: boolean;
}

export interface ProviderLicenseInfo {
  spdx: string;
  summary: string;
  commercialNotice: string;
  url: string;
}

export interface SegmentationInput {
  blob: Blob;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  wasDownscaledForSafety: boolean;
  fileName: string;
}

export interface SegmentationOptions {
  modelId?: string;
  device?: ComputeDevice;
  signal?: AbortSignal;
}

export interface SegmentationOutput {
  /** Raw single-channel alpha mask (0..255), length = width * height */
  rawMask: Uint8Array;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  wasDownscaledForSafety: boolean;
  modelId: string;
  providerId: string;
  deviceUsed: 'webgpu' | 'wasm';
  inferenceMs: number;
  assetSource: 'local' | 'cdn';
}

export type SegmentationErrorCode =
  | 'ABORTED'
  | 'MODEL_LOAD_FAILED'
  | 'INFERENCE_FAILED'
  | 'MEMORY_LIMIT'
  | 'INVALID_IMAGE'
  | 'PROVIDER_NOT_FOUND';

export class SegmentationError extends Error {
  public readonly code: SegmentationErrorCode;
  public readonly cause?: unknown;

  constructor(code: SegmentationErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'SegmentationError';
    this.code = code;
    this.cause = cause;
  }
}

export interface SegmentationProvider {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly license: ProviderLicenseInfo;
  readonly models: readonly ModelDescriptor[];
  preload(
    modelId?: string,
    device?: ComputeDevice,
    onProgress?: (progress: SegmentationProgress) => void
  ): Promise<void>;
  segment(
    input: SegmentationInput,
    options?: SegmentationOptions,
    onProgress?: (progress: SegmentationProgress) => void
  ): Promise<SegmentationOutput>;
}
