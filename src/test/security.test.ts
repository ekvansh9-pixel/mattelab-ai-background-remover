import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildExportFileName } from '../editor/compositor';
import { validateImageMagicBytes } from '../utils/imageLoader';

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'test' || entry.name === 'assets') continue;
      results.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('Security & Zero-Footage-Leak Verification', () => {
  it('verifies binary magic bytes and rejects spoofed non-image files (SVG/HTML/script payloads)', async () => {
    const validPng = new Blob([
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    ]);
    expect(await validateImageMagicBytes(validPng)).toEqual({ valid: true });

    const validJpg = new Blob([
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
    ]);
    expect(await validateImageMagicBytes(validJpg)).toEqual({ valid: true });

    const validWebp = new Blob([
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
    ]);
    expect(await validateImageMagicBytes(validWebp)).toEqual({ valid: true });

    const spoofedSvg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], {
      type: 'image/png',
    });
    const svgCheck = await validateImageMagicBytes(spoofedSvg);
    expect(svgCheck.valid).toBe(false);

    const tinyPayload = new Blob([new Uint8Array([0xff, 0xd8, 0xff])]);
    expect((await validateImageMagicBytes(tinyPayload)).valid).toBe(false);
  });

  it('sanitizes export filenames against path traversal and special characters', () => {
    expect(buildExportFileName('../../etc/passwd.png', 'transparent')).toBe('passwd-transparent.png');
    expect(buildExportFileName('my photo <script>.jpg', 'edited')).toBe('my_photo_script_-edited.png');
    expect(buildExportFileName('...hidden.png', 'cutout')).toBe('hidden-cutout.png');
  });

  it('contains zero outbound upload/telemetry/XSS sinks across src/', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files = collectSourceFiles(srcRoot);
    expect(files.length).toBeGreaterThan(5);

    const forbiddenPatterns = [
      /\bXMLHttpRequest\b/,
      /\bsendBeacon\b/,
      /\bWebSocket\b/,
      /dangerouslySetInnerHTML/,
      /\.innerHTML\s*=/,
      /\beval\s*\(/,
      /new\s+Function\s*\(/,
      /method\s*:\s*['"](POST|PUT|PATCH)['"]/i,
    ];

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const pattern of forbiddenPatterns) {
        expect(pattern.test(content), `${pattern} matched in ${filePath}`).toBe(false);
      }

      // Every fetch() in src/ must only target local sample assets or local resources.json
      const fetchCalls = content.match(/fetch\([^)]*\)/g) ?? [];
      for (const call of fetchCalls) {
        expect(
          call.includes('sample.src') || call.includes('resources.json'),
          `Unexpected fetch() call in ${filePath}: ${call}`
        ).toBe(true);
      }
    }
  });

  it('never transmits user image bytes over fetch during AI segmentation when local assets are present', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      // Only allow same-origin resources.json probe
      if (url.endsWith('/models/imgly/resources.json')) {
        return new Response('{}', { status: 200 });
      }
      throw new Error(`Blocked unexpected network request during segmentation: ${url}`);
    });

    vi.resetModules();
    vi.doMock('@imgly/background-removal', () => ({
      preload: vi.fn(async () => {}),
      segmentForeground: vi.fn(async () => {
        const buf = new Uint8Array(4 * 4 * 4);
        buf.fill(255);
        return new Blob([buf], { type: 'image/x-rgba8; width=4; height=4' });
      }),
    }));

    const { ImglyBackgroundRemovalProvider } = await import('../ai/providers/imglyProvider');
    const provider = new ImglyBackgroundRemovalProvider();
    const secretImage = new Blob([new Uint8Array(64).fill(42)], { type: 'image/png' });

    const result = await provider.segment(
      {
        blob: secretImage,
        width: 4,
        height: 4,
        originalWidth: 4,
        originalHeight: 4,
        wasDownscaledForSafety: false,
        fileName: 'confidential-footage.png',
      },
      { device: 'cpu' }
    );

    expect(result.assetSource).toBe('local');
    expect(result.rawMask.length).toBe(16);
    for (const [callArg, initArg] of fetchSpy.mock.calls) {
      const url = String(callArg);
      expect(url).toContain('resources.json');
      expect(initArg?.body).toBeUndefined();
    }

    fetchSpy.mockRestore();
    vi.doUnmock('@imgly/background-removal');
  });
});
