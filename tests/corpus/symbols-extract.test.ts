// Symbols extraction for the 0.11b GPU run: takes the 0.12 window of one
// map, resolves the window symbols' sprite PNGs through the 0.11p decoder,
// packs one atlas page and writes the raw bytes for the GPU run. Skipped
// unless GEORAMA_MAP_DIR, GEORAMA_SYMBOL_ROOTS and GEORAMA_SYMBOLS_DIR are
// all set, so `npm test` never runs it. The output directory must sit
// outside the repository root. No pack file is copied into the repository;
// committed records carry no pack name, map name or pixel-derived value.
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePngRgba8, PngPixelError } from '../../src/core/assets/png-pixels.ts';
import { assetKey, RefError, resolveRef } from '../../src/core/assets/resolve.ts';
import { selectWindow, WINDOW_SIZE } from '../../src/core/firstlight/layers.ts';
import type { RgbaRaster } from '../../src/core/firstlight/layers.ts';
import { readWdMap, validateWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { packAtlas } from '../../src/core/symbols/atlas.ts';
import { buildInstances } from '../../src/core/symbols/instances.ts';
import type { SymbolInput } from '../../src/core/symbols/instances.ts';
import { buildAtlasPixels } from '../../src/core/symbols/pixels.ts';
import { thresholdFromWaterLevel } from '../../src/renderer/render/compose/classify.ts';
import { findMapFilesIn, parseMapRoots } from '../helpers/corpus.ts';
import { projectRoot } from '../helpers/core-gate.ts';

const mapRoots = process.env['GEORAMA_MAP_DIR'] ?? '';
const symbolRoots = process.env['GEORAMA_SYMBOL_ROOTS'] ?? '';
const outDir = process.env['GEORAMA_SYMBOLS_DIR'] ?? '';
// The window's map is named explicitly (card 0.12's map), never taken from the folder order.
const mapChoice = process.env['GEORAMA_SYMBOLS_MAP'] ?? '';
const enabled = mapRoots !== '' && symbolRoots !== '' && outDir !== '';

function realpathOfNearestExistingAncestor(target: string): string {
  const missing: string[] = [];
  let current = target;
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missing.unshift(path.basename(current));
    current = parent;
  }
  const real = realpathSync(current);
  return missing.length > 0 ? path.join(real, ...missing) : real;
}

describe.skipIf(!enabled)('symbols extraction (GEORAMA_MAP_DIR, GEORAMA_SYMBOL_ROOTS and GEORAMA_SYMBOLS_DIR)', () => {
  it('writes the window atlas page and instance records for the GPU run', async () => {
    const resolvedOut = path.resolve(outDir);
    const realOut = realpathOfNearestExistingAncestor(resolvedOut);
    const realRoot = realpathOfNearestExistingAncestor(projectRoot);
    const relative = path.relative(realRoot, realOut);
    if (relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
      throw new Error('GEORAMA_SYMBOLS_DIR must sit outside the repository root');
    }
    const maps = await findMapFilesIn(parseMapRoots(mapRoots));
    if (maps.length === 0) throw new Error('GEORAMA_MAP_DIR holds no .wonderdraft_map files');
    if (mapChoice === '') throw new Error('GEORAMA_SYMBOLS_MAP must name the .wonderdraft_map of card 0.12');
    const chosen = path.resolve(mapChoice);
    if (!maps.some((candidate) => path.resolve(candidate) === chosen)) {
      throw new Error('GEORAMA_SYMBOLS_MAP must be one of the maps under GEORAMA_MAP_DIR');
    }
    const mapPath = chosen;
    const bytes = await readFile(mapPath);
    const map = readWdMap(new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
    expect(validateWdMap(map)).toEqual([]);
    const thresholdVerdict = thresholdFromWaterLevel(map.waterLevel);
    if (thresholdVerdict.ok !== true) throw new Error('water level gives no threshold');
    const threshold = thresholdVerdict.threshold;
    const mask: RgbaRaster = { width: map.mask.width, height: map.mask.height, data: map.mask.data };
    const picked = selectWindow(mask, threshold);
    const x0 = picked.x0;
    const y0 = picked.y0;

    const roots = parseMapRoots(symbolRoots);
    const inputs: SymbolInput[] = [];
    for (const symbol of map.symbols) {
      const sx = symbol.position.x;
      const sy = symbol.position.y;
      if (!Number.isFinite(sx) || !Number.isFinite(sy)) continue;
      if (sx < x0 || sy < y0 || sx >= x0 + WINDOW_SIZE || sy >= y0 + WINDOW_SIZE) continue;
      inputs.push({
        position: { x: sx - x0, y: sy - y0 },
        rotation: symbol.rotation,
        scale: { x: symbol.scale.x, y: symbol.scale.y },
        zIndex: symbol.zIndex,
        offset: { x: symbol.offset.x, y: symbol.offset.y },
        mirror: symbol.mirror,
        texture: symbol.texture,
        sample: symbol.sample,
        customColors: symbol.customColors,
      });
    }

    // Resolve each distinct asset texture to PNG bytes under one of the
    // symbol roots (<root>/assets/<pack>/<rel>.png). A pack image the
    // decoder rejects makes its symbols invalid (C8); a missing file stays
    // unresolved. Counts by decoder error code go to the scratch report.
    const decodeFailures: Record<string, number> = {};
    const decodedByKey = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
    const invalidKeys = new Set<string>();
    let missingFiles = 0;
    const seenTextures = new Set<string>();
    for (const input of inputs) {
      if (typeof input.texture !== 'string' || seenTextures.has(input.texture)) continue;
      seenTextures.add(input.texture);
    }
    for (const reference of seenTextures) {
      let ref;
      try {
        ref = resolveRef('symbol', reference);
      } catch (error) {
        if (error instanceof RefError) continue;
        throw error;
      }
      if (ref.source !== 'user') continue;
      const key = assetKey(ref);
      if (decodedByKey.has(key) || invalidKeys.has(key)) continue;
      let file: Uint8Array | null = null;
      for (const root of roots) {
        try {
          const raw = await readFile(path.join(root, 'assets', ref.pack, ref.relPath));
          file = new Uint8Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
          break;
        } catch {
          continue;
        }
      }
      if (file === null) {
        missingFiles += 1;
        continue;
      }
      try {
        const image = decodePngRgba8(file);
        decodedByKey.set(key, { width: image.width, height: image.height, rgba: image.rgba });
      } catch (error) {
        if (!(error instanceof PngPixelError)) throw error;
        invalidKeys.add(key);
        decodeFailures[error.code] = (decodeFailures[error.code] ?? 0) + 1;
      }
    }

    let invalidSymbols = 0;
    const finals: SymbolInput[] = inputs.map((input) => {
      if (typeof input.texture !== 'string') return input;
      let key: string | null = null;
      try {
        const ref = resolveRef('symbol', input.texture);
        key = ref.source === 'user' ? assetKey(ref) : null;
      } catch (error) {
        if (!(error instanceof RefError)) throw error;
        return input;
      }
      // A decoded-rejected image makes the symbol invalid: drop the asset
      // reference so the instance stage classifies it as invalid.
      if (key !== null && invalidKeys.has(key)) {
        invalidSymbols += 1;
        return { ...input, texture: null };
      }
      return input;
    });

    const items = [...decodedByKey.entries()].map(([key, image]) => ({ key, width: image.width, height: image.height }));
    const packed = packAtlas(items, { maxSide: 2048, maxPages: 1, padding: 1 });
    if (!packed.ok) throw new Error(`atlas: ${packed.code} ${packed.message}`);
    const lookup = {
      pageSize: packed.pageSize,
      pages: packed.pages,
      reserved: packed.reserved,
      placements: packed.placements,
      oversize: packed.oversize,
    };
    const instances = buildInstances(finals, lookup);
    if (!instances.ok) throw new Error(`instances: ${instances.message}`);
    const images = [...decodedByKey.entries()]
      .filter(([key]) => lookup.placements.some((p) => p.key === key))
      .map(([key, image]) => ({ key, width: image.width, height: image.height, rgba: image.rgba }));
    const page = buildAtlasPixels(images, lookup);

    if (finals.length > 0 && invalidSymbols / finals.length > 0.05) {
      throw new Error(`more than 5% of the window symbols failed to decode (${invalidSymbols}/${finals.length})`);
    }

    await mkdir(resolvedOut, { recursive: true });
    await writeFile(path.join(resolvedOut, 'atlas.rgba'), page);
    const recordBytes = Buffer.from(instances.records.buffer, instances.records.byteOffset, instances.records.byteLength);
    await writeFile(path.join(resolvedOut, 'records.bin'), recordBytes);
    await writeFile(
      path.join(resolvedOut, 'meta.json'),
      JSON.stringify(
        {
          width: WINDOW_SIZE,
          height: WINDOW_SIZE,
          pageSize: packed.pageSize,
          count: finals.length,
          reserved: { x: packed.reserved.x, y: packed.reserved.y, width: packed.reserved.width, height: packed.reserved.height },
          stats: instances.counts,
          decodeFailures,
          missingFiles,
        },
        null,
        2,
      ) + '\n',
    );
    console.log(
      `SYMBOLS extract total=${finals.length} sprites=${instances.counts.sprites} pages=${packed.pages} decodeFailures=${Object.values(decodeFailures).reduce((a, b) => a + b, 0)}`,
    );
  }, 1_200_000);
});
