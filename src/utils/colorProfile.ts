export interface ExtractedColorProfile {
  /** Raw ICC profile bytes (uncompressed) if found in JPEG/PNG/WEBP */
  iccProfile: Uint8Array | null;
  /** Standard sRGB rendering intent (0..3) if PNG had an sRGB chunk */
  srgbIntent: number | null;
  /** Human-readable profile description for telemetry */
  profileLabel: string;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

async function inflateBytes(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined' || typeof Blob === 'undefined') return null;
  try {
    const stream = new Blob([new Uint8Array(compressed)])
      .stream()
      .pipeThrough(new DecompressionStream('deflate'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

function detectIccName(icc: Uint8Array): string {
  // Check common ICC profile signatures/descriptions in ASCII bytes
  const text = new TextDecoder('latin1').decode(icc);
  if (/display\s*p3/i.test(text)) return 'Display P3 (ICC)';
  if (/adobe\s*rgb/i.test(text)) return 'Adobe RGB (ICC)';
  if (/prophoto/i.test(text)) return 'ProPhoto RGB (ICC)';
  if (/srgb/i.test(text)) return 'sRGB (ICC)';
  return 'Embedded ICC';
}

async function extractFromPng(bytes: Uint8Array): Promise<ExtractedColorProfile> {
  let offset = 8; // skip 8-byte PNG signature
  let iccProfile: Uint8Array | null = null;
  let srgbIntent: number | null = null;

  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset);
    const type = readAscii(bytes, offset + 4, 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    if (type === 'sRGB' && length >= 1) {
      srgbIntent = bytes[dataStart];
    } else if (type === 'iCCP' && length > 2) {
      // iCCP format: profile name (null-terminated) + compression method (1 byte) + compressed profile
      let nul = dataStart;
      while (nul < dataEnd && bytes[nul] !== 0) nul++;
      if (nul + 2 < dataEnd) {
        const compressed = bytes.subarray(nul + 2, dataEnd);
        iccProfile = await inflateBytes(compressed);
      }
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4; // skip CRC
  }

  return {
    iccProfile,
    srgbIntent,
    profileLabel: iccProfile
      ? detectIccName(iccProfile)
      : srgbIntent !== null
        ? 'sRGB'
        : 'Untagged (sRGB)',
  };
}

function extractFromJpeg(bytes: Uint8Array): ExtractedColorProfile {
  let offset = 2; // skip SOI (0xFF 0xD8)
  const iccParts: { seq: number; total: number; data: Uint8Array }[] = [];

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    const segmentLen = readUint16BE(bytes, offset + 2);
    if (segmentLen < 2 || offset + 2 + segmentLen > bytes.length) break;

    // APP2 (0xE2) with "ICC_PROFILE\0"
    if (marker === 0xe2 && segmentLen > 16) {
      const header = readAscii(bytes, offset + 4, 12);
      if (header === 'ICC_PROFILE\0') {
        const seq = bytes[offset + 16];
        const total = bytes[offset + 17];
        const data = bytes.subarray(offset + 18, offset + 2 + segmentLen);
        iccParts.push({ seq, total, data });
      }
    }

    offset += 2 + segmentLen;
  }

  if (iccParts.length === 0) {
    return { iccProfile: null, srgbIntent: null, profileLabel: 'sRGB' };
  }

  iccParts.sort((a, b) => a.seq - b.seq);
  const totalBytes = iccParts.reduce((acc, p) => acc + p.data.length, 0);
  const icc = new Uint8Array(totalBytes);
  let pos = 0;
  for (const part of iccParts) {
    icc.set(part.data, pos);
    pos += part.data.length;
  }

  return {
    iccProfile: icc,
    srgbIntent: null,
    profileLabel: detectIccName(icc),
  };
}

function extractFromWebp(bytes: Uint8Array): ExtractedColorProfile {
  if (bytes.length < 12 || readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
    return { iccProfile: null, srgbIntent: null, profileLabel: 'sRGB' };
  }

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourcc = readAscii(bytes, offset, 4);
    const chunkSize =
      (bytes[offset + 4] |
        (bytes[offset + 5] << 8) |
        (bytes[offset + 6] << 16) |
        (bytes[offset + 7] << 24)) >>>
      0;
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > bytes.length) break;

    if (fourcc === 'ICCP') {
      const icc = bytes.slice(dataStart, dataEnd);
      return {
        iccProfile: icc,
        srgbIntent: null,
        profileLabel: detectIccName(icc),
      };
    }

    offset = dataEnd + (chunkSize % 2); // chunks are 2-byte aligned
  }

  return { iccProfile: null, srgbIntent: null, profileLabel: 'sRGB' };
}

/**
 * Extracts embedded ICC or sRGB color metadata from JPG, PNG, or WEBP bytes
 * so lossless PNG exports can retain the source color profile.
 */
export async function extractColorProfile(blob: Blob): Promise<ExtractedColorProfile> {
  try {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return await extractFromPng(bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      return extractFromJpeg(bytes);
    }
    if (bytes.length >= 12 && readAscii(bytes, 0, 4) === 'RIFF') {
      return extractFromWebp(bytes);
    }
  } catch {
    // Graceful fallback if metadata parsing fails
  }

  return { iccProfile: null, srgbIntent: null, profileLabel: 'sRGB' };
}
