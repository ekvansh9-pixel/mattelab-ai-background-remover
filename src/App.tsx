import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { runBackgroundRemoval } from './ai/engine';
import { getDefaultProviderId, getProvider } from './ai/providers/registry';
import {
  SegmentationError,
  type ComputeDevice,
  type SegmentationProgress,
} from './ai/types';
import {
  ComparisonViewport,
  type SessionQueueSummary,
  type ViewportTool,
} from './components/ComparisonViewport';
import { HelpModal } from './components/HelpModal';
import { InspectorSidebar } from './components/InspectorSidebar';
import { LicenseModal } from './components/LicenseModal';
import { TopBar } from './components/TopBar';
import { UploadDropzone, type SampleImageItem } from './components/UploadDropzone';
import {
  buildExportFileName,
  buildForegroundStagingCanvas,
  detectSubjectBoundsFromMask,
  exportCompositionAsPng,
  exportTransparentCutoutPng,
  type CompositionSources,
  type SubjectBounds,
} from './editor/compositor';
import {
  historyReducer,
  INITIAL_HISTORY_STATE,
  type HistoryAction,
  type HistoryState,
} from './editor/historyReducer';
import {
  applyMaskPatch,
  buildMaskedRgba,
  extractMaskPatch,
  paintMaskSegment,
  refineAlphaMask,
} from './editor/maskRefinement';
import {
  DEFAULT_BRUSH_SETTINGS,
  type BrushSettings,
  type CheckerboardTone,
  type ViewMode,
} from './editor/types';
import type { ExtractedColorProfile } from './utils/colorProfile';
import {
  decodeSourceImagePixels,
  validateImageFile,
  validateImageMagicBytes,
} from './utils/imageLoader';

const BASE_PATH = (import.meta.env.BASE_URL ?? '/').endsWith('/')
  ? (import.meta.env.BASE_URL ?? '/')
  : `${import.meta.env.BASE_URL}/`;

const STUDIO_SAMPLES: SampleImageItem[] = [
  {
    id: 'portrait',
    label: 'Portrait & Curly Hair',
    category: 'Hair & Edges',
    src: `${BASE_PATH}samples/portrait-curly-hair.jpg`,
  },
  {
    id: 'product',
    label: 'Studio Headphones',
    category: 'Product Edges',
    src: `${BASE_PATH}samples/product-headphones.jpg`,
  },
  {
    id: 'pet',
    label: 'Golden Retriever',
    category: 'Fine Fur Detail',
    src: `${BASE_PATH}samples/pet-golden-retriever.jpg`,
  },
];

const MAX_SESSION_DOCUMENTS = 12;

interface SessionDocument {
  id: string;
  fileName: string;
  status: 'queued' | 'processing' | 'ready' | 'error';
  progress: SegmentationProgress | null;
  errorMessage: string | null;
  modelId: string;
  device: ComputeDevice;
  originalBlob: Blob;
  originalUrl: string;
  originalImage: HTMLImageElement | null;
  originalRgba: Uint8ClampedArray | null;
  colorProfile: ExtractedColorProfile | null;
  canvasColorSpace: 'srgb' | 'display-p3';
  width: number;
  height: number;
  rawAiMask: Uint8Array | null;
  workingMask: Uint8Array | null;
  subjectBounds: SubjectBounds | null;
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
  history: HistoryState;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image for canvas rendering.'));
    img.src = src;
  });
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let docSeq = 0;
function nextDocId(): string {
  docSeq += 1;
  return `doc-${Date.now()}-${docSeq}`;
}

export function App() {
  const provider = useMemo(() => {
    const p = getProvider(getDefaultProviderId());
    if (!p) throw new Error('Default segmentation provider is missing.');
    return p;
  }, []);

  const [selectedModelId, setSelectedModelId] = useState<string>(
    provider.models.find((m) => m.default)?.id ?? provider.models[0].id
  );
  const [selectedDevice, setSelectedDevice] = useState<ComputeDevice>('auto');
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [checkerboardTone, setCheckerboardTone] = useState<CheckerboardTone>('dark');
  const [inspectorZoom, setInspectorZoom] = useState<number>(0);
  const [tool, setTool] = useState<ViewportTool>('move');
  const [brush, setBrush] = useState<BrushSettings>(DEFAULT_BRUSH_SETTINGS);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [licenseModalOpen, setLicenseModalOpen] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [documents, setDocuments] = useState<SessionDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [loadedBg, setLoadedBg] = useState<{ url: string; img: HTMLImageElement } | null>(null);
  const [brushTick, setBrushTick] = useState(0);
  const [refinedResult, setRefinedResult] = useState<{
    docId: string;
    refinedMask: Uint8Array;
    maskedRgba: Uint8ClampedArray;
    stagingCanvas: HTMLCanvasElement;
  } | null>(null);

  const hiddenPickerRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const processingDocIdRef = useRef<string | null>(null);
  const managedUrlsRef = useRef<Map<string, Set<string>>>(new Map());
  const stagingCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeBrushStrokeRef = useRef<{
    docId: string;
    beforeMask: Uint8Array;
    lastX: number;
    lastY: number;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  } | null>(null);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) ?? null,
    [documents, activeDocId]
  );

  const trackDocUrl = useCallback((docId: string, url: string) => {
    let set = managedUrlsRef.current.get(docId);
    if (!set) {
      set = new Set();
      managedUrlsRef.current.set(docId, set);
    }
    set.add(url);
    return url;
  }, []);

  const revokeDocUrls = useCallback((docId: string) => {
    const set = managedUrlsRef.current.get(docId);
    if (!set) return;
    for (const url of set) {
      URL.revokeObjectURL(url);
    }
    managedUrlsRef.current.delete(docId);
  }, []);

  const revokeAllUrls = useCallback(() => {
    for (const set of managedUrlsRef.current.values()) {
      for (const url of set) {
        URL.revokeObjectURL(url);
      }
    }
    managedUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  // Decode custom background image for active document
  const activeBgImageUrl = activeDoc?.history.present.background.imageUrl ?? null;
  useEffect(() => {
    if (!activeBgImageUrl) return;
    let cancelled = false;
    loadHtmlImage(activeBgImageUrl)
      .then((img) => {
        if (!cancelled) setLoadedBg({ url: activeBgImageUrl, img });
      })
      .catch(() => {
        if (!cancelled) setLoadedBg(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeBgImageUrl]);

  const backgroundImgEl =
    activeBgImageUrl && loadedBg?.url === activeBgImageUrl ? loadedBg.img : null;

  const dispatchActiveHistory = useCallback(
    (action: HistoryAction) => {
      if (!activeDocId) return;
      setDocuments((prev) =>
        prev.map((doc) => {
          if (doc.id !== activeDocId) return doc;
          return {
            ...doc,
            history: historyReducer(doc.history, action),
          };
        })
      );
    },
    [activeDocId]
  );

  const handleUndo = useCallback(() => {
    if (!activeDoc || activeDoc.history.past.length === 0) return;
    const topStep = activeDoc.history.past[activeDoc.history.past.length - 1];
    if (topStep.brushPatch && activeDoc.workingMask) {
      applyMaskPatch(activeDoc.workingMask, activeDoc.width, topStep.brushPatch, 'undo');
    }
    dispatchActiveHistory({ type: 'UNDO' });
  }, [activeDoc, dispatchActiveHistory]);

  const handleRedo = useCallback(() => {
    if (!activeDoc || activeDoc.history.future.length === 0) return;
    const nextStep = activeDoc.history.future[0];
    if (nextStep.brushPatch && activeDoc.workingMask) {
      applyMaskPatch(activeDoc.workingMask, activeDoc.width, nextStep.brushPatch, 'redo');
    }
    dispatchActiveHistory({ type: 'REDO' });
  }, [activeDoc, dispatchActiveHistory]);

  // Sequential Batch AI Queue Runner
  useEffect(() => {
    if (processingDocIdRef.current) return;
    const nextQueued = documents.find((d) => d.status === 'queued');
    if (!nextQueued) return;

    processingDocIdRef.current = nextQueued.id;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    void (async () => {
      await Promise.resolve();
      setDocuments((prev) =>
        prev.map((d) =>
          d.id === nextQueued.id
            ? {
                ...d,
                status: 'processing',
                errorMessage: null,
                progress: {
                  phase: 'initializing',
                  progress: 3,
                  message: 'Decoding source pixels & preparing AI mask pipeline...',
                },
              }
            : d
        )
      );

      try {
        const result = await runBackgroundRemoval({
          imageBlob: nextQueued.originalBlob,
          fileName: nextQueued.fileName,
          providerId: provider.id,
          modelId: nextQueued.modelId,
          device: nextQueued.device,
          signal: controller.signal,
          onProgress: (p) => {
            setDocuments((prev) =>
              prev.map((d) => (d.id === nextQueued.id ? { ...d, progress: p } : d))
            );
          },
        });

        const decodedSource = await decodeSourceImagePixels(
          nextQueued.originalBlob,
          result.width,
          result.height
        );

        const bounds = detectSubjectBoundsFromMask(
          result.rawMask,
          result.width,
          result.height
        );

        setDocuments((prev) =>
          prev.map((d) =>
            d.id === nextQueued.id
              ? {
                  ...d,
                  status: 'ready',
                  progress: null,
                  errorMessage: null,
                  originalRgba: decodedSource.rgba,
                  colorProfile: decodedSource.colorProfile,
                  canvasColorSpace: decodedSource.canvasColorSpace,
                  width: result.width,
                  height: result.height,
                  rawAiMask: result.rawMask,
                  workingMask: result.rawMask.slice(),
                  subjectBounds: bounds,
                  telemetry: {
                    inferenceMs: result.inferenceMs,
                    deviceUsed: result.deviceUsed,
                    modelId: result.modelId,
                    assetSource: result.assetSource,
                    wasDownscaledForSafety: result.wasDownscaledForSafety,
                    originalWidth: result.originalWidth,
                    originalHeight: result.originalHeight,
                    colorProfileLabel: decodedSource.colorProfile.profileLabel,
                  },
                }
              : d
          )
        );
      } catch (error) {
        const msg =
          error instanceof SegmentationError && error.code === 'ABORTED'
            ? 'Segmentation was cancelled. Click Retry to process this image.'
            : error instanceof Error
              ? error.message
              : 'Unexpected AI segmentation error. Please try again.';

        setDocuments((prev) =>
          prev.map((d) =>
            d.id === nextQueued.id
              ? {
                  ...d,
                  status: 'error',
                  progress: null,
                  errorMessage: msg,
                }
              : d
          )
        );
      } finally {
        if (processingDocIdRef.current === nextQueued.id) {
          processingDocIdRef.current = null;
        }
      }
    })();
  }, [documents, provider.id]);

  const enqueueBlobs = useCallback(
    async (items: { blob: Blob; fileName: string }[]) => {
      setUploadError(null);
      const createdDocs: SessionDocument[] = [];

      for (const item of items) {
        const id = nextDocId();
        try {
          const url = trackDocUrl(id, URL.createObjectURL(item.blob));
          const img = await loadHtmlImage(url);
          createdDocs.push({
            id,
            fileName: item.fileName,
            status: 'queued',
            progress: null,
            errorMessage: null,
            modelId: selectedModelId,
            device: selectedDevice,
            originalBlob: item.blob,
            originalUrl: url,
            originalImage: img,
            originalRgba: null,
            colorProfile: null,
            canvasColorSpace: 'srgb',
            width: img.naturalWidth,
            height: img.naturalHeight,
            rawAiMask: null,
            workingMask: null,
            subjectBounds: null,
            telemetry: null,
            history: INITIAL_HISTORY_STATE,
          });
        } catch {
          revokeDocUrls(id);
          setUploadError(`Unable to read "${item.fileName}". Please verify it is a valid image.`);
        }
      }

      if (createdDocs.length === 0) return;

      setDocuments((prev) => {
        const combined = [...prev, ...createdDocs];
        if (combined.length > MAX_SESSION_DOCUMENTS) {
          const evicted = combined.slice(0, combined.length - MAX_SESSION_DOCUMENTS);
          for (const doc of evicted) {
            revokeDocUrls(doc.id);
          }
          return combined.slice(combined.length - MAX_SESSION_DOCUMENTS);
        }
        return combined;
      });

      setActiveDocId(createdDocs[0].id);
      setTool('move');
      setInspectorZoom(0);
      setViewMode('split');
    },
    [revokeDocUrls, selectedDevice, selectedModelId, trackDocUrl]
  );

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const validItems: { blob: Blob; fileName: string }[] = [];
      let firstErr: string | null = null;

      for (const file of files) {
        const extCheck = validateImageFile(file);
        if (!extCheck.valid) {
          if (!firstErr) firstErr = extCheck.error;
          continue;
        }
        const magicCheck = await validateImageMagicBytes(file);
        if (!magicCheck.valid) {
          if (!firstErr) firstErr = magicCheck.error;
          continue;
        }
        validItems.push({ blob: file, fileName: file.name });
      }

      if (firstErr && validItems.length === 0) {
        setUploadError(firstErr);
        return;
      }
      if (firstErr) {
        setUploadError(`${firstErr} Valid images were queued.`);
      }
      await enqueueBlobs(validItems);
    },
    [enqueueBlobs]
  );

  const handleSampleSelected = useCallback(
    async (sample: SampleImageItem) => {
      setUploadError(null);
      try {
        const res = await fetch(sample.src);
        if (!res.ok) throw new Error(`Failed to load sample image (${res.status}).`);
        const blob = await res.blob();
        const ext = sample.src.split('.').pop() || 'jpg';
        await enqueueBlobs([{ blob, fileName: `${sample.id}.${ext}` }]);
      } catch (error) {
        setUploadError(
          error instanceof Error ? error.message : 'Could not load studio sample image.'
        );
      }
    },
    [enqueueBlobs]
  );

  const handlePasteFromClipboard = useCallback(async () => {
    setUploadError(null);
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      setUploadError('Clipboard image reading is not supported here. Try Ctrl+V or drag & drop.');
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) =>
          ['image/png', 'image/jpeg', 'image/webp'].includes(t)
        );
        if (imgType) {
          const blob = await item.getType(imgType);
          const ext = imgType.split('/')[1] || 'png';
          await enqueueBlobs([{ blob, fileName: `pasted-image.${ext}` }]);
          return;
        }
      }
      setUploadError('No image found on clipboard. Copy an image first and try again.');
    } catch {
      setUploadError('Clipboard permission denied. Use Ctrl+V or drag & drop your image.');
    }
  }, [enqueueBlobs]);

  // Global Ctrl+V paste listener
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        handleFilesSelected(files);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleFilesSelected]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!activeDoc) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod) {
        if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
        } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
        }
        return;
      }

      if (activeDoc.status === 'processing') return;

      const key = e.key.toLowerCase();
      if (key === 'v') setTool('move');
      else if (key === 'r') setTool('brush-add');
      else if (key === 'e') setTool('brush-erase');
      else if (key === 'c') setTool('crop');
      else if (e.key === '[') setBrush((b) => ({ ...b, size: Math.max(4, b.size - 6) }));
      else if (e.key === ']') setBrush((b) => ({ ...b, size: Math.min(150, b.size + 6) }));
      else if (e.key === '0') setInspectorZoom(0);
      else if (e.key === '=' || e.key === '+') {
        setInspectorZoom((z) => (z === 0 ? 1 : z === 1 ? 2 : 4));
      } else if (e.key === '-') {
        setInspectorZoom((z) => (z === 4 ? 2 : z === 2 ? 1 : 0));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeDoc, handleRedo, handleUndo]);

  // Non-destructive mask refinement & preview staging canvas update
  useEffect(() => {
    void brushTick;
    if (!activeDoc || !activeDoc.originalRgba || !activeDoc.workingMask) {
      return;
    }

    const refinedMask = refineAlphaMask(
      activeDoc.workingMask,
      activeDoc.width,
      activeDoc.height,
      activeDoc.history.present.refinement,
      activeDoc.originalRgba
    );

    const maskedRgba = buildMaskedRgba(
      activeDoc.originalRgba,
      refinedMask,
      activeDoc.width,
      activeDoc.height,
      activeDoc.history.present.refinement.decontaminateColors,
      activeDoc.history.present.refinement.decontaminateAmount
    );

    const stagingCanvas = buildForegroundStagingCanvas(
      maskedRgba,
      activeDoc.width,
      activeDoc.height,
      activeDoc.canvasColorSpace,
      stagingCanvasRef.current
    );
    stagingCanvasRef.current = stagingCanvas;

    setRefinedResult({
      docId: activeDoc.id,
      refinedMask,
      maskedRgba,
      stagingCanvas,
    });
  }, [
    activeDoc,
    activeDoc?.history.present.refinement,
    activeDoc?.history.present.maskRevision,
    brushTick,
  ]);

  const activeRefined =
    refinedResult &&
    activeDoc &&
    refinedResult.docId === activeDoc.id &&
    Boolean(activeDoc.originalRgba)
      ? refinedResult
      : null;

  const compositionSources: CompositionSources = useMemo(
    () => ({
      width: activeDoc?.width ?? 0,
      height: activeDoc?.height ?? 0,
      originalImage: activeDoc?.originalImage ?? null,
      originalRgba: activeDoc?.originalRgba ?? null,
      refinedMask: activeRefined?.refinedMask ?? null,
      maskedRgba: activeRefined?.maskedRgba ?? null,
      foregroundBitmapCanvas: activeRefined?.stagingCanvas ?? null,
      backgroundImage: backgroundImgEl,
      backgroundImageWidth: backgroundImgEl?.naturalWidth ?? 0,
      backgroundImageHeight: backgroundImgEl?.naturalHeight ?? 0,
      subjectBounds: activeDoc?.subjectBounds ?? null,
      colorProfile: activeDoc?.colorProfile ?? null,
      canvasColorSpace: activeDoc?.canvasColorSpace ?? 'srgb',
    }),
    [activeDoc, activeRefined, backgroundImgEl]
  );

  const handleBrushStrokeStart = useCallback(
    (x: number, y: number) => {
      if (!activeDoc || !activeDoc.workingMask) return;
      if (tool !== 'brush-add' && tool !== 'brush-erase') return;

      const beforeMask = activeDoc.workingMask.slice();
      const box = paintMaskSegment(
        activeDoc.workingMask,
        activeDoc.width,
        activeDoc.height,
        x,
        y,
        x,
        y,
        brush.size / 2,
        brush.hardness,
        tool === 'brush-add' ? 'add' : 'erase'
      );

      activeBrushStrokeRef.current = {
        docId: activeDoc.id,
        beforeMask,
        lastX: x,
        lastY: y,
        minX: box ? box.minX : activeDoc.width,
        minY: box ? box.minY : activeDoc.height,
        maxX: box ? box.maxX : -1,
        maxY: box ? box.maxY : -1,
      };
      setBrushTick((t) => t + 1);
    },
    [activeDoc, brush.hardness, brush.size, tool]
  );

  const handleBrushStrokeMove = useCallback(
    (x: number, y: number) => {
      const stroke = activeBrushStrokeRef.current;
      if (!stroke || !activeDoc || stroke.docId !== activeDoc.id || !activeDoc.workingMask) return;
      if (tool !== 'brush-add' && tool !== 'brush-erase') return;

      const box = paintMaskSegment(
        activeDoc.workingMask,
        activeDoc.width,
        activeDoc.height,
        stroke.lastX,
        stroke.lastY,
        x,
        y,
        brush.size / 2,
        brush.hardness,
        tool === 'brush-add' ? 'add' : 'erase'
      );

      stroke.lastX = x;
      stroke.lastY = y;
      if (box) {
        if (box.minX < stroke.minX) stroke.minX = box.minX;
        if (box.minY < stroke.minY) stroke.minY = box.minY;
        if (box.maxX > stroke.maxX) stroke.maxX = box.maxX;
        if (box.maxY > stroke.maxY) stroke.maxY = box.maxY;
      }
      setBrushTick((t) => t + 1);
    },
    [activeDoc, brush.hardness, brush.size, tool]
  );

  const handleBrushStrokeEnd = useCallback(() => {
    const stroke = activeBrushStrokeRef.current;
    activeBrushStrokeRef.current = null;
    if (!stroke || !activeDoc || stroke.docId !== activeDoc.id || !activeDoc.workingMask) return;
    if (stroke.maxX < stroke.minX || stroke.maxY < stroke.minY) return;

    const patchWidth = stroke.maxX - stroke.minX + 1;
    const patchHeight = stroke.maxY - stroke.minY + 1;
    const before = extractMaskPatch(
      stroke.beforeMask,
      activeDoc.width,
      stroke.minX,
      stroke.minY,
      patchWidth,
      patchHeight
    );
    const after = extractMaskPatch(
      activeDoc.workingMask,
      activeDoc.width,
      stroke.minX,
      stroke.minY,
      patchWidth,
      patchHeight
    );

    dispatchActiveHistory({
      type: 'COMMIT_BRUSH_STROKE',
      brushPatch: {
        x: stroke.minX,
        y: stroke.minY,
        width: patchWidth,
        height: patchHeight,
        before,
        after,
      },
    });
  }, [activeDoc, dispatchActiveHistory]);

  const handleResetMaskToAi = useCallback(() => {
    if (!activeDoc?.rawAiMask || !activeDoc.workingMask) return;
    const before = activeDoc.workingMask.slice();
    const after = activeDoc.rawAiMask.slice();
    activeDoc.workingMask.set(after);
    dispatchActiveHistory({
      type: 'RESET_MASK_TO_AI',
      brushPatch: {
        x: 0,
        y: 0,
        width: activeDoc.width,
        height: activeDoc.height,
        before,
        after,
      },
    });
  }, [activeDoc, dispatchActiveHistory]);

  const handleRerunActiveDoc = useCallback(
    (overrideModelId?: string) => {
      if (!activeDoc) return;
      const modelToRun = overrideModelId ?? selectedModelId;
      if (overrideModelId) setSelectedModelId(overrideModelId);

      if (processingDocIdRef.current === activeDoc.id) {
        abortControllerRef.current?.abort();
        processingDocIdRef.current = null;
      }

      setDocuments((prev) =>
        prev.map((d) =>
          d.id === activeDoc.id
            ? {
                ...d,
                status: 'queued',
                modelId: modelToRun,
                device: selectedDevice,
                errorMessage: null,
              }
            : d
        )
      );
    },
    [activeDoc, selectedDevice, selectedModelId]
  );

  const handleResetSession = useCallback(() => {
    abortControllerRef.current?.abort();
    processingDocIdRef.current = null;
    revokeAllUrls();
    setDocuments([]);
    setActiveDocId(null);
    setLoadedBg(null);
    setRefinedResult(null);
    setUploadError(null);
    setTool('move');
    setBrush(DEFAULT_BRUSH_SETTINGS);
    setInspectorZoom(0);
  }, [revokeAllUrls]);

  const handleRemoveDocument = useCallback(
    (docId: string) => {
      if (processingDocIdRef.current === docId) {
        abortControllerRef.current?.abort();
        processingDocIdRef.current = null;
      }
      revokeDocUrls(docId);
      setDocuments((prev) => {
        const remaining = prev.filter((d) => d.id !== docId);
        if (activeDocId === docId) {
          setActiveDocId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
    },
    [activeDocId, revokeDocUrls]
  );

  const handleUploadCustomBackground = useCallback(
    (file: File) => {
      if (!activeDoc) return;
      const url = trackDocUrl(activeDoc.id, URL.createObjectURL(file));
      dispatchActiveHistory({
        type: 'COMMIT_BACKGROUND',
        patch: {
          mode: 'image',
          imageUrl: url,
          imageName: file.name,
        },
      });
    },
    [activeDoc, dispatchActiveHistory, trackDocUrl]
  );

  const handleDownloadResult = useCallback(async () => {
    if (!activeDoc || !activeRefined) return;
    const blob = await exportCompositionAsPng(
      compositionSources,
      activeDoc.history.present
    );
    const suffix =
      activeDoc.history.present.background.mode === 'transparent'
        ? 'transparent'
        : activeDoc.history.present.background.mode === 'original'
          ? 'original'
          : 'edited';
    triggerBlobDownload(blob, buildExportFileName(activeDoc.fileName, suffix));
  }, [activeDoc, activeRefined, compositionSources]);

  const handleDownloadTransparentCutout = useCallback(async () => {
    if (!activeDoc || !activeRefined) return;
    const blob = await exportTransparentCutoutPng(
      compositionSources,
      activeDoc.history.present
    );
    triggerBlobDownload(blob, buildExportFileName(activeDoc.fileName, 'transparent'));
  }, [activeDoc, activeRefined, compositionSources]);

  const queueSummaries: SessionQueueSummary[] = useMemo(
    () =>
      documents.map((d) => ({
        id: d.id,
        fileName: d.fileName,
        thumbnailUrl: d.originalUrl,
        status: d.status,
        progressPct: d.progress?.progress ?? 0,
      })),
    [documents]
  );

  const isActiveProcessing =
    activeDoc?.status === 'queued' || activeDoc?.status === 'processing';

  return (
    <div
      className="flex min-h-screen flex-col bg-[#0b0d11] text-zinc-100"
      onDragOver={(e) => {
        if (activeDoc) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!activeDoc) return;
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length > 0) handleFilesSelected(files);
      }}
    >
      <input
        ref={hiddenPickerRef}
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) handleFilesSelected(files);
          e.target.value = '';
        }}
      />

      <TopBar
        hasSession={Boolean(activeDoc)}
        hasCutout={Boolean(activeRefined)}
        isProcessing={isActiveProcessing}
        canUndo={Boolean(activeDoc && activeDoc.history.past.length > 0)}
        canRedo={Boolean(activeDoc && activeDoc.history.future.length > 0)}
        backgroundMode={activeDoc?.history.present.background.mode ?? 'transparent'}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onRestoreOriginal={() => dispatchActiveHistory({ type: 'RESTORE_ORIGINAL' })}
        onResetSession={handleResetSession}
        onPickNewImage={() => hiddenPickerRef.current?.click()}
        onDownloadResult={() => void handleDownloadResult()}
        onOpenHelpModal={() => setHelpModalOpen(true)}
        onOpenLicenseModal={() => setLicenseModalOpen(true)}
      />

      {!activeDoc ? (
        <UploadDropzone
          models={provider.models}
          selectedModelId={selectedModelId}
          selectedDevice={selectedDevice}
          samples={STUDIO_SAMPLES}
          errorMessage={uploadError}
          onSelectModel={setSelectedModelId}
          onSelectDevice={setSelectedDevice}
          onFilesSelected={handleFilesSelected}
          onSampleSelected={(sample) => void handleSampleSelected(sample)}
          onPasteFromClipboard={() => void handlePasteFromClipboard()}
        />
      ) : (
        <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <ComparisonViewport
            originalUrl={activeDoc.originalUrl}
            sources={compositionSources}
            edit={activeDoc.history.present}
            viewMode={viewMode}
            checkerboardTone={checkerboardTone}
            tool={tool}
            brush={brush}
            inspectorZoom={inspectorZoom}
            isProcessing={isActiveProcessing}
            hasCutout={Boolean(activeRefined)}
            progress={activeDoc.progress}
            errorMessage={activeDoc.errorMessage}
            telemetry={activeDoc.telemetry}
            documents={queueSummaries}
            activeDocId={activeDoc.id}
            onSelectDocument={(id) => setActiveDocId(id)}
            onRemoveDocument={handleRemoveDocument}
            onChangeViewMode={setViewMode}
            onChangeCheckerboardTone={setCheckerboardTone}
            onChangeTool={setTool}
            onChangeInspectorZoom={setInspectorZoom}
            onPreviewTransform={(patch) =>
              dispatchActiveHistory({ type: 'PREVIEW_TRANSFORM', patch })
            }
            onCommitTransform={(patch, recordFrom) =>
              dispatchActiveHistory({ type: 'COMMIT_TRANSFORM', patch, recordFrom })
            }
            onPreviewCrop={(crop) =>
              dispatchActiveHistory({ type: 'PREVIEW_CROP', crop })
            }
            onCommitCrop={(crop, recordFrom) =>
              dispatchActiveHistory({ type: 'COMMIT_CROP', crop, recordFrom })
            }
            onBrushStrokeStart={handleBrushStrokeStart}
            onBrushStrokeMove={handleBrushStrokeMove}
            onBrushStrokeEnd={handleBrushStrokeEnd}
            onCancelProcessing={() => abortControllerRef.current?.abort()}
            onRetryProcessing={() => handleRerunActiveDoc()}
            onRetryWithFastModel={() => handleRerunActiveDoc('isnet_quint8')}
          />

          <InspectorSidebar
            edit={activeDoc.history.present}
            tool={tool}
            brush={brush}
            models={provider.models}
            selectedModelId={selectedModelId}
            selectedDevice={selectedDevice}
            sourceWidth={activeDoc.width}
            sourceHeight={activeDoc.height}
            hasCutout={Boolean(activeRefined)}
            isProcessing={isActiveProcessing}
            onChangeTool={setTool}
            onChangeBrush={(patch) => setBrush((b) => ({ ...b, ...patch }))}
            onPreviewRefinement={(patch) =>
              dispatchActiveHistory({ type: 'PREVIEW_REFINEMENT', patch })
            }
            onCommitRefinement={(patch, recordFrom) =>
              dispatchActiveHistory({ type: 'COMMIT_REFINEMENT', patch, recordFrom })
            }
            onResetMaskToAi={handleResetMaskToAi}
            onCommitBackground={(patch) =>
              dispatchActiveHistory({ type: 'COMMIT_BACKGROUND', patch })
            }
            onUploadCustomBackground={handleUploadCustomBackground}
            onPreviewTransform={(patch) =>
              dispatchActiveHistory({ type: 'PREVIEW_TRANSFORM', patch })
            }
            onCommitTransform={(patch, recordFrom) =>
              dispatchActiveHistory({ type: 'COMMIT_TRANSFORM', patch, recordFrom })
            }
            onResetTransform={() => dispatchActiveHistory({ type: 'RESET_TRANSFORM' })}
            onCommitCrop={(crop) =>
              dispatchActiveHistory({ type: 'COMMIT_CROP', crop })
            }
            onResetCrop={() => dispatchActiveHistory({ type: 'RESET_CROP' })}
            onResetEdits={() => dispatchActiveHistory({ type: 'RESET_EDITS' })}
            onSelectModel={setSelectedModelId}
            onSelectDevice={setSelectedDevice}
            onRerunSegmentation={() => handleRerunActiveDoc()}
            onDownloadResult={() => void handleDownloadResult()}
            onDownloadTransparentCutout={() => void handleDownloadTransparentCutout()}
          />
        </main>
      )}

      <HelpModal open={helpModalOpen} onClose={() => setHelpModalOpen(false)} />
      <LicenseModal
        open={licenseModalOpen}
        provider={provider}
        onClose={() => setLicenseModalOpen(false)}
      />
    </div>
  );
}

export default App;
