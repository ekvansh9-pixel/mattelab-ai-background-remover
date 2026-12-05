import { useRef, useState } from 'react';
import {
  AlertCircle,
  Clipboard,
  Cpu,
  Image as ImageIcon,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import type { ComputeDevice, ModelDescriptor } from '../ai/types';

export interface SampleImageItem {
  id: string;
  label: string;
  category: string;
  src: string;
}

interface UploadDropzoneProps {
  models: readonly ModelDescriptor[];
  selectedModelId: string;
  selectedDevice: ComputeDevice;
  samples: readonly SampleImageItem[];
  errorMessage: string | null;
  onSelectModel: (modelId: string) => void;
  onSelectDevice: (device: ComputeDevice) => void;
  onFilesSelected: (files: File[]) => void;
  onSampleSelected: (sample: SampleImageItem) => void;
  onPasteFromClipboard: () => void;
}

export function UploadDropzone({
  models,
  selectedModelId,
  selectedDevice,
  samples,
  errorMessage,
  onSelectModel,
  onSelectDevice,
  onFilesSelected,
  onSampleSelected,
  onPasteFromClipboard,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      onFilesSelected(files);
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-8 lg:px-8">
      {/* Studio Headline */}
      <div className="mx-auto max-w-2xl text-center">
        <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-teal-500/25 bg-teal-500/10 px-3 py-1 text-xs font-medium text-teal-300">
          <Sparkles className="h-3.5 w-3.5" />
          <span>On-Device Neural Segmentation · Pixel-Exact Transparent PNG</span>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Precision Background Removal in Your Browser
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
          Automatically isolate people, hair, fur, clothing, and products with real local ONNX AI
          models. Refine masks non-destructively, swap solid/gradient/image backdrops, crop for
          social formats, and export lossless PNGs without uploading images to any server.
        </p>
      </div>

      {/* Error Alert */}
      {errorMessage && (
        <div
          role="alert"
          className="mx-auto mt-6 flex w-full max-w-2xl items-start gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Dropzone Card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        role="button"
        tabIndex={0}
        aria-label="Upload images for background removal"
        className={`group relative mx-auto mt-7 flex w-full max-w-2xl cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center transition-all ${
          isDragging
            ? 'border-teal-400 bg-teal-500/10 shadow-lg shadow-teal-500/10'
            : 'border-white/15 bg-[#12151c] hover:border-teal-400/60 hover:bg-[#151922]'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length > 0) onFilesSelected(files);
            e.target.value = '';
          }}
        />

        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-teal-400/25 bg-teal-500/10 text-teal-300 transition-transform group-hover:scale-105">
          <UploadCloud className="h-7 w-7" />
        </div>

        <p className="mt-4 text-base font-medium text-white">
          Drop one or multiple images here, or{' '}
          <span className="text-teal-300 underline underline-offset-4">browse files</span>
        </p>
        <p className="mt-1.5 text-xs text-zinc-400">
          Supports JPG, JPEG, PNG, and WEBP · Up to 50 MB · Batch processing &amp; original RGB preserved
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-zinc-400">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPasteFromClipboard();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/[0.06] px-2.5 py-1 text-zinc-200 transition hover:border-teal-400/50 hover:text-teal-300"
          >
            <Clipboard className="h-3.5 w-3.5 text-teal-400" />
            Paste Image (Ctrl+V)
          </button>
          <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-1">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Private client-side inference
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-1">
            <Cpu className="h-3.5 w-3.5 text-teal-400" />
            WebGPU &amp; WASM SIMD accelerated
          </span>
        </div>
      </div>

      {/* Pre-Run Model & Hardware Controls */}
      <div className="mx-auto mt-5 flex w-full max-w-2xl flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#12151c] px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-zinc-300">AI Model:</span>
          <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0b0d11] p-0.5">
            {models.map((model) => {
              const active = model.id === selectedModelId;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => onSelectModel(model.id)}
                  title={model.description}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    active
                      ? 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/35'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {model.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-medium text-zinc-300">Backend:</span>
          <select
            aria-label="Compute backend"
            value={selectedDevice}
            onChange={(e) => onSelectDevice(e.target.value as ComputeDevice)}
            className="rounded-lg border border-white/[0.08] bg-[#0b0d11] px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-teal-400/60"
          >
            <option value="auto">Auto (WebGPU → WASM)</option>
            <option value="gpu">WebGPU (GPU)</option>
            <option value="cpu">WASM SIMD (CPU)</option>
          </select>
        </div>
      </div>

      {/* Sample Studio Images */}
      {samples.length > 0 && (
        <div className="mx-auto mt-7 w-full max-w-2xl">
          <div className="mb-2.5 flex items-center justify-between text-xs text-zinc-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
              <ImageIcon className="h-3.5 w-3.5 text-teal-400" />
              Test with a local studio sample
            </span>
            <span>Real AI segmentation · No mock cutouts</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {samples.map((sample) => (
              <button
                key={sample.id}
                type="button"
                onClick={() => onSampleSelected(sample)}
                className="group flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#12151c] p-2.5 text-left transition hover:border-teal-400/45 hover:bg-[#171b24]"
              >
                <img
                  src={sample.src}
                  alt={sample.label}
                  className="h-12 w-16 shrink-0 rounded-lg object-cover ring-1 ring-white/10"
                />
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-white group-hover:text-teal-300">
                    {sample.label}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">{sample.category}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
