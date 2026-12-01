import { accumulateTerrainFlow } from './flow.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type DrainageOptions = ElevationGrid & Readonly<{ minContributingCells: number }>;
export type DrainageResult = TerrainFailure | Readonly<{
  ok: true; downstream: Int32Array; accumulation: Uint32Array;
  /** 1 for channel cells meeting the threshold, including terminal sinks. */
  rivers: Uint8Array;
  /** Row-major index of each cell's terminal sink. */
  outlet: Int32Array;
}>;
export function analyzeTerrainDrainage(options: DrainageOptions): DrainageResult {
  if (!options || !Number.isSafeInteger(options.minContributingCells) || options.minContributingCells < 1)
    return { ok: false, code: 'INPUT' };
  const flow = accumulateTerrainFlow(options);
  if (!flow.ok) return flow;
  const { downstream, accumulation } = flow;
  const n = downstream.length;
  const rivers = new Uint8Array(n), outlet = new Int32Array(n).fill(-1);
  // Walk each unresolved path to a sink or an already labelled cell.
  // A second walk compresses the entire path; each cell is visited at most
  // twice overall. Strict downhill D8 already guarantees acyclicity.
  for (let i = 0; i < n; i++) {
    rivers[i] = accumulation[i] >= options.minContributingCells ? 1 : 0;
    if (outlet[i] >= 0) continue;
    let j = i;
    while (outlet[j] < 0 && downstream[j] !== -1) j = downstream[j];
    const sink = outlet[j] < 0 ? j : outlet[j];
    j = i;
    while (outlet[j] < 0) {
      outlet[j] = sink;
      const next = downstream[j];
      if (next === -1) break;
      j = next;
    }
  }
  return { ok: true, downstream, accumulation, rivers, outlet };
}
