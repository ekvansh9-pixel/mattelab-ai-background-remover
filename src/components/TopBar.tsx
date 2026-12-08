import {
  Download,
  HelpCircle,
  ImagePlus,
  Info,
  Redo2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { BackgroundMode } from '../editor/types';

const LOGO_SRC = `${(import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/')}favicon.svg`;

interface TopBarProps {
  hasSession: boolean;
  hasCutout: boolean;
  isProcessing: boolean;
  canUndo: boolean;
  canRedo: boolean;
  backgroundMode: BackgroundMode;
  onUndo: () => void;
  onRedo: () => void;
  onRestoreOriginal: () => void;
  onResetSession: () => void;
  onPickNewImage: () => void;
  onDownloadResult: () => void;
  onOpenHelpModal: () => void;
  onOpenLicenseModal: () => void;
}

export function TopBar({
  hasSession,
  hasCutout,
  isProcessing,
  canUndo,
  canRedo,
  backgroundMode,
  onUndo,
  onRedo,
  onRestoreOriginal,
  onResetSession,
  onPickNewImage,
  onDownloadResult,
  onOpenHelpModal,
  onOpenLicenseModal,
}: TopBarProps) {
  const isTransparentExport = backgroundMode === 'transparent';

  return (
    <header className="sticky top-0 z-30 flex select-none flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#10131a]/95 px-4 py-2.5 backdrop-blur-md lg:px-6">
      {/* Brand + Privacy Badge */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2.5">
          <img
            src={LOGO_SRC}
            alt="MatteLab logo"
            className="h-8 w-8 rounded-lg border border-teal-400/25 object-cover"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-white">MatteLab</span>
              <span className="rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                Studio
              </span>
            </div>
            <p className="hidden text-[11px] text-zinc-400 sm:block">
              AI Background Segmentation &amp; Compositor
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenLicenseModal}
          className="hidden items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:border-emerald-400/40 hover:bg-emerald-500/15 md:inline-flex"
          title="View local AI architecture and license details"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>100% Local AI · Zero Uploads</span>
        </button>
      </div>

      {/* Studio Actions */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {hasSession && (
          <>
            <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#161a23] p-0.5">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo || isProcessing}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-300 transition hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo || isProcessing}
                title="Redo (Ctrl+Y)"
                aria-label="Redo"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-300 transition hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Redo2 className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={onRestoreOriginal}
              disabled={!hasCutout || isProcessing || backgroundMode === 'original'}
              title="Restore original image background (undoable)"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#161a23] px-3 text-xs font-medium text-zinc-200 transition hover:border-white/20 hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Restore Original</span>
            </button>

            <button
              type="button"
              onClick={onPickNewImage}
              title="Add or upload image(s)"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#161a23] px-3 text-xs font-medium text-zinc-200 transition hover:border-white/20 hover:bg-white/[0.08]"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Add / New Image</span>
            </button>

            <button
              type="button"
              onClick={onResetSession}
              title="Reset entire editing session"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#161a23] px-2.5 text-xs font-medium text-zinc-300 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Reset Session</span>
            </button>

            <button
              type="button"
              onClick={onDownloadResult}
              disabled={!hasCutout || isProcessing}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-teal-500 px-3.5 text-xs font-semibold text-slate-950 shadow-sm shadow-teal-500/20 transition hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isTransparentExport ? 'Download Transparent PNG' : 'Download PNG'}</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onOpenHelpModal}
          aria-label="Mask Guide & Shortcuts"
          title="Mask Editing Guide & Shortcuts"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161a23] text-zinc-400 transition hover:border-white/20 hover:text-white"
        >
          <HelpCircle className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onOpenLicenseModal}
          aria-label="Model & License Info"
          title="AI Model & Licensing Details"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161a23] text-zinc-400 transition hover:border-white/20 hover:text-white"
        >
          <Info className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
