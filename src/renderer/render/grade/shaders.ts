// Card 1.2: the grade shader. The steps follow card 1.1 (src/core/color/grade.ts), in the same
// two rounding stages: stage 1 rounds each channel to an integer, and stage 2 rounds the
// vignette product of that integer.
//
// Float32 notes. mod() is floor-based, where the CPU uses truncation; the two differ only in
// float rounding for the ranges used here. Every checked value sits at least 0.01 from a
// rounding edge (tests/gpu/grade-vectors.ts), so the bytes must still match exactly.

export const GRADE_VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const GRADE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_input;
uniform float u_hue;
uniform float u_sat;
uniform float u_val;
uniform float u_vignette;
uniform vec2 u_center;
uniform float u_rmax;
out vec4 o_out;

float norm360(float d) {
  return mod(d, 360.0);
}

void main() {
  vec2 pix = floor(gl_FragCoord.xy);
  vec4 texel = texelFetch(u_input, ivec2(pix), 0);
  float r = texel.r;
  float g = texel.g;
  float b = texel.b;
  float mx = max(r, max(g, b));
  float mn = min(r, min(g, b));
  float s = mx == 0.0 ? 0.0 : (mx - mn) / mx;
  float h = 0.0;
  if (mx != mn) {
    float d = mx - mn;
    if (mx == r) {
      h = 60.0 * mod((g - b) / d, 6.0);
    } else if (mx == g) {
      h = 60.0 * ((b - r) / d + 2.0);
    } else {
      h = 60.0 * ((r - g) / d + 4.0);
    }
  }
  h = norm360(h);
  float hp = norm360(h + u_hue);
  float sp = clamp(s * u_sat, 0.0, 1.0);
  float vp = clamp(mx * u_val, 0.0, 1.0);
  float c = vp * sp;
  float xx = c * (1.0 - abs(mod(hp / 60.0, 2.0) - 1.0));
  float m = vp - c;
  vec3 rgb = vec3(0.0);
  if (hp < 60.0) {
    rgb = vec3(c, xx, 0.0);
  } else if (hp < 120.0) {
    rgb = vec3(xx, c, 0.0);
  } else if (hp < 180.0) {
    rgb = vec3(0.0, c, xx);
  } else if (hp < 240.0) {
    rgb = vec3(0.0, xx, c);
  } else if (hp < 300.0) {
    rgb = vec3(xx, 0.0, c);
  } else {
    rgb = vec3(c, 0.0, xx);
  }
  vec3 k1 = clamp(floor((rgb + vec3(m)) * 255.0 + 0.5), 0.0, 255.0);
  float dist = u_rmax == 0.0 ? 0.0 : length(pix - u_center) / u_rmax;
  float t = clamp((dist - 0.5) / (1.0 - 0.5), 0.0, 1.0);
  float q = t * t * (3.0 - 2.0 * t);
  float factor = 1.0 - u_vignette * q;
  vec3 k2 = clamp(floor(k1 * factor + 0.5), 0.0, 255.0);
  o_out = vec4(k2 / 255.0, texel.a);
}
`;
