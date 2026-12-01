# Experimental world intelligence toolbox

Fork-only extension of the [D4 prototype](TERRAIN-INTELLIGENCE-PROTOTYPE.md).
These are independent numerical building blocks, not an approved change to the
editor, map format or project roadmap. See [issue #82](https://github.com/actualrat1984/Georama/issues/82)
for the existing D4 scope discussion. No Node/DOM APIs, runtime dependencies,
external world content or renderer integration.

## Common contract

Row-major samples, x increasing right, y increasing down. Dimensions 1..4096
and at most 1,048,576 cells (caller may lower maxCells). Inputs are read-only,
outputs are newly allocated. Invalid input returns INPUT, exceeded limits
or nonrepresentable derived arithmetic returns LIMIT. There is no implicit
wrap, projection, physical scale, ocean, climate or world history. Optional
fields have explicitly documented defaults. Distances are in unit sample
coordinates except for the caller's slope cell spacing; convert to physical
units only when a scale has been supplied.

| Primitive | Meaning | Work | Returned typed arrays at maximum n |
| --- | --- | --- | --- |
| analyzeTerrainMorphology | slope, downhill aspect, RMS neighbourhood roughness | O(n) | 24 MiB |
| labelTerrainComponents | 4/8-connected foreground labels, sizes by component seed | O(n) | 8 MiB |
| terrainDistanceField | Euclidean distance to foreground | O(n) | 8 MiB |
| buildMovementCosts | configurable per-unit travel cost | O(n) | 8 MiB |
| findLeastCostPath | least-cost route between two samples | O(n log n) | up to 4 MiB path |
| analyzeAccessibility | cost, nearest source and predecessor fields | O(n log n) | 16 MiB |
| analyzeRiverMetrics | weighted flow sum and Strahler order | O(n) | 9 MiB |
| computeTerrainViewshed | local discrete sample visibility | O(n + r³), r <=128 | 1 MiB |
| modelTerrainClimate | temperature, rainfall and remaining moisture | O(n) | 24 MiB |
| analyzeSettlementSuitability | weighted preference score, eligibility mask | O(n k), k <=8 | 9 MiB |

Storage figures are calculated array backing sizes, not measured RSS, and
exclude inputs and other retained outputs. Components use a 4 MiB queue;
distance transform uses O(max(width,height)) scratch (about 80 KiB at maximum
axis size); routing uses an additional 8 MiB indexed heap and position array
and internally computes all three access arrays even for a single route;
river metrics use 6 MiB additional indegree, tie count and queue arrays.
Viewshed has fewer than 8.5 million intermediate ray samples at the radius
cap, plus input validation. No promise of increased map-size support.

## Terrain fields

Morphology: central differences with one-sided edges, zero derivative for
singleton dimensions. Slope = atan(hypot(dz/dx,dz/dy)); downhill aspect is
clockwise from north in radians, -1 for flat. Ruggedness is the RMS difference
in elevation to existing adjacent eight neighbours, not a standardized
terrain ruggedness index. Components require a 0/1 mask; background = -1,
foreground component ID = minimum row-major index, sizes stored at those IDs.

Distance uses the separable lower envelope of squared-distance parabolas
over rows and columns. Returned distances are square roots of exact integer
squared distances on a unit grid. An empty feature mask yields Infinity.
This is Euclidean distance ignoring barriers, not path or travel distance.

## Accessibility and travel

Movement cost = base * friction * (1 + penalty * slope/(pi/2)).
Default base 1, friction 1 and penalty 4. A separate caller mask makes
cells impassable (Infinity). Finite costs must lie in [0.001, 1000000],
keeping positive edge increments representable within the cell cap.
Cost is a model unit per unit sample distance, not inherently time.
There is no directional uphill/downhill asymmetry or implicit water ban.

The same indexed-heap Dijkstra implementation handles single-goal
early termination and multi-source accessibility. Each edge costs the mean
of the endpoint costs times 1 or sqrt(2). Default four neighbours; optional
eight-neighbour diagonals require both adjacent orthogonal cells passable.
Sources must be passable; exact equal-distance ties prefer the smaller
source index, and equal-cost/equal-source predecessor ties keep first
discovery. Heap order is distance, source, node index. Blocked/unreachable
cells have distance Infinity, source and previous -1. A disconnected
passable goal returns reachable:false. This is a grid path, not a smoothed
road or a route on a globe. Float64 arithmetic defines comparisons.

## River metrics

Accept a caller-supplied D8 downstream array (-1 sink), including the
original strict descent network or the prototype priority-flood parent
forest. Validate adjacency and reject cycles. Every local nonnegative
contribution is accumulated downstream; default one. A caller can use
precipitation, cell area and runoff coefficient to construct contributions,
but the function does not model velocity, infiltration or seasonal discharge.

Strahler order is 1 at headwaters, takes the highest tributary order, and
increases by one when at least two tributaries share that maximum. Optional
0/1 channel mask must be downstream-closed; order zero off channel. Runoff
is still accumulated from every cell, including off-channel cells. The
conditioned parent forest is not automatically a physical river network.

## Visibility, climate and settlement models

Viewshed: one observer and integer radius up to 128 sample spacings, optional
nonnegative eye and target height offsets. For each target in the circle,
test nearest sample centres along its dominant-axis ray against the
linearly interpolated line of sight; ties are visible. This is a discrete
local approximation (can miss obstructions between samples), not continuous
bilinear terrain visibility, atmospheric refraction or planetary curvature.

Climate: caller supplies latitude in signed degrees, equatorial temperature,
polar cooling, lapse rate, reference elevation, direction of moisture
transport (cardinal), initial moisture per transect and precipitation
coefficients. Temperature = equatorial temperature minus polar cooling
times sin²(latitude), minus lapse rate times (height-reference).
Each transect starts with the supplied moisture, and at each cell loses
fraction min(1, backgroundFraction + positive elevation rise * upliftCoefficient)
of its remaining moisture. Entry cell has no assumed rise. The output
includes residual moisture after precipitation. This conserves the prescribed
incoming moisture per transect up to floating rounding, illustrating an
orographic rain shadow; no evaporation, circulation, ocean replenishment,
seasonality, wind deflection, lateral transport or calibrated climate physics.

Suitability: caller chooses one to eight scalar factors, finite ordered
low/high bounds, positive weight (<=1,000,000) and higher/lower preference.
Normalize each factor linearly to 0..1, clamp, invert for lower-is-better,
then calculate weighted mean. Positive infinity is allowed for lower-is-better
fields such as inaccessible travel distance and scores zero for that factor.
A caller exclusion mask sets eligibility and score to zero; otherwise a
zero score does not mean excluded. No prediction of actual city locations,
population, economy or historical outcomes.

## Composing the primitives

Example synthetic world pipeline:
1. Elevation -> morphology, D8 routing (or explicitly conditioned forest).
2. Latitude, elevation and wind parameters -> illustrative precipitation.
3. D8 + local precipitation contributions -> river metrics.
4. Feature masks -> connected regions and Euclidean distance to water.
5. Slope + terrain friction + barriers -> movement costs.
6. Existing settlements as sources -> accessibility and nearest-source regions.
7. Chosen environmental/access factors + exclusions -> candidate site scores.
8. A particular candidate and local radius -> approximate viewshed.

The tests exercise this pipeline and check that authored source elevation
is unchanged, a blocked ridge isolates one side, and runoff sums at sinks
match input precipitation. Derived results and scenario assumptions remain
separate from authored facts. No persistence or entity schema is introduced.

## Verification

Run the existing required Node 22 gates and focused synthetic suites:

```sh
npm ci
npm run build
npm test
npx vitest run tests/unit/core-world-terrain-fields.test.ts tests/unit/core-world-terrain-routing.test.ts tests/unit/core-world-terrain-models.test.ts
```

Known-answer tests, independent brute-force Euclidean and relaxation routing
oracles, and composed invariants provide correctness evidence. No timing,
application performance, real-world climate validation, physical GPU or
private map result is claimed. Integration, world model policy and any
future user-facing features remain owner decisions.
