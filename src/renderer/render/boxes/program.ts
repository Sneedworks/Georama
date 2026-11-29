// Card 1.9b, GREEN (renderer): draws box nine-patches into an RGBA8 target and reads it back (detail v2.3 D5-D7).
// The GL conventions follow src/renderer/render/elements/program.ts: the same helpers, the same cleanup. Each box
// uploads its RGBA8 image with createTexture2D (filter nearest, clamp at the slice edge, D6; label 'box-image',
// budgeted) and draws one fullscreen triangle per patch; the fragment maps each covered pixel to one source texel.
// Orientation is top-down, like the labels and symbols passes (y-down positions flip to the GL top): the box top
// draws at the GL top rows, so the returned readback has row 0 as the top row and the owner's window look check
// (U6, D3) sees the box upright. Boxes draw in array order (D7); invisible boxes are skipped (D8).
import type { BoxRecord } from '../../../core/boxes/record.ts';
import { planBoxes, type NinePatch } from '../../../core/boxes/layout.ts';
import type { GlBudget } from '../gl/budget.ts';
import { checkGl, GlError } from '../gl/errors.ts';
import { createFramebuffer, readTexels, type GlFramebuffer } from '../gl/fbo.ts';
import { createProgram, type GlProgram } from '../gl/shader.ts';
import { createTexture2D, type GlTexture } from '../gl/texture.ts';
import { BOX_FRAGMENT, BOX_VERTEX } from './shaders.ts';

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** A patch with an empty source or destination side draws no pixel and is skipped. */
function isDegenerate(patch: NinePatch): boolean {
  return (
    patch.src.x1 <= patch.src.x0 ||
    patch.src.y1 <= patch.src.y0 ||
    patch.dst.x1 <= patch.dst.x0 ||
    patch.dst.y1 <= patch.dst.y0
  );
}

/** Draws the boxes in array order (later ones over earlier ones) and returns the RGBA8 readback, row 0 is the top row. */
export function drawBoxes(
  gl: WebGL2RenderingContext,
  boxes: readonly BoxRecord[],
  width: number,
  height: number,
  budget?: GlBudget,
): Uint8Array {
  if (typeof gl !== 'object' || gl === null) {
    throw new GlError('CONTEXT', 'boxes: gl must be a WebGL2RenderingContext');
  }
  if (!isSafeInt(width) || width < 1 || !isSafeInt(height) || height < 1) {
    throw new GlError('UPLOAD', 'boxes: width and height must be whole numbers of at least 1');
  }
  const plan = planBoxes(boxes);

  let program: GlProgram | null = null;
  let target: GlTexture | null = null;
  let fb: GlFramebuffer | null = null;
  let image: GlTexture | null = null;
  try {
    program = createProgram(gl, {
      label: 'boxes-draw',
      vertex: BOX_VERTEX,
      fragment: BOX_FRAGMENT,
      uniforms: ['u_image', 'u_size', 'u_src', 'u_dst'],
    });
    target = createTexture2D(gl, { width, height, format: 'RGBA8', label: 'boxes-target' }, budget);
    fb = createFramebuffer(gl, [target]);

    program.use();
    fb.bind();
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.uniform2f(program.uniforms['u_size'], width, height);

    for (const entry of plan.entries) {
      image = createTexture2D(
        gl,
        {
          width: entry.image.width,
          height: entry.image.height,
          format: 'RGBA8',
          filter: 'nearest',
          wrap: 'clamp',
          data: entry.image.data,
          label: 'box-image',
        },
        budget,
      );
      try {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, image.texture);
        gl.uniform1i(program.uniforms['u_image'], 0);
        for (const patch of entry.patches) {
          if (isDegenerate(patch)) continue;
          gl.uniform4f(
            program.uniforms['u_src'],
            patch.src.x0,
            patch.src.y0,
            patch.src.x1,
            patch.src.y1,
          );
          gl.uniform4f(
            program.uniforms['u_dst'],
            patch.dst.x0,
            patch.dst.y0,
            patch.dst.x1,
            patch.dst.y1,
          );
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
      } finally {
        image.dispose();
        image = null;
      }
    }
    checkGl(gl, 'boxes: draw');

    const back = readTexels(gl, fb, 0, 0, 0, width, height);
    if (!(back instanceof Uint8Array) || back.length !== width * height * 4) {
      throw new GlError('FRAMEBUFFER', 'boxes: readback must be RGBA8 bytes');
    }
    return back;
  } finally {
    if (image !== null) image.dispose();
    if (fb !== null) fb.dispose();
    if (program !== null) program.dispose();
    if (target !== null) target.dispose();
  }
}
