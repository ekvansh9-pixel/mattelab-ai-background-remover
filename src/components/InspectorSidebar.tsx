import { useRef, useState } from 'react';
import {
  Brush,
  Cpu,
  Crop,
  Download,
  Eraser,
  Image as ImageIcon,
  Maximize2,
  MousePointer2,
  Palette,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ComputeDevice, ModelDescriptor } from '../ai/types';
import { ASPECT_RATIO_PRESETS, computeCropForPreset, resolvePixelCrop } from '../editor/compositor';
import type {
  AspectRatioPresetId,
  BackgroundConfig,
  BackgroundFit,
  BrushSettings,
  CropConfig,
  EditSnapshot,
  MaskRefinementSettings,
  SubjectFit,
  SubjectTransform,
} from '../editor/types';
import { formatDimensions, validateImageFile, validateImageMagicBytes } from '../utils/imageLoader';
import type { ViewportTool } from './ComparisonViewport';

const PRESET_COLORS = [
  { label: 'White', hex: '#ffffff' },
  { label: 'Black', hex: '#000000' },
  { label: 'Studio Gray', hex: '#e5e7eb' },
  { label: 'Slate', hex: '#0f172a' },
  { label: 'Teal', hex: '#0d9488' },
  { label: 'Cobalt', hex: '#2563eb' },
  { label: 'Coral', hex: '#e11d48' },
  { label: 'Amber', hex: '#f59e0b' },
] as const;

const PRESET_GRADIENTS = [
  { label: 'Obsidian Slate', from: '#1e293b', to: '#090d16', angle: 135 },
  { label: 'Studio Teal', from: '#0f766e', to: '#111827', angle: 145 },
  { label: 'Warm Linen', from: '#f6f1e7', to: '#e4ddd0', angle: 135 },
  { label: 'Soft Sky', from: '#eef4fa', to: '#c9dcf0', angle: 150 },
  { label: 'Sunset Dusk', from: '#f97316', to: '#db2777', angle: 130 },
  { label: 'Deep Cobalt', from: '#2563eb', to: '#1e1b4b', angle: 160 },
] as const;

interface InspectorSidebarProps {
  edit: EditSnapshot;
  tool: ViewportTool;
  brush: BrushSettings;
  models: readonly ModelDescriptor[];
  selectedModelId: string;
  selectedDevice: ComputeDevice;
  sourceWidth: number;
  sourceHeight: number;
  hasCutout: boolean;
  isProcessing: boolean;
  onChangeTool: (tool: ViewportTool) => void;
  onChangeBrush: (patch: Partial<BrushSettings>) => void;
  onPreviewRefinement: (patch: Partial<MaskRefinementSettings>) => void;
  onCommitRefinement: (patch: Partial<MaskRefinementSettings>, recordFrom?: EditSnapshot) => void;
  onResetMaskToAi: () => void;
  onCommitBackground: (patch: Partial<BackgroundConfig>) => void;
  onUploadCustomBackground: (file: File) => void;
  onPreviewTransform: (patch: Partial<SubjectTransform>) => void;
  onCommitTransform: (patch: Partial<SubjectTransform>, recordFrom?: EditSnapshot) => void;
  onResetTransform: () => void;
  onCommitCrop: (crop: CropConfig) => void;
  onResetCrop: () => void;
  onResetEdits: () => void;
  onSelectModel: (modelId: string) => void;
  onSelectDevice: (device: ComputeDevice) => void;
  onRerunSegmentation: () => void;
  onDownloadResult: () => void;
  onDownloadTransparentCutout: () => void;
}

interface RefinementSliderProps {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  disabled: boolean;
  onStart: () => void;
  onPreview: (val: number) => void;
  onCommit: (val: number) => void;
}

function RefinementSlider({
  label,
  valueLabel,
  min,
  max,
  step = 1,
  value,
  disabled,
  onStart,
  onPreview,
  onCommit,
}: RefinementSliderProps) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="text-zinc-400">{label}</span>
        <span className="font-mono text-zinc-200">{valueLabel}</span>
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        onPointerDown={onStart}
        onChange={(e) => onPreview(Number(e.target.value))}
        onPointerUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
        className="studio-slider w-full"
      />
    </div>
  );
}

export function InspectorSidebar({
  edit,
  tool,
  brush,
  models,
  selectedModelId,
  selectedDevice,
  sourceWidth,
  sourceHeight,
  hasCutout,
  isProcessing,
  onChangeTool,
  onChangeBrush,
  onPreviewRefinement,
  onCommitRefinement,
  onResetMaskToAi,
  onCommitBackground,
  onUploadCustomBackground,
  onPreviewTransform,
  onCommitTransform,
  onResetTransform,
  onCommitCrop,
  onResetCrop,
  onResetEdits,
  onSelectModel,
  onSelectDevice,
  onRerunSegmentation,
  onDownloadResult,
  onDownloadTransparentCutout,
}: InspectorSidebarProps) {
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [bgError, setBgError] = useState<string | null>(null);
  const sliderBaselineRef = useRef<EditSnapshot | null>(null);

  const displayedHex = hexDraft ?? edit.background.color;
  const activeTab = edit.background.mode === 'original' ? 'transparent' : edit.background.mode;
  const pixelCrop = resolvePixelCrop(sourceWidth, sourceHeight, edit.crop);

  const handleHexChange = (val: string) => {
    setHexDraft(val);
    if (/^#[0-9a-fA-F]{6}$/.test(val)) {
      onCommitBackground({ mode: 'color', color: val.toLowerCase() });
      setHexDraft(null);
    }
  };

  const handleBgFilePick = async (file: File) => {
    const check = validateImageFile(file);
    if (!check.valid) {
      setBgError(check.error);
      return;
    }
    const magicCheck = await validateImageMagicBytes(file);
    if (!magicCheck.valid) {
      setBgError(magicCheck.error);
      return;
    }
    setBgError(null);
    onUploadCustomBackground(file);
  };

  const handleSelectAspect = (presetId: AspectRatioPresetId) => {
    const nextCrop = computeCropForPreset(sourceWidth, sourceHeight, presetId);
    onCommitCrop(nextCrop);
  };

  const zoomPct = Math.round(edit.transform.scale * 100);
  const posXPct = Math.round(edit.transform.offsetX * 100);
  const posYPct = Math.round(edit.transform.offsetY * 100);
  const maskDisabled = !hasCutout || isProcessing || edit.background.mode === 'original';

  return (
    <aside className="flex w-full shrink-0 select-none flex-col gap-3.5 border-t border-white/[0.08] bg-[#12151c] p-4 lg:w-[356px] lg:overflow-y-auto lg:border-l lg:border-t-0">
      {/* 1. Mask & Edge Refine + Manual Brush */}
      <section className="rounded-xl border border-white/[0.08] bg-[#171b24] p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-200">
            <Sliders className="h-3.5 w-3.5 text-teal-400" />
            Mask &amp; Edge Refine
          </h2>
          <button
            type="button"
            onClick={onResetMaskToAi}
            disabled={maskDisabled}
            title="Reset manual brush and refinement sliders back to raw AI mask"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 transition hover:text-teal-300 disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            Reset AI Mask
          </button>
        </div>

        <div className="mt-3 rounded-lg border border-white/[0.07] bg-[#10131a] p-2.5">
          <div className="grid grid-cols-3 gap-1 text-[11px]">
            {(
              [
                { id: 'move', label: 'Move', icon: MousePointer2 },
                { id: 'brush-add', label: 'Add (+)', icon: Brush },
                { id: 'brush-erase', label: 'Erase (-)', icon: Eraser },
              ] as { id: ViewportTool; label: string; icon: typeof Brush }[]
            ).map((item) => {
              const Icon = item.icon;
              const active = tool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={maskDisabled}
                  onClick={() => onChangeTool(item.id)}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition ${
                    active
                      ? item.id === 'brush-add'
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40'
                        : item.id === 'brush-erase'
                          ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/40'
                          : 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/40'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2.5">
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-zinc-400">Brush Size</span>
                <span className="font-mono text-zinc-200">{brush.size} px</span>
              </div>
              <input
                type="range"
                aria-label="Brush size"
                min={4}
                max={150}
                value={brush.size}
                disabled={maskDisabled}
                onChange={(e) => onChangeBrush({ size: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-zinc-400">Hardness</span>
                <span className="font-mono text-zinc-200">{brush.hardness}%</span>
              </div>
              <input
                type="range"
                aria-label="Brush hardness"
                min={0}
                max={100}
                value={brush.hardness}
                disabled={maskDisabled}
                onChange={(e) => onChangeBrush({ hardness: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          </div>
        </div>

        <div className="mt-3 space-y-2.5">
          <RefinementSlider
            label="Fine Hair & Interior Lock"
            valueLabel={`${edit.refinement.edgePreservation}%`}
            min={0}
            max={100}
            value={edit.refinement.edgePreservation}
            disabled={maskDisabled}
            onStart={() => {
              sliderBaselineRef.current = edit;
            }}
            onPreview={(v) => onPreviewRefinement({ edgePreservation: v })}
            onCommit={(v) => {
              onCommitRefinement({ edgePreservation: v }, sliderBaselineRef.current ?? undefined);
              sliderBaselineRef.current = null;
            }}
          />

          <div className="grid grid-cols-2 gap-3">
            <RefinementSlider
              label="Threshold"
              valueLabel={`${edit.refinement.threshold}%`}
              min={5}
              max={95}
              value={edit.refinement.threshold}
              disabled={maskDisabled}
              onStart={() => {
                sliderBaselineRef.current = edit;
              }}
              onPreview={(v) => onPreviewRefinement({ threshold: v })}
              onCommit={(v) => {
                onCommitRefinement({ threshold: v }, sliderBaselineRef.current ?? undefined);
                sliderBaselineRef.current = null;
              }}
            />

            <RefinementSlider
              label="Mask Contrast"
              valueLabel={`${edit.refinement.contrast}%`}
              min={0}
              max={100}
              value={edit.refinement.contrast}
              disabled={maskDisabled}
              onStart={() => {
                sliderBaselineRef.current = edit;
              }}
              onPreview={(v) => onPreviewRefinement({ contrast: v })}
              onCommit={(v) => {
                onCommitRefinement({ contrast: v }, sliderBaselineRef.current ?? undefined);
                sliderBaselineRef.current = null;
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <RefinementSlider
              label="Expand / Contract"
              valueLabel={`${edit.refinement.shiftEdge > 0 ? '+' : ''}${edit.refinement.shiftEdge} px`}
              min={-20}
              max={20}
              value={edit.refinement.shiftEdge}
              disabled={maskDisabled}
              onStart={() => {
                sliderBaselineRef.current = edit;
              }}
              onPreview={(v) => onPreviewRefinement({ shiftEdge: v })}
              onCommit={(v) => {
                onCommitRefinement({ shiftEdge: v }, sliderBaselineRef.current ?? undefined);
                sliderBaselineRef.current = null;
              }}
            />

            <RefinementSlider
              label="Smooth Edge"
              valueLabel={`${edit.refinement.smooth} px`}
              min={0}
              max={15}
              value={edit.refinement.smooth}
              disabled={maskDisabled}
              onStart={() => {
                sliderBaselineRef.current = edit;
              }}
              onPreview={(v) => onPreviewRefinement({ smooth: v })}
              onCommit={(v) => {
                onCommitRefinement({ smooth: v }, sliderBaselineRef.current ?? undefined);
                sliderBaselineRef.current = null;
              }}
            />
          </div>

          <RefinementSlider
            label="Feather Edge"
            valueLabel={`${edit.refinement.feather} px`}
            min={0}
            max={25}
            value={edit.refinement.feather}
            disabled={maskDisabled}
            onStart={() => {
              sliderBaselineRef.current = edit;
            }}
            onPreview={(v) => onPreviewRefinement({ feather: v })}
            onCommit={(v) => {
              onCommitRefinement({ feather: v }, sliderBaselineRef.current ?? undefined);
              sliderBaselineRef.current = null;
            }}
          />

          <div className="rounded-lg border border-white/[0.07] bg-[#10131a] p-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-zinc-200">Edge Color Decontamination</span>
              <input
                type="checkbox"
                disabled={maskDisabled}
                checked={edit.refinement.decontaminateColors}
                onChange={(e) =>
                  onCommitRefinement({ decontaminateColors: e.target.checked })
                }
                className="h-4 w-4 rounded border-white/20 bg-[#0b0d11] accent-teal-500"
              />
            </label>
            <p className="mt-1 text-[10px] leading-relaxed text-zinc-400">
              Optional edge-only halo cleanup on semi-transparent hair/borders. Fully opaque subject
              RGB pixels remain untouched.
            </p>
            {edit.refinement.decontaminateColors && (
              <div className="mt-2">
                <RefinementSlider
                  label="Edge Cleanup Strength"
                  valueLabel={`${edit.refinement.decontaminateAmount}%`}
                  min={0}
                  max={100}
                  value={edit.refinement.decontaminateAmount}
                  disabled={maskDisabled}
                  onStart={() => {
                    sliderBaselineRef.current = edit;
                  }}
                  onPreview={(v) => onPreviewRefinement({ decontaminateAmount: v })}
                  onCommit={(v) => {
                    onCommitRefinement(
                      { decontaminateAmount: v },
                      sliderBaselineRef.current ?? undefined
                    );
                    sliderBaselineRef.current = null;
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. Background Replacement (Transparent, Solid, Gradient, Image) */}
      <section className="rounded-xl border border-white/[0.08] bg-[#171b24] p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-200">
            <Palette className="h-3.5 w-3.5 text-teal-400" />
            Background
          </h2>
          <button
            type="button"
            onClick={onResetEdits}
            disabled={!hasCutout || isProcessing}
            className="text-[11px] font-medium text-zinc-400 transition hover:text-teal-300 disabled:opacity-40"
          >
            Reset to Transparent
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="mt-3 grid grid-cols-4 gap-1 rounded-lg border border-white/[0.08] bg-[#0e1117] p-0.5 text-[11px]">
          {(
            [
              { id: 'transparent', label: 'None' },
              { id: 'color', label: 'Color' },
              { id: 'gradient', label: 'Gradient' },
              { id: 'image', label: 'Image' },
            ] as const
          ).map((tab) => {
            const active =
              activeTab === tab.id &&
              (tab.id !== 'transparent' || edit.background.mode !== 'original');
            return (
              <button
                key={tab.id}
                type="button"
                disabled={!hasCutout || isProcessing}
                onClick={() => {
                  if (tab.id === 'image' && !edit.background.imageUrl) {
                    bgFileInputRef.current?.click();
                  } else {
                    onCommitBackground({ mode: tab.id });
                  }
                }}
                className={`rounded-md py-1.5 font-medium transition ${
                  active
                    ? 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/35'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Quick Solid Swatches */}
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] text-zinc-400">Solid Backdrops</div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!hasCutout || isProcessing}
              onClick={() => onCommitBackground({ mode: 'transparent' })}
              title="Transparent Checkerboard"
              aria-label="Transparent background"
              className={`checkerboard-light h-7 w-7 rounded-lg border transition ${
                edit.background.mode === 'transparent'
                  ? 'border-teal-400 ring-2 ring-teal-400/40'
                  : 'border-white/20 hover:border-white/50'
              }`}
            />
            {PRESET_COLORS.map((swatch) => {
              const selected =
                edit.background.mode === 'color' &&
                edit.background.color.toLowerCase() === swatch.hex.toLowerCase();
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  disabled={!hasCutout || isProcessing}
                  onClick={() => {
                    setHexDraft(null);
                    onCommitBackground({ mode: 'color', color: swatch.hex });
                  }}
                  title={`${swatch.label} (${swatch.hex})`}
                  aria-label={`${swatch.label} background`}
                  style={{ backgroundColor: swatch.hex }}
                  className={`h-7 w-7 rounded-lg border transition ${
                    selected
                      ? 'border-teal-400 ring-2 ring-teal-400/40'
                      : 'border-white/20 hover:border-white/50'
                  }`}
                />
              );
            })}
          </div>
        </div>

        {/* Custom Color Picker */}
        <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-white/[0.07] bg-[#10131a] px-2.5 py-2">
          <input
            type="color"
            aria-label="Custom background color picker"
            disabled={!hasCutout || isProcessing}
            value={edit.background.color}
            onChange={(e) => {
              setHexDraft(null);
              onCommitBackground({ mode: 'color', color: e.target.value });
            }}
            className="h-7 w-9 cursor-pointer rounded border border-white/15 bg-transparent p-0"
          />
          <div className="flex flex-1 items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">Custom Hex</span>
            <input
              type="text"
              aria-label="Custom background hex code"
              disabled={!hasCutout || isProcessing}
              value={displayedHex}
              onChange={(e) => handleHexChange(e.target.value)}
              onBlur={() => setHexDraft(null)}
              maxLength={7}
              className="w-20 rounded border border-white/10 bg-[#0b0d11] px-2 py-1 font-mono text-xs text-zinc-200 outline-none focus:border-teal-400/60"
            />
          </div>
        </div>

        {/* Studio Gradients */}
        <div className="mt-3 border-t border-white/[0.06] pt-3">
          <div className="mb-1.5 text-[11px] text-zinc-400">Studio Gradients</div>
          <div className="grid grid-cols-6 gap-1.5">
            {PRESET_GRADIENTS.map((g) => {
              const selected =
                edit.background.mode === 'gradient' &&
                edit.background.gradient.from === g.from &&
                edit.background.gradient.to === g.to;
              return (
                <button
                  key={g.label}
                  type="button"
                  disabled={!hasCutout || isProcessing}
                  onClick={() =>
                    onCommitBackground({
                      mode: 'gradient',
                      gradient: { from: g.from, to: g.to, angle: g.angle },
                    })
                  }
                  title={g.label}
                  aria-label={`${g.label} gradient`}
                  style={{
                    background: `linear-gradient(${g.angle}deg, ${g.from}, ${g.to})`,
                  }}
                  className={`h-7 rounded-lg border transition ${
                    selected
                      ? 'border-teal-400 ring-2 ring-teal-400/40'
                      : 'border-white/20 hover:border-white/50'
                  }`}
                />
              );
            })}
          </div>

          {edit.background.mode === 'gradient' && (
            <div className="mt-2.5 space-y-2 rounded-lg border border-white/[0.07] bg-[#10131a] p-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <label className="flex items-center gap-1.5 text-zinc-400">
                  <span>From</span>
                  <input
                    type="color"
                    aria-label="Gradient start color"
                    value={edit.background.gradient.from}
                    onChange={(e) =>
                      onCommitBackground({
                        mode: 'gradient',
                        gradient: { ...edit.background.gradient, from: e.target.value },
                      })
                    }
                    className="h-6 w-7 cursor-pointer rounded border border-white/15 bg-transparent"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-zinc-400">
                  <span>To</span>
                  <input
                    type="color"
                    aria-label="Gradient end color"
                    value={edit.background.gradient.to}
                    onChange={(e) =>
                      onCommitBackground({
                        mode: 'gradient',
                        gradient: { ...edit.background.gradient, to: e.target.value },
                      })
                    }
                    className="h-6 w-7 cursor-pointer rounded border border-white/15 bg-transparent"
                  />
                </label>
                <span className="font-mono text-zinc-200">{edit.background.gradient.angle}°</span>
              </div>
              <input
                type="range"
                aria-label="Gradient angle"
                min={0}
                max={360}
                value={edit.background.gradient.angle}
                onChange={(e) =>
                  onCommitBackground({
                    mode: 'gradient',
                    gradient: {
                      ...edit.background.gradient,
                      angle: Number(e.target.value),
                    },
                  })
                }
                className="studio-slider w-full"
              />
            </div>
          )}
        </div>

        {/* Custom Background Image Controls */}
        <div className="mt-3 border-t border-white/[0.06] pt-3">
          <input
            ref={bgFileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleBgFilePick(file);
              e.target.value = '';
            }}
          />

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={!hasCutout || isProcessing}
              onClick={() => bgFileInputRef.current?.click()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#10131a] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-teal-400/40 hover:text-teal-300 disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{edit.background.imageUrl ? 'Replace Bg Image' : 'Upload Bg Image'}</span>
            </button>

            {edit.background.imageUrl && (
              <button
                type="button"
                disabled={!hasCutout || isProcessing}
                onClick={() =>
                  onCommitBackground({
                    mode: 'transparent',
                    imageUrl: null,
                    imageName: null,
                  })
                }
                title="Remove custom background image"
                aria-label="Remove custom background image"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#10131a] text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {bgError && <p className="mt-1.5 text-[11px] text-rose-300">{bgError}</p>}

          {edit.background.imageUrl && (
            <div className="mt-2.5 space-y-2 rounded-lg border border-white/[0.07] bg-[#10131a] p-2.5">
              <div className="flex items-center gap-2.5">
                <img
                  src={edit.background.imageUrl}
                  alt="Custom background thumbnail"
                  className="h-8 w-10 rounded object-cover ring-1 ring-white/10"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-200">
                    <ImageIcon className="h-3 w-3 shrink-0 text-teal-400" />
                    <span className="truncate">{edit.background.imageName ?? 'Background image'}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-zinc-400">Bg Fit</span>
                <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0b0d11] p-0.5">
                  {(['cover', 'contain', 'stretch'] as BackgroundFit[]).map((fit) => (
                    <button
                      key={fit}
                      type="button"
                      onClick={() => onCommitBackground({ mode: 'image', imageFit: fit })}
                      className={`rounded px-2 py-0.5 capitalize transition ${
                        edit.background.imageFit === fit
                          ? 'bg-teal-500/20 text-teal-300'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {fit}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 3. Crop & Social Aspect Ratio Presets */}
      <section className="rounded-xl border border-white/[0.08] bg-[#171b24] p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-200">
            <Crop className="h-3.5 w-3.5 text-teal-400" />
            Crop &amp; Aspect Ratio
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasCutout || isProcessing}
              onClick={() => onChangeTool(tool === 'crop' ? 'move' : 'crop')}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                tool === 'crop'
                  ? 'bg-teal-500/20 text-teal-300'
                  : 'text-zinc-400 hover:text-teal-300'
              }`}
            >
              {tool === 'crop' ? 'Done Crop' : 'Edit Box'}
            </button>
            <button
              type="button"
              onClick={onResetCrop}
              disabled={!hasCutout || isProcessing}
              className="text-[11px] font-medium text-zinc-400 transition hover:text-teal-300 disabled:opacity-40"
            >
              Reset
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-1.5 text-[11px]">
          {ASPECT_RATIO_PRESETS.map((preset) => {
            const active = edit.crop.preset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={!hasCutout || isProcessing}
                onClick={() => handleSelectAspect(preset.id)}
                className={`rounded-lg border px-2 py-1.5 text-left transition ${
                  active
                    ? 'border-teal-400/50 bg-teal-500/15 text-teal-300'
                    : 'border-white/[0.08] bg-[#10131a] text-zinc-300 hover:border-white/20'
                }`}
              >
                <div className="font-semibold">{preset.label}</div>
                <div className="truncate text-[10px] text-zinc-400">{preset.subtitle}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Subject Positioning, Zoom & Fit */}
      <section className="rounded-xl border border-white/[0.08] bg-[#171b24] p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-200">
            <Maximize2 className="h-3.5 w-3.5 text-teal-400" />
            Position, Zoom &amp; Fit
          </h2>
          <button
            type="button"
            onClick={onResetTransform}
            disabled={!hasCutout || isProcessing}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 transition hover:text-teal-300 disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            Center
          </button>
        </div>

        <div className="mt-3">
          <div className="mb-1.5 text-[11px] text-zinc-400">Subject Fit</div>
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/[0.08] bg-[#0e1117] p-0.5 text-[11px]">
            {(
              [
                { id: 'contain', label: 'Contain' },
                { id: 'cover', label: 'Auto-Frame' },
                { id: 'native', label: '1:1 Pixel' },
              ] as { id: SubjectFit; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={maskDisabled}
                onClick={() => onCommitTransform({ fit: opt.id })}
                className={`rounded-md py-1.5 font-medium transition ${
                  edit.transform.fit === opt.id
                    ? 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/35'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="text-zinc-400">Subject Zoom</span>
            <span className="font-mono text-zinc-200">{zoomPct}%</span>
          </div>
          <input
            type="range"
            aria-label="Subject zoom"
            min={25}
            max={300}
            step={1}
            disabled={maskDisabled}
            value={zoomPct}
            onPointerDown={() => {
              sliderBaselineRef.current = edit;
            }}
            onChange={(e) => onPreviewTransform({ scale: Number(e.target.value) / 100 })}
            onPointerUp={(e) => {
              onCommitTransform(
                { scale: Number((e.target as HTMLInputElement).value) / 100 },
                sliderBaselineRef.current ?? undefined
              );
              sliderBaselineRef.current = null;
            }}
            className="studio-slider w-full"
          />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">Offset X</span>
              <span className="font-mono text-zinc-200">{posXPct}%</span>
            </div>
            <input
              type="range"
              aria-label="Horizontal offset"
              min={-50}
              max={50}
              step={1}
              disabled={maskDisabled}
              value={posXPct}
              onPointerDown={() => {
                sliderBaselineRef.current = edit;
              }}
              onChange={(e) => onPreviewTransform({ offsetX: Number(e.target.value) / 100 })}
              onPointerUp={(e) => {
                onCommitTransform(
                  { offsetX: Number((e.target as HTMLInputElement).value) / 100 },
                  sliderBaselineRef.current ?? undefined
                );
                sliderBaselineRef.current = null;
              }}
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">Offset Y</span>
              <span className="font-mono text-zinc-200">{posYPct}%</span>
            </div>
            <input
              type="range"
              aria-label="Vertical offset"
              min={-50}
              max={50}
              step={1}
              disabled={maskDisabled}
              value={posYPct}
              onPointerDown={() => {
                sliderBaselineRef.current = edit;
              }}
              onChange={(e) => onPreviewTransform({ offsetY: Number(e.target.value) / 100 })}
              onPointerUp={(e) => {
                onCommitTransform(
                  { offsetY: Number((e.target as HTMLInputElement).value) / 100 },
                  sliderBaselineRef.current ?? undefined
                );
                sliderBaselineRef.current = null;
              }}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </section>

      {/* 5. AI Model Engine */}
      <section className="rounded-xl border border-white/[0.08] bg-[#171b24] p-3.5">
        <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-200">
          <Sparkles className="h-3.5 w-3.5 text-teal-400" />
          AI Segmentation Model
        </h2>

        <div className="mt-3 space-y-2.5">
          <select
            aria-label="Segmentation model"
            disabled={isProcessing}
            value={selectedModelId}
            onChange={(e) => onSelectModel(e.target.value)}
            className="w-full rounded-lg border border-white/[0.08] bg-[#10131a] px-2.5 py-2 text-xs text-zinc-200 outline-none focus:border-teal-400/60"
          >
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label} (~{model.approxSizeMb} MB)
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <select
              aria-label="Execution device"
              disabled={isProcessing}
              value={selectedDevice}
              onChange={(e) => onSelectDevice(e.target.value as ComputeDevice)}
              className="w-full rounded-lg border border-white/[0.08] bg-[#10131a] px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-teal-400/60"
            >
              <option value="auto">Auto (WebGPU → WASM SIMD)</option>
              <option value="gpu">WebGPU (GPU Accelerated)</option>
              <option value="cpu">WASM SIMD (CPU Fallback)</option>
            </select>
          </div>

          <button
            type="button"
            disabled={isProcessing}
            onClick={onRerunSegmentation}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#10131a] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-teal-400/45 hover:text-teal-300 disabled:opacity-40"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Re-run Segmentation</span>
          </button>
        </div>
      </section>

      {/* 6. Export Summary */}
      <section className="mt-auto rounded-xl border border-teal-500/20 bg-teal-500/[0.06] p-3.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-zinc-200">Export Resolution</span>
          <span className="font-mono text-teal-300">
            {pixelCrop.width > 0 ? formatDimensions(pixelCrop.width, pixelCrop.height) : '—'}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-zinc-400">
          {edit.background.mode === 'transparent'
            ? 'Bit-exact lossless RGBA PNG preserving original RGB pixels and color profile.'
            : edit.background.mode === 'original'
              ? 'Original image restored (lossless PNG export).'
              : 'Lossless PNG composited at full selected resolution.'}
        </p>

        <div className="mt-3 flex flex-col gap-2">
          <button
            type="button"
            disabled={!hasCutout || isProcessing}
            onClick={onDownloadResult}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-500 px-3.5 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
            <span>
              {edit.background.mode === 'transparent'
                ? 'Download Transparent PNG'
                : 'Download Composed PNG'}
            </span>
          </button>

          {edit.background.mode !== 'transparent' && (
            <button
              type="button"
              disabled={!hasCutout || isProcessing}
              onClick={onDownloadTransparentCutout}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#10131a] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-teal-400/40 hover:text-teal-300 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Transparent Cutout (PNG)</span>
            </button>
          )}
        </div>
      </section>
    </aside>
  );
}
