import { createFramebuffer, readTexels, type GlFramebuffer } from '../gl/fbo.ts';
import { createProgram, type GlProgram } from '../gl/shader.ts';
import { createTexture2D, type GlTexture } from '../gl/texture.ts';
import { GRADE_FRAGMENT, GRADE_VERTEX } from './shaders.ts';

export interface GradeRenderParams {
  readonly hueDeg: number;
  readonly sat: number;
  readonly val: number;
  readonly vignette: number;
}

// Renders the card 1.2 grade of an RGBA8 image on the GPU and reads the bytes back, rows in
// the same order as the input. The caller compares the result with gradeRgba8. Any GL error
// throws; there is no fallback path.
export function renderGrade(
  gl: WebGL2RenderingContext,
  input: Uint8Array,
  width: number,
  height: number,
  params: GradeRenderParams,
): Uint8Array {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error(`renderGrade: invalid dimensions ${String(width)}x${String(height)}`);
  }
  if (!(input instanceof Uint8Array) || input.length !== width * height * 4) {
    throw new Error(`renderGrade: input must be ${String(width)}x${String(height)}x4 bytes`);
  }
  // The centre and rmax are computed here in float64 and rounded to float32 once, as uniforms.
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const rmax = width === 1 && height === 1 ? 0 : Math.sqrt(cx * cx + cy * cy);

  // Every resource is created inside the try. finally releases each one that was made, so a
  // failure part-way through construction does not leak the resources made before it.
  let source: GlTexture | null = null;
  let target: GlTexture | null = null;
  let program: GlProgram | null = null;
  let fb: GlFramebuffer | null = null;
  try {
    source = createTexture2D(gl, {
      width,
      height,
      format: 'RGBA8',
      filter: 'nearest',
      wrap: 'clamp',
      data: input,
      label: 'grade-input',
    });
    target = createTexture2D(gl, {
      width,
      height,
      format: 'RGBA8',
      filter: 'nearest',
      wrap: 'clamp',
      label: 'grade-target',
    });
    program = createProgram(gl, {
      label: 'grade',
      vertex: GRADE_VERTEX,
      fragment: GRADE_FRAGMENT,
      uniforms: ['u_input', 'u_hue', 'u_sat', 'u_val', 'u_vignette', 'u_center', 'u_rmax'],
    });
    fb = createFramebuffer(gl, [target]);
    fb.bind();
    gl.viewport(0, 0, width, height);
    program.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source.texture);
    gl.uniform1i(program.uniforms.u_input, 0);
    gl.uniform1f(program.uniforms.u_hue, params.hueDeg);
    gl.uniform1f(program.uniforms.u_sat, params.sat);
    gl.uniform1f(program.uniforms.u_val, params.val);
    gl.uniform1f(program.uniforms.u_vignette, params.vignette);
    gl.uniform2f(program.uniforms.u_center, cx, cy);
    gl.uniform1f(program.uniforms.u_rmax, rmax);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const err = gl.getError();
    if (err !== gl.NO_ERROR) throw new Error(`renderGrade: GL error ${String(err)}`);
    const back = readTexels(gl, fb, 0, 0, 0, width, height);
    if (!(back instanceof Uint8Array)) throw new Error('renderGrade: readback is not RGBA8 bytes');
    return new Uint8Array(back);
  } finally {
    fb?.dispose();
    program?.dispose();
    target?.dispose();
    source?.dispose();
  }
}
