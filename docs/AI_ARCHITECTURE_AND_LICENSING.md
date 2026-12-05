# AI Architecture & Licensing Documentation

## 1. Selected Client-Side AI Solution

This application runs **100% client-side AI background segmentation** directly inside the user's browser using:

- **Primary Library:** `@imgly/background-removal` (`v1.7.0`)
- **Inference Runtime:** `onnxruntime-web` (`v1.21.0`) via WebGPU (hardware-accelerated when available) or multi-threaded WASM SIMD (`SharedArrayBuffer` enabled via COOP/COEP headers)
- **Segmentation Models:**
  - `isnet_fp16` (~84 MB, half-precision floating point): High-detail alpha matting for fine hair strands, fur, translucent edges, clothing, and complex product silhouettes.
  - `isnet_quint8` (~42 MB, 8-bit quantized): Faster initialization and lower memory footprint for quick edits or lower-memory devices.

### Why This Solution?
1. **Zero Server Uploads / Privacy First:** Images are decoded and segmented strictly in browser memory. No user image data is transmitted to external APIs.
2. **Self-Hosted Local Model Assets:** Model weights and ONNX Runtime WASM binaries are mirrored locally under `public/models/imgly/` (via `npm run sync-models`, SHA-256 verified against `resources.json`). At runtime, the app loads assets from same-origin `/models/imgly/`, eliminating external CDN dependencies.
3. **Full-Resolution Output:** Inference runs on a normalized network tensor while the predicted alpha matte is bilinearly rescaled back onto the full-resolution source bitmap (`rescale: true`), preserving original image dimensions up to safe browser canvas memory limits.
4. **General-Purpose Accuracy:** Unlike portrait-only matting models (e.g., `MODNet`), IS-Net segments people, hair, animals, products, and general foreground objects cleanly.

---

## 2. Licensing & Commercial Usage Restrictions

Before deploying this application commercially, review the licenses of every component in the stack:

| Component | License | Commercial / Network Deployment Implications |
| :--- | :--- | :--- |
| **`@imgly/background-removal`** | **GNU AGPL-3.0** | Strong copyleft license. If you deploy a web app using `@imgly/background-removal` over a network, AGPL-3.0 requires you to make the **entire application's source code** available to users under AGPL-3.0—**unless** you purchase a commercial license from IMG.LY (`support@img.ly`). |
| **`onnxruntime-web`** | **MIT** | Permissive; commercial use allowed with copyright notice. |
| **IS-Net / DIS Architecture** | **Apache-2.0** (upstream DIS); weights distributed via `@imgly/background-removal-data` | Model weights bundled in `@imgly/background-removal-data` should be treated under IMG.LY's distribution terms unless sourced/trained independently. |

### Commercial-Safe / Permissive Modular Alternatives Evaluated
The segmentation layer is abstracted behind `SegmentationProvider` (`src/ai/types.ts`) and `src/ai/providers/registry.ts` so the engine can be swapped without modifying the canvas compositor or UI:

1. **`@huggingface/transformers` (Apache-2.0) + `Xenova/modnet` (Apache-2.0):**
   - Fully permissive for proprietary commercial apps.
   - **Tradeoff:** Portrait-focused (human subjects); noticeably weaker on non-human objects/products compared to IS-Net.
2. **`@huggingface/transformers` (Apache-2.0) + `ZhengPeng7/BiRefNet` (MIT):**
   - Permissive MIT model weights with state-of-the-art edge quality.
   - **Tradeoff:** Full ONNX weights are ~500 MB–1 GB and require WebGPU + custom graph fixes to avoid WASM out-of-memory failures in standard browser tabs.
3. **`@huggingface/transformers` + `briaai/RMBG-1.4`:**
   - Strong general segmentation (~44–176 MB ONNX).
   - **Tradeoff:** `briaai-rmbg-1.4` weights carry a **non-commercial license** requiring a commercial agreement with BRIA AI.

---

## 3. Modular Engine Design

```text
src/ai/
├── types.ts                  # Provider-agnostic SegmentationProvider, ModelDescriptor, Progress & Output types
├── engine.ts                 # Orchestration, memory safety guards, progress normalization, abort handling
└── providers/
    ├── registry.ts           # Provider registration & lookup
    └── imglyProvider.ts      # @imgly/background-removal adapter (local-first publicPath + WebGPU/WASM fallback)
```

To integrate a new model (e.g., `@huggingface/transformers`, a WebWorker ONNX session, or an opt-in backend endpoint):
1. Implement `SegmentationProvider` in `src/ai/providers/<name>Provider.ts`.
2. Register it in `src/ai/providers/registry.ts`.
3. No changes are required in `src/editor/` (canvas compositor, undo/redo history, PNG export) or UI components.
