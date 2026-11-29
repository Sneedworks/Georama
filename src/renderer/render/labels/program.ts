// Card 1.8f, step 5b, program (detail v16 item 6; v17 sections 2 and 4). Renderer code: GL, so no node unit test.
// The quads arrive in window pixels (the view was applied to the anchor before layout), so the program maps
// pixels to clip space and applies no view transform. The target is RGBA8, premultiplied, read back for the harness.
import type { GlBudget } from '../gl/budget.ts';
import { checkGl, GlError } from '../gl/errors.ts';
import { createFramebuffer, type GlFramebuffer, readTexels } from '../gl/fbo.ts';
import { createProgram, type GlProgram } from '../gl/shader.ts';
import { createTexture2D, type GlTexture } from '../gl/texture.ts';
import { LABEL_FRAGMENT, LABEL_VERTEX } from './shaders.ts';

export type DrawPoint = Readonly<{ x: number; y: number }>;
export type DrawUv = Readonly<{ u: number; v: number }>;

// One glyph quad: corners in window pixels and uvs in page units, in the order glyphQuad returns them.
export interface DrawQuad {
  readonly page: number;
  readonly corners: readonly [DrawPoint, DrawPoint, DrawPoint, DrawPoint];
  readonly uvs: readonly [DrawUv, DrawUv, DrawUv, DrawUv];
  readonly colour: readonly [number, number, number, number];
}

const FLOATS_PER_VERTEX = 8; // position (2), uv (2), colour (4)
const VERTICES_PER_QUAD = 6;
const CORNER_ORDER = [0, 1, 2, 0, 2, 3] as const; // two triangles

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function appendQuad(out: number[], quad: DrawQuad): void {
  for (const i of CORNER_ORDER) {
    const corner = quad.corners[i];
    const uv = quad.uvs[i];
    out.push(corner.x, corner.y, uv.u, uv.v, quad.colour[0], quad.colour[1], quad.colour[2], quad.colour[3]);
  }
}

// Draws the quads in order into a new RGBA8 target and reads it back. Consecutive quads that share a page form one
// draw, so the order of the plan is the order of the drawing.
export function drawLabelQuads(
  gl: WebGL2RenderingContext,
  quads: readonly DrawQuad[],
  pages: readonly GlTexture[],
  width: number,
  height: number,
  budget?: GlBudget,
): Uint8Array {
  if (typeof gl !== 'object' || gl === null) {
    throw new GlError('CONTEXT', 'labels: gl must be a WebGL2RenderingContext');
  }
  if (!isSafeInt(width) || width < 1 || !isSafeInt(height) || height < 1) {
    throw new GlError('UPLOAD', 'labels: width and height must be whole numbers of at least 1');
  }
  for (const quad of quads) {
    if (!isSafeInt(quad.page) || quad.page < 0 || quad.page >= pages.length) {
      throw new GlError('UPLOAD', 'labels: quad page is out of range');
    }
  }

  let program: GlProgram | null = null;
  let target: GlTexture | null = null;
  let fb: GlFramebuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let buffer: WebGLBuffer | null = null;
  try {
    program = createProgram(gl, {
      label: 'labels-draw',
      vertex: LABEL_VERTEX,
      fragment: LABEL_FRAGMENT,
      uniforms: ['u_size', 'u_page'],
    });
    target = createTexture2D(gl, { width, height, format: 'RGBA8', label: 'labels-target' }, budget);
    fb = createFramebuffer(gl, [target]);
    vao = gl.createVertexArray();
    buffer = gl.createBuffer();
    if (vao === null || buffer === null) {
      throw new GlError('PROGRAM', 'labels: vertex array or buffer creation returned null');
    }

    const stride = FLOATS_PER_VERTEX * 4;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);
    gl.bindVertexArray(null);

    program.use();
    gl.uniform2f(program.uniforms['u_size'], width, height);
    gl.uniform1i(program.uniforms['u_page'], 0);
    gl.activeTexture(gl.TEXTURE0);

    fb.bind();
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(vao);

    let start = 0;
    while (start < quads.length) {
      const page = quads[start].page;
      const data: number[] = [];
      let end = start;
      while (end < quads.length && quads[end].page === page) {
        appendQuad(data, quads[end]);
        end += 1;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW);
      gl.bindTexture(gl.TEXTURE_2D, pages[page].texture);
      gl.drawArrays(gl.TRIANGLES, 0, (end - start) * VERTICES_PER_QUAD);
      start = end;
    }

    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    checkGl(gl, 'labels: draw');
    const back = readTexels(gl, fb, 0, 0, 0, width, height);
    if (!(back instanceof Uint8Array) || back.length !== width * height * 4) {
      throw new GlError('FRAMEBUFFER', 'labels: readback must be RGBA8 bytes');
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
