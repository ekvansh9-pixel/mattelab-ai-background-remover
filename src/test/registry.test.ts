import { describe, expect, it } from 'vitest';
import { getDefaultProviderId, getProvider, listProviders, registerProvider } from '../ai/providers/registry';
import type { SegmentationProvider } from '../ai/types';

describe('AI Segmentation Provider Registry', () => {
  it('registers the default client-side IS-Net provider with valid models and license metadata', () => {
    const provider = getProvider(getDefaultProviderId());
    expect(provider).toBeDefined();
    expect(provider?.models.length).toBeGreaterThanOrEqual(2);
    expect(provider?.license.spdx).toBe('AGPL-3.0');
  });

  it('allows registering and querying custom modular providers', () => {
    const mockProvider: SegmentationProvider = {
      id: 'custom-test-provider',
      name: 'Custom Test Provider',
      description: 'Modular test adapter',
      license: {
        spdx: 'Apache-2.0',
        summary: 'Permissive test license',
        commercialNotice: 'Allowed',
        url: 'https://example.com',
      },
      models: [
        {
          id: 'test-model',
          label: 'Test Model',
          shortLabel: 'Test',
          description: 'Test',
          approxSizeMb: 10,
          precision: 'fp16',
        },
      ],
      async preload() {},
      async segment(input) {
        return {
          rawMask: new Uint8Array(input.width * input.height).fill(255),
          width: input.width,
          height: input.height,
          originalWidth: input.originalWidth,
          originalHeight: input.originalHeight,
          wasDownscaledForSafety: false,
          modelId: 'test-model',
          providerId: 'custom-test-provider',
          deviceUsed: 'wasm',
          inferenceMs: 1,
          assetSource: 'local',
        };
      },
    };

    registerProvider(mockProvider, false);
    expect(listProviders().some((p) => p.id === 'custom-test-provider')).toBe(true);
    expect(getProvider('custom-test-provider')?.name).toBe('Custom Test Provider');
  });
});
