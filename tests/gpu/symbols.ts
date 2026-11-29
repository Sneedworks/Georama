// Symbols GPU runner (page-side only: bundled by tests/e2e/gl.mjs, never
// under vitest). Uploads the atlas page, checks the upload round-trips
// byte-exact, draws the Stage A instance records and checks the readback
// against the portable CPU reference under C6, as read for the window by the
// owner on 2026-10-22 (reading A): edge-zone pixels take the edge allowance,
// and the exact placeholder check applies to interior pixels only.
import { cpuReference } from '../../src/core/symbols/pixels.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { createFramebuffer, readTexels } from '../../src/renderer/render/gl/fbo.ts';
import { createTexture2D } from '../../src/renderer/render/gl/texture.ts';
import { drawSymbols } from '../../src/renderer/render/symbols/draw.ts';

export interface SymbolsInput {
  readonly width: number;
  readonly height: number;
  readonly pageSize: number;
  readonly page: string;
  readonly records: string;
  readonly count: number;
  readonly reserved: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

// edgeDiffs counts every difference on an edge-zone pixel, inside or outside a
// quad; outsideEdgeDiffs is the outside part of it. The allowance is checked
// against edgeDiffs.
export interface ReadbackCounts {
  readonly covered: number;
  readonly edge: number;
  readonly maxInteriorDiff: number;
  readonly interiorDiffs: number;
  readonly edgeDiffs: number;
  readonly outsideDiffs: number;
  readonly outsideEdgeDiffs: number;
  readonly placeholderChecked: number;
  readonly placeholderDiffs: number;
}

export interface SymbolsResult extends ReadbackCounts {
  readonly uploadExact: boolean;
  readonly total: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly readbackBase64: string;
  readonly ms: number;
}

function assertExtent(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`symbols: ${name} must be a safe integer >= 1`);
  }
}

function decodeBytes(value: unknown, name: string, want: number): Uint8Array {
  if (typeof value !== 'string') throw new Error(`symbols: ${name} must be base64`);
  const binary = atob(value);
  if (binary.length !== want) throw new Error(`symbols: ${name} has the wrong size`);
  const out = new Uint8Array(want);
  for (let i = 0; i < want; i++) out[i] = binary.charCodeAt(i) & 255;
  return out;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}

interface Cover {
  inside: boolean;
  edge: boolean;
  placeholderOnly: boolean;
}

export function coverage(records: Float32Array, reserved: SymbolsInput['reserved'], qx: number, qy: number): Cover {
  let inside = false;
  let edge = false;
  let spriteCovers = false;
  let placeholderCovers = false;
  const count = records.length / 16;
  for (let k = 0; k < count; k++) {
    const b = k * 16;
    const a00 = records[b];
    const a01 = records[b + 1];
    const a10 = records[b + 2];
    const a11 = records[b + 3];
    const tx = records[b + 4];
    const ty = records[b + 5];
    const u0 = records[b + 6];
    const v0 = records[b + 7];
    const w = records[b + 8];
    const h = records[b + 9];
    const det = a00 * a11 - a01 * a10;
    if (det === 0) continue;
    const hx = w / 2;
    const hy = h / 2;
    const xs = [a00 * -hx + a01 * -hy + tx, a00 * hx + a01 * -hy + tx, a00 * hx + a01 * hy + tx, a00 * -hx + a01 * hy + tx];
    const ys = [a10 * -hx + a11 * -hy + ty, a10 * hx + a11 * -hy + ty, a10 * hx + a11 * hy + ty, a10 * -hx + a11 * hy + ty];
    const c1 = (xs[1] - xs[0]) * (qy - ys[0]) - (ys[1] - ys[0]) * (qx - xs[0]);
    const c2 = (xs[2] - xs[1]) * (qy - ys[1]) - (ys[2] - ys[1]) * (qx - xs[1]);
    const c3 = (xs[3] - xs[2]) * (qy - ys[2]) - (ys[3] - ys[2]) * (qx - xs[2]);
    const c4 = (xs[0] - xs[3]) * (qy - ys[3]) - (ys[0] - ys[3]) * (qx - xs[3]);
    const hit = (c1 >= 0 && c2 >= 0 && c3 >= 0 && c4 >= 0) || (c1 <= 0 && c2 <= 0 && c3 <= 0 && c4 <= 0);
    if (!hit) continue;
    inside = true;
    let d = Infinity;
    for (let e = 0; e < 4; e++) {
      const f = (e + 1) % 4;
      const dd = distToSegment(qx, qy, xs[e], ys[e], xs[f], ys[f]);
      if (dd < d) d = dd;
    }
    if (d < 1) edge = true;
    if (u0 === reserved.x && v0 === reserved.y && w === reserved.width && h === reserved.height) {
      placeholderCovers = true;
    } else {
      spriteCovers = true;
    }
  }
  return { inside, edge, placeholderOnly: inside && placeholderCovers && !spriteCovers };
}

// Edge zone (C6): a pixel whose centre lies within 1 px of any quad edge,
// inside or outside every quad. Each instance marks only the pixels of its
// bounding box grown by 2 px, so the cost stays near the total box area.
export function edgeZone(records: Float32Array, width: number, height: number): Uint8Array {
  const zone = new Uint8Array(width * height);
  const count = records.length / 16;
  for (let k = 0; k < count; k++) {
    const b = k * 16;
    const a00 = records[b];
    const a01 = records[b + 1];
    const a10 = records[b + 2];
    const a11 = records[b + 3];
    const tx = records[b + 4];
    const ty = records[b + 5];
    const w = records[b + 8];
    const h = records[b + 9];
    const det = a00 * a11 - a01 * a10;
    if (det === 0) continue;
    const hx = w / 2;
    const hy = h / 2;
    const xs = [a00 * -hx + a01 * -hy + tx, a00 * hx + a01 * -hy + tx, a00 * hx + a01 * hy + tx, a00 * -hx + a01 * hy + tx];
    const ys = [a10 * -hx + a11 * -hy + ty, a10 * hx + a11 * -hy + ty, a10 * hx + a11 * hy + ty, a10 * -hx + a11 * hy + ty];
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - 2));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(...xs) + 2));
    const y0 = Math.max(0, Math.floor(Math.min(...ys) - 2));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(...ys) + 2));
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const idx = j * width + i;
        if (zone[idx] === 1) continue;
        const qx = i + 0.5;
        const qy = j + 0.5;
        for (let e = 0; e < 4; e++) {
          const f = (e + 1) % 4;
          if (distToSegment(qx, qy, xs[e], ys[e], xs[f], ys[f]) < 1) {
            zone[idx] = 1;
            break;
          }
        }
      }
    }
  }
  return zone;
}

// C6 classes for one readback, in window data order. Interior pixels keep the
// max-2 rule with no exception. Edge-zone pixels, inside or outside, take the
// edge allowance. Outside pixels outside the zone must match exactly. Placeholder
// pixels must match exactly in the interior only.
export function classifyReadback(
  records: Float32Array,
  reserved: SymbolsInput['reserved'],
  windowed: Uint8Array,
  cpu: Uint8Array,
  width: number,
  height: number,
): ReadbackCounts {
  const zone = edgeZone(records, width, height);
  let covered = 0;
  let edge = 0;
  let maxInteriorDiff = 0;
  let interiorDiffs = 0;
  let edgeDiffs = 0;
  let outsideDiffs = 0;
  let outsideEdgeDiffs = 0;
  let placeholderChecked = 0;
  let placeholderDiffs = 0;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const o = (j * width + i) * 4;
      const cov = coverage(records, reserved, i + 0.5, j + 0.5);
      const nearEdge = zone[j * width + i] === 1;
      let same = true;
      let worst = 0;
      for (let c = 0; c < 4; c++) {
        const d = Math.abs(windowed[o + c] - cpu[o + c]);
        if (d !== 0) same = false;
        if (d > worst) worst = d;
      }
      if (!cov.inside) {
        if (!same) {
          if (nearEdge) {
            outsideEdgeDiffs++;
            edgeDiffs++;
          } else {
            outsideDiffs++;
          }
        }
      } else {
        covered++;
        if (nearEdge) {
          edge++;
          if (!same) edgeDiffs++;
        } else {
          if (worst > 2) interiorDiffs++;
          if (worst > maxInteriorDiff) maxInteriorDiff = worst;
          if (cov.placeholderOnly) {
            placeholderChecked++;
            if (!same) placeholderDiffs++;
          }
        }
      }
    }
  }
  return {
    covered,
    edge,
    maxInteriorDiff,
    interiorDiffs,
    edgeDiffs,
    outsideDiffs,
    outsideEdgeDiffs,
    placeholderChecked,
    placeholderDiffs,
  };
}

export async function runSymbols(input: SymbolsInput): Promise<SymbolsResult> {
  const started = performance.now();
  assertExtent(input.width, 'width');
  assertExtent(input.height, 'height');
  assertExtent(input.pageSize, 'pageSize');
  assertExtent(input.count, 'count');
  const { width, height, pageSize, count } = input;
  const page = decodeBytes(input.page, 'page', pageSize * pageSize * 4);
  const recordBytes = decodeBytes(input.records, 'records', count * 16 * 4);
  const aligned = new Uint8Array(count * 16 * 4);
  aligned.set(recordBytes);
  const records = new Float32Array(aligned.buffer);
  const reserved = input.reserved;
  if (typeof reserved !== 'object' || reserved === null) throw new Error('symbols: reserved must be an object');

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(4, width);
  canvas.height = Math.max(4, height);
  const context = createGlContext(canvas);
  try {
    const gl = context.gl;
    const atlasUp = createTexture2D(gl, {
      width: pageSize, height: pageSize, format: 'RGBA8', filter: 'nearest', wrap: 'clamp', data: page, label: 'symbols-atlas-check',
    });
    let uploadExact = false;
    try {
      const fb = createFramebuffer(gl, [atlasUp]);
      try {
        fb.bind();
        const back = readTexels(gl, fb, 0, 0, 0, pageSize, pageSize);
        if (!(back instanceof Uint8Array) || back.length !== page.length) {
          throw new Error('symbols: atlas readback must be RGBA8 bytes');
        }
        uploadExact = true;
        for (let i = 0; i < page.length; i++) {
          if (back[i] !== page[i]) {
            uploadExact = false;
            break;
          }
        }
      } finally {
        fb.dispose();
      }
    } finally {
      atlasUp.dispose();
    }

    const drawn = drawSymbols(gl, { width, height, pageSize, page, records });
    // C3 draws window row 0 at the top of the framebuffer; readback row 0
    // is the bottom. Flip rows back into window data order for the compare.
    const windowed = new Uint8Array(width * height * 4);
    for (let j = 0; j < height; j++) {
      windowed.set(drawn.readback.subarray((height - 1 - j) * width * 4, (height - j) * width * 4), j * width * 4);
    }
    const cpu = cpuReference(page, pageSize, records, width, height);
    const counts = classifyReadback(records, reserved, windowed, cpu, width, height);
    return {
      uploadExact,
      total: width * height,
      ...counts,
      medianMs: drawn.stats.medianMs,
      p95Ms: drawn.stats.p95Ms,
      readbackBase64: encodeBase64(drawn.readback),
      ms: performance.now() - started,
    };
  } finally {
    context.dispose();
  }
}
