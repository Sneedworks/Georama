import { checkElevationGrid } from './grid.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type HillshadeOptions = ElevationGrid & Readonly<{
  cellSizeX?: number; cellSizeY?: number; verticalScale?: number;
  /** Vector toward the light; x right, y down, z up. */
  light: readonly [number, number, number];
}>;
export type HillshadeResult = TerrainFailure | Readonly<{ ok: true; intensity: Uint8Array }>;
export function computeHillshade(options: HillshadeOptions): HillshadeResult {
  const error = checkElevationGrid(options);
  if (error) return error;
  const { width, height, heights, light } = options;
  const sx = options.cellSizeX ?? 1, sy = options.cellSizeY ?? 1, scale = options.verticalScale ?? 1;
  if (!Number.isFinite(sx) || sx <= 0 || !Number.isFinite(sy) || sy <= 0 ||
      !Number.isFinite(scale) || scale < 0 || !Array.isArray(light) || light.length !== 3 ||
      !Number.isFinite(light[0]) || !Number.isFinite(light[1]) || !Number.isFinite(light[2]) || light[2] < 0) return { ok: false, code: 'INPUT' };
  const maxLight = Math.max(Math.abs(light[0]), Math.abs(light[1]), light[2]);
  if (maxLight === 0) return { ok: false, code: 'INPUT' };
  const lx = light[0] / maxLight, ly = light[1] / maxLight, lz = light[2] / maxLight;
  const lightNorm = Math.hypot(lx, ly, lz);
  const intensity = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const l = Math.max(0, x - 1), r = Math.min(width - 1, x + 1);
    const t = Math.max(0, y - 1), b = Math.min(height - 1, y + 1);
    // Central differences inside, one-sided at edges, zero on singleton axes.
    const dx = scale === 0 || l === r ? 0 : (heights[y * width + r] - heights[y * width + l]) / (r - l) / sx * scale;
    const dy = scale === 0 || t === b ? 0 : (heights[b * width + x] - heights[t * width + x]) / (b - t) / sy * scale;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return { ok: false, code: 'LIMIT' };
    const max = Math.max(1, Math.abs(dx), Math.abs(dy));
    const nx = -dx / max, ny = -dy / max, nz = 1 / max;
    const cosine = (nx * lx + ny * ly + nz * lz) / (Math.hypot(nx, ny, nz) * lightNorm);
    intensity[y * width + x] = Math.round(255 * Math.max(0, Math.min(1, cosine)));
  }
  return { ok: true, intensity };
}
