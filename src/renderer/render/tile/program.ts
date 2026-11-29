// Card 1.4: GPU twin of tileRgba8 (src/core/texture/tiling.ts). Same layout: RGBA8 rows, row 0 first.
// The framebuffer row index is the GL y coordinate, and readTexels returns rows in that order, so no flip is applied.
// Each resource is freed by the try block that owns it. The GL state the call found is restored before return or throw:
// texture units and bindings, program, draw and read framebuffers, read buffer, viewport and four capabilities.
// (The state restore is an addition beyond the card's text, made after the QUALITY review of ff78f43.)
import { TILE_LIMITS, TileError, type TileParams } from '../../../core/texture/tiling.ts';
import { createFramebuffer, readTexels } from '../gl/fbo.ts';
import { createProgram, type GlProgram } from '../gl/shader.ts';
import { createTexture2D, uploadRegion } from '../gl/texture.ts';
import { TILE_FRAGMENT, TILE_VERTEX } from './shaders.ts';

interface SavedGlState {
  readonly activeUnit: number;
  readonly activeBinding: WebGLTexture | null;
  readonly unit0Binding: WebGLTexture | null;
  readonly viewport: readonly [number, number, number, number];
  readonly blend: boolean;
  readonly depthTest: boolean;
  readonly scissorTest: boolean;
  readonly dither: boolean;
  readonly program: WebGLProgram | null;
  readonly drawFramebuffer: WebGLFramebuffer | null;
  readonly readFramebuffer: WebGLFramebuffer | null;
  readonly readBuffer: number;
}

function isIntIn(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

function uniformAt(prog: GlProgram, name: string): WebGLUniformLocation {
  const location = prog.uniforms[name];
  if (location === undefined) throw new Error(`tile program: uniform ${name} not found`);
  return location;
}

function saveState(gl: WebGL2RenderingContext): SavedGlState {
  const activeUnit = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  const activeBinding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  let unit0Binding = activeBinding;
  if (activeUnit !== gl.TEXTURE0) {
    gl.activeTexture(gl.TEXTURE0);
    unit0Binding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    gl.activeTexture(activeUnit);
  }
  const v = Array.from(gl.getParameter(gl.VIEWPORT) as Int32Array) as [number, number, number, number];
  return {
    activeUnit,
    activeBinding,
    unit0Binding,
    viewport: v,
    blend: gl.isEnabled(gl.BLEND),
    depthTest: gl.isEnabled(gl.DEPTH_TEST),
    scissorTest: gl.isEnabled(gl.SCISSOR_TEST),
    dither: gl.isEnabled(gl.DITHER),
    program: gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null,
    drawFramebuffer: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null,
    readFramebuffer: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null,
    readBuffer: gl.getParameter(gl.READ_BUFFER) as number,
  };
}

function setCap(gl: WebGL2RenderingContext, cap: GLenum, on: boolean): void {
  if (on) gl.enable(cap);
  else gl.disable(cap);
}

function restoreState(gl: WebGL2RenderingContext, s: SavedGlState): void {
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, s.unit0Binding);
  gl.activeTexture(s.activeUnit);
  gl.bindTexture(gl.TEXTURE_2D, s.activeBinding);
  gl.useProgram(s.program);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, s.drawFramebuffer);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.readFramebuffer);
  gl.readBuffer(s.readBuffer);
  gl.viewport(s.viewport[0], s.viewport[1], s.viewport[2], s.viewport[3]);
  setCap(gl, gl.BLEND, s.blend);
  setCap(gl, gl.DEPTH_TEST, s.depthTest);
  setCap(gl, gl.SCISSOR_TEST, s.scissorTest);
  setCap(gl, gl.DITHER, s.dither);
}

export function renderTile(
  gl: WebGL2RenderingContext,
  input: Uint8Array,
  tw: number,
  th: number,
  outW: number,
  outH: number,
  params: TileParams,
): Uint8Array {
  if (!isIntIn(tw, TILE_LIMITS.minSide, TILE_LIMITS.maxSide) || !isIntIn(th, TILE_LIMITS.minSide, TILE_LIMITS.maxSide)) {
    throw new TileError('param', 'texture sides must be integers in [1, 4096]');
  }
  if (!Number.isInteger(outW) || !Number.isInteger(outH) || outW < 1 || outH < 1) {
    throw new TileError('param', 'output sides must be positive integers');
  }
  const { k, ox, oy } = params;
  if (!isIntIn(k, TILE_LIMITS.minK, TILE_LIMITS.maxK)) {
    throw new TileError('param', 'k must be an integer in [1, 64]');
  }
  if (!isIntIn(ox, 0, TILE_LIMITS.maxOffset) || !isIntIn(oy, 0, TILE_LIMITS.maxOffset)) {
    throw new TileError('param', 'offsets must be integers in [0, 65535]');
  }
  if (outW - 1 + ox >= TILE_LIMITS.exactBelow || outH - 1 + oy >= TILE_LIMITS.exactBelow) {
    throw new TileError('limit', 'index plus offset must stay below 2^24 (float32 exactness)');
  }
  if (outW * outH > TILE_LIMITS.maxPixels) {
    throw new TileError('limit', 'output exceeds the pixel limit');
  }
  if (input.length !== tw * th * 4) {
    throw new TileError('length', 'input length must equal tw * th * 4');
  }

  const saved = saveState(gl);
  try {
    const src = createTexture2D(gl, { width: tw, height: th, format: 'RGBA8', filter: 'nearest', wrap: 'clamp', label: 'tile-src' });
    try {
      uploadRegion(gl, src, 0, 0, tw, th, input);
      const dst = createTexture2D(gl, { width: outW, height: outH, format: 'RGBA8', filter: 'nearest', wrap: 'clamp', label: 'tile-dst' });
      try {
        const prog = createProgram(gl, {
          label: 'tile',
          vertex: TILE_VERTEX,
          fragment: TILE_FRAGMENT,
          uniforms: ['u_src', 'u_size', 'u_k', 'u_off'],
        });
        try {
          const fb = createFramebuffer(gl, [dst]);
          try {
            fb.bind();
            gl.viewport(0, 0, outW, outH);
            gl.disable(gl.BLEND);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.SCISSOR_TEST);
            gl.disable(gl.DITHER);
            prog.use();
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, src.texture);
            gl.uniform1i(uniformAt(prog, 'u_src'), 0);
            gl.uniform2i(uniformAt(prog, 'u_size'), tw, th);
            gl.uniform1i(uniformAt(prog, 'u_k'), k);
            gl.uniform2i(uniformAt(prog, 'u_off'), ox, oy);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            return new Uint8Array(readTexels(gl, fb, 0, 0, 0, outW, outH) as Uint8Array);
          } finally {
            fb.dispose();
          }
        } finally {
          prog.dispose();
        }
      } finally {
        dst.dispose();
      }
    } finally {
      src.dispose();
    }
  } finally {
    restoreState(gl, saved);
  }
}
