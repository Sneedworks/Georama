// Card 1.9, GREEN (renderer): draws the element rectangles into an RGBA8 target and reads it back (detail v2 12.3).
// The GL conventions follow src/renderer/render/labels/program.ts: the same helpers, the same blend, the same cleanup.
// Clip coordinates are computed here: X = 2x / width - 1 and Y = 2y / height - 1 (no flip), so readback row 0 is y = 0.
import type { Rect } from '../../../core/elements/rects.ts';
import type { GlBudget } from '../gl/budget.ts';
import { checkGl, GlError } from '../gl/errors.ts';
import { createFramebuffer, type GlFramebuffer, readTexels } from '../gl/fbo.ts';
import { createProgram, type GlProgram } from '../gl/shader.ts';
import { createTexture2D, type GlTexture } from '../gl/texture.ts';
import { ELEMENT_FRAGMENT, ELEMENT_VERTEX } from './shaders.ts';

const FLOATS_PER_VERTEX = 6; // clip position (2), colour (4)
const VERTICES_PER_RECT = 6;
const CORNER_ORDER = [0, 1, 2, 0, 2, 3] as const; // two triangles: corners 0 (x0, y0), 1 (x1, y0), 2 (x1, y1), 3 (x0, y1)

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function appendRect(out: number[], r: Rect, width: number, height: number): void {
  const xs = [r.x0, r.x1, r.x1, r.x0];
  const ys = [r.y0, r.y0, r.y1, r.y1];
  for (const i of CORNER_ORDER) {
    out.push(
      (2 * xs[i]) / width - 1,
      (2 * ys[i]) / height - 1,
      r.rgba[0],
      r.rgba[1],
      r.rgba[2],
      r.rgba[3],
    );
  }
}

/** Draws the rectangles in array order (later ones over earlier ones) and returns the RGBA8 readback, row 0 is y = 0. */
export function drawRects(
  gl: WebGL2RenderingContext,
  rects: readonly Rect[],
  width: number,
  height: number,
  budget?: GlBudget,
): Uint8Array {
  if (typeof gl !== 'object' || gl === null) {
    throw new GlError('CONTEXT', 'elements: gl must be a WebGL2RenderingContext');
  }
  if (!isSafeInt(width) || width < 1 || !isSafeInt(height) || height < 1) {
    throw new GlError('UPLOAD', 'elements: width and height must be whole numbers of at least 1');
  }

  let program: GlProgram | null = null;
  let target: GlTexture | null = null;
  let fb: GlFramebuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let buffer: WebGLBuffer | null = null;
  try {
    program = createProgram(gl, { label: 'elements-draw', vertex: ELEMENT_VERTEX, fragment: ELEMENT_FRAGMENT });
    target = createTexture2D(gl, { width, height, format: 'RGBA8', label: 'elements-target' }, budget);
    fb = createFramebuffer(gl, [target]);
    vao = gl.createVertexArray();
    buffer = gl.createBuffer();
    if (vao === null || buffer === null) {
      throw new GlError('PROGRAM', 'elements: vertex array or buffer creation returned null');
    }

    const stride = FLOATS_PER_VERTEX * 4;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 8);
    gl.bindVertexArray(null);

    const data: number[] = [];
    for (const r of rects) appendRect(data, r, width, height);

    program.use();
    fb.bind();
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, rects.length * VERTICES_PER_RECT);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    checkGl(gl, 'elements: draw');

    const back = readTexels(gl, fb, 0, 0, 0, width, height);
    if (!(back instanceof Uint8Array) || back.length !== width * height * 4) {
      throw new GlError('FRAMEBUFFER', 'elements: readback must be RGBA8 bytes');
    }
    return back;
  } finally {
    if (fb !== null) fb.dispose();
    if (buffer !== null) gl.deleteBuffer(buffer);
    if (vao !== null) gl.deleteVertexArray(vao);
    if (program !== null) program.dispose();
    if (target !== null) target.dispose();
  }
}
