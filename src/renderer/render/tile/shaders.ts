// Card 1.4: GPU twin of the CPU tile rule (src/core/texture/tiling.ts). GLSL ES 3.00.
// The index math is integer math (exact, no float rounding). texelFetch reads one texel per output pixel: no filtering, no mipmaps.
export const TILE_VERTEX = `#version 300 es
precision highp float;
void main() {
  // Full-screen triangle generated from gl_VertexID; no vertex buffer.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const TILE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_src;
uniform ivec2 u_size;
uniform int u_k;
uniform ivec2 u_off;
out vec4 o_color;
void main() {
  ivec2 p = ivec2(floor(gl_FragCoord.xy));
  int wx = (p.x + u_off.x) % (u_size.x * u_k);
  int wy = (p.y + u_off.y) % (u_size.y * u_k);
  o_color = texelFetch(u_src, ivec2(wx / u_k, wy / u_k), 0);
}
`;
