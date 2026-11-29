// Card 1.5 step 6 (GREEN): GPU twin of coastFxReference (src/core/coast/fx.ts).
// Same validation and error codes, checked in the same order. Same layout: RGBA8 rows, row 0 first.
// Each resource is freed by the try block that owns it. The GL state the call found is restored
// before return or throw (a late addition beyond the card's text, as in card 1.4).
import { COAST_FX_MAX_RADIUS, CoastFxError, type CoastFxParams } from '../../../core/coast/fx.ts';
import { JFA_MAX_SIDE } from '../../../core/sdf/jfa.ts';
import { createFramebuffer, readTexels } from '../gl/fbo.ts';
import { createProgram, type GlProgram } from '../gl/shader.ts';
import { createTexture2D, uploadRegion } from '../gl/texture.ts';
import { COAST_FRAGMENT, COAST_VERTEX } from './shaders.ts';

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

function isByte(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 255;
}

function uniformAt(prog: GlProgram, name: string): WebGLUniformLocation {
  const location = prog.uniforms[name];
  if (location === undefined) throw new Error(`coast program: uniform ${name} not found`);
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

/**
 * GPU coast band. `seeds` holds two Uint16 per texel (the card 0.10 seed map). Returns straight
 * RGBA8, row-major, row 0 first, the same bytes as coastFxReference for the same input.
 */
export function coastFxGpu(
  gl: WebGL2RenderingContext,
  seeds: Uint16Array,
  width: number,
  height: number,
  params: CoastFxParams,
): Uint8Array {
  const { radius, rgb } = params;
  if (!Number.isInteger(radius) || radius < 0 || radius > COAST_FX_MAX_RADIUS) {
    throw new CoastFxError('param', `radius ${radius} must be an integer from 0 to ${COAST_FX_MAX_RADIUS}`);
  }
  if (!rgb.every(isByte)) {
    throw new CoastFxError('param', 'each colour component must be an integer from 0 to 255');
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new CoastFxError('param', 'width and height must be positive integers');
  }
  if (width > JFA_MAX_SIDE || height > JFA_MAX_SIDE) {
    throw new CoastFxError('limit', `a side exceeds ${JFA_MAX_SIDE}`);
  }
  if (seeds.length !== 2 * width * height) {
    throw new CoastFxError('length', `seeds must hold ${2 * width * height} values`);
  }

  const saved = saveState(gl);
  try {
    const seedTex = createTexture2D(gl, { width, height, format: 'RG16UI', filter: 'nearest', wrap: 'clamp', label: 'coast-seeds' });
    try {
      uploadRegion(gl, seedTex, 0, 0, width, height, seeds);
      const dst = createTexture2D(gl, { width, height, format: 'RGBA8', filter: 'nearest', wrap: 'clamp', label: 'coast-dst' });
      try {
        const prog = createProgram(gl, {
          label: 'coast',
          vertex: COAST_VERTEX,
          fragment: COAST_FRAGMENT,
          uniforms: ['u_seeds', 'u_radius', 'u_rgb'],
        });
        try {
          const fb = createFramebuffer(gl, [dst]);
          try {
            fb.bind();
            gl.viewport(0, 0, width, height);
            gl.disable(gl.BLEND);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.SCISSOR_TEST);
            gl.disable(gl.DITHER);
            prog.use();
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, seedTex.texture);
            gl.uniform1i(uniformAt(prog, 'u_seeds'), 0);
            gl.uniform1i(uniformAt(prog, 'u_radius'), radius);
            gl.uniform3i(uniformAt(prog, 'u_rgb'), rgb[0], rgb[1], rgb[2]);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            return new Uint8Array(readTexels(gl, fb, 0, 0, 0, width, height) as Uint8Array);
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
      seedTex.dispose();
    }
  } finally {
    restoreState(gl, saved);
  }
}
