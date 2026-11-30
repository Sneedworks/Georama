// Card 1.6 step 6 (GREEN): GPU pass for the textured-path layer. Same checks as pathLayerReference, in the same
// order, with the same error codes. Same layout: RGBA8 rows, row 0 first. Each resource is freed by the try block
// that owns it. The GL state the call found is restored before return or throw, for texture units 0 and 1 as well
// as the active unit (the card 1.5 pattern, extended to a second sampler).
import { PathError, type PathIndexTable, type PathStyle } from '../../../core/paths/textured.ts';
import { createFramebuffer, readTexels } from '../gl/fbo.ts';
import { createProgram, type GlProgram } from '../gl/shader.ts';
import { createTexture2D, uploadRegion } from '../gl/texture.ts';
import { PATH_FRAGMENT, PATH_VERTEX } from './shaders.ts';

interface SavedGlState {
  readonly activeUnit: number;
  readonly activeBinding: WebGLTexture | null;
  readonly unit0Binding: WebGLTexture | null;
  readonly unit1Binding: WebGLTexture | null;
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
  if (location === undefined) throw new Error(`paths program: uniform ${name} not found`);
  return location;
}

function saveState(gl: WebGL2RenderingContext): SavedGlState {
  const activeUnit = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  const activeBinding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  gl.activeTexture(gl.TEXTURE0);
  const unit0Binding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  gl.activeTexture(gl.TEXTURE1);
  const unit1Binding = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  gl.activeTexture(activeUnit);
  const v = Array.from(gl.getParameter(gl.VIEWPORT) as Int32Array) as [number, number, number, number];
  return {
    activeUnit,
    activeBinding,
    unit0Binding,
    unit1Binding,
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
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, s.unit1Binding);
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
 * GPU layer of one path. Returns straight RGBA8, row-major, row 0 first, the same bytes as
 * pathLayerReference for the same table, style and colour.
 */
export function pathLayerGpu(
  gl: WebGL2RenderingContext,
  table: PathIndexTable,
  style: PathStyle,
  colour: readonly [number, number, number, number],
): Uint8Array {
  // Checks in the order of pathLayerReference (G1 (a)).
  for (const c of colour) {
    if (!isByte(c)) throw new PathError('param', 'colour channels must be integers from 0 to 255');
  }
  if (
    style.width !== table.styleWidth ||
    style.height !== table.styleHeight ||
    style.bytes.length !== style.width * style.height * 4
  ) {
    throw new PathError('length', 'style does not match the table');
  }

  const w = table.gridWidth;
  const h = table.gridHeight;
  const saved = saveState(gl);
  try {
    const indexTex = createTexture2D(gl, { width: w, height: h, format: 'RG16UI', filter: 'nearest', wrap: 'clamp', label: 'paths-index' });
    try {
      uploadRegion(gl, indexTex, 0, 0, w, h, table.index);
      const styleTex = createTexture2D(gl, { width: style.width, height: style.height, format: 'RGBA8', filter: 'nearest', wrap: 'clamp', label: 'paths-style' });
      try {
        uploadRegion(gl, styleTex, 0, 0, style.width, style.height, style.bytes);
        const dst = createTexture2D(gl, { width: w, height: h, format: 'RGBA8', filter: 'nearest', wrap: 'clamp', label: 'paths-dst' });
        try {
          const prog = createProgram(gl, {
            label: 'paths',
            vertex: PATH_VERTEX,
            fragment: PATH_FRAGMENT,
            uniforms: ['u_index', 'u_style', 'u_colour'],
          });
          try {
            const fb = createFramebuffer(gl, [dst]);
            try {
              fb.bind();
              gl.viewport(0, 0, w, h);
              gl.disable(gl.BLEND);
              gl.disable(gl.DEPTH_TEST);
              gl.disable(gl.SCISSOR_TEST);
              gl.disable(gl.DITHER);
              prog.use();
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, indexTex.texture);
              gl.uniform1i(uniformAt(prog, 'u_index'), 0);
              gl.activeTexture(gl.TEXTURE1);
              gl.bindTexture(gl.TEXTURE_2D, styleTex.texture);
              gl.uniform1i(uniformAt(prog, 'u_style'), 1);
              gl.uniform4i(uniformAt(prog, 'u_colour'), colour[0], colour[1], colour[2], colour[3]);
              gl.drawArrays(gl.TRIANGLES, 0, 3);
              return new Uint8Array(readTexels(gl, fb, 0, 0, 0, w, h) as Uint8Array);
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
        styleTex.dispose();
      }
    } finally {
      indexTex.dispose();
    }
  } finally {
    restoreState(gl, saved);
  }
}
