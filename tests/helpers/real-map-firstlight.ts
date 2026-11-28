// Local test utility only; no renderer IPC or production file access.
import { open } from 'node:fs/promises';
import { readGcpfHeader } from '../../src/core/formats/gcpf.ts';
import { readWdMap, validateWdMap } from '../../src/core/formats/wonderdraft-map-file.ts';
import type { WdMap } from '../../src/core/formats/wonderdraft-map.ts';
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

/** Explicitly selected local file, read-only. Not a substitute for the production secure reader. */
export async function readLocalMap(file: string): Promise<WdMap> {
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
  // Check the decoded-size cap before the existing decoder allocates the payload.
  readGcpfHeader(bytes, { maxTotalSize: MAX_PAYLOAD_BYTES });
  return readWdMap(bytes);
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

export function prepareMapPreview(map: WdMap, crop?: Crop) {
  if (validateWdMap(map).length !== 0) throw new Error('Map failed existing schema validation');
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
