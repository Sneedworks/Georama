// Card 1.8f, step 5b, shaders (detail v16 item 6; v17 section 4). Vertex positions are window pixels (y down).
// The fragment returns the page texel times the colour, premultiplied on output, as SYMBOL_FRAGMENT does.
export const LABEL_VERTEX = `#version 300 es
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec4 a_col;
uniform vec2 u_size;
out vec2 v_uv;
out vec4 v_col;
void main() {
  gl_Position = vec4(2.0 * a_pos.x / u_size.x - 1.0, 1.0 - 2.0 * a_pos.y / u_size.y, 0.0, 1.0);
  v_uv = a_uv;
  v_col = a_col;
}
`;

export const LABEL_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_page;
in vec2 v_uv;
in vec4 v_col;
out vec4 o_out;
void main() {
  vec4 c = texture(u_page, v_uv) * v_col;
  o_out = vec4(c.rgb * c.a, c.a);
}
`;
