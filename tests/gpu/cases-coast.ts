// Card 1.5: the GPU case for the coast band. Checks the GPU seeds against the card 0.10 CPU seeds,
// then the GPU bytes against coastFxReference, for every vector set in coast-vectors.ts.
import { coastFxReference } from '../../src/core/coast/fx.ts';
import { jumpFloodReference } from '../../src/core/sdf/jfa.ts';
import { GlBudget } from '../../src/renderer/render/gl/budget.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { coastFxGpu } from '../../src/renderer/render/coast/program.ts';
import { jumpFloodGpu } from '../../src/renderer/render/sdf/jfa-gpu.ts';
import { assertEqual, freshCanvas, type GpuCase } from './index.ts';
import {
  COAST_VECTOR_HEIGHT,
  COAST_VECTOR_SETS,
  COAST_VECTOR_WIDTH,
  coastVectorGrid,
} from './coast-vectors.ts';

function onFreshGl(action: (gl: WebGL2RenderingContext) => void): () => void {
  return () => {
    const canvas = freshCanvas();
    const context = createGlContext(canvas);
    try {
      action(context.gl);
    } finally {
      context.dispose();
    }
  };
}

// Precondition first: the GPU seeds from card 0.10 equal the CPU seeds. Then every set's GPU bytes,
// computed from the GPU seeds, must equal the CPU reference computed from the CPU seeds.
function assertBandMatchesReference(gl: WebGL2RenderingContext): void {
  const grid = coastVectorGrid();
  const budget = new GlBudget();
  const gpu = jumpFloodGpu(gl, grid, { budget });
  const cpu = jumpFloodReference(grid);
  if (!cpu.ok) throw new Error('jumpFloodReference refused the coast vector grid');
  assertEqual(gpu.seeds.length, cpu.seeds.length, 'coast seeds length');
  for (let i = 0; i < cpu.seeds.length; i++) {
    if (gpu.seeds[i] !== cpu.seeds[i]) {
      throw new Error(`coast precondition: seeds[${i}] expected ${cpu.seeds[i]}, got ${gpu.seeds[i]}`);
    }
  }
  assertEqual(budget.usedBytes, 0, 'coast budget released after jumpFloodGpu');
  for (const set of COAST_VECTOR_SETS) {
    const want = coastFxReference(cpu.seeds, COAST_VECTOR_WIDTH, COAST_VECTOR_HEIGHT, set.params);
    const got = coastFxGpu(gl, gpu.seeds, COAST_VECTOR_WIDTH, COAST_VECTOR_HEIGHT, set.params);
    assertEqual(got.length, want.length, `${set.name} length`);
    let mismatches = 0;
    let first = -1;
    for (let i = 0; i < want.length; i++) {
      if (got[i] !== want[i]) {
        mismatches++;
        if (first < 0) first = i;
      }
    }
    if (mismatches > 0) {
      throw new Error(`${set.name}: ${mismatches} mismatched bytes; first at ${first}: expected ${want[first]}, got ${got[first]}`);
    }
  }
  assertEqual(budget.usedBytes, 0, 'coast budget released after the sets');
}

export const coastCases: readonly GpuCase[] = [
  { name: 'coast: band bytes equal the CPU reference', run: onFreshGl(assertBandMatchesReference) },
];
