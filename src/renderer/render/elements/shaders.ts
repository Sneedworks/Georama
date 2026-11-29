// Card 1.9, GREEN (renderer): shaders for the element rectangles. Detail v2 section 12.3.
// Clip coordinates come from the CPU (no uniforms), so readback row 0 is y = 0, as in rasterRects.
// The fragment premultiplies on output, as LABEL_FRAGMENT does (labels/shaders.ts:25-26).
export const ELEMENT_VERTEX = `#version 300 es
layout(location = 0) in vec2 a_clip;
layout(location = 1) in vec4 a_col;
out vec4 v_col;
void main() {
  gl_Position = vec4(a_clip, 0.0, 1.0);
  v_col = a_col;
}
`;

export const ELEMENT_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
in vec4 v_col;
out vec4 o_out;
void main() {
  o_out = vec4(v_col.rgb * v_col.a, v_col.a);
}
`;
