import { describe, expect, it } from 'vitest';
import { historyReducer, INITIAL_HISTORY_STATE } from '../editor/historyReducer';

describe('historyReducer', () => {
  it('supports undo and redo across background color, image, and restore original', () => {
    let state = INITIAL_HISTORY_STATE;

    state = historyReducer(state, {
      type: 'COMMIT_BACKGROUND',
      patch: { mode: 'color', color: '#000000' },
    });
    expect(state.present.background.mode).toBe('color');
    expect(state.present.background.color).toBe('#000000');
    expect(state.past).toHaveLength(1);

    state = historyReducer(state, { type: 'RESTORE_ORIGINAL' });
    expect(state.present.background.mode).toBe('original');
    expect(state.past).toHaveLength(2);

    state = historyReducer(state, { type: 'UNDO' });
    expect(state.present.background.mode).toBe('color');
    expect(state.future).toHaveLength(1);

    state = historyReducer(state, { type: 'UNDO' });
    expect(state.present.background.mode).toBe('transparent');

    state = historyReducer(state, { type: 'REDO' });
    expect(state.present.background.mode).toBe('color');
    expect(state.present.background.color).toBe('#000000');
  });

  it('coalesces preview transforms into a single undo entry when committed', () => {
    const baseline = INITIAL_HISTORY_STATE.present;
    let state = INITIAL_HISTORY_STATE;

    state = historyReducer(state, {
      type: 'PREVIEW_TRANSFORM',
      patch: { scale: 1.25 },
    });
    state = historyReducer(state, {
      type: 'PREVIEW_TRANSFORM',
      patch: { scale: 1.5 },
    });
    expect(state.past).toHaveLength(0);

    state = historyReducer(state, {
      type: 'COMMIT_TRANSFORM',
      patch: { scale: 1.6 },
      recordFrom: baseline,
    });
    expect(state.past).toHaveLength(1);
    expect(state.present.transform.scale).toBe(1.6);

    state = historyReducer(state, { type: 'UNDO' });
    expect(state.present.transform.scale).toBe(1);
  });

  it('resets edits and clears entire session cleanly', () => {
    let state = INITIAL_HISTORY_STATE;
    state = historyReducer(state, {
      type: 'COMMIT_BACKGROUND',
      patch: { mode: 'color', color: '#ffffff' },
    });
    state = historyReducer(state, {
      type: 'COMMIT_TRANSFORM',
      patch: { scale: 1.4, offsetX: 0.1 },
    });

    state = historyReducer(state, { type: 'RESET_EDITS' });
    expect(state.present.background.mode).toBe('transparent');
    expect(state.present.transform.scale).toBe(1);
    expect(state.past.length).toBeGreaterThan(0);

    state = historyReducer(state, { type: 'RESET_ALL' });
    expect(state).toEqual(INITIAL_HISTORY_STATE);
  });

  it('tracks mask refinement sliders, manual brush strokes, and reset mask to AI with undo/redo', () => {
    let state = INITIAL_HISTORY_STATE;

    state = historyReducer(state, {
      type: 'COMMIT_REFINEMENT',
      patch: { feather: 4, contrast: 25 },
    });
    expect(state.present.refinement.feather).toBe(4);
    expect(state.present.refinement.contrast).toBe(25);

    const dummyPatch = {
      x: 0,
      y: 0,
      width: 2,
      height: 2,
      before: new Uint8Array([0, 0, 0, 0]),
      after: new Uint8Array([255, 255, 255, 255]),
    };

    state = historyReducer(state, {
      type: 'COMMIT_BRUSH_STROKE',
      brushPatch: dummyPatch,
    });
    expect(state.present.maskRevision).toBe(1);
    expect(state.past).toHaveLength(2);

    state = historyReducer(state, {
      type: 'RESET_MASK_TO_AI',
      brushPatch: dummyPatch,
    });
    expect(state.present.refinement.feather).toBe(0);
    expect(state.present.maskRevision).toBe(2);

    state = historyReducer(state, { type: 'UNDO' });
    expect(state.present.refinement.feather).toBe(4);
    expect(state.present.maskRevision).toBe(1);
  });

  it('supports gradient backgrounds and crop presets in undo/redo history', () => {
    let state = INITIAL_HISTORY_STATE;

    state = historyReducer(state, {
      type: 'COMMIT_BACKGROUND',
      patch: {
        mode: 'gradient',
        gradient: { from: '#eef4fa', to: '#c9dcf0', angle: 150 },
      },
    });
    expect(state.present.background.mode).toBe('gradient');
    expect(state.present.background.gradient.angle).toBe(150);

    state = historyReducer(state, {
      type: 'COMMIT_CROP',
      crop: { preset: '1:1', x: 0.125, y: 0, width: 0.75, height: 1 },
    });
    expect(state.present.crop.preset).toBe('1:1');

    state = historyReducer(state, { type: 'RESET_CROP' });
    expect(state.present.crop.preset).toBe('original');

    state = historyReducer(state, { type: 'UNDO' });
    expect(state.present.crop.preset).toBe('1:1');
  });
});
