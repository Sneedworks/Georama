// Card 1.8f GPU case (detail v20 section 3, v21): four frames through one label pass, invented labels only.
// The case is registered only when the harness has set the font global (tests/e2e/label-feature.mjs does so before the
// bundle runs), the same way the SDF timing case is conditional; the standard GPU run is therefore unchanged.
import { fontString } from '../../src/core/labels/atlas.ts';
import type { PlanLabel } from '../../src/core/labels/plan.ts';
import { probeCaps } from '../../src/renderer/render/gl/caps.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { checkGl } from '../../src/renderer/render/gl/errors.ts';
import { createLabelPass, type LabelFrameResult } from '../../src/renderer/render/labels/pass.ts';
import { freshCanvas, type GpuCase } from './index.ts';
import { FRAMES, LABEL_H, LABEL_W } from './labels-vectors.ts';

const LABEL_PAGE_SIDE = 1024; // detail v20 section 1 (assumption, not observed)
const LABEL_MAX_PAGES = 4;
const FONT_GLOBAL = '__GEORAMA_LABEL_FONT_BASE64__';

function fontBase64(): string | null {
  const value: unknown = (globalThis as unknown as Record<string, unknown>)[FONT_GLOBAL];
  return typeof value === 'string' ? value : null;
}

export function labelsCases(): readonly GpuCase[] {
  return fontBase64() === null ? [] : [{ name: 'labels: frames F1 to F4, counts and pixels', run: runFrames }];
}

async function loadLabelFont(): Promise<void> {
  const b64 = fontBase64();
  if (b64 === null) throw new Error('labels: no font supplied (run through tests/e2e/label-feature.mjs)');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const face = new FontFace('label-sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  await document.fonts.ready;
  if (face.status !== 'loaded' || !document.fonts.check(fontString(32, 'sans'))) {
    throw new Error(`labels: the font did not apply (status ${face.status})`);
  }
}

function expectJson(actual: unknown, expected: unknown, message: string): void {
  const got = JSON.stringify(actual);
  const want = JSON.stringify(expected);
  if (got !== want) throw new Error(`${message}: expected ${want}, got ${got}`);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function count(bytes: Uint8Array, pred: (r: number, g: number, b: number, a: number) => boolean): number {
  let n = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    if (pred(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3])) n++;
  }
  return n;
}

const isWhite = (r: number, g: number, b: number, a: number): boolean => a > 0 && r > 200 && g > 200 && b > 200;
const isGreen = (r: number, g: number, b: number, a: number): boolean => a > 0 && g > 200 && r < 80 && b < 80;

// Counts and ids only: the labels are invented and carry no map text.
function summary(r: LabelFrameResult) {
  return { rebuilds: r.rebuilds, drawn: r.plan.drawn, dropped: r.plan.dropped, joined: r.plan.joined };
}

// The detail adds the fallback list. The assertions above use summary() only.
function detailOf(r: LabelFrameResult) {
  return { ...summary(r), fallback: r.plan.fallback };
}

async function runFrames(): Promise<{ detail: string }> {
  await loadLabelFont();
  const context = createGlContext(freshCanvas());
  try {
    const gl = context.gl;
    const pageSide = Math.min(probeCaps(gl).maxTextureSize, LABEL_PAGE_SIDE);
    const pass = createLabelPass();
    const frame = (labels: readonly PlanLabel[]): LabelFrameResult => {
      const r = pass.frame(gl, {
        labels,
        font: fontString,
        options: { scale: 1, pageSide, maxPages: LABEL_MAX_PAGES, padding: 0 },
        width: LABEL_W,
        height: LABEL_H,
        readback: true,
      });
      checkGl(gl, 'labels: frame');
      return r;
    };
    const f1 = frame(FRAMES.F1);
    const f2 = frame(FRAMES.F2);
    const f3 = frame(FRAMES.F3);
    const f4 = frame(FRAMES.F4);
    pass.dispose(gl);

    const expectedSize = LABEL_W * LABEL_H * 4;
    const p1 = f1.pixels;
    if (!(p1 instanceof Uint8Array) || p1.length !== expectedSize) throw new Error('labels: F1 readback has the wrong size');
    const dropC = [{ id: 'C', reason: 'oversize' }];
    expectJson(summary(f1), { rebuilds: 1, drawn: ['A', 'B'], dropped: dropC, joined: ['B'] }, 'labels: F1');
    if (count(p1, isWhite) === 0) throw new Error('labels: F1 shows no fill (no white pixel)');
    if (count(p1, isGreen) === 0) throw new Error('labels: F1 shows no outline (no green pixel)');

    expectJson(summary(f2), summary(f1), 'labels: F2');
    const p2 = f2.pixels;
    if (!(p2 instanceof Uint8Array) || !sameBytes(p2, p1)) throw new Error('labels: F2 readback is not byte-equal to F1');

    expectJson(summary(f3), { rebuilds: 2, drawn: ['A', 'B', 'D'], dropped: dropC, joined: ['B'] }, 'labels: F3');
    expectJson(summary(f4), { rebuilds: 2, drawn: ['A', 'B', 'D'], dropped: [], joined: ['B'] }, 'labels: F4');

    // The detail also reports the fallback list (labels drawn straight). It is reported, not asserted.
    return {
      detail: JSON.stringify({ F1: detailOf(f1), F2: detailOf(f2), F3: detailOf(f3), F4: detailOf(f4) }),
    };
  } finally {
    context.dispose();
  }
}
