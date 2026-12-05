export type BackgroundMode = 'transparent' | 'color' | 'gradient' | 'image' | 'original';
export type BackgroundFit = 'cover' | 'contain' | 'stretch';
export type SubjectFit = 'contain' | 'cover' | 'native';
export type ViewMode = 'result' | 'split' | 'side-by-side' | 'mask-overlay' | 'mask-bw';
export type CheckerboardTone = 'light' | 'dark';
export type StudioTool = 'remove' | 'erase' | 'restore' | 'background' | 'crop' | 'zoom';

export type AspectRatioPresetId = 'original' | '1:1' | '4:5' | '16:9' | '9:16' | '4:3';

export interface GradientConfig {
  from: string;
  to: string;
  angle: number;
}

export interface CropConfig {
  preset: AspectRatioPresetId;
  /** Normalized crop origin X (0..1) */
  x: number;
  /** Normalized crop origin Y (0..1) */
  y: number;
  /** Normalized crop width (0..1) */
  width: number;
  /** Normalized crop height (0..1) */
  height: number;
}

export interface SubjectTransform {
  fit: SubjectFit;
  /** Scale multiplier, e.g. 1.0 = 100% */
  scale: number;
  /** Normalized horizontal offset relative to canvas width (-0.75 to 0.75) */
  offsetX: number;
  /** Normalized vertical offset relative to canvas height (-0.75 to 0.75) */
  offsetY: number;
}

export interface BackgroundConfig {
  mode: BackgroundMode;
  color: string;
  gradient: GradientConfig;
  imageUrl: string | null;
  imageName: string | null;
  imageFit: BackgroundFit;
}

export interface MaskRefinementSettings {
  /** Threshold midpoint (0..100, default 50) */
  threshold: number;
  /** Mask contrast (0..100, default 0) */
  contrast: number;
  /** Expand (+) or Contract (-) mask edge in pixels (-20..20, default 0) */
  shiftEdge: number;
  /** Smooth contour jaggies in pixels (0..15, default 0) */
  smooth: number;
  /** Soft edge feather radius in pixels (0..25, default 0) */
  feather: number;
  /** Edge-aware fine hair/detail preservation & interior opacity lock (0..100, default 35) */
  edgePreservation: number;
  /** Optional edge-only background color decontamination (never alters opaque interiors) */
  decontaminateColors: boolean;
  /** Decontamination strength on semi-transparent edges (0..100, default 60) */
  decontaminateAmount: number;
}

export interface BrushSettings {
  size: number;
  hardness: number;
}

export interface MaskPatch {
  x: number;
  y: number;
  width: number;
  height: number;
  before: Uint8Array;
  after: Uint8Array;
}

export interface EditSnapshot {
  background: BackgroundConfig;
  transform: SubjectTransform;
  crop: CropConfig;
  refinement: MaskRefinementSettings;
  /** Monotonic revision incremented when manual brush/reset modifies the working mask */
  maskRevision: number;
}

export const DEFAULT_TRANSFORM: SubjectTransform = {
  fit: 'contain',
  scale: 1,
  offsetX: 0,
  offsetY: 0,
};

export const DEFAULT_GRADIENT: GradientConfig = {
  from: '#f3efe6',
  to: '#dbe4ee',
  angle: 135,
};

export const DEFAULT_BACKGROUND: BackgroundConfig = {
  mode: 'transparent',
  color: '#ffffff',
  gradient: DEFAULT_GRADIENT,
  imageUrl: null,
  imageName: null,
  imageFit: 'cover',
};

export const DEFAULT_CROP: CropConfig = {
  preset: 'original',
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

export const DEFAULT_MASK_REFINEMENT: MaskRefinementSettings = {
  threshold: 50,
  contrast: 0,
  shiftEdge: 0,
  smooth: 0,
  feather: 0,
  edgePreservation: 35,
  decontaminateColors: false,
  decontaminateAmount: 60,
};

export const DEFAULT_BRUSH_SETTINGS: BrushSettings = {
  size: 36,
  hardness: 75,
};

export const DEFAULT_EDIT_SNAPSHOT: EditSnapshot = {
  background: DEFAULT_BACKGROUND,
  transform: DEFAULT_TRANSFORM,
  crop: DEFAULT_CROP,
  refinement: DEFAULT_MASK_REFINEMENT,
  maskRevision: 0,
};
