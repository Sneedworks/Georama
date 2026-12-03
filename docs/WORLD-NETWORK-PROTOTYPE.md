# Experimental world network intelligence

Fork-only analytical primitives layered on the [terrain toolbox](WORLD-INTELLIGENCE-PROTOTYPE.md).
This is a numerical prototype, not an approved entity ontology, editor feature,
file format or simulation of a particular world. No change to canonical
world data, assets, renderer or dependencies. Integration remains an owner
decision under [CONTRACT.md](CONTRACT.md).

## Network contract

Caller supplies 1–4096 nodes and at most 16,384 directed edges, each with
stable index, from/to node, integer travel cost 1..1,000,000 and integer
resource capacity 0..1,000,000. Parallel links are allowed, self-links
are rejected. An optional list of disabled edge indices represents absent
links. All algorithms are deterministic in fixed input order and allocate
new results without modifying inputs. Invalid input returns INPUT; exceeded
caps return LIMIT. Zero capacity does not prohibit travel; a transport
connection and its ability to carry a resource are distinct assumptions.
Bidirectional travel requires two directed edges.

## Operations

- **networkAccessibility**: multi-source directed Dijkstra using dense
  selection, O(V²+E) time and O(V+E) working storage. Distance Infinity,
  source and predecessor edge -1 indicate unreachable. Exact ties favour
  the smaller source index, then the lower selected node index and
  first-discovered edge. Positive bounded integer costs give exact path
  sums in Float64. Sources are node IDs, not geographic locations.
- **networkBottlenecks**: iterative low-link DFS on the undirected projection,
  O(V+E). Returns bridge-edge flags, articulation-node flags and weak
  component IDs (smallest node index). Distinct parallel edges, including
  opposite directed edges, remain distinct. A pair of opposite directions
  across one physical bridge is therefore not a single bridge in this model;
  remove both edge IDs in a closure scenario. This is structural
  connectivity, not capacity-weighted centrality or directed cut analysis.
- **allocateNetworkResource**: single-resource maximum flow using residual
  BFS (Edmonds-Karp), with super-source/sink from caller supplied integer
  supply and demand per node (0..1,000,000). Delivers maximum feasible units
  including local supply used locally. Reports delivered total, per-node
  unmet demand/unused supply, flow per input edge, and source-side residual
  cut membership. At most 4,096 augmentations; if another is needed returns
  LIMIT, not a misleading partial optimum. O(A(V+E)) work within the cap,
  O(V+E) storage. Capacity and quantity sums are exact within safe-integer
  bounds. This is not a minimum-cost flow, a multi-commodity economy,
  market-clearing model, fairness or time-dependent transport simulation.
  Multiple optimal allocations may exist; deterministic BFS edge order
  picks one without claiming distributional optimality.
- **compareNetworkClosure**: compare baseline and a scenario with additional
  edge IDs disabled. Returns accessibility in each state, newly disconnected
  nodes and travel-cost deltas. Infinity means newly unreachable, NaN
  means both states unreachable; JSON consumers must encode these explicitly
  before serialization (no exchange schema is defined here). Costs do not
  automatically change with demand or resource allocation.

## Example composition

A caller can derive travel costs using the terrain least-cost routing
primitive, select settlement nodes from suitability fields, then quantize
costs to the network's documented integer units. Use caller-supplied route
capacity, supply and demand; these are scenario assumptions, not facts
inferred from a painted symbol. Compare alternative link closures to
identify detours, isolation and resource deficits. The network operations
do not modify the authored map. For resource counterfactuals, call
allocateNetworkResource twice with the same supply/demand and different
disabled edge sets; compare delivered and unmet quantities.

## Verification

Synthetic known answers, seeded independent repeated-relaxation shortest
path checks, exhaustive tiny-network min-cut enumeration and conservation
checks, and literal edge/node removal connectivity oracles. No private
world data. No measured application performance or historical/economic
validity claim. Run Node 22:

```sh
npm ci
npm run build
npm test
npx vitest run tests/unit/core-world-network.test.ts
```

The graph is an experimental computation contract, not a proposal to store
fictional world content in Georama's public repository.
