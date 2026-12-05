import { prepareImageForSegmentation } from '../utils/imageLoader';
import { getDefaultProviderId, getProvider } from './providers/registry';
import {
  SegmentationError,
  type ComputeDevice,
  type SegmentationOutput,
  type SegmentationProgress,
} from './types';

export interface RunSegmentationParams {
  imageBlob: Blob;
  fileName: string;
  providerId?: string;
  modelId?: string;
  device?: ComputeDevice;
  signal?: AbortSignal;
  onProgress?: (progress: SegmentationProgress) => void;
}

export async function runBackgroundRemoval(
  params: RunSegmentationParams
): Promise<SegmentationOutput> {
  const providerId = params.providerId ?? getDefaultProviderId();
  const provider = getProvider(providerId);
  if (!provider) {
    throw new SegmentationError(
      'PROVIDER_NOT_FOUND',
      `Segmentation provider "${providerId}" is not registered.`
    );
  }

  if (params.signal?.aborted) {
    throw new SegmentationError('ABORTED', 'Segmentation cancelled.');
  }

  params.onProgress?.({
    phase: 'preprocessing',
    progress: 2,
    message: 'Decoding image & checking resolution limits...',
  });

  let prepared;
  try {
    prepared = await prepareImageForSegmentation(params.imageBlob);
  } catch (error) {
    throw new SegmentationError(
      'INVALID_IMAGE',
      'Unable to decode this image. Please verify it is a valid JPG, PNG, or WEBP file.',
      error
    );
  }

  if (params.signal?.aborted) {
    throw new SegmentationError('ABORTED', 'Segmentation cancelled.');
  }

  return provider.segment(
    {
      blob: prepared.processingBlob,
      width: prepared.processingWidth,
      height: prepared.processingHeight,
      originalWidth: prepared.originalWidth,
      originalHeight: prepared.originalHeight,
      wasDownscaledForSafety: prepared.wasDownscaledForSafety,
      fileName: params.fileName,
    },
    {
      modelId: params.modelId,
      device: params.device,
      signal: params.signal,
    },
    params.onProgress
  );
}

export async function preloadSegmentationModel(
  providerId?: string,
  modelId?: string,
  device?: ComputeDevice,
  onProgress?: (progress: SegmentationProgress) => void
): Promise<void> {
  const provider = getProvider(providerId ?? getDefaultProviderId());
  if (!provider) {
    throw new SegmentationError(
      'PROVIDER_NOT_FOUND',
      `Segmentation provider "${providerId ?? getDefaultProviderId()}" is not registered.`
    );
  }
  await provider.preload(modelId, device, onProgress);
}
