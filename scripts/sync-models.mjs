import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const VERSION = '1.7.0';
const BASE_URL = `https://staticimgly.com/@imgly/background-removal-data/${VERSION}/dist/`;
const OUT_DIR = path.resolve(process.cwd(), 'public/models/imgly');

const TARGET_KEYS = [
  '/onnxruntime-web/ort-wasm-simd-threaded.mjs',
  '/onnxruntime-web/ort-wasm-simd-threaded.wasm',
  '/onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs',
  '/onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm',
  '/models/isnet_quint8',
  '/models/isnet_fp16',
];

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function downloadChunk(chunk) {
  const dest = path.join(OUT_DIR, chunk.name);
  try {
    const existing = await fs.readFile(dest);
    if (sha256(existing) === chunk.hash) {
      return { name: chunk.name, skipped: true, bytes: existing.length };
    }
  } catch {
    // Not cached yet
  }

  const res = await fetch(`${BASE_URL}${chunk.name}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${chunk.name}: ${res.status} ${res.statusText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const actualHash = sha256(buf);
  if (actualHash !== chunk.hash) {
    throw new Error(`Hash mismatch for ${chunk.name}: expected ${chunk.hash}, got ${actualHash}`);
  }
  await fs.writeFile(dest, buf);
  return { name: chunk.name, skipped: false, bytes: buf.length };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  console.log(`Fetching resources.json from ${BASE_URL}...`);
  const res = await fetch(`${BASE_URL}resources.json`);
  if (!res.ok) {
    throw new Error(`Failed to fetch resources.json: ${res.status}`);
  }
  const resources = await res.json();
  await fs.writeFile(path.join(OUT_DIR, 'resources.json'), JSON.stringify(resources, null, 2));

  const chunks = [];
  for (const key of TARGET_KEYS) {
    const entry = resources[key];
    if (!entry) {
      throw new Error(`Missing resource key: ${key}`);
    }
    for (const chunk of entry.chunks) {
      chunks.push(chunk);
    }
  }

  console.log(`Syncing ${chunks.length} verified chunks into ${OUT_DIR}...`);
  let completed = 0;
  let totalBytes = 0;

  // Bounded concurrency of 6
  const queue = [...chunks];
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length > 0) {
      const chunk = queue.shift();
      const result = await downloadChunk(chunk);
      completed += 1;
      totalBytes += result.bytes;
      if (!result.skipped || completed % 10 === 0 || completed === chunks.length) {
        const mb = (totalBytes / (1024 * 1024)).toFixed(1);
        console.log(`[${completed}/${chunks.length}] ${result.name.slice(0, 12)}... (${mb} MB)`);
      }
    }
  });

  await Promise.all(workers);
  console.log('Done! Local AI models and ONNX Runtime WASM assets are ready.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
