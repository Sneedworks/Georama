// Card 2.2 label-cache proof (detail v3.1, test-only). A hidden viewer run calls this once per
// loaded map, and only when the harness sets GEORAMA_VIEWER_LABELCACHE=1 (the preload exposes the
// flag only under GEORAMA_E2E=1 and GEORAMA_VIEWER=1). It renders a fixed sequence of views
// through one renderer whose caches warm up, checks every frame against a cold reference, and
// returns counts only. It draws nothing the app shows, and it carries no map figures.
import type { BoxRecord } from '../../core/boxes/record.ts';
import type { PlanLabel } from '../../core/labels/plan.ts';
import { panBy, type ViewState } from '../render/view/viewport.ts';
import { ViewRenderer, type PreparedMap } from './render.ts';

export interface ProofLayers {
  readonly boxes: readonly BoxRecord[];
  readonly labels: readonly PlanLabel[];
}

export type Precondition = 'none' | 'view' | 'onscreen';

export interface LabelCacheProof {
  readonly frames: number;
  readonly labelComputes: number;
  readonly labelHits: number;
  readonly boxComputes: number;
  readonly boxHits: number;
  readonly magentaFrames: number;
  readonly cyanFrames: number;
  readonly mismatchedFrames: number;
  readonly mismatchedBytes: number;
  readonly determinismMismatch: number;
  readonly precondition: Precondition;
}

/** What the harness reads from `window.__labelCacheProof`: the counts, or the code of a thrown error. */
export type LabelCacheProofResult = LabelCacheProof | { readonly error: string };

/** The second view is the first one panned by this delta (detail v3.1, section 3.2). */
const PAN_DX = 37;
const PAN_DY = 19;

function stopped(precondition: Precondition): LabelCacheProof {
  return {
    frames: 0,
    labelComputes: 0,
    labelHits: 0,
    boxComputes: 0,
    boxHits: 0,
    magentaFrames: 0,
    cyanFrames: 0,
    mismatchedFrames: 0,
    mismatchedBytes: 0,
    determinismMismatch: 0,
    precondition,
  };
}

/**
 * Exact magenta (255, 0, 255, alpha 255) and exact cyan (0, 255, 255, alpha not tested): the same
 * tests as the probes in tests/e2e/viewer.mjs, applied to the rows `render()` returns.
 */
function countMarks(rgba: Uint8Array): { magenta: number; cyan: number } {
  let magenta = 0;
  let cyan = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    if (r === 255 && g === 0 && b === 255 && rgba[i + 3] === 255) {
      magenta += 1;
    } else if (r === 0 && g === 255 && b === 255) {
      cyan += 1;
    }
  }
  return { magenta, cyan };
}

/** Bytes that differ between two frames. A length difference counts every byte of the longer one. */
function diffBytes(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let differing = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) differing += 1;
  }
  return differing;
}

/** A cold reference: a fresh renderer, one frame, then disposed, so its caches start empty. */
function coldFrame(
  gl: WebGL2RenderingContext,
  prepared: PreparedMap,
  layers: ProofLayers,
  view: ViewState,
  width: number,
  height: number,
): Uint8Array {
  const renderer = new ViewRenderer(gl, prepared, { boxes: layers.boxes, labels: layers.labels });
  try {
    return renderer.render(view, width, height);
  } finally {
    renderer.dispose();
  }
}

function runProof(
  gl: WebGL2RenderingContext,
  prepared: PreparedMap,
  layers: ProofLayers,
  view1: ViewState,
  width: number,
  height: number,
): LabelCacheProof {
  const panned = panBy(view1, PAN_DX, PAN_DY);
  if (!panned.ok) return stopped('view');
  const view2 = panned.view;
  // Section 3.2: V1 three times, V2 twice, V1 once. Misses fall at frames 0, 3 and 5.
  const sequence: readonly ViewState[] = [view1, view1, view1, view2, view2, view1];

  // C1: a second fresh renderer at V1 must agree byte for byte with the first, R(V1).
  const ref1 = coldFrame(gl, prepared, layers, view1, width, height);
  const ref1Again = coldFrame(gl, prepared, layers, view1, width, height);
  const determinismMismatch = diffBytes(ref1, ref1Again);
  const ref2 = coldFrame(gl, prepared, layers, view2, width, height);

  // C4, on the references: each view's cold frame holds an exact magenta and an exact cyan pixel.
  const marks1 = countMarks(ref1);
  const marks2 = countMarks(ref2);
  if (marks1.magenta === 0 || marks1.cyan === 0 || marks2.magenta === 0 || marks2.cyan === 0) {
    return stopped('onscreen');
  }

  // The warm renderer: the one whose caches the sequence exercises.
  const warm = new ViewRenderer(gl, prepared, { boxes: layers.boxes, labels: layers.labels });
  try {
    let frames = 0;
    let mismatchedFrames = 0;
    let mismatchedBytes = 0;
    let magentaFrames = 0;
    let cyanFrames = 0;
    let onscreen = true;
    for (const view of sequence) {
      const frame = warm.render(view, width, height);
      const reference = view === view1 ? ref1 : ref2;
      // C2: each warm frame equals its cold reference, byte for byte.
      const differing = diffBytes(frame, reference);
      if (differing > 0) {
        mismatchedFrames += 1;
        mismatchedBytes += differing;
      }
      // C4, on the warm output: both marks are present in every frame.
      const marks = countMarks(frame);
      if (marks.magenta > 0) magentaFrames += 1;
      if (marks.cyan > 0) cyanFrames += 1;
      if (marks.magenta === 0 || marks.cyan === 0) onscreen = false;
      frames += 1;
    }
    // C3 and C4b: the layers are entered on every frame, so hits are the frames that did not compute.
    return {
      frames,
      labelComputes: warm.labelComputes,
      labelHits: frames - warm.labelComputes,
      boxComputes: warm.boxComputes,
      boxHits: frames - warm.boxComputes,
      magentaFrames,
      cyanFrames,
      mismatchedFrames,
      mismatchedBytes,
      determinismMismatch,
      precondition: onscreen ? 'none' : 'onscreen',
    };
  } finally {
    warm.dispose();
  }
}

/**
 * Runs the proof for the view the load gave the app. A thrown error comes back as its code, so the
 * harness fails with a reason instead of waiting for a result that never arrives.
 */
export function proveLabelCache(
  gl: WebGL2RenderingContext,
  prepared: PreparedMap,
  layers: ProofLayers,
  view: ViewState,
  width: number,
  height: number,
): LabelCacheProofResult {
  try {
    return runProof(gl, prepared, layers, view, width, height);
  } catch (error) {
    return { error: (error as { code?: string } | null)?.code ?? 'proof' };
  }
}
