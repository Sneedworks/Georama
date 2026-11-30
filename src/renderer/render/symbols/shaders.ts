// C2 bias: must equal SAMPLE_BIAS in src/core/symbols/pixels.ts (1e-3 texel).
export const SYMBOL_VERTEX = `#version 300 es
layout(location = 0) in vec4 a_A;
layout(location = 1) in vec4 a_kin;
layout(location = 2) in vec4 a_phc;
layout(location = 3) in vec4 a_c;
uniform vec2 u_size;
flat out vec4 v_inv;
flat out vec4 v_pl;
flat out vec4 v_sz;
flat out vec4 v_col;
void main() {
  float w = a_phc.x;
  float h = a_phc.y;
  int vid = gl_VertexID;
  float sx = (vid == 1 || vid == 2 || vid == 4) ? 1.0 : -1.0;
  float sy = (vid == 2 || vid == 4 || vid == 5) ? 1.0 : -1.0;
  vec2 p = vec2(sx * w * 0.5, sy * h * 0.5);
  vec2 q = vec2(a_A.x * p.x + a_A.y * p.y + a_kin.x, a_A.z * p.x + a_A.w * p.y + a_kin.y);
  vec2 ndc = vec2(2.0 * q.x / u_size.x - 1.0, 1.0 - 2.0 * q.y / u_size.y);
  gl_Position = vec4(ndc, 0.0, 1.0);
  float det = a_A.x * a_A.w - a_A.y * a_A.z;
  v_inv = vec4(a_A.w / det, -a_A.y / det, -a_A.z / det, a_A.x / det);
  v_pl = vec4(a_kin.x, a_kin.y, a_kin.z, a_kin.w);
  v_sz = vec4(w, h, 0.0, 0.0);
  v_col = vec4(a_phc.w, a_c.x, a_c.y, a_c.z);
}
`;

export const SYMBOL_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_atlas;
uniform vec2 u_size;
flat in vec4 v_inv;
flat in vec4 v_pl;
flat in vec4 v_sz;
flat in vec4 v_col;
out vec4 o_out;
const float SAMPLE_BIAS = 0.001;
void main() {
  // Window point, y down: gl_FragCoord is bottom-up, so flip with the target height.
  vec2 q = vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y);
  vec2 d = q - v_pl.xy;
  vec2 p = vec2(v_inv.x * d.x + v_inv.y * d.y, v_inv.z * d.x + v_inv.w * d.y);
  vec2 hs = v_sz.xy * 0.5;
  if (p.x < -hs.x || p.x > hs.x || p.y < -hs.y || p.y > hs.y) discard;
  vec2 local = floor(p + hs + vec2(SAMPLE_BIAS));
  if (local.x >= v_sz.x || local.y >= v_sz.y) discard;
  ivec2 tc = ivec2(v_pl.zw + local);
  vec4 t = texelFetch(u_atlas, tc, 0);
  vec4 c = t * v_col;
  o_out = vec4(c.rgb * c.a, c.a);
}
`;
