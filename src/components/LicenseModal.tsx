import { Cpu, Lock, Scale, X } from 'lucide-react';
import type { SegmentationProvider } from '../ai/types';

interface LicenseModalProps {
  open: boolean;
  provider: SegmentationProvider;
  onClose: () => void;
}

export function LicenseModal({ open, provider, onClose }: LicenseModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="license-modal-title"
    >
      <div className="w-full max-w-xl rounded-2xl border border-white/10 bg-[#12151c] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="license-modal-title" className="text-base font-semibold text-white">
              Client-Side AI Engine &amp; Licensing
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Modular segmentation architecture running directly in your browser.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4 text-xs leading-relaxed text-zinc-300">
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3.5">
            <div className="flex items-center gap-2 font-medium text-emerald-300">
              <Lock className="h-4 w-4" />
              <span>100% Local Processing — No Server Image Uploads</span>
            </div>
            <p className="mt-1.5 text-emerald-100/80">
              All image decoding, neural alpha mask extraction, mask refinement, brush edits, and
              lossless PNG export happen strictly inside your browser tab via ONNX Runtime Web
              (WebGPU / WASM SIMD). Your images never leave your device.
            </p>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#181c25] p-3.5">
            <div className="flex items-center gap-2 font-medium text-white">
              <Cpu className="h-4 w-4 text-teal-400" />
              <span>Active Segmentation Provider: {provider.name}</span>
            </div>
            <p className="mt-1.5 text-zinc-400">{provider.description}</p>
            <ul className="mt-2.5 space-y-1 text-zinc-300">
              {provider.models.map((m) => (
                <li
                  key={m.id}
                  className="flex items-center justify-between gap-2 rounded bg-black/25 px-2.5 py-1.5"
                >
                  <span className="font-medium text-zinc-200">{m.label}</span>
                  <span className="font-mono text-[11px] text-zinc-400">~{m.approxSizeMb} MB</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5">
            <div className="flex items-center gap-2 font-medium text-amber-200">
              <Scale className="h-4 w-4" />
              <span>Licensing &amp; Commercial Usage Notice ({provider.license.spdx})</span>
            </div>
            <p className="mt-1.5 text-amber-100/85">{provider.license.commercialNotice}</p>
            <p className="mt-2 text-amber-100/75">
              Segmentation is isolated behind the provider-agnostic{' '}
              <code className="rounded bg-black/30 px-1 py-0.5 font-mono text-[11px]">
                SegmentationProvider
              </code>{' '}
              interface in <code className="rounded bg-black/30 px-1 py-0.5 font-mono text-[11px]">src/ai/</code> so
              permissive models can be swapped in cleanly.
            </p>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/10 px-4 py-2 text-xs font-medium text-white transition hover:bg-white/15"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
