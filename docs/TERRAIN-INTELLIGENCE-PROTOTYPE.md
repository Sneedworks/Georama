# D4 portable terrain intelligence prototype

This is experimental core work for the scope discussion in
[issue #82](https://github.com/actualrat1984/Georama/issues/82), not an editor
feature or a change to the Wonderdraft format. All inputs are caller-supplied,
synthetic for tests, row-major, with x increasing right and y increasing down.
No assets, IPC, renderer, Node APIs or runtime dependencies are involved.

## Contracts

The existing `accumulateTerrainFlow` is unchanged. The new elevation inputs
use its existing 4,096-per-axis and 1,048,576-cell limits, an optional lower
maxCells cap and finite number arrays or Float64Array. No input is mutated.
Malformed input returns INPUT; exceeded caps or unrepresentable derived
arithmetic return LIMIT. A failed operation does not publish partial results.

| Operation | Return | Time | Typed-array storage at 1,048,576 cells (not process RSS) |
| --- | --- | --- | --- |
| analyzeTerrainDrainage | Original D8 downstream/accumulation, river mask, terminal sink index | O(n) | 13 MiB returned; original D8 scratch 5 MiB allocated before the additional arrays |
| computeHillshade | One byte intensity per sample | O(n) | 1 MiB output |
| extractTerrainContours | Packed segment coordinates, one contour level | O(n) | at most 2 MiB returned, plus bounded number-array staging |
| conditionTerrainDepressions | Filled surface, parent forest, unit accumulation, lake IDs | O(n log n) | 20 MiB returned, 8 MiB heap/order scratch |
| classifyTerrainBiomes | Uint16 biome IDs | O(n r), r <= 32 | 2 MiB output |

Input arrays, JavaScript object overhead and runtime/GC are excluded from
these figures. The contour segment cap (default 65,536, may be lowered)
bounds the staging array to 262,144 numbers. No larger map support is implied.

### D8 drainage

A cell is a river cell when its contributing-cell count, including itself, is
at least the positive integer threshold. Every downstream cell also meets
that threshold; terminal sinks are included. The downstream index array
describes edges without duplicating them into individual objects. The outlet
array labels catchments by the row-major index of their terminal sink.
Strict downhill D8 keeps flat cells and local minima as sinks; there is no
implicit conditioning, sea level or wrap. Counts are contributing cells, not
discharge or physical area. A threshold above the number of cells is valid
and selects no rivers.

### Hillshade

The light vector points toward the light, with z up and nonnegative.
Cell spacing is positive on each axis (default one); vertical scale is
nonnegative (default one). Use centered differences in the interior,
one-sided differences at the boundary, and zero derivative on a singleton
axis. The unit surface normal is proportional to (-dz/dx,-dz/dy,1).
Intensity is the rounded clamped dot product with the normalized light,
scaled to 0–255. No ambient term, cast shadows, theme mapping or geodetic
interpretation is assumed.

### Contours

Marching squares emits line segments in cell scan order. Interpolate the
crossing on each edge; both neighbouring squares use the same edge
orientation. Samples exactly at the level are high, constant plateaus
emit nothing and zero-length segments are skipped. The sign of the
bilinear determinant selects the ambiguous saddle connection; exact
computed ties choose top-right and bottom-left. As with other floating-point
algorithms, extreme value ratios can underflow when normalized; this is a
deterministic numeric convention, not an exact-arithmetic topology proof.
Coincident exact-level edges can occur from both neighbouring cells.
The primitive deliberately does not stitch or deduplicate segments,
simplify paths, smooth curves or support map wrapping.

### Experimental depression conditioning and lakes

Every boundary sample is an independent open outlet. The Priority-Flood
surface is the minimum possible maximum elevation along any D8 path from
a sample to an edge. A stable binary heap breaks equal spill heights by
row-major index. An interior cell is assigned a parent on first admission;
its parent has been popped earlier and is at no greater filled elevation.
Reverse pop order therefore accumulates unit contributions without cycles,
including filled flats. This is a deterministic drainage forest toward
the boundary, **not** a steepest-descent D8 network on the conditioned
surface. It does not replace existing flow. In particular it can choose a
different route on unraised terrain and splits edge outlets.

Lake IDs are the minimum row-major index of each D8-connected group of
strictly raised samples with identical filled elevation, or -1 if unraised.
The filled elevation is the spill surface. The grouping is a candidate
depression definition, not permanent lakes or a model of water volume,
rainfall, evaporation, infiltration, erosion or ocean connectivity.
The owner should decide whether explicit outlet masks, nested basins,
alternative flat routing or a different lake definition are needed before
integration.

### Experimental biome rules

The caller supplies finite signed latitude degrees for every sample and
optionally normalized moisture (0–1) for every sample. Ordered rules
match inclusive elevation, latitude and moisture bounds; first match wins.
IDs are integers 1–65,535 and unmatched samples are zero. Missing bounds are
unrestricted. A moisture-constrained rule requires the moisture field.
There is no implicit latitude projection, climate model, palette, terrain
painting or automatic conversion to Wonderdraft assets.

## Verification

Known-answer fixtures are synthetic, with independent literal downstream
walks and minimax relaxation on small seeded grids. Test the plateau,
singleton-axis, ambiguous contour, sink and invalid-input cases. The
existing flow tests remain intact. Run under Node 22:

```sh
npm ci
npm run build
npm test
npx vitest run tests/unit/core-terrain-flow.test.ts tests/unit/core-terrain-intelligence.test.ts tests/unit/core-terrain-conditioning.test.ts
```

These are correctness primitives. There is no measured speedup or
application-level terrain rendering claim. See [BENCHMARKS.md](BENCHMARKS.md)
for performance claims.
