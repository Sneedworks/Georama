// Local test utility only; no renderer IPC or production file access.
import { open } from 'node:fs/promises';
import { decodeGcpf, readGcpfHeader } from '../../src/core/formats/gcpf.ts';
import { validateWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import { wdMapFromGd, WD_LIMITS, type WdMap } from '../../src/core/formats/wonderdraft-map.ts';
import { decodeStoreVar, GdDict, GdObject, type GdValue } from '../../src/core/formats/godot-var.ts';
import { buildFirstLightLayers, type RgbaRaster } from '../../src/core/firstlight/layers.ts';
import { thresholdFromWaterLevel } from '../../src/renderer/render/compose/classify.ts';

export const MAX_PREVIEW_SIDE = 512;
const MAX_FILE_BYTES = 512 * 1024 * 1024;
const MAX_PAYLOAD_BYTES = 1024 * 1024 * 1024;

export interface Crop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// Observed legacy v12 terrain subset only. Not a complete WdMap and not writable.
interface LegacyRaster extends RgbaRaster {
  readonly format: 'RGBA8';
  readonly mipmaps: false;
}

export interface LegacyTerrain {
  readonly version: 12;
  readonly mapWidth: number;
  readonly mapHeight: number;
  readonly waterLevel: number;
  readonly mask: LegacyRaster;
  readonly ground: LegacyRaster;
  readonly waterTint: LegacyRaster;
}

type PreviewMap = WdMap | LegacyTerrain;

function required(dict: GdDict, key: string): GdValue {
  const matches = dict.entries.filter(([k]) => k === key);
  if (matches.length !== 1) throw new Error(`Expected exactly one ${key} field`);
  return matches[0][1];
}

function side(value: GdValue, name: string): number {
  const n = typeof value === 'bigint' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1 || n > WD_LIMITS.maxRasterSide) {
    throw new Error(`Invalid ${name} extent`);
  }
  return n;
}

function legacyRaster(value: GdValue, name: string): LegacyRaster {
  if (!(value instanceof GdObject) || value.cls !== 'Image') throw new Error(`Expected Image for ${name}`);
  const props = value.props.filter(([k]) => k === 'data');
  if (props.length !== 1 || !(props[0][1] instanceof GdDict)) throw new Error(`Invalid ${name} Image data`);
  const fields = props[0][1];
  const w = required(fields, 'width');
  const h = required(fields, 'height');
  if (typeof w !== 'bigint' || typeof h !== 'bigint') throw new Error(`Expected integer raster extents for ${name}`);
  const width = side(w, name);
  const height = side(h, name);
  const data = required(fields, 'data');
  if (required(fields, 'format') !== 'RGBA8' || required(fields, 'mipmaps') !== false ||
      !(data instanceof Uint8Array) || data.length !== width * height * 4) {
    throw new Error(`Invalid ${name} non-mipmapped RGBA8 data`);
  }
  return { width, height, data, format: 'RGBA8', mipmaps: false };
}

export function decodePreviewMap(bytes: Uint8Array): PreviewMap {
  const header = readGcpfHeader(bytes, { maxTotalSize: MAX_PAYLOAD_BYTES });
  if (bytes.length - header.dataEnd !== 4 ||
      bytes[header.dataEnd] !== 71 || bytes[header.dataEnd + 1] !== 67 ||
      bytes[header.dataEnd + 2] !== 80 || bytes[header.dataEnd + 3] !== 70) {
    throw new Error('Invalid GCPF footer or trailing bytes');
  }
  const root = decodeStoreVar(decodeGcpf(bytes, { maxTotalSize: MAX_PAYLOAD_BYTES }).payload);
  if (!(root instanceof GdDict)) throw new Error('Expected map dictionary');
  const version = required(root, 'version');
  if (version === 15n) return wdMapFromGd(root); // existing complete v15 schema, unchanged
  if (version !== 12n) throw new Error('Unsupported preview version (only 12 and 15)');
  const mapWidth = side(required(root, 'map_width'), 'map_width');
  const mapHeight = side(required(root, 'map_height'), 'map_height');
  const waterLevel = required(root, 'water_level');
  if (typeof waterLevel !== 'number' || !thresholdFromWaterLevel(waterLevel).ok) throw new Error('Invalid water level');
  const mask = legacyRaster(required(root, 'mask'), 'mask');
  const ground = legacyRaster(required(root, 'ground'), 'ground');
  const waterTint = legacyRaster(required(root, 'water_tint'), 'water_tint');
  for (const raster of [mask, ground, waterTint]) {
    if (raster.width !== mapWidth || raster.height !== mapHeight) throw new Error('Legacy terrain extents must match map dimensions');
  }
  return { version: 12, mapWidth, mapHeight, waterLevel, mask, ground, waterTint };
}

/** Explicitly selected local file, read-only. Not a substitute for the production secure reader. */
export async function readLocalMap(file: string): Promise<PreviewMap> {
  const handle = await open(file, 'r');
  let bytes: Uint8Array;
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size < 1 || before.size > MAX_FILE_BYTES) {
      throw new Error('Expected a nonempty regular file, at most 512 MiB compressed');
    }
    bytes = new Uint8Array(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, Math.min(1024 * 1024, bytes.length - offset), offset);
      if (result.bytesRead === 0) throw new Error('Map file truncated during read');
      offset += result.bytesRead;
    }
    const after = await handle.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      throw new Error('Map file changed during read');
    }
  } finally {
    await handle.close();
  }
  return decodePreviewMap(bytes);
}

export function parseCrop(value: string): Crop {
  if (!/^\d+,\d+,\d+,\d+$/.test(value)) throw new Error('Crop must be x,y,width,height (integers)');
  const [x, y, width, height] = value.split(',').map(Number) as [number, number, number, number];
  if (![x, y, width, height].every(Number.isSafeInteger) ||
      width < 1 || height < 1 || width > MAX_PREVIEW_SIDE || height > MAX_PREVIEW_SIDE) {
    throw new Error('Crop dimensions must be 1..512 and coordinates must be nonnegative safe integers');
  }
  return { x, y, width, height };
}

function downsample(raster: RgbaRaster, width: number, height: number): RgbaRaster {
  if (raster.width === width && raster.height === height) return raster;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.floor((y + 0.5) * raster.height / height);
    for (let x = 0; x < width; x++) {
      const sx = Math.floor((x + 0.5) * raster.width / width);
      const src = (sy * raster.width + sx) * 4;
      data.set(raster.data.subarray(src, src + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

export function prepareMapPreview(map: PreviewMap, crop?: Crop) {
  if (map.version === 15 && validateWdMap(map).length !== 0) throw new Error('Map failed existing schema validation');
  const { mask, ground, waterTint } = map;
  for (const raster of [mask, ground, waterTint]) {
    if (raster.format !== 'RGBA8' || raster.mipmaps ||
        !Number.isSafeInteger(raster.width) || !Number.isSafeInteger(raster.height) ||
        raster.width < 1 || raster.height < 1 ||
        raster.data.length !== raster.width * raster.height * 4) {
      throw new Error('Preview requires non-mipmapped RGBA8 terrain rasters');
    }
    if (raster.width !== mask.width || raster.height !== mask.height) {
      throw new Error('Preview requires matching mask, ground and water-tint extents');
    }
  }
  const verdict = thresholdFromWaterLevel(map.waterLevel);
  if (!verdict.ok) throw new Error('Invalid water level');
  const threshold = verdict.threshold;
  if (crop) {
    const { x, y, width, height } = crop;
    if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 ||
        width < 1 || height < 1 || width > MAX_PREVIEW_SIDE || height > MAX_PREVIEW_SIDE ||
        x > mask.width - width || y > mask.height - height) {
      throw new Error('Crop must lie within the source raster and be at most 512 pixels per side');
    }
    return {
      mode: 'crop' as const, width, height, threshold,
      layers: buildFirstLightLayers({ mask, ground, tint: waterTint, threshold, x0: x, y0: y, width, height }),
    };
  }
  // A bounded whole-raster overview, sampled before coast generation. This is
  // deliberately not a full-resolution render or a Wonderdraft parity claim.
  const scale = Math.min(1, MAX_PREVIEW_SIDE / Math.max(mask.width, mask.height));
  const width = Math.max(1, Math.round(mask.width * scale));
  const height = Math.max(1, Math.round(mask.height * scale));
  return {
    mode: 'overview' as const, width, height, threshold,
    layers: buildFirstLightLayers({
      mask: downsample(mask, width, height), ground: downsample(ground, width, height),
      tint: downsample(waterTint, width, height), threshold, x0: 0, y0: 0, width, height,
    }),
  };
}
