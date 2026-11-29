// Card 1.7, step 6 (GREEN): the GPU wrapper for the border layer. It composes the border index table with the card 1.6
// GPU pass, unchanged. No shader is added, so the GLSL source count is unchanged.
import { borderIndexTable } from '../../../core/borders/outline.ts';
import type { PathStyle } from '../../../core/paths/textured.ts';
import { pathLayerGpu } from '../paths/program.ts';

/** The GPU layer of a closed (or open) outline: pathLayerGpu of the border index table. No budget argument. */
export function borderLayerGpu(
  gl: WebGL2RenderingContext,
  points: Float32Array,
  closed: boolean,
  width: number,
  period: number,
  style: PathStyle,
  colour: readonly [number, number, number, number],
): Uint8Array {
  return pathLayerGpu(gl, borderIndexTable(points, closed, width, period, style), style, colour);
}
