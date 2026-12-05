# MatteLab — Local AI Background Remover Studio

A production-quality, privacy-first client-side AI background removal and compositing web application built with React, TypeScript, Tailwind CSS, and local ONNX neural segmentation (`@imgly/background-removal` + `onnxruntime-web`).

## Features
- **Real Client-Side AI Segmentation:** Automatic subject isolation using IS-Net (`isnet_fp16` and `isnet_quint8`) running locally in the browser via WebGPU or multi-threaded WASM SIMD. Zero user images are ever uploaded to external servers.
- **Drag-and-Drop & File Selection:** Supports `JPG`, `JPEG`, `PNG`, and `WEBP` up to 50 MB, with automatic memory-safety guards for ultra-high-resolution images (>24 MP / >8192 px).
- **Precision Comparison Views:** Interactive split comparison slider, side-by-side original vs. cutout panels, and result-only focus mode with dark/light transparency checkerboard preview.
- **Background Editing & Compositing:** Replace transparent backgrounds with white, black, curated studio colors, any custom hex/picker color, or a custom uploaded background image (`cover`, `contain`, `stretch`).
- **Subject Transform & History:** Drag-to-reposition directly on the canvas, zoom (`25%`–`300%`), fit modes (`Contain`, `Auto-Frame`, `1:1 Pixel`), Undo/Redo (`Ctrl+Z` / `Ctrl+Y`), Restore Original, and Reset Session.
- **Full-Resolution Export:** Exports lossless PNGs preserving original dimensions and full alpha transparency.

## Local Setup

```bash
npm install
npm run sync-models   # Downloads & SHA-256 verifies local ONNX models + WASM into public/models/imgly/
npm run dev
```

## Scripts
- `npm run dev` — Start Vite development server (with COOP/COEP headers for multi-threaded WASM)
- `npm run build` — TypeScript check + production bundle
- `npm run test` — Run Vitest unit tests
- `npm run lint` — Run oxlint
- `npm run sync-models` — Sync local ONNX model weights & WASM runtime assets

## AI Architecture & Licensing
See [docs/AI_ARCHITECTURE_AND_LICENSING.md](docs/AI_ARCHITECTURE_AND_LICENSING.md) for the modular `SegmentationProvider` architecture and full licensing details (including GNU AGPL-3.0 commercial considerations for `@imgly/background-removal`).
