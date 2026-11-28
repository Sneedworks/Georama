// Card 2.2 (detail v3, D1/D3): bring the element passes into compose's framebuffer.
//
// D3 says one framebuffer, one readback, one flip. The reviewed element passes each render into
// their own target and hand back bytes (boxes: top-down, labels: top-down). So this module takes
// those bytes, uploads them once, and composites them into the framebuffer compose already owns —
// before the viewer's single readback. Nothing in the reviewed passes changes.
//
// Orientation, stated once: compose's target is bottom-up (its row 0 is the framebuffer's bottom).
// The element bytes are top-down. The blit therefore samples with v flipped, which is the one
// place that conversion lives for overlays.

import { createFramebuffer, type GlFramebuffer } from '../render/gl/fbo.ts';
import { createProgram, type GlProgram } from '../render/gl/shader.ts';
import { createTexture2D, type GlTexture } from '../render/gl/texture.ts';

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

// v is flipped here, once, for every overlay layer: element bytes are top-down, the target is
// bottom-up. Blending is straight alpha so a label's outline and antialiasing survive.
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_layer;
out vec4 o_out;
void main() {
  vec2 uv = vec2(gl_FragCoord.x, gl_FragCoord.y);
  ivec2 size = textureSize(u_layer, 0);
  vec2 flipped = vec2(uv.x / float(size.x), 1.0 - uv.y / float(size.y));
  o_out = texture(u_layer, flipped);
}
`;

export interface OverlayLayer {
  readonly width: number;
  readonly height: number;
  /** RGBA8 bytes, row 0 = top row, as the element passes return them. */
  readonly rows: Uint8Array;
}

export class OverlayCompositor {
  private readonly gl: WebGL2RenderingContext;
  private program: GlProgram | null = null;
  private texture: GlTexture | null = null;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  private ensureProgram(): GlProgram {
    if (this.program === null) {
      this.program = createProgram(this.gl, {
        label: 'overlay-blit',
        vertex: VERTEX,
        fragment: FRAGMENT,
        uniforms: ['u_layer'],
      });
    }
    return this.program;
  }

  private releaseTexture(): void {
    if (this.texture !== null) {
      this.gl.deleteTexture(this.texture.texture);
      this.texture = null;
    }
  }

  /**
   * Draws one element layer into `target`, which must already be bound to `fb`.
   * Refuses a layer whose bytes do not match its size, rather than sampling garbage.
   */
  draw(fb: GlFramebuffer, target: GlTexture, layer: OverlayLayer): void {
    const { gl } = this;
    const expected = layer.width * layer.height * 4;
    if (!(layer.rows instanceof Uint8Array) || layer.rows.length !== expected) {
      throw new Error(`overlay: layer bytes ${layer.rows?.length ?? 0} do not match ${expected}`);
    }
    const program = this.ensureProgram();
    this.releaseTexture();
    this.texture = createTexture2D(gl, {
      width: layer.width,
      height: layer.height,
      format: 'RGBA8',
      filter: 'nearest',
      wrap: 'clamp',
      data: layer.rows,
      label: 'overlay-layer',
    });

    fb.bind();
    gl.viewport(0, 0, target.width, target.height);
    program.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture.texture);
    gl.uniform1i(program.uniforms['u_layer'], 0);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  dispose(): void {
    this.releaseTexture();
    if (this.program !== null) {
      this.program.dispose();
      this.program = null;
    }
  }
}

/** A framebuffer holding a single target, for callers that need one without reaching into GL. */
export function singleTargetFramebuffer(gl: WebGL2RenderingContext, target: GlTexture): GlFramebuffer {
  return createFramebuffer(gl, [target]);
}
