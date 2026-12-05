import {
  DEFAULT_CROP,
  DEFAULT_EDIT_SNAPSHOT,
  DEFAULT_MASK_REFINEMENT,
  type BackgroundConfig,
  type CropConfig,
  type EditSnapshot,
  type MaskPatch,
  type MaskRefinementSettings,
  type SubjectTransform,
} from './types';

export interface HistoryStep {
  snapshot: EditSnapshot;
  brushPatch?: MaskPatch;
}

export interface HistoryState {
  past: HistoryStep[];
  present: EditSnapshot;
  future: HistoryStep[];
}

const MAX_HISTORY_ENTRIES = 40;

export const INITIAL_HISTORY_STATE: HistoryState = {
  past: [],
  present: DEFAULT_EDIT_SNAPSHOT,
  future: [],
};

export type HistoryAction =
  | { type: 'LOAD_SNAPSHOT'; state: HistoryState }
  | { type: 'COMMIT_BACKGROUND'; patch: Partial<BackgroundConfig> }
  | { type: 'COMMIT_TRANSFORM'; patch: Partial<SubjectTransform>; recordFrom?: EditSnapshot }
  | { type: 'PREVIEW_TRANSFORM'; patch: Partial<SubjectTransform> }
  | { type: 'PREVIEW_CROP'; crop: CropConfig }
  | { type: 'COMMIT_CROP'; crop: CropConfig; recordFrom?: EditSnapshot }
  | { type: 'RESET_CROP' }
  | { type: 'PREVIEW_REFINEMENT'; patch: Partial<MaskRefinementSettings> }
  | { type: 'COMMIT_REFINEMENT'; patch: Partial<MaskRefinementSettings>; recordFrom?: EditSnapshot }
  | { type: 'COMMIT_BRUSH_STROKE'; brushPatch: MaskPatch }
  | { type: 'RESET_MASK_TO_AI'; brushPatch?: MaskPatch }
  | { type: 'RESTORE_ORIGINAL' }
  | { type: 'RESET_TRANSFORM' }
  | { type: 'RESET_EDITS' }
  | { type: 'RESET_ALL' }
  | { type: 'UNDO' }
  | { type: 'REDO' };

function snapshotsEqual(a: EditSnapshot, b: EditSnapshot): boolean {
  return (
    a.maskRevision === b.maskRevision &&
    a.background.mode === b.background.mode &&
    a.background.color === b.background.color &&
    a.background.gradient.from === b.background.gradient.from &&
    a.background.gradient.to === b.background.gradient.to &&
    a.background.gradient.angle === b.background.gradient.angle &&
    a.background.imageUrl === b.background.imageUrl &&
    a.background.imageName === b.background.imageName &&
    a.background.imageFit === b.background.imageFit &&
    a.transform.fit === b.transform.fit &&
    a.transform.scale === b.transform.scale &&
    a.transform.offsetX === b.transform.offsetX &&
    a.transform.offsetY === b.transform.offsetY &&
    a.crop.preset === b.crop.preset &&
    Math.abs(a.crop.x - b.crop.x) < 1e-5 &&
    Math.abs(a.crop.y - b.crop.y) < 1e-5 &&
    Math.abs(a.crop.width - b.crop.width) < 1e-5 &&
    Math.abs(a.crop.height - b.crop.height) < 1e-5 &&
    a.refinement.threshold === b.refinement.threshold &&
    a.refinement.contrast === b.refinement.contrast &&
    a.refinement.shiftEdge === b.refinement.shiftEdge &&
    a.refinement.smooth === b.refinement.smooth &&
    a.refinement.feather === b.refinement.feather &&
    a.refinement.edgePreservation === b.refinement.edgePreservation &&
    a.refinement.decontaminateColors === b.refinement.decontaminateColors &&
    a.refinement.decontaminateAmount === b.refinement.decontaminateAmount
  );
}

function pushSnapshot(
  state: HistoryState,
  nextPresent: EditSnapshot,
  baseline: EditSnapshot = state.present,
  brushPatch?: MaskPatch
): HistoryState {
  if (!brushPatch && snapshotsEqual(baseline, nextPresent)) {
    return { ...state, present: nextPresent };
  }
  const nextPast = [...state.past, { snapshot: baseline, brushPatch }].slice(-MAX_HISTORY_ENTRIES);
  return {
    past: nextPast,
    present: nextPresent,
    future: [],
  };
}

export function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case 'LOAD_SNAPSHOT': {
      return action.state;
    }

    case 'COMMIT_BACKGROUND': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        background: {
          ...state.present.background,
          ...action.patch,
        },
      };
      return pushSnapshot(state, nextPresent);
    }

    case 'PREVIEW_TRANSFORM': {
      return {
        ...state,
        present: {
          ...state.present,
          transform: {
            ...state.present.transform,
            ...action.patch,
          },
        },
      };
    }

    case 'COMMIT_TRANSFORM': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        transform: {
          ...state.present.transform,
          ...action.patch,
        },
      };
      return pushSnapshot(state, nextPresent, action.recordFrom ?? state.present);
    }

    case 'PREVIEW_CROP': {
      return {
        ...state,
        present: {
          ...state.present,
          crop: action.crop,
        },
      };
    }

    case 'COMMIT_CROP': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        crop: action.crop,
      };
      return pushSnapshot(state, nextPresent, action.recordFrom ?? state.present);
    }

    case 'RESET_CROP': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        crop: DEFAULT_CROP,
      };
      return pushSnapshot(state, nextPresent);
    }

    case 'PREVIEW_REFINEMENT': {
      return {
        ...state,
        present: {
          ...state.present,
          refinement: {
            ...state.present.refinement,
            ...action.patch,
          },
        },
      };
    }

    case 'COMMIT_REFINEMENT': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        refinement: {
          ...state.present.refinement,
          ...action.patch,
        },
      };
      return pushSnapshot(state, nextPresent, action.recordFrom ?? state.present);
    }

    case 'COMMIT_BRUSH_STROKE': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        maskRevision: state.present.maskRevision + 1,
      };
      return pushSnapshot(state, nextPresent, state.present, action.brushPatch);
    }

    case 'RESET_MASK_TO_AI': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        refinement: DEFAULT_MASK_REFINEMENT,
        maskRevision: action.brushPatch
          ? state.present.maskRevision + 1
          : state.present.maskRevision,
      };
      return pushSnapshot(state, nextPresent, state.present, action.brushPatch);
    }

    case 'RESTORE_ORIGINAL': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        background: {
          ...state.present.background,
          mode: 'original',
        },
      };
      return pushSnapshot(state, nextPresent);
    }

    case 'RESET_TRANSFORM': {
      const nextPresent: EditSnapshot = {
        ...state.present,
        transform: DEFAULT_EDIT_SNAPSHOT.transform,
      };
      return pushSnapshot(state, nextPresent);
    }

    case 'RESET_EDITS': {
      const nextPresent: EditSnapshot = {
        ...DEFAULT_EDIT_SNAPSHOT,
        refinement: state.present.refinement,
        maskRevision: state.present.maskRevision,
      };
      return pushSnapshot(state, nextPresent);
    }

    case 'RESET_ALL': {
      return INITIAL_HISTORY_STATE;
    }

    case 'UNDO': {
      if (state.past.length === 0) return state;
      const previousStep = state.past[state.past.length - 1];
      return {
        past: state.past.slice(0, -1),
        present: previousStep.snapshot,
        future: [
          { snapshot: state.present, brushPatch: previousStep.brushPatch },
          ...state.future,
        ].slice(0, MAX_HISTORY_ENTRIES),
      };
    }

    case 'REDO': {
      if (state.future.length === 0) return state;
      const nextStep = state.future[0];
      return {
        past: [
          ...state.past,
          { snapshot: state.present, brushPatch: nextStep.brushPatch },
        ].slice(-MAX_HISTORY_ENTRIES),
        present: nextStep.snapshot,
        future: state.future.slice(1),
      };
    }

    default:
      return state;
  }
}
