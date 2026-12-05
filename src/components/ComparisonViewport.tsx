import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brush,
  CheckCircle2,
  Columns2,
  Crop,
  Eraser,
  Eye,
  Grid2x2,
  GripVertical,
  Layers,
  Loader2,
  MousePointer2,
  Move,
  RefreshCw,
  SlidersHorizontal,
  X,
  ZoomIn,
} from 'lucide-react';
import type { SegmentationProgress } from '../ai/types';
import {
  ASPECT_RATIO_PRESETS,
  clientPointToMaskPixel,
  renderCompositionToCanvas,
  resolvePixelCrop,
  type CompositionSources,
} from '../editor/compositor';
import type {
  BrushSettings,
  CheckerboardTone,
  CropConfig,
  EditSnapshot,
  SubjectTransform,
  ViewMode,
} from '../editor/types';
import { formatDimensions } from '../utils/imageLoader';

export type ViewportTool = 'move' | 'brush-add' | 'brush-erase' | 'crop';

export interface SessionQueueSummary {
  id: string;
  fileName: string;
  thumbnailUrl: string;
  status: 'queued' | 'processing' | 'ready' | 'error';
  progressPct: number;
}

interface PreviewCanvasProps {
  sources: CompositionSources;
  edit: EditSnapshot;
  viewMode: ViewMode;
  checkerboardTone: CheckerboardTone;
  tool: ViewportTool;
  brush: BrushSettings;
  inspectorZoom: number;
  canEditCanvas: boolean;
  onPreviewTransform: (patch: Partial<SubjectTransform>) => void;
  onCommitTransform: (patch: Partial<SubjectTransform>, recordFrom: EditSnapshot) => void;
  onBrushStrokeStart: (x: number, y: number) => void;
  onBrushStrokeMove: (x: number, y: number) => void;
  onBrushStrokeEnd: () => void;
}

const MAX_PREVIEW_EDGE = 1800;

function ComposedCanvas({
  sources,
  edit,
  viewMode,
  checkerboardTone,
  tool,
  brush,
  inspectorZoom,
  canEditCanvas,
  onPreviewTransform,
  onCommitTransform,
  onBrushStrokeStart,
  onBrushStrokeMove,
  onBrushStrokeEnd,
}: PreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cursorInfo, setCursorInfo] = useState<{
    x: number;
    y: number;
    displayDiameter: number;
  } | null>(null);

  const dragMoveRef = useRef<{
    startX: number;
    startY: number;
    initialOffsetX: number;
    initialOffsetY: number;
    baseline: EditSnapshot;
  } | null>(null);
  const paintingRef = useRef(false);

  const isCropMode = tool === 'crop' && canEditCanvas;
  const pixelCrop = resolvePixelCrop(sources.width, sources.height, edit.crop);
  const displayWidth = isCropMode ? sources.width : pixelCrop.width;
  const displayHeight = isCropMode ? sources.height : pixelCrop.height;

  const isBrushActive =
    canEditCanvas &&
    edit.background.mode !== 'original' &&
    (tool === 'brush-add' || tool === 'brush-erase');

  const applySubjectTransformToBrush =
    viewMode !== 'mask-bw' && viewMode !== 'mask-overlay';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || sources.width <= 0 || sources.height <= 0) return;

    const maxEdge = inspectorZoom >= 1 ? Math.max(displayWidth, displayHeight) : MAX_PREVIEW_EDGE;
    const scale = Math.min(1, maxEdge / Math.max(1, displayWidth, displayHeight));
    const renderW = Math.max(1, Math.round(displayWidth * scale));
    const renderH = Math.max(1, Math.round(displayHeight * scale));

    renderCompositionToCanvas(
      canvas,
      sources,
      edit,
      viewMode,
      renderW,
      renderH,
      isCropMode
    );
  }, [sources, edit, viewMode, inspectorZoom, displayWidth, displayHeight, isCropMode]);

  const updateCursorOverlay = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !isBrushActive || displayWidth <= 0) {
      setCursorInfo(null);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const displayScale = rect.width / displayWidth;
    const subjectScale = applySubjectTransformToBrush ? edit.transform.scale : 1;
    setCursorInfo({
      x: clientX - rect.left,
      y: clientY - rect.top,
      displayDiameter: Math.max(4, brush.size * displayScale * subjectScale),
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canEditCanvas || e.button !== 0 || isCropMode) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (isBrushActive) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      paintingRef.current = true;
      const rect = canvas.getBoundingClientRect();
      const pt = clientPointToMaskPixel(
        e.clientX,
        e.clientY,
        rect,
        sources.width,
        sources.height,
        edit.crop,
        edit.transform,
        sources.subjectBounds,
        applySubjectTransformToBrush
      );
      onBrushStrokeStart(pt.x, pt.y);
      updateCursorOverlay(e.clientX, e.clientY);
      return;
    }

    if (edit.background.mode === 'original' || viewMode === 'mask-bw' || viewMode === 'mask-overlay') {
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    dragMoveRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialOffsetX: edit.transform.offsetX,
      initialOffsetY: edit.transform.offsetY,
      baseline: edit,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (isBrushActive) {
      updateCursorOverlay(e.clientX, e.clientY);
      if (paintingRef.current) {
        const rect = canvas.getBoundingClientRect();
        const pt = clientPointToMaskPixel(
          e.clientX,
          e.clientY,
          rect,
          sources.width,
          sources.height,
          edit.crop,
          edit.transform,
          sources.subjectBounds,
          applySubjectTransformToBrush
        );
        onBrushStrokeMove(pt.x, pt.y);
      }
      return;
    }

    const drag = dragMoveRef.current;
    if (!drag) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;

    onPreviewTransform({
      offsetX: Math.max(-0.75, Math.min(0.75, Number((drag.initialOffsetX + dx).toFixed(4)))),
      offsetY: Math.max(-0.75, Math.min(0.75, Number((drag.initialOffsetY + dy).toFixed(4)))),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (paintingRef.current) {
      paintingRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      onBrushStrokeEnd();
      return;
    }

    const drag = dragMoveRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
    dragMoveRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    const rect = canvas.getBoundingClientRect();
    const dx = rect.width > 0 ? (e.clientX - drag.startX) / rect.width : 0;
    const dy = rect.height > 0 ? (e.clientY - drag.startY) / rect.height : 0;
    onCommitTransform(
      {
        offsetX: Math.max(-0.75, Math.min(0.75, Number((drag.initialOffsetX + dx).toFixed(4)))),
        offsetY: Math.max(-0.75, Math.min(0.75, Number((drag.initialOffsetY + dy).toFixed(4)))),
      },
      drag.baseline
    );
  };

  const checkerClass =
    viewMode === 'mask-bw' || viewMode === 'mask-overlay'
      ? 'bg-black'
      : edit.background.mode === 'transparent'
        ? checkerboardTone === 'dark'
          ? 'checkerboard-dark'
          : 'checkerboard-light'
        : 'bg-black';

  return (
    <div className="relative h-full w-full">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => setCursorInfo(null)}
        className={`block h-full w-full object-contain touch-none ${checkerClass} ${
          isBrushActive
            ? 'cursor-crosshair'
            : canEditCanvas &&
                !isCropMode &&
                edit.background.mode !== 'original' &&
                viewMode !== 'mask-bw' &&
                viewMode !== 'mask-overlay'
              ? 'cursor-grab active:cursor-grabbing'
              : ''
        }`}
      />
      {isBrushActive && cursorInfo && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${
            tool === 'brush-add'
              ? 'border-emerald-400 bg-emerald-400/15'
              : 'border-rose-400 bg-rose-400/15'
          }`}
          style={{
            left: cursorInfo.x,
            top: cursorInfo.y,
            width: cursorInfo.displayDiameter,
            height: cursorInfo.displayDiameter,
          }}
        />
      )}
    </div>
  );
}

interface ComparisonViewportProps {
  originalUrl: string;
  sources: CompositionSources;
  edit: EditSnapshot;
  viewMode: ViewMode;
  checkerboardTone: CheckerboardTone;
  tool: ViewportTool;
  brush: BrushSettings;
  inspectorZoom: number;
  isProcessing: boolean;
  hasCutout: boolean;
  progress: SegmentationProgress | null;
  errorMessage: string | null;
  telemetry: {
    inferenceMs: number;
    deviceUsed: 'webgpu' | 'wasm';
    modelId: string;
    assetSource: 'local' | 'cdn';
    wasDownscaledForSafety: boolean;
    originalWidth: number;
    originalHeight: number;
    colorProfileLabel: string;
  } | null;
  documents: readonly SessionQueueSummary[];
  activeDocId: string | null;
  onSelectDocument: (id: string) => void;
  onRemoveDocument: (id: string) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeCheckerboardTone: (tone: CheckerboardTone) => void;
  onChangeTool: (tool: ViewportTool) => void;
  onChangeInspectorZoom: (zoom: number) => void;
  onPreviewTransform: (patch: Partial<SubjectTransform>) => void;
  onCommitTransform: (patch: Partial<SubjectTransform>, recordFrom: EditSnapshot) => void;
  onPreviewCrop: (crop: CropConfig) => void;
  onCommitCrop: (crop: CropConfig, recordFrom: EditSnapshot) => void;
  onBrushStrokeStart: (x: number, y: number) => void;
  onBrushStrokeMove: (x: number, y: number) => void;
  onBrushStrokeEnd: () => void;
  onCancelProcessing: () => void;
  onRetryProcessing: () => void;
  onRetryWithFastModel: () => void;
}

export function ComparisonViewport({
  originalUrl,
  sources,
  edit,
  viewMode,
  checkerboardTone,
  tool,
  brush,
  inspectorZoom,
  isProcessing,
  hasCutout,
  progress,
  errorMessage,
  telemetry,
  documents,
  activeDocId,
  onSelectDocument,
  onRemoveDocument,
  onChangeViewMode,
  onChangeCheckerboardTone,
  onChangeTool,
  onChangeInspectorZoom,
  onPreviewTransform,
  onCommitTransform,
  onPreviewCrop,
  onCommitCrop,
  onBrushStrokeStart,
  onBrushStrokeMove,
  onBrushStrokeEnd,
  onCancelProcessing,
  onRetryProcessing,
  onRetryWithFastModel,
}: ComparisonViewportProps) {
  const [splitPercent, setSplitPercent] = useState(50);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const draggingSliderRef = useRef(false);
  const cropDragRef = useRef<{
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    startCrop: CropConfig;
    baseline: EditSnapshot;
  } | null>(null);

  const isCropMode = tool === 'crop' && hasCutout;
  const pixelCrop = resolvePixelCrop(sources.width, sources.height, edit.crop);
  const displayWidth = isCropMode ? sources.width : pixelCrop.width;
  const displayHeight = isCropMode ? sources.height : pixelCrop.height;

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.max(0, Math.min(100, pct)));
  }, []);

  const handleSliderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    draggingSliderRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handleSliderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSliderRef.current) return;
    e.stopPropagation();
    updateSplitFromClientX(e.clientX);
  };

  const handleSliderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSliderRef.current) return;
    e.stopPropagation();
    draggingSliderRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const computeNextCrop = (
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se',
    dxNorm: number,
    dyNorm: number,
    sc: CropConfig
  ): CropConfig => {
    const minSize = 0.08;
    if (handle === 'move') {
      const nx = Math.max(0, Math.min(1 - sc.width, sc.x + dxNorm));
      const ny = Math.max(0, Math.min(1 - sc.height, sc.y + dyNorm));
      return { ...sc, x: nx, y: ny };
    }

    let x0 = sc.x;
    let y0 = sc.y;
    let x1 = sc.x + sc.width;
    let y1 = sc.y + sc.height;

    if (handle.includes('w')) x0 = Math.max(0, Math.min(x1 - minSize, sc.x + dxNorm));
    if (handle.includes('e')) x1 = Math.min(1, Math.max(x0 + minSize, sc.x + sc.width + dxNorm));
    if (handle.includes('n')) y0 = Math.max(0, Math.min(y1 - minSize, sc.y + dyNorm));
    if (handle.includes('s')) y1 = Math.min(1, Math.max(y0 + minSize, sc.y + sc.height + dyNorm));

    let nextW = x1 - x0;
    let nextH = y1 - y0;

    const presetEntry = ASPECT_RATIO_PRESETS.find((p) => p.id === sc.preset);
    if (presetEntry?.ratio && sources.width > 0 && sources.height > 0) {
      const targetNormRatio = presetEntry.ratio / (sources.width / sources.height);
      const desiredH = nextW / targetNormRatio;
      if (desiredH <= 1 && desiredH >= minSize) {
        nextH = desiredH;
        if (handle.includes('n')) {
          y0 = Math.max(0, y1 - nextH);
          nextH = y1 - y0;
        }
        if (y0 + nextH > 1) {
          nextH = 1 - y0;
          nextW = nextH * targetNormRatio;
        }
      }
    }

    return {
      ...sc,
      x: x0,
      y: y0,
      width: Math.max(minSize, Math.min(1 - x0, nextW)),
      height: Math.max(minSize, Math.min(1 - y0, nextH)),
    };
  };

  const handleCropPointerDown = (
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    cropDragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: edit.crop,
      baseline: edit,
    };
  };

  const handleCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = cropDragRef.current;
    const container = splitContainerRef.current;
    if (!drag || !container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dxNorm = (e.clientX - drag.startX) / rect.width;
    const dyNorm = (e.clientY - drag.startY) / rect.height;
    onPreviewCrop(computeNextCrop(drag.handle, dxNorm, dyNorm, drag.startCrop));
  };

  const handleCropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = cropDragRef.current;
    const container = splitContainerRef.current;
    if (!drag || !container) return;
    cropDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const rect = container.getBoundingClientRect();
    const dxNorm = rect.width > 0 ? (e.clientX - drag.startX) / rect.width : 0;
    const dyNorm = rect.height > 0 ? (e.clientY - drag.startY) / rect.height : 0;
    onCommitCrop(computeNextCrop(drag.handle, dxNorm, dyNorm, drag.startCrop), drag.baseline);
  };

  const aspectRatioNum =
    displayWidth > 0 && displayHeight > 0 ? displayWidth / displayHeight : 4 / 3;
  const aspectRatio = `${displayWidth > 0 ? displayWidth : 4} / ${displayHeight > 0 ? displayHeight : 3}`;

  const framedWidthStyle =
    inspectorZoom >= 1
      ? {
          aspectRatio,
          width: `${Math.round(displayWidth * inspectorZoom)}px`,
          minWidth: `${Math.round(displayWidth * inspectorZoom)}px`,
        }
      : {
          aspectRatio,
          width: `min(100%, calc(72vh * ${aspectRatioNum.toFixed(6)}))`,
        };

  const renderCroppedOriginal = () => {
    if (
      isCropMode ||
      (pixelCrop.x === 0 &&
        pixelCrop.y === 0 &&
        pixelCrop.width === sources.width &&
        pixelCrop.height === sources.height)
    ) {
      return (
        <img
          src={originalUrl}
          alt="Original uploaded image"
          className="h-full w-full object-contain"
        />
      );
    }
    const scaleX = sources.width / pixelCrop.width;
    const scaleY = sources.height / pixelCrop.height;
    return (
      <div className="relative h-full w-full overflow-hidden">
        <img
          src={originalUrl}
          alt="Original cropped region"
          style={{
            position: 'absolute',
            left: `${-(pixelCrop.x / pixelCrop.width) * 100}%`,
            top: `${-(pixelCrop.y / pixelCrop.height) * 100}%`,
            width: `${scaleX * 100}%`,
            height: `${scaleY * 100}%`,
            maxWidth: 'none',
          }}
        />
      </div>
    );
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[#0b0d11]">
      {/* Viewport Toolbar */}
      <div className="flex select-none flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#10131a] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Segmented Switcher */}
          <div
            role="tablist"
            aria-label="Comparison view mode"
            className="inline-flex flex-wrap rounded-lg border border-white/[0.08] bg-[#161a23] p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'split'}
              onClick={() => onChangeViewMode('split')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition ${
                viewMode === 'split'
                  ? 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/35'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Split Slider</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'side-by-side'}
              onClick={() => onChangeViewMode('side-by-side')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition ${
                viewMode === 'side-by-side'
                  ? 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/35'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              <span>Side-by-Side</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'result'}
              onClick={() => onChangeViewMode('result')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition ${
                viewMode === 'result'
                  ? 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/35'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Result</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'mask-overlay'}
              onClick={() => onChangeViewMode('mask-overlay')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition ${
                viewMode === 'mask-overlay'
                  ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/35'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Mask Overlay</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'mask-bw'}
              onClick={() => onChangeViewMode('mask-bw')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition ${
                viewMode === 'mask-bw'
                  ? 'bg-white/15 text-white ring-1 ring-white/30'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span>Alpha B&amp;W</span>
            </button>
          </div>

          {/* Quick Tool Mode (Move / Add / Erase / Crop) */}
          <div className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#161a23] p-0.5 text-[11px]">
            <button
              type="button"
              disabled={!hasCutout || isProcessing}
              onClick={() => onChangeTool('move')}
              title="Move / Reposition subject (V)"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                tool === 'move'
                  ? 'bg-white/15 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <MousePointer2 className="h-3 w-3" />
              <span className="hidden sm:inline">Move</span>
            </button>
            <button
              type="button"
              disabled={!hasCutout || isProcessing}
              onClick={() => onChangeTool('brush-add')}
              title="Restore subject mask brush (R)"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                tool === 'brush-add'
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/35'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Brush className="h-3 w-3" />
              <span>+ Add</span>
            </button>
            <button
              type="button"
              disabled={!hasCutout || isProcessing}
              onClick={() => onChangeTool('brush-erase')}
              title="Erase mask brush (E)"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                tool === 'brush-erase'
                  ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/35'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Eraser className="h-3 w-3" />
              <span>- Erase</span>
            </button>
            <button
              type="button"
              disabled={!hasCutout || isProcessing}
              onClick={() => onChangeTool(tool === 'crop' ? 'move' : 'crop')}
              title="Crop & Aspect Ratio"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                tool === 'crop'
                  ? 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/35'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Crop className="h-3 w-3" />
              <span>Crop</span>
            </button>
          </div>

          {/* Inspector Zoom */}
          {viewMode !== 'side-by-side' && (
            <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#161a23] p-0.5 text-[11px]">
              <span className="inline-flex items-center gap-1 pl-2 pr-1 text-zinc-400">
                <ZoomIn className="h-3 w-3" />
              </span>
              {[
                { val: 0, label: 'Fit' },
                { val: 1, label: '100%' },
                { val: 2, label: '200%' },
                { val: 4, label: '400%' },
              ].map((z) => (
                <button
                  key={z.val}
                  type="button"
                  onClick={() => onChangeInspectorZoom(z.val)}
                  className={`rounded-md px-2 py-1 font-mono transition ${
                    inspectorZoom === z.val
                      ? 'bg-teal-500/20 text-teal-300'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {z.label}
                </button>
              ))}
            </div>
          )}

          {/* Checkerboard Grid Tone Toggle */}
          {edit.background.mode === 'transparent' &&
            viewMode !== 'mask-bw' &&
            viewMode !== 'mask-overlay' && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#161a23] p-0.5 text-[11px]">
                <span className="inline-flex items-center gap-1 px-2 text-zinc-400">
                  <Grid2x2 className="h-3 w-3" />
                  Grid:
                </span>
                <button
                  type="button"
                  onClick={() => onChangeCheckerboardTone('dark')}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    checkerboardTone === 'dark'
                      ? 'bg-white/10 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Dark
                </button>
                <button
                  type="button"
                  onClick={() => onChangeCheckerboardTone('light')}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    checkerboardTone === 'light'
                      ? 'bg-white/10 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Light
                </button>
              </div>
            )}
        </div>

        {/* Telemetry Badges */}
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
          {pixelCrop.width > 0 && (
            <span className="rounded-md border border-white/[0.08] bg-[#161a23] px-2.5 py-1 font-mono text-zinc-300">
              {formatDimensions(pixelCrop.width, pixelCrop.height)}
            </span>
          )}
          {telemetry && !isProcessing && (
            <span className="rounded-md border border-white/[0.08] bg-[#161a23] px-2.5 py-1 font-mono text-zinc-300">
              {telemetry.colorProfileLabel} · {telemetry.deviceUsed.toUpperCase()} ·{' '}
              {(telemetry.inferenceMs / 1000).toFixed(2)}s
            </span>
          )}
        </div>
      </div>

      {/* Large Image Downscale Safety Notice */}
      {telemetry?.wasDownscaledForSafety && (
        <div className="flex items-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            Original image ({formatDimensions(telemetry.originalWidth, telemetry.originalHeight)}) exceeded the 24 MP
            browser canvas ceiling and was safely scaled to {formatDimensions(sources.width, sources.height)} to prevent
            out-of-memory errors.
          </span>
        </div>
      )}

      {/* Main Stage */}
      <div className="relative flex flex-1 items-start justify-center overflow-auto p-4 sm:p-6">
        {viewMode === 'side-by-side' && !isCropMode ? (
          <div className="grid w-full max-w-6xl grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#12151c] shadow-xl">
              <div className="flex items-center justify-between border-b border-white/[0.07] px-3 py-2 text-[11px] font-medium text-zinc-300">
                <span>ORIGINAL SOURCE</span>
                <span className="font-mono text-zinc-400">
                  {formatDimensions(pixelCrop.width, pixelCrop.height)}
                </span>
              </div>
              <div className="relative flex items-center justify-center bg-[#0d1016] p-2">
                <div className="relative w-full overflow-hidden rounded-lg" style={{ aspectRatio }}>
                  {renderCroppedOriginal()}
                </div>
              </div>
            </div>

            <div className="flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#12151c] shadow-xl">
              <div className="flex items-center justify-between border-b border-white/[0.07] px-3 py-2 text-[11px] font-medium text-zinc-300">
                <span>
                  {edit.background.mode === 'original'
                    ? 'ORIGINAL RESTORED'
                    : edit.background.mode === 'transparent'
                      ? 'ORIGINAL RGB + ALPHA MASK'
                      : 'COMPOSED RESULT'}
                </span>
                <span className="inline-flex items-center gap-1 text-zinc-400">
                  <Move className="h-3 w-3" />
                  {tool === 'move' ? 'Drag subject' : 'Paint mask'}
                </span>
              </div>
              <div className="relative flex items-center justify-center bg-[#0d1016] p-2">
                <div className="relative w-full overflow-hidden rounded-lg" style={{ aspectRatio }}>
                  {hasCutout ? (
                    <ComposedCanvas
                      sources={sources}
                      edit={edit}
                      viewMode="result"
                      checkerboardTone={checkerboardTone}
                      tool={tool}
                      brush={brush}
                      inspectorZoom={0}
                      canEditCanvas={hasCutout && !isProcessing}
                      onPreviewTransform={onPreviewTransform}
                      onCommitTransform={onCommitTransform}
                      onBrushStrokeStart={onBrushStrokeStart}
                      onBrushStrokeMove={onBrushStrokeMove}
                      onBrushStrokeEnd={onBrushStrokeEnd}
                    />
                  ) : (
                    <div className="checkerboard-dark h-full w-full" />
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : viewMode === 'result' ||
          viewMode === 'mask-bw' ||
          viewMode === 'mask-overlay' ||
          isCropMode ? (
          <div className="relative flex max-w-full flex-col items-center">
            <div
              ref={splitContainerRef}
              className="relative overflow-hidden rounded-xl border border-white/10 shadow-2xl"
              style={framedWidthStyle}
            >
              {hasCutout ? (
                <ComposedCanvas
                  sources={sources}
                  edit={edit}
                  viewMode={isCropMode ? 'result' : viewMode}
                  checkerboardTone={checkerboardTone}
                  tool={tool}
                  brush={brush}
                  inspectorZoom={inspectorZoom}
                  canEditCanvas={hasCutout && !isProcessing}
                  onPreviewTransform={onPreviewTransform}
                  onCommitTransform={onCommitTransform}
                  onBrushStrokeStart={onBrushStrokeStart}
                  onBrushStrokeMove={onBrushStrokeMove}
                  onBrushStrokeEnd={onBrushStrokeEnd}
                />
              ) : (
                <img src={originalUrl} alt="Original preview" className="h-full w-full object-contain" />
              )}

              {/* Interactive Crop Overlay */}
              {isCropMode && (
                <div className="pointer-events-none absolute inset-0 z-10 bg-black/45">
                  <div
                    onPointerDown={(e) => handleCropPointerDown('move', e)}
                    onPointerMove={handleCropPointerMove}
                    onPointerUp={handleCropPointerUp}
                    className="pointer-events-auto absolute cursor-move border-2 border-teal-300 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
                    style={{
                      left: `${edit.crop.x * 100}%`,
                      top: `${edit.crop.y * 100}%`,
                      width: `${edit.crop.width * 100}%`,
                      height: `${edit.crop.height * 100}%`,
                    }}
                  >
                    <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <div key={idx} className="border border-white/20" />
                      ))}
                    </div>
                    {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                      <div
                        key={corner}
                        onPointerDown={(e) => handleCropPointerDown(corner, e)}
                        onPointerMove={handleCropPointerMove}
                        onPointerUp={handleCropPointerUp}
                        className={`absolute h-3.5 w-3.5 rounded-full border-2 border-[#0b0d11] bg-teal-300 shadow ${
                          corner === 'nw'
                            ? '-left-2 -top-2 cursor-nwse-resize'
                            : corner === 'ne'
                              ? '-right-2 -top-2 cursor-nesw-resize'
                              : corner === 'sw'
                                ? '-bottom-2 -left-2 cursor-nesw-resize'
                                : '-bottom-2 -right-2 cursor-nwse-resize'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              )}

              {hasCutout && !isCropMode && (
                <div className="pointer-events-none absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/65 px-2.5 py-1 text-[11px] text-zinc-200 backdrop-blur-sm">
                  {tool === 'brush-add' ? (
                    <>
                      <Brush className="h-3 w-3 text-emerald-300" />
                      <span>Paint to restore subject mask</span>
                    </>
                  ) : tool === 'brush-erase' ? (
                    <>
                      <Eraser className="h-3 w-3 text-rose-300" />
                      <span>Paint to erase background</span>
                    </>
                  ) : (
                    <>
                      <Move className="h-3 w-3 text-teal-300" />
                      <span>Drag subject to reposition</span>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Split Slider Mode */
          <div className="relative flex max-w-full flex-col items-center">
            <div
              ref={splitContainerRef}
              className="relative select-none overflow-hidden rounded-xl border border-white/10 shadow-2xl"
              style={framedWidthStyle}
            >
              {hasCutout ? (
                <ComposedCanvas
                  sources={sources}
                  edit={edit}
                  viewMode="result"
                  checkerboardTone={checkerboardTone}
                  tool={tool}
                  brush={brush}
                  inspectorZoom={inspectorZoom}
                  canEditCanvas={hasCutout && !isProcessing}
                  onPreviewTransform={onPreviewTransform}
                  onCommitTransform={onCommitTransform}
                  onBrushStrokeStart={onBrushStrokeStart}
                  onBrushStrokeMove={onBrushStrokeMove}
                  onBrushStrokeEnd={onBrushStrokeEnd}
                />
              ) : (
                <div className="checkerboard-dark h-full w-full" />
              )}

              <div
                className="pointer-events-none absolute inset-0 overflow-hidden"
                style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
              >
                {renderCroppedOriginal()}
              </div>

              <span className="pointer-events-none absolute left-3 top-3 rounded-md border border-white/15 bg-black/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-200 backdrop-blur-sm">
                Original
              </span>
              <span className="pointer-events-none absolute right-3 top-3 rounded-md border border-teal-400/30 bg-black/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-teal-300 backdrop-blur-sm">
                {edit.background.mode === 'original' ? 'Restored' : 'Masked Original'}
              </span>

              {hasCutout && (
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Compare original and processed image"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(splitPercent)}
                  onPointerDown={handleSliderPointerDown}
                  onPointerMove={handleSliderPointerMove}
                  onPointerUp={handleSliderPointerUp}
                  onPointerCancel={handleSliderPointerUp}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      setSplitPercent((p) => Math.max(0, p - 4));
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      setSplitPercent((p) => Math.min(100, p + 4));
                    }
                  }}
                  style={{ left: `${splitPercent}%` }}
                  className="absolute inset-y-0 z-10 w-6 -translate-x-1/2 cursor-ew-resize touch-none focus:outline-none"
                >
                  <div className="mx-auto h-full w-0.5 bg-teal-300 shadow-[0_0_8px_rgba(45,212,191,0.8)]" />
                  <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-teal-300/70 bg-[#0b0d11]/90 text-teal-300 shadow-lg backdrop-blur-sm">
                    <GripVertical className="h-4 w-4" />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* AI Processing Overlay */}
        {isProcessing && (
          <div
            role="status"
            aria-live="polite"
            className="absolute inset-0 z-20 flex items-center justify-center bg-[#0b0d11]/75 p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#12151c] p-6 shadow-2xl">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Loader2 className="h-5 w-5 animate-spin text-teal-400" />
                  <h3 className="text-sm font-semibold text-white">Extracting AI Alpha Mask</h3>
                </div>
                <span className="font-mono text-xs text-teal-300">
                  {Math.round(progress?.progress ?? 5)}%
                </span>
              </div>

              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-teal-400 transition-all duration-200"
                  style={{ width: `${Math.max(4, Math.min(100, progress?.progress ?? 5))}%` }}
                />
              </div>

              <p className="mt-3 text-xs text-zinc-400">
                {progress?.message ?? 'Preparing ONNX model and image tensors...'}
              </p>

              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  onClick={onCancelProcessing}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Error Overlay */}
        {!isProcessing && errorMessage && (
          <div
            role="alert"
            className="absolute inset-0 z-20 flex items-center justify-center bg-[#0b0d11]/80 p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#12151c] p-6 shadow-2xl">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                <div>
                  <h3 className="text-sm font-semibold text-white">Segmentation Interrupted</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">{errorMessage}</p>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={onRetryWithFastModel}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
                >
                  Try Fast INT8 Model
                </button>
                <button
                  type="button"
                  onClick={onRetryProcessing}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-teal-400"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Batch / Session Image History Strip (shown when 2+ images in session) */}
      {documents.length > 1 && (
        <div className="flex select-none items-center gap-2 overflow-x-auto border-t border-white/[0.08] bg-[#10131a] px-4 py-2">
          <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Session ({documents.length})
          </span>
          <div className="flex items-center gap-2">
            {documents.map((doc) => {
              const active = doc.id === activeDocId;
              return (
                <div
                  key={doc.id}
                  className={`group flex shrink-0 items-center gap-2 rounded-lg border p-1 pr-2 transition ${
                    active
                      ? 'border-teal-400/50 bg-teal-500/15'
                      : 'border-white/[0.08] bg-[#161a23] hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectDocument(doc.id)}
                    className="flex items-center gap-2 text-left"
                  >
                    <img
                      src={doc.thumbnailUrl}
                      alt={doc.fileName}
                      className="h-7 w-9 rounded object-cover ring-1 ring-white/10"
                    />
                    <div className="min-w-0 max-w-[115px]">
                      <div className="truncate text-[11px] font-medium text-zinc-100">
                        {doc.fileName}
                      </div>
                      <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                        {doc.status === 'processing' && (
                          <>
                            <Loader2 className="h-2.5 w-2.5 animate-spin text-teal-400" />
                            <span>{Math.round(doc.progressPct)}%</span>
                          </>
                        )}
                        {doc.status === 'queued' && <span>Queued</span>}
                        {doc.status === 'ready' && (
                          <>
                            <CheckCircle2 className="h-2.5 w-2.5 text-emerald-400" />
                            <span>Ready</span>
                          </>
                        )}
                        {doc.status === 'error' && <span className="text-rose-300">Error</span>}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveDocument(doc.id)}
                    aria-label={`Remove ${doc.fileName}`}
                    className="rounded p-0.5 text-zinc-400 opacity-75 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
