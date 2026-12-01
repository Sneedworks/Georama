import type { TerrainFlowOptions } from './flow.ts';

export type TerrainFailure = Readonly<{ ok: false; code: 'INPUT' | 'LIMIT' }>;
export type ElevationGrid = TerrainFlowOptions;

/** Same admission limits as the existing D8 flow primitive. */
export function checkElevationGrid(options: ElevationGrid): TerrainFailure | undefined {
  if (!options || !Number.isSafeInteger(options.width) || !Number.isSafeInteger(options.height) ||
      options.width < 1 || options.height < 1 ||
      !(Array.isArray(options.heights) || options.heights instanceof Float64Array)) return { ok: false, code: 'INPUT' };
  const max = options.maxCells ?? 1048576;
  if (!Number.isSafeInteger(max) || max < 1) return { ok: false, code: 'INPUT' };
  const n = options.width * options.height;
  if (options.width > 4096 || options.height > 4096 || n > 1048576 || max > 1048576 || n > max) return { ok: false, code: 'LIMIT' };
  if (options.heights.length !== n) return { ok: false, code: 'INPUT' };
  for (let i = 0; i < n; i++) if (!Number.isFinite(options.heights[i])) return { ok: false, code: 'INPUT' };
  return undefined;
}
