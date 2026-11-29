// Card 1.10 Stage B2 page module (detail v2, D-B2-1 to D-B2-7). Bundled by tests/e2e/export-probe.mjs as the IIFE
// global GeoramaExport. Page-side only: never under vitest. Each call carries one slice or one small command, so the
// harness never sends a whole layer in one evaluate. Stage F is the firstlight path (renderLayers, exported from
// tests/gpu/firstlight.ts); stage G is the grade pass (renderGrade). Budget reservations are made here, around each
// stage. No budget is passed into either function, so nothing is counted twice (texture.ts:113).
import { fnv1a32 } from '../../src/core/export/checksum.ts';
import { ExportError } from '../../src/core/export/errors.ts';
import { checkCoverage, decodeBase64 } from '../../src/core/export/slices.ts';
import type { ChunkRange } from '../../src/core/export/transfer.ts';
import { GlBudget } from '../../src/renderer/render/gl/budget.ts';
import { probeCaps } from '../../src/renderer/render/gl/caps.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { renderGrade, type GradeRenderParams } from '../../src/renderer/render/grade/program.ts';
import { renderLayers } from './firstlight.ts';

const LAYER_NAMES = ['mask', 'ground', 'water'] as const;

type LayerName = (typeof LAYER_NAMES)[number];

interface Layer {
  readonly total: number;
  readonly bytes: Uint8Array;
  readonly ranges: ChunkRange[];
  sealed: boolean;
}

const layers = new Map<LayerName, Layer>();
let output: Uint8Array | null = null;

function safeInt(value: unknown, min: number, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new ExportError('param', `export: ${what} must be a safe integer >= ${min}`);
  }
  return value;
}

function layerName(value: unknown): LayerName {
  if (typeof value !== 'string' || !(LAYER_NAMES as readonly string[]).includes(value)) {
    throw new ExportError('param', 'export: unknown layer name');
  }
  return value as LayerName;
}

function layerOf(name: LayerName): Layer {
  const layer = layers.get(name);
  if (layer === undefined) throw new ExportError('param', 'export: layer not begun');
  return layer;
}

function smallCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 4;
  return canvas;
}

// Reserves bytes on the budget, runs one stage, and releases the bytes when the stage returns or throws.
async function reserved<T>(budget: GlBudget, bytes: number, label: string, run: () => T | Promise<T>): Promise<T> {
  budget.reserve(bytes, label);
  try {
    return await run();
  } finally {
    budget.release(bytes);
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// Probes the GPU on a 4x4 context. The caps do not depend on the canvas size (D-B2-7).
export function probe(): { maxTextureSize: number; renderer: string } {
  const context = createGlContext(smallCanvas());
  try {
    const report = probeCaps(context.gl);
    return { maxTextureSize: report.maxTextureSize, renderer: report.renderer };
  } finally {
    context.dispose();
  }
}

export function beginLayer(name: string, total: number): void {
  const key = layerName(name);
  const size = safeInt(total, 1, 'total');
  if (layers.has(key)) throw new ExportError('param', 'export: layer already begun');
  layers.set(key, { total: size, bytes: new Uint8Array(size), ranges: [], sealed: false });
}

export function putSlice(name: string, start: number, base64: string): number {
  const layer = layerOf(layerName(name));
  if (layer.sealed) throw new ExportError('param', 'export: layer already sealed');
  const offset = safeInt(start, 0, 'start');
  const part = decodeBase64(base64);
  if (part.length < 1 || offset + part.length > layer.total) {
    throw new ExportError('length', 'export: slice lies outside its layer');
  }
  layer.bytes.set(part, offset);
  layer.ranges.push({ start: offset, end: offset + part.length });
  return part.length;
}

// Refuses a gap, an overlap or a short layer (checkCoverage), then returns the FNV-1a of the layer as held on the page.
export function endLayer(name: string): number {
  const layer = layerOf(layerName(name));
  checkCoverage(layer.total, layer.ranges);
  layer.sealed = true;
  return fnv1a32(layer.bytes);
}

// Stage F reserves 4n bytes (three uploads and the target) and stage G reserves 2n (source and target). The peak is
// the stage F reservation, by construction. Returns the output FNV, its byte count, the FNV-1a of the firstlight
// readback R, and the stage timings.
export async function compose(
  width: number,
  height: number,
  threshold: number,
  params: GradeRenderParams,
): Promise<{ fnv: number; bytes: number; readbackFnv: number; firstlightMs: number; gradeMs: number; budgetPeakBytes: number }> {
  const w = safeInt(width, 1, 'width');
  const h = safeInt(height, 1, 'height');
  const t = safeInt(threshold, 0, 'threshold');
  if (t > 255) throw new ExportError('param', 'export: threshold must be 0 to 255');
  const caps = probe();
  if (Math.max(w, h) > caps.maxTextureSize) {
    throw new ExportError('limit', 'export: a side exceeds the GPU maximum texture size');
  }
  const n = w * h * 4;
  const mask = layerOf('mask');
  const ground = layerOf('ground');
  const water = layerOf('water');
  for (const layer of [mask, ground, water]) {
    if (!layer.sealed || layer.total !== n) {
      throw new ExportError('length', 'export: every layer must be sealed at this size');
    }
  }
  const budget = new GlBudget();
  const started = performance.now();
  const readback = await reserved(budget, 4 * n, 'b2-firstlight-stage', () =>
    renderLayers(w, h, t, mask.bytes, ground.bytes, water.bytes),
  );
  const afterFirstlight = performance.now();
  const out = await reserved(budget, 2 * n, 'b2-grade-stage', () => {
    const context = createGlContext(smallCanvas());
    try {
      return renderGrade(context.gl, readback, w, h, params);
    } finally {
      context.dispose();
    }
  });
  const finished = performance.now();
  if (budget.usedBytes !== 0) throw new ExportError('limit', 'export: budget not released');
  output = out;
  return {
    fnv: fnv1a32(out),
    bytes: out.length,
    readbackFnv: fnv1a32(readback),
    firstlightMs: afterFirstlight - started,
    gradeMs: finished - afterFirstlight,
    budgetPeakBytes: 4 * n,
  };
}

export function readSlice(start: number, end: number): string {
  if (output === null) throw new ExportError('param', 'export: no composed output');
  const a = safeInt(start, 0, 'start');
  const b = safeInt(end, 1, 'end');
  if (b > output.length || a >= b) throw new ExportError('length', 'export: slice lies outside the output');
  return encodeBase64(output.subarray(a, b));
}

export function dispose(): void {
  layers.clear();
  output = null;
}
