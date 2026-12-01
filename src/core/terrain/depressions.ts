import { checkElevationGrid } from './grid.ts';
import type { ElevationGrid, TerrainFailure } from './grid.ts';
export type DepressionResult = TerrainFailure | Readonly<{
  ok: true;
  /** Minimum spill surface for D8 connectivity to any boundary cell. */
  filled: Float64Array;
  /** Acyclic priority-flood parent toward the edge, -1 at boundary outlets. */
  downstream: Int32Array;
  /** Unit contribution accumulation along the parent forest, not steepest D8. */
  accumulation: Uint32Array;
  /** -1 unraised, otherwise minimum row-major index of equal-spill raised component. */
  lake: Int32Array;
}>;
/** Experimental open-edge D8 Priority-Flood. O(n log n) time, O(n) storage. */
export function conditionTerrainDepressions(options: ElevationGrid): DepressionResult {
  const error = checkElevationGrid(options);
  if (error) return error;
  const { width, height, heights } = options;
  const n = width * height;
  const filled = Float64Array.from(heights);
  const downstream = new Int32Array(n).fill(-2);
  const heap = new Int32Array(n), order = new Int32Array(n);
  let size = 0, processed = 0;
  // Stable priority queue ordered by (spill elevation, row-major index).
  function less(a: number, b: number): boolean {
    return filled[a] < filled[b] || (filled[a] === filled[b] && a < b);
  }
  function push(v: number): void {
    let i = size++;
    while (i > 0) {
      const p = (i - 1) >>> 1;
      if (!less(v, heap[p])) break;
      heap[i] = heap[p]; i = p;
    }
    heap[i] = v;
  }
  function pop(): number {
    const first = heap[0], v = heap[--size];
    if (size === 0) return first;
    let i = 0;
    while (2*i+1 < size) {
      let c = 2*i+1;
      if (c+1 < size && less(heap[c+1],heap[c])) c++;
      if (!less(heap[c],v)) break;
      heap[i] = heap[c]; i = c;
    }
    heap[i] = v;
    return first;
  }
  function neighbours(i: number, visit: (j: number) => void): void {
    const x = i % width, y = Math.floor(i / width);
    for (let ny = Math.max(0,y-1); ny <= Math.min(height-1,y+1); ny++)
      for (let nx = Math.max(0,x-1); nx <= Math.min(width-1,x+1); nx++) {
        const j = ny*width+nx;
        if (j !== i) visit(j);
      }
  }
  // Every boundary cell is an independent open outlet. No wrap or sea-level
  // assumption. Mark on admission; each cell is queued exactly once.
  for (let i=0; i<n; i++) {
    const x=i%width, y=Math.floor(i/width);
    if (x===0 || y===0 || x===width-1 || y===height-1) {
      downstream[i]=-1; push(i);
    }
  }
  while (size>0) {
    const i=pop();
    order[processed++]=i;
    neighbours(i,j=>{
      if (downstream[j]!==-2) return;
      filled[j]=Math.max(heights[j],filled[i]);
      downstream[j]=i;
      push(j);
    });
  }
  const accumulation = new Uint32Array(n).fill(1);
  // Parents have already been popped when children are discovered, so
  // reverse pop order is a valid topological order even on filled flats.
  for (let k=processed-1;k>=0;k--) {
    const i=order[k], p=downstream[i];
    if(p>=0) accumulation[p]+=accumulation[i];
  }
  const lake = new Int32Array(n).fill(-1);
  // Reuse the now-empty heap as a bounded BFS queue. The row-major start
  // index is the component ID; only strictly raised cells are included.
  for(let i=0;i<n;i++) {
    if(lake[i]>=0 || filled[i]<=heights[i]) continue;
    lake[i]=i;
    let head=0,tail=1; heap[0]=i;
    while(head<tail) {
      neighbours(heap[head++],j=>{
        if(lake[j]>=0 || filled[j]<=heights[j] || filled[j]!==filled[i]) return;
        lake[j]=i; heap[tail++]=j;
      });
    }
  }
  return {ok:true,filled,downstream,accumulation,lake};
}
