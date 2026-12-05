import { Brush, Eraser, Keyboard, ShieldCheck, Sliders, X } from 'lucide-react';

interface HelpModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: 'E', desc: 'Erase Brush (remove unwanted regions)' },
  { keys: 'R', desc: 'Restore Brush (recover subject details)' },
  { keys: 'V', desc: 'Move / Reposition subject' },
  { keys: '[ / ]', desc: 'Decrease / Increase brush size' },
  { keys: 'Ctrl + Z / Y', desc: 'Undo / Redo mask, brush, crop & backdrop edits' },
  { keys: 'Ctrl + V', desc: 'Paste image from clipboard' },
  { keys: '+ / - / 0', desc: 'Zoom in / Zoom out / Fit to screen' },
];

export function HelpModal({ open, onClose }: HelpModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/10 bg-[#12151c] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="help-modal-title" className="text-base font-semibold text-white">
              Mask Editing Guide &amp; Shortcuts
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Non-destructive alpha masking that keeps your original RGB pixels intact.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4 text-xs leading-relaxed text-zinc-300">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-white/[0.08] bg-[#181c25] p-3.5">
              <div className="flex items-center gap-2 font-medium text-rose-300">
                <Eraser className="h-4 w-4" />
                <span>Erase Brush (- Erase)</span>
              </div>
              <p className="mt-1.5 text-zinc-400">
                Paints transparency onto the alpha mask to clean up leftover background fragments.
                Source RGB pixels remain untouched and reversible.
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#181c25] p-3.5">
              <div className="flex items-center gap-2 font-medium text-emerald-300">
                <Brush className="h-4 w-4" />
                <span>Restore Brush (+ Add)</span>
              </div>
              <p className="mt-1.5 text-zinc-400">
                Recovers fine subject details (hair, clothing edges, jewelry) directly from the
                original image pixels.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#181c25] p-3.5">
            <div className="flex items-center gap-2 font-medium text-teal-300">
              <Sliders className="h-4 w-4" />
              <span>Mask Refinement &amp; Optional Decontamination</span>
            </div>
            <p className="mt-1.5 text-zinc-400">
              Threshold, Contrast, Shift Edge, Smooth, and Feather modify only the alpha mask. Use{' '}
              <strong className="text-zinc-200">Mask Overlay</strong> or{' '}
              <strong className="text-zinc-200">Alpha B&amp;W</strong> to inspect fine edges.
            </p>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#181c25] p-3.5">
            <div className="flex items-center gap-2 font-medium text-white">
              <Keyboard className="h-4 w-4 text-teal-400" />
              <span>Keyboard Shortcuts</span>
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {SHORTCUTS.map((s) => (
                <div
                  key={s.keys}
                  className="flex items-center justify-between gap-2 rounded bg-black/30 px-2.5 py-1.5"
                >
                  <span className="text-zinc-400">{s.desc}</span>
                  <kbd className="shrink-0 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                    {s.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3.5 py-2.5 text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>All processing stays 100% local in your browser. Zero server uploads.</span>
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
