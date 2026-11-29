// Card 1.9 GPU cases (detail v2 section 12.5): the element rectangles drawn on the GPU and compared byte for byte
// with rasterRects, and the scale numbers through the card 1.8f label pass (font-gated). Invented values only.
import { gridRects } from '../../src/core/elements/grid.ts';
import { rasterRects } from '../../src/core/elements/raster.ts';
import { scaleLabelsToPlan, scaleRects } from '../../src/core/elements/scale.ts';
import { fontString } from '../../src/core/labels/atlas.ts';
import { drawRects } from '../../src/renderer/render/elements/program.ts';
import { probeCaps } from '../../src/renderer/render/gl/caps.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { checkGl } from '../../src/renderer/render/gl/errors.ts';
import { createLabelPass, type LabelFrameResult } from '../../src/renderer/render/labels/pass.ts';
import { freshCanvas, type GpuCase } from './index.ts';
import { ELEMENT_H, ELEMENT_W, EXPECT_GRID_RECTS, EXPECT_LABEL_IDS, EXPECT_SCALE_RECTS, GRID, SCALE, VIEW } from './elements-vectors.ts';

// Copied from tests/gpu/cases-labels.ts (not imported, not edited): the same constants and font loading.
const LABEL_PAGE_SIDE = 1024;
const LABEL_MAX_PAGES = 4;
const FONT_GLOBAL = '__GEORAMA_LABEL_FONT_BASE64__';

function fontBase64(): string | null {
  const value: unknown = (globalThis as unknown as Record<string, unknown>)[FONT_GLOBAL];
  return typeof value === 'string' ? value : null;
}

async function loadLabelFont(): Promise<void> {
  const b64 = fontBase64();
  if (b64 === null) throw new Error('elements: no font supplied (run through tests/e2e/elements-feature.mjs)');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const face = new FontFace('label-sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  await document.fonts.ready;
  if (face.status !== 'loaded' || !document.fonts.check(fontString(32, 'sans'))) {
    throw new Error(`elements: the font did not apply (status ${face.status})`);
  }
}

function expectJson(actual: unknown, expected: unknown, message: string): void {
  const got = JSON.stringify(actual);
  const want = JSON.stringify(expected);
  if (got !== want) throw new Error(`${message}: expected ${want}, got ${got}`);
}

/** Every byte of the GPU readback equals rasterRects over the same fixture rectangles. */
function runBytes(): { detail: string } {
  const grid = gridRects(GRID, VIEW);
  const scale = scaleRects(SCALE, VIEW);
  if (grid.reports.length > 0 || scale.reports.length > 0) {
    throw new Error(`elements: fixture refused ${JSON.stringify([grid.reports, scale.reports])}`);
  }
  expectJson(grid.rects.length, EXPECT_GRID_RECTS, 'elements: grid rectangles');
  expectJson(scale.rects.length, EXPECT_SCALE_RECTS, 'elements: scale rectangles');
  const rects = [...grid.rects, ...scale.rects];
  const context = createGlContext(freshCanvas());
  try {
    const gpu = drawRects(context.gl, rects, ELEMENT_W, ELEMENT_H);
    checkGl(context.gl, 'elements: draw');
    const cpu = rasterRects(rects, ELEMENT_W, ELEMENT_H);
    let mismatches = 0;
    let first = -1;
    for (let i = 0; i < cpu.length; i++) {
      if (gpu[i] !== cpu[i]) {
        mismatches++;
        if (first < 0) first = i;
      }
    }
    if (mismatches > 0) throw new Error(`elements: ${mismatches} bytes differ from rasterRects, first at byte ${first}`);
    return { detail: JSON.stringify({ rectangles: rects.length, bytes: cpu.length, mismatches: 0 }) };
  } finally {
    context.dispose();
  }
}

/** The scale numbers through the card 1.8f label pass: ids and counts only, no pixels. */
async function runNumbers(): Promise<{ detail: string }> {
  await loadLabelFont();
  const scale = scaleRects(SCALE, VIEW);
  const context = createGlContext(freshCanvas());
  try {
    const gl = context.gl;
    const pass = createLabelPass();
    const result: LabelFrameResult = pass.frame(gl, {
      labels: scaleLabelsToPlan(scale.labels),
      font: fontString,
      options: { scale: 1, pageSide: Math.min(probeCaps(gl).maxTextureSize, LABEL_PAGE_SIDE), maxPages: LABEL_MAX_PAGES, padding: 0 },
      width: ELEMENT_W,
      height: ELEMENT_H,
      readback: false,
    });
    checkGl(gl, 'elements: label frame');
    pass.dispose(gl);
    expectJson(result.plan.drawn, EXPECT_LABEL_IDS, 'elements: drawn');
    expectJson(result.plan.dropped, [], 'elements: dropped');
    expectJson(result.plan.fallback, [], 'elements: fallback');
    expectJson(result.rebuilds, 1, 'elements: rebuilds');
    return { detail: JSON.stringify({ drawn: result.plan.drawn, rebuilds: result.rebuilds }) };
  } finally {
    context.dispose();
  }
}

/** Unconditional: runs in the standard GPU suite. */
export const elementsCases: readonly GpuCase[] = [
  { name: 'elements: grid and scale rectangles, bytes equal rasterRects', run: runBytes },
];

/** Registered only when the harness has set the font global, as labelsCases() is (cases-labels.ts:22-23). */
export function elementsFontCases(): readonly GpuCase[] {
  return fontBase64() === null ? [] : [{ name: 'elements: scale numbers through the label pass', run: runNumbers }];
}
