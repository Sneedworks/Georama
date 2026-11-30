// Card 1.6 step 6 (GREEN): GPU pass for the textured-path layer. The CPU reference is pathLayerReference
// (src/core/paths/textured.ts). GLSL ES 3.00.
// The index texture is RG16UI: R = uIdx and G = vIdx, and R = 65535 marks an uncovered texel. Each output pixel
// reads its own index with texelFetch, fetches its style texel at (R, G) with texelFetch (normalised floats,
// recovered exactly by round(v x 255)), and applies the integer colour rule G7: n = (t x c + 127) / 255.
// The output is n / 255, which the RGBA8 conversion returns as n.
export const PATH_VERTEX = `#version 300 es
precision highp float;
void main() {
  // Full-screen triangle generated from gl_VertexID; no vertex buffer.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const PATH_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler2D;
uniform usampler2D u_index;
uniform sampler2D u_style;
uniform ivec4 u_colour;
out vec4 o_color;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  uvec2 idx = texelFetch(u_index, p, 0).rg;
  if (idx.x == 65535u) {
    o_color = vec4(0.0);
    return;
  }
  ivec4 t = ivec4(round(texelFetch(u_style, ivec2(int(idx.x), int(idx.y)), 0) * 255.0));
  ivec4 n = (t * u_colour + ivec4(127)) / ivec4(255);
  o_color = vec4(n) / 255.0;
}
`;
