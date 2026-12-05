import { describe, expect, it } from 'vitest';
import { encodeLosslessRgbaPng } from '../utils/pngEncoder';

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

/**
 * Inflates RFC 1950 zlib stream encoded with stored DEFLATE blocks (BTYPE=00),
 * used by the browser fallback in pngEncoder when CompressionStream is absent.
 */
function inflateStoredZlib(zlibBytes: Uint8Array): Uint8Array {
  // Skip 2-byte zlib header (0x78 0x01) and 4-byte trailing Adler-32
  let pos = 2;
  const end = zlibBytes.length - 4;
  const chunks: Uint8Array[] = [];
  let totalLen = 0;

  while (pos < end) {
    const bfinal = zlibBytes[pos] & 1;
    const btype = (zlibBytes[pos] >>> 1) & 3;
    expect(btype).toBe(0);
    pos += 1;
    const len = zlibBytes[pos] | (zlibBytes[pos + 1] << 8);
    pos += 4; // skip LEN and NLEN
    const slice = zlibBytes.subarray(pos, pos + len);
    chunks.push(slice);
    totalLen += slice.length;
    pos += len;
    if (bfinal) break;
  }

  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function inflateZlib(zlibBytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const stream = new Blob([new Uint8Array(zlibBytes)])
        .stream()
        .pipeThrough(new DecompressionStream('deflate'));
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // Fallback
    }
  }
  return inflateStoredZlib(zlibBytes);
}

describe('encodeLosslessRgbaPng', () => {
  it('encodes non-premultiplied RGBA pixels and ICC/sRGB metadata bit-exactly', async () => {
    const width = 4;
    const height = 3;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = (i * 31 + 10) % 256;
      rgba[i * 4 + 1] = (i * 67 + 20) % 256;
      rgba[i * 4 + 2] = (i * 113 + 30) % 256;
      // Mix of transparent (0), semi-transparent edge (127), and fully opaque (255)
      rgba[i * 4 + 3] = i % 3 === 0 ? 0 : i % 3 === 1 ? 127 : 255;
    }

    const fakeIcc = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const blob = await encodeLosslessRgbaPng(rgba, width, height, {
      iccProfile: fakeIcc,
      srgbIntent: null,
      profileLabel: 'Display P3 (ICC)',
    });

    expect(blob.type).toBe('image/png');
    const pngBytes = new Uint8Array(await blob.arrayBuffer());

    // PNG signature check
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

    let offset = 8;
    let ihdrWidth = 0;
    let ihdrHeight = 0;
    let bitDepth = 0;
    let colorType = 0;
    let hasIccp = false;
    const idatParts: Uint8Array[] = [];

    while (offset + 12 <= pngBytes.length) {
      const len = readUint32BE(pngBytes, offset);
      const type = String.fromCharCode(...pngBytes.subarray(offset + 4, offset + 8));
      const data = pngBytes.subarray(offset + 8, offset + 8 + len);

      if (type === 'IHDR') {
        ihdrWidth = readUint32BE(data, 0);
        ihdrHeight = readUint32BE(data, 4);
        bitDepth = data[8];
        colorType = data[9];
      } else if (type === 'iCCP') {
        hasIccp = true;
      } else if (type === 'IDAT') {
        idatParts.push(data);
      }
      offset += 12 + len;
    }

    expect(ihdrWidth).toBe(width);
    expect(ihdrHeight).toBe(height);
    expect(bitDepth).toBe(8);
    expect(colorType).toBe(6); // RGBA
    expect(hasIccp).toBe(true);

    const idatLen = idatParts.reduce((s, p) => s + p.length, 0);
    const idat = new Uint8Array(idatLen);
    let idatOff = 0;
    for (const part of idatParts) {
      idat.set(part, idatOff);
      idatOff += part.length;
    }

    const inflated = await inflateZlib(idat);

    // Reverse Sub filter (type 1) and verify EVERY RGBA byte matches bit-for-bit
    const rowBytes = width * 4;
    const decoded = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const srcRow = y * (1 + rowBytes);
      expect(inflated[srcRow]).toBe(1);
      const dstRow = y * rowBytes;
      for (let x = 0; x < rowBytes; x++) {
        const left = x >= 4 ? decoded[dstRow + x - 4] : 0;
        decoded[dstRow + x] = (inflated[srcRow + 1 + x] + left) & 0xff;
      }
    }

    expect(Array.from(decoded)).toEqual(Array.from(rgba));
  });

  it('encodes multi-megabyte high-resolution RGBA buffers (1200x896) without stream backpressure deadlock', async () => {
    const width = 1200;
    const height = 896;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = (i * 13) & 0xff;
      rgba[i * 4 + 1] = (i * 29) & 0xff;
      rgba[i * 4 + 2] = (i * 47) & 0xff;
      rgba[i * 4 + 3] = i % 5 === 0 ? 0 : 255;
    }

    const blob = await encodeLosslessRgbaPng(rgba, width, height);
    expect(blob.size).toBeGreaterThan(1000);
    expect(blob.type).toBe('image/png');
  });
});
