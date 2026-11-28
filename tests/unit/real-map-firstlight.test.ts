import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { encodeGcpf } from '../../src/core/formats/gcpf.ts';
import { encodeStoreVar } from '../../src/core/formats/godot-var.ts';
import { readWdMap, writeWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { makeSyntheticRoot } from '../helpers/wd-synthetic.ts';
import { parseCrop, prepareMapPreview, readLocalMap } from '../helpers/real-map-firstlight.ts';

function mapFixture(width = 4, height = 2) {
  const map = readWdMap(encodeGcpf(encodeStoreVar(makeSyntheticRoot())));
  map.mapWidth = width;
  map.mapHeight = height;
  map.waterLevel = 0.5;
  for (const raster of [map.mask, map.ground, map.waterTint]) {
    raster.width = width;
    raster.height = height;
    raster.data = new Uint8Array(width * height * 4);
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      map.mask.data[i + 3] = x < width / 2 ? 255 : 0;
      map.ground.data.set([200, 100, 50, 255], i);
    }
  }
  return map;
}

describe('local real-map first-light extraction', () => {
  it('reads a synthetic v15 file and preserves the bytes while preparing the entire small raster', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'georama-preview-test-'));
    try {
      const file = path.join(dir, 'synthetic.wonderdraft_map');
      const bytes = writeWdMap(mapFixture());
      await writeFile(file, bytes);
      const result = prepareMapPreview(await readLocalMap(file));
      expect([result.width, result.height, result.threshold, result.mode]).toEqual([4, 2, 128, 'overview']);
      expect(result.layers.stats).toEqual({ land: 4, water: 4, coastLand: 4, coastWater: 4 });
      expect([...result.layers.ground.data.slice(0, 4)]).toEqual([124, 62, 31, 255]);
      expect(await readFile(file)).toEqual(Buffer.from(bytes));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps an overview bounded, preserves aspect ratio, and samples both classes', () => {
    const result = prepareMapPreview(mapFixture(1024, 4));
    expect([result.width, result.height]).toEqual([512, 2]);
    expect(result.layers.stats.land).toBe(512);
    expect(result.layers.stats.water).toBe(512);
  });

  it('renders a native crop with the original full-raster coast neighborhood', () => {
    const result = prepareMapPreview(mapFixture(), parseCrop('1,0,1,2'));
    expect([result.mode, result.width, result.height]).toEqual(['crop', 1, 2]);
    expect(result.layers.stats).toEqual({ land: 2, water: 0, coastLand: 2, coastWater: 0 });
  });

  it('rejects invalid crop syntax, limits and out-of-raster coordinates', () => {
    for (const bad of ['-1,0,1,1', '0,0,0,1', '0,0,513,1', '0,0,1.5,1', '0,0,1', '9007199254740992,0,1,1']) {
      expect(() => parseCrop(bad)).toThrow();
    }
    expect(() => prepareMapPreview(mapFixture(), parseCrop('4,0,1,1'))).toThrow(/within/);
  });

  it('refuses mismatched water tint and unsupported raster format', () => {
    const map = mapFixture();
    map.waterTint.width = 1;
    map.waterTint.data = new Uint8Array(8);
    expect(() => prepareMapPreview(map)).toThrow(/matching/);
    const unsupported = mapFixture();
    unsupported.ground.format = 'RGB8';
    expect(() => prepareMapPreview(unsupported)).toThrow(/RGBA8/);
  });
});
