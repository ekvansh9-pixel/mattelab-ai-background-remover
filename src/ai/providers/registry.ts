import type { SegmentationProvider } from '../types';
import { ImglyBackgroundRemovalProvider } from './imglyProvider';

const providers = new Map<string, SegmentationProvider>();
let defaultProviderId = 'imgly-isnet';

export function registerProvider(provider: SegmentationProvider, isDefault = false): void {
  providers.set(provider.id, provider);
  if (isDefault) {
    defaultProviderId = provider.id;
  }
}

export function getProvider(providerId?: string): SegmentationProvider | undefined {
  return providers.get(providerId ?? defaultProviderId);
}

export function listProviders(): SegmentationProvider[] {
  return Array.from(providers.values());
}

export function getDefaultProviderId(): string {
  return defaultProviderId;
}

// Register default client-side provider
registerProvider(new ImglyBackgroundRemovalProvider(), true);
