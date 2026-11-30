// Card RM-1: real-map pan and zoom on the GPU. Page-side only: bundled by
// tests/e2e/gl.mjs for the env-gated real-map phase (never under vitest).
// The input is the first-light window of the selected map: the same core
// loader and window selection, handed over the way first light hands its
// layers. Every step is compared at fixed sample points against the CPU rule
// of tests/gpu/cases-compose.ts (cpuPixel). Exact equality is the policy
// (decision O1 of card RM-1); the sample count is decision O2.
import { isLand } from '../../src/renderer/render/compose/classify.ts';
import { createCompositor } from '../../src/renderer/render/compose/compositor.ts';
import type { ViewState } from '../../src/renderer/render/view/viewport.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { createFramebuffer, readTexels } from '../../src/renderer/render/gl/fbo.ts';
import { createTexture2D } from '../../src/renderer/render/gl/texture.ts';
import { uploadRasterLayer } from '../../src/renderer/render/layers/raster-upload.ts';
import {
  assertRealMapContent,
  compareReadback,
  passes,
  planRealMap,
  samplePoints,
} from '../helpers/real-map-sampling.ts';

/** Screen size in pixels. Fixed, so the sample placement is reproducible. */
export const VIEW_SIZE = 512;
/** Sample points per step (decision O2). */
export const SAMPLES_PER_STEP = 16;
/** Pan steps, each by the same integer delta, so every pixel stays on a texel boundary. */
export const PAN_STEPS = 8;
export const PAN_DX = -32;
export const PAN_DY = -16;

export interface RealMapInput {
  readonly width: number;
  readonly height: number;
  readonly threshold: number;
  readonly mask: string;
  readonly ground: string;
  readonly water: string;
}

export interface RealMapStep {
  readonly name: string;
  readonly samples: number;
  readonly exactMismatches: number;
  readonly maxDeviation: number;
  readonly exact: boolean;
}

export interface RealMapResult {
  readonly steps: readonly RealMapStep[];
  readonly exactSamples: number;
  readonly totalSamples: number;
  readonly ms: number;
}

function decodeLayer(value: unknown, name: string, want: number): Uint8Array {
  if (typeof value !== 'string') {
    throw new Error(`realmap: ${name} must be base64`);
  }
  const binary = atob(value);
  if (binary.length !== want) {
    throw new Error(`realmap: ${name} has the wrong size`);
  }
  const out = new Uint8Array(want);
  for (let i = 0; i < want; i++) {
    out[i] = binary.charCodeAt(i) & 255;
  }
  return out;
}

function assertExtent(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`realmap: ${name} must be a safe integer >= 1`);
  }
}

/** CPU reference of the rendering rule, the same as cpuPixel in tests/gpu/cases-compose.ts. */
function cpuPixel(
  x: number,
  y: number,
  view: ViewState,
  mapW: number,
  mapH: number,
  mask: Uint8Array,
  ground: Uint8Array,
  water: Uint8Array,
  threshold: number,
): readonly [number, number, number, number] {
  const mu = Math.floor((x + 0.5 - view.tx) / view.scale);
  const mv = Math.floor((y + 0.5 - view.ty) / view.scale);
  if (mu < 0 || mv < 0 || mu >= mapW || mv >= mapH) return [0, 0, 0, 0];
  const i = (mv * mapW + mu) * 4;
  const verdict = isLand(mask[i + 3] ?? 0, threshold);
  if (verdict.ok !== true) throw new Error('realmap: cpu reference isLand must be ok');
  const src = verdict.land ? ground : water;
  return [src[i] ?? 0, src[i + 1] ?? 0, src[i + 2] ?? 0, 255];
}

export async function runRealMap(input: RealMapInput): Promise<RealMapResult> {
  const started = performance.now();
  assertExtent(input.width, 'width');
  assertExtent(input.height, 'height');
  if (!Number.isInteger(input.threshold) || input.threshold < 0 || input.threshold > 255) {
    throw new Error('realmap: threshold must be an integer in 0..255');
  }
  const { width: mapW, height: mapH, threshold } = input;
  const want = mapW * mapH * 4;
  const mask = decodeLayer(input.mask, 'mask', want);
  const ground = decodeLayer(input.ground, 'ground', want);
  const water = decodeLayer(input.water, 'water', want);
  assertRealMapContent(mask, ground, threshold);
  const steps = planRealMap(mapW, mapH, VIEW_SIZE, PAN_STEPS, PAN_DX, PAN_DY);

  const canvas = document.createElement('canvas');
  canvas.width = VIEW_SIZE;
  canvas.height = VIEW_SIZE;
  const context = createGlContext(canvas);
  const reported: RealMapStep[] = [];
  let exactSamples = 0;
  let totalSamples = 0;
  try {
    const gl = context.gl;
    const maskUp = await uploadRasterLayer(
      gl,
      { width: mapW, height: mapH, format: 'RGBA8', data: mask },
      { label: 'realmap-mask' },
    );
    const groundUp = await uploadRasterLayer(
      gl,
      { width: mapW, height: mapH, format: 'RGBA8', data: ground },
      { label: 'realmap-ground' },
    );
    const waterUp = await uploadRasterLayer(
      gl,
      { width: mapW, height: mapH, format: 'RGBA8', data: water },
      { label: 'realmap-water' },
    );
    const target = createTexture2D(gl, { width: VIEW_SIZE, height: VIEW_SIZE, format: 'RGBA8', label: 'realmap-target' });
    const compositor = createCompositor(gl);
    try {
      for (const step of steps) {
        compositor.draw({
          view: step.view,
          threshold,
          mapW,
          mapH,
          mask: maskUp.texture,
          ground: groundUp.texture,
          water: waterUp.texture,
          target,
        });
        const fb = createFramebuffer(gl, [target]);
        let back: Uint8Array;
        try {
          const got = readTexels(gl, fb, 0, 0, 0, VIEW_SIZE, VIEW_SIZE);
          if (!(got instanceof Uint8Array)) {
            throw new Error('realmap: readback must be RGBA8 bytes');
          }
          back = got;
        } finally {
          fb.dispose();
        }
        if (gl.getError() !== gl.NO_ERROR) {
          throw new Error(`realmap: GL error after ${step.name}`);
        }
        const points = samplePoints(VIEW_SIZE, VIEW_SIZE, SAMPLES_PER_STEP);
        const expected = new Uint8Array(VIEW_SIZE * VIEW_SIZE * 4);
        for (const p of points) {
          const px = cpuPixel(p.x, p.y, step.view, mapW, mapH, mask, ground, water, threshold);
          const base = (p.y * VIEW_SIZE + p.x) * 4;
          expected[base] = px[0];
          expected[base + 1] = px[1];
          expected[base + 2] = px[2];
          expected[base + 3] = px[3];
        }
        const cmp = compareReadback(expected, back, VIEW_SIZE, points, 4);
        exactSamples += cmp.samples - cmp.exactMismatches;
        totalSamples += cmp.samples;
        reported.push({
          name: step.name,
          samples: cmp.samples,
          exactMismatches: cmp.exactMismatches,
          maxDeviation: cmp.maxDeviation,
          exact: passes(cmp, { kind: 'exact' }),
        });
      }
    } finally {
      compositor.dispose();
      target.dispose();
      waterUp.texture.dispose();
      groundUp.texture.dispose();
      maskUp.texture.dispose();
    }
  } finally {
    context.dispose();
  }
  return { steps: reported, exactSamples, totalSamples, ms: performance.now() - started };
}
