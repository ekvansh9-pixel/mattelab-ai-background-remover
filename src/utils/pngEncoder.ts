import type { ExtractedColorProfile } from './colorProfile';

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

// Precomputed CRC-32 lookup table (IEEE 802.3)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeUint32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeUint32BE(chunk, 8 + data.length, crc);
  return chunk;
}

async function deflateZlib(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const stream = new Blob([new Uint8Array(raw)])
        .stream()
        .pipeThrough(new CompressionStream('deflate'));
      const compressedBuf = await new Response(stream).arrayBuffer();
      return new Uint8Array(compressedBuf);
    } catch {
      // Fall back to stored DEFLATE blocks if stream piping is unavailable (e.g. partial polyfills)
    }
  }

  // Fallback for environments without CompressionStream (e.g. unit tests):
  // RFC 1950 + uncompressed DEFLATE stored blocks (BTYPE=00), 100% valid lossless zlib.
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const outLen = 2 + raw.length + blockCount * 5 + 4;
  const out = new Uint8Array(outLen);
  let pos = 0;

  // zlib header: CMF=0x78, FLG=0x01
  out[pos++] = 0x78;
  out[pos++] = 0x01;

  for (let offset = 0; offset < raw.length || offset === 0; offset += MAX_BLOCK) {
    const end = Math.min(raw.length, offset + MAX_BLOCK);
    const len = end - offset;
    const isFinal = end >= raw.length ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(offset, end), pos);
      pos += len;
    }
    if (end >= raw.length) break;
  }

  // Adler-32 checksum
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < raw.length; i++) {
    s1 = (s1 + raw[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  const adler = ((s2 << 16) | s1) >>> 0;
  writeUint32BE(out, pos, adler);
  return out;
}

/**
 * Applies PNG Sub filter (filter type 1) per scanline for lossless compression
 * without altering any pixel byte values.
 */
function buildFilteredScanlines(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowBytes = width * 4;
  const stride = 1 + rowBytes;
  const raw = new Uint8Array(stride * height);

  for (let y = 0; y < height; y++) {
    const srcRow = y * rowBytes;
    const dstRow = y * stride;
    raw[dstRow] = 1; // Filter type 1: Sub
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= 4 ? rgba[srcRow + x - 4] : 0;
      raw[dstRow + 1 + x] = (rgba[srcRow + x] - left) & 0xff;
    }
  }

  return raw;
}

/**
 * Encodes raw non-premultiplied RGBA8 pixels directly into a lossless 32-bit PNG Blob.
 * Bypassing HTMLCanvasElement prevents premultiplied-alpha RGB quantization on soft edges
 * and preserves original color profile metadata (iCCP / sRGB) when provided.
 */
export async function encodeLosslessRgbaPng(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  colorProfile?: ExtractedColorProfile | null
): Promise<Blob> {
  if (rgba.length !== width * height * 4) {
    throw new Error('RGBA buffer length does not match image dimensions.');
  }

  const ihdrData = new Uint8Array(13);
  writeUint32BE(ihdrData, 0, width);
  writeUint32BE(ihdrData, 4, height);
  ihdrData[8] = 8; // bit depth: 8 bits/channel
  ihdrData[9] = 6; // color type: 6 = RGBA
  ihdrData[10] = 0; // compression method: deflate
  ihdrData[11] = 0; // filter method: adaptive
  ihdrData[12] = 0; // interlace: none

  const chunks: Uint8Array[] = [PNG_SIGNATURE, makeChunk('IHDR', ihdrData)];

  if (colorProfile?.iccProfile && colorProfile.iccProfile.length > 0) {
    const compressedIcc = await deflateZlib(colorProfile.iccProfile);
    const nameBytes = new TextEncoder().encode('ICC Profile');
    const iccpData = new Uint8Array(nameBytes.length + 2 + compressedIcc.length);
    iccpData.set(nameBytes, 0);
    iccpData[nameBytes.length] = 0; // null separator
    iccpData[nameBytes.length + 1] = 0; // compression method 0 (zlib)
    iccpData.set(compressedIcc, nameBytes.length + 2);
    chunks.push(makeChunk('iCCP', iccpData));
  } else {
    const intent = colorProfile?.srgbIntent ?? 0;
    chunks.push(makeChunk('sRGB', new Uint8Array([intent])));
  }

  const filtered = buildFilteredScanlines(rgba, width, height);
  const idatPayload = await deflateZlib(filtered);
  chunks.push(makeChunk('IDAT', idatPayload));
  chunks.push(makeChunk('IEND', new Uint8Array(0)));

  const totalSize = chunks.reduce((sum, c) => sum + c.length, 0);
  const pngBytes = new Uint8Array(totalSize);
  let offset = 0;
  for (const chunk of chunks) {
    pngBytes.set(chunk, offset);
    offset += chunk.length;
  }

  return new Blob([pngBytes], { type: 'image/png' });
}
