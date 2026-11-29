import { checkGl, GlError } from '../gl/errors.ts';
import { createFramebuffer, readTexels } from '../gl/fbo.ts';
import { createProgram, type GlProgram } from '../gl/shader.ts';
import { createTexture2D, type GlTexture } from '../gl/texture.ts';
import { SYMBOL_FRAGMENT, SYMBOL_VERTEX } from './shaders.ts';

export interface SymbolDrawInput {
  readonly width: number;
  readonly height: number;
  readonly pageSize: number;
  readonly page: Uint8Array;
  readonly records: Float32Array;
}

export interface SymbolFrameStats {
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly frames: number;
}

export interface SymbolDrawResult {
  readonly readback: Uint8Array;
  readonly stats: SymbolFrameStats;
}

const TIMING_FRAMES = 60;

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function assertInput(input: SymbolDrawInput): void {
  if (typeof input !== 'object' || input === null) {
    throw new GlError('UPLOAD', 'symbols: input must be an object');
  }
  if (!isSafeInt(input.width) || input.width < 1 || !isSafeInt(input.height) || input.height < 1) {
    throw new GlError('UPLOAD', 'symbols: width and height must be safe ints >= 1');
  }
  if (!isSafeInt(input.pageSize) || input.pageSize < 1) {
    throw new GlError('UPLOAD', 'symbols: pageSize must be a safe int >= 1');
  }
  if (!(input.page instanceof Uint8Array) || input.page.length !== input.pageSize * input.pageSize * 4) {
    throw new GlError('UPLOAD', 'symbols: page must hold pageSize * pageSize RGBA8 texels');
  }
  if (!(input.records instanceof Float32Array) || input.records.length % 16 !== 0) {
    throw new GlError('UPLOAD', 'symbols: records must hold 16 floats per instance');
  }
}

function percentile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base] + (sorted[base + 1] === undefined ? 0 : (sorted[base + 1] - sorted[base]) * rest);
}

export function drawSymbols(gl: WebGL2RenderingContext, input: SymbolDrawInput): SymbolDrawResult {
  if (typeof gl !== 'object' || gl === null) {
    throw new GlError('CONTEXT', 'symbols: gl must be a WebGL2RenderingContext');
  }
  assertInput(input);
  const { width, height, pageSize } = input;
  const instances = input.records.length / 16;

  const atlas: GlTexture = createTexture2D(
    gl,
    { width: pageSize, height: pageSize, format: 'RGBA8', filter: 'nearest', wrap: 'clamp', data: input.page, label: 'symbols-atlas' },
  );
  const target: GlTexture = createTexture2D(gl, { width, height, format: 'RGBA8', label: 'symbols-target' });
  const program: GlProgram = createProgram(gl, {
    label: 'symbols-draw',
    vertex: SYMBOL_VERTEX,
    fragment: SYMBOL_FRAGMENT,
    uniforms: ['u_size', 'u_atlas'],
  });
  const vao = gl.createVertexArray();
  if (vao === null) {
    program.dispose();
    target.dispose();
    atlas.dispose();
    throw new GlError('PROGRAM', 'symbols: createVertexArray returned null');
  }
  const buffer = gl.createBuffer();
  if (buffer === null) {
    gl.deleteVertexArray(vao);
    program.dispose();
    target.dispose();
    atlas.dispose();
    throw new GlError('PROGRAM', 'symbols: createBuffer returned null');
  }
  const fb = createFramebuffer(gl, [target]);
  try {
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, input.records, gl.STATIC_DRAW);
    for (let loc = 0; loc < 4; loc++) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 64, loc * 16);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);

    program.use();
    gl.uniform2f(program.uniforms['u_size'], width, height);
    gl.uniform1i(program.uniforms['u_atlas'], 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlas.texture);

    fb.bind();
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const frame = (): void => {
      fb.bind();
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindVertexArray(vao);
      if (instances > 0) gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, instances);
      gl.bindVertexArray(null);
    };

    frame();
    const back = readTexels(gl, fb, 0, 0, 0, width, height);
    if (!(back instanceof Uint8Array) || back.length !== width * height * 4) {
      throw new GlError('FRAMEBUFFER', 'symbols: readback must be RGBA8 bytes');
    }
    checkGl(gl, 'symbols: draw');

    // C9: 60 frames, each a clear, a draw and one dependent texel readback.
    const samples: number[] = [];
    for (let f = 0; f < TIMING_FRAMES; f++) {
      const started = performance.now();
      frame();
      const probe = readTexels(gl, fb, 0, 0, 0, 1, 1);
      if (!(probe instanceof Uint8Array) || probe.length !== 4) {
        throw new GlError('FRAMEBUFFER', 'symbols: timing readback must be one RGBA8 texel');
      }
      samples.push(performance.now() - started);
    }
    checkGl(gl, 'symbols: timing');
    samples.sort((a, b) => a - b);
    const stats: SymbolFrameStats = {
      medianMs: percentile(samples, 0.5),
      p95Ms: percentile(samples, 0.95),
      frames: TIMING_FRAMES,
    };
    return { readback: back, stats };
  } finally {
    fb.dispose();
    gl.deleteBuffer(buffer);
    gl.deleteVertexArray(vao);
    program.dispose();
    target.dispose();
    atlas.dispose();
  }
}
