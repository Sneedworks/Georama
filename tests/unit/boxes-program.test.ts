import { describe, expect, it } from 'vitest';
import { BoxError, type BoxRecord } from '../../src/core/boxes/record.ts';
import { layoutBox, planBoxes } from '../../src/core/boxes/layout.ts';
import { BOX_FRAGMENT, BOX_VERTEX } from '../../src/renderer/render/boxes/shaders.ts';

function makeRecord(overrides?: Partial<BoxRecord>): BoxRecord {
  return {
    margin: { left: 0, top: 0, right: 8, bottom: 8 },
    patch: { left: 1, top: 1, right: 1, bottom: 1 },
    stretch: { horizontal: 2, vertical: 2 },
    drawCenter: true,
    visible: true,
    image: { width: 4, height: 4, format: 'RGBA8', data: new Uint8Array(4 * 4 * 4) },
    ...overrides,
  };
}

function expectParam(fn: () => unknown): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BoxError);
    expect((error as BoxError).code).toBe('param');
    return;
  }
  throw new Error('expected a BoxError with code param');
}

describe('planBoxes', () => {
  it('returns the nine layout patches for one visible box', () => {
    const record = makeRecord();
    const plan = planBoxes([record]);
    expect(plan.skipped).toBe(0);
    expect(plan.entries).toHaveLength(1);
    expect(plan.entries[0].image).toBe(record.image);
    expect(plan.entries[0].patches).toEqual(layoutBox(record));
    expect(plan.entries[0].patches).toHaveLength(9);
  });

  it('skips an invisible box and counts it', () => {
    const plan = planBoxes([makeRecord(), makeRecord({ visible: false }), makeRecord()]);
    expect(plan.entries).toHaveLength(2);
    expect(plan.skipped).toBe(1);
  });

  it('drops the centre patch when drawCenter is false', () => {
    const record = makeRecord({ drawCenter: false });
    const plan = planBoxes([record]);
    expect(plan.entries).toHaveLength(1);
    const patches = plan.entries[0].patches;
    expect(patches).toHaveLength(8);
    const full = layoutBox({ ...record, drawCenter: true });
    expect(patches).toEqual([...full.slice(0, 4), ...full.slice(5)]);
  });

  it('refuses a non-array input with param', () => {
    expectParam(() => planBoxes(null as unknown as readonly BoxRecord[]));
  });

  it('propagates a layout refusal with param', () => {
    const bad = makeRecord({ margin: { left: 5, top: 0, right: 5, bottom: 8 } });
    expectParam(() => planBoxes([bad]));
  });
});

describe('box shaders', () => {
  it('declares a fullscreen-triangle vertex shader', () => {
    expect(BOX_VERTEX).toContain('#version 300 es');
    expect(BOX_VERTEX).toContain('gl_VertexID');
    expect(BOX_VERTEX).toContain('gl_Position');
  });

  it('declares a nine-patch sampling fragment shader', () => {
    expect(BOX_FRAGMENT).toContain('#version 300 es');
    expect(BOX_FRAGMENT).toContain('uniform sampler2D u_image');
    expect(BOX_FRAGMENT).toContain('u_src');
    expect(BOX_FRAGMENT).toContain('u_dst');
    expect(BOX_FRAGMENT).toContain('texelFetch');
    expect(BOX_FRAGMENT).toContain('discard');
    expect(BOX_FRAGMENT).toContain('clamp');
    // Top-down like the labels and symbols passes: the box top draws at the GL
    // top rows and the readback has row 0 as the top row, so the fragment
    // needs the target size but not the image size (a texel index is a data
    // row, in upload order).
    expect(BOX_FRAGMENT).toContain('u_size');
    expect(BOX_FRAGMENT).not.toContain('u_img');
  });
});
