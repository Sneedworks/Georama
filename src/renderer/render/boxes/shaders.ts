// Card 1.9b, GREEN (renderer): shaders for the box nine-patches. Detail v2.3 D5, D6.
// One patch is drawn per fullscreen-triangle draw call: the destination
// rectangle (u_dst, box pixels) selects the covered pixels, and each covered
// pixel maps to one source texel (u_src) fetched exactly with texelFetch.
// Sampling stays inside each slice and clamps at the slice edge (D6); the
// filter is nearest (D6), which texelFetch is regardless of the texture
// parameters.
// Orientation is top-down: box pixels are y-down from the top, as laid out
// from the Godot margins, and gl_FragCoord (bottom-up) is flipped with the
// target height, as SYMBOL_FRAGMENT does, so the box top draws at the GL top
// rows. The returned readback is therefore top-down too (row 0 is the top
// row); the CPU reference writes each box pixel to its flipped row so the
// bytes compare equal. The source rectangle needs no flip: a texel index is
// a data row, in upload order.
// The fragment premultiplies on output, as LABEL_FRAGMENT does; with the v1
// alpha-1 rule that is the identity. A degenerate patch (an empty source or
// destination side) is never drawn: the program skips those draws, so the
// clamp below always sees min <= max and the span division never sees zero.
export const BOX_VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const BOX_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_image;
uniform vec2 u_size;
uniform vec4 u_src;
uniform vec4 u_dst;
out vec4 o_out;
void main() {
  vec2 q = vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y);
  if (q.x < u_dst.x || q.x >= u_dst.z || q.y < u_dst.y || q.y >= u_dst.w) discard;
  vec2 span = vec2(u_dst.z - u_dst.x, u_dst.w - u_dst.y);
  vec2 t = (q - u_dst.xy) / span;
  vec2 s = u_src.xy + t * (u_src.zw - u_src.xy);
  ivec2 tc = ivec2(floor(s + vec2(0.001)));
  tc = clamp(tc, ivec2(int(u_src.x), int(u_src.y)), ivec2(int(u_src.z), int(u_src.w)) - 1);
  vec4 texel = texelFetch(u_image, tc, 0);
  o_out = vec4(texel.rgb * texel.a, texel.a);
}
`;
