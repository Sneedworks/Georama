// Card 1.5 step 6 (GREEN): GPU twin of coastFxReference (src/core/coast/fx.ts). GLSL ES 3.00.
// The seed texture is RG16UI, the format jfa-gpu.ts uses. Each output pixel reads its own seed with
// texelFetch and applies the integer band formula, so no filtering or interpolation is involved.
// The output is an integer n written as n / 255, which the RGBA8 conversion returns as n.
export const COAST_VERTEX = `#version 300 es
precision highp float;
void main() {
  // Full-screen triangle generated from gl_VertexID; no vertex buffer.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const COAST_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D u_seeds;
uniform int u_radius;
uniform ivec3 u_rgb;
out vec4 o_color;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  uvec2 seed = texelFetch(u_seeds, p, 0).rg;
  int alpha = 0;
  if (seed.x != 65535u) {
    int dx = p.x - int(seed.x);
    int dy = p.y - int(seed.y);
    int d2 = dx * dx + dy * dy;
    int w2 = u_radius * u_radius;
    if (u_radius > 0 && d2 < w2) {
      alpha = (255 * (w2 - d2)) / w2;
    }
  }
  o_color = vec4(vec3(u_rgb) / 255.0, float(alpha) / 255.0);
}
`;
