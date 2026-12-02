# Performance measurement methodology

This guide complements [BENCHMARKS.md](BENCHMARKS.md) and the benchmark gate in
[CONTRACT.md](CONTRACT.md). It describes a recommended procedure for evaluating
a performance change, not a new mandatory timing gate or a change to the
contributor contract. The existing standalone benchmarks remain useful for
exploration. A speedup claim needs a controlled comparison, not just a fast
single run.

## 1. Define the experiment before timing

- State the suspected bottleneck, the operation being measured and the expected
  improvement. Distinguish algorithm time, complete operation latency, throughput,
  peak memory and application frame rate. A faster inner loop does not establish
  a faster application.
- Pin the full baseline and candidate commit SHAs. Use current upstream as the
  baseline, or explain another choice. Keep unrelated code changes out of the
  comparison. Reconcile with changed upstream and repeat if it affects the result.
- Choose representative synthetic workloads before looking at the results:
  small, medium and large inputs; ordinary, favourable and unfavourable input
  distributions; limits and fallback cases. Include an unaffected control.
  For an adaptive algorithm, include workloads on both sides of its threshold.
- Record the fixture generator version, seed, parameters, sizes and input
  SHA-256. Generate once per workload and use exactly the same bytes or equivalent
  fresh state for both implementations. If a library generates compressed
  fixtures, record its version and verify that the intended encoding path is
  actually exercised (for example, zlib can select stored blocks despite a
  requested Huffman strategy).
- Decide the sample count, practical improvement threshold and tolerated
  regression for important workloads in advance. A tiny reliable improvement
  can be worthwhile for a simple change; a larger architectural change needs
  stronger justification. Do not select only the successful cases after timing.

No private map, asset, path, credential or statistic derived from a private
collection belongs in a public benchmark, log or report.

## 2. Establish correctness first

Follow the test-first and gate requirements in [CONTRACT.md](CONTRACT.md).
A regression test should fail at an assertion for the intended reason before
the implementation changes. For a pure optimization, pin an observable work or
allocation invariant where practical. Do not make unit tests fail merely
because a wall-clock duration exceeds a threshold.

Run the relevant existing tests and the required Node 22 gates. Compare
candidate results with the baseline and, where possible, an independent
oracle or fixture. Check all semantically relevant output: bytes, metadata,
ordering, deterministic ties, error codes, limits, and input mutation.
A matching output hash does not establish correctness by itself if both
implementations have the same defect. Hash a well-defined representation
rather than an incidental serialization of unordered objects. Reset mutable
input and state between operations, or explicitly benchmark the same
stateful sequence from the same starting state.

## 3. Control the environment

- Use the same physical or virtual machine for both sides of each pair. A
  baseline on one hosted runner and a candidate on another is not a controlled
  comparison, even if both runners advertise the same OS.
- Use the project's supported Node 22 verification environment, the same exact
  patch version, locked dependencies (`npm ci`), architecture and relevant
  runtime flags. Keep build mode, power policy, CPU affinity (if used), and
  background load comparable. Record CPU model, logical cores, OS, available
  memory and whether the host is virtualized. For GPU tests also record the
  GPU, driver, graphics backend, Electron version and display configuration.
  Do not disable sandboxing or relax production boundaries to obtain a result.
- Avoid simultaneous benchmark jobs on the same host, heavy background work,
  thermal throttling and power-state changes. Hosted CI is convenient but
  noisy; replicate important results locally when needed.
- Use separate checkouts or worktrees at the pinned SHAs. A shared harness can
  import both core implementations by explicit paths in the same Node process.
  Keep fixtures and measurement code identical. If the operation requires
  process isolation, run matched separate processes on the same machine and
  document the isolation and startup costs.

## 4. Collect paired observations

A useful default for CPU-core optimization acceptance, used in recent Georama
experiments, is **12 untimed warmup pairs and 51 timed pairs per workload in
each of at least two fresh Node processes per host**. These are starting
points, not universal requirements. Expensive operations can use a documented
smaller sample count; noisy or marginal results need more independent
replications. For portable core changes, repeat on Linux and Windows when
practical and report each host separately; this does not change platform policy.

1. Prepare identical fixtures and verify equivalent outputs before timing.
2. Warm up both implementations with the same work. Use fresh processes to
   detect dependence on JIT state and initial ordering. Measure cold startup
   separately if it matters; do not silently mix cold and warm timings.
3. Calibrate a common batch size for both sides (for example, aim for at least
   8 ms even on the faster side, subject to a stated cap). Time with a
   monotonic high-resolution clock such as `performance.now()`. Record
   elapsed milliseconds divided by operation count. Increase the batch if
   timer noise dominates; a capped batch that stays too short is a limitation.
4. For each pair, time baseline then candidate (AB), or candidate then
   baseline (BA). Balance order, for example alternate AB/BA and reverse the
   starting order in the next process. Randomized balanced ordering with a
   recorded seed is also reasonable. Do not time all baseline runs first and
   all candidate runs much later.
5. Keep fixture preparation, hashing, logging and assertions outside the
   timed interval unless they are part of the defined operation. Preserve
   allocations, copying and cleanup that actually belong to that operation.
   Observe the output so the work cannot be discarded. Verify the last result
   of each timed batch against the expected result; also use untimed tests
   for intermediate state and mutation.
6. Treat GC consistently. The recent core campaigns used `--expose-gc` and
   requested GC before each timed batch, outside the interval. This is a
   controlled warm-operation measurement, not a model of normal application GC.
   If allocation/GC behavior matters, also measure without forced GC.
7. Save every raw observation, including slow ones. Discard a run only for a
   documented external failure (for example a failed digest or interrupted
   runner), not because its timing is inconvenient. Report failed and repeated
   experiments. Do not stop sampling when the interval first favours the change.

## 5. Summarize the paired results

For each pair with positive finite per-operation times, calculate

`ratio = baselineMs / candidateMs`.

A ratio above 1 favours the candidate. A ratio of 1.25 means 25% greater
throughput for equal work, or 20% less elapsed time; these percentages are
not interchangeable. Report the two median times and the **median of paired
ratios**, not a ratio of two independently computed medians. Keep each
process/host cohort separate; pooled samples can hide host-specific regressions.

A simple distribution-free interval for the population median uses sorted
ratios and binomial order statistics. For 51 paired ratios, a two-sided
interval with at least 99% nominal coverage is the 16th through 36th sorted
ratio (one-based indexing). The median is the 26th. Under independent,
continuous observations its coverage is
`1 - 2 * P(Binomial(51, 0.5) <= 15)`, approximately 99.54%.
For another sample count, choose the largest integer k such that
`2 * P(Binomial(n, 0.5) <= k - 1) <= 0.01`, then use order statistics
k and n-k+1 (one-based). If no k >= 1 meets the target, report that a finite
interval at that coverage is unavailable. Handle tied observations
conservatively.

This interval assumes independent observations. Successive timings in a
single process can be serially correlated by JIT, GC, CPU clocks and shared
host load, so its nominal coverage can be optimistic. A large number of
batches on one host is not a large number of independent hosts. Show the
results from fresh processes and multiple hosts, especially for small effects.
Multiple workload comparisons and trying several variants also increase the
chance of an apparently favourable result. Treat exploratory results as
hypotheses and confirm important claims in a new pre-specified campaign;
formal simultaneous claims require suitable multiple-comparison control.

Interpretation:

- Lower bound above 1: evidence of a speedup for that cohort under the stated
  assumptions. Check whether the effect is practically useful and replicated.
- Upper bound below 1: evidence of a slowdown; investigate it, even on an
  otherwise successful candidate.
- Interval includes 1: inconclusive, not proof of equality. If claiming
  equivalence, predefine a practically negligible band around 1 and require
  the interval to lie entirely within it.

A useful PR table includes every tested workload, both median times, median
paired ratio and interval for each cohort (or the range of medians and the
least favourable interval bound with full cohort results linked). If large
inputs improve but small inputs regress, narrow the optimization, use a
measured fallback, or explicitly justify the tradeoff. Report neutral and
negative results. Avoid hard pass/fail timing assertions in ordinary unit CI.

## 6. Memory and application-level experiments

Memory is a separate measurement, not a conclusion derived from speedup.
Calculate known buffer sizes from the code, but label these as allocation
accounting rather than process peaks. Specify what a memory instrument counts:
JavaScript heap, ArrayBuffers, process RSS, peak RSS, or GPU allocations.
For Node-only diagnostics, record `process.memoryUsage()` and the
platform-specific units and semantics of `process.resourceUsage().maxRSS`.
A before/after snapshot is not a reliable measurement of transient peaks.

For opening a map or rendering, use synthetic inputs through the actual
application path, fresh processes, an idle control and repeated observations.
For example, Linux `/proc/<pid>/status` VmHWM is a kernel-maintained lifetime
RSS high-water mark, in KiB. Identify the actual renderer process, specify the
measurement window and verify that the requested work completes (including
first paint if measuring an opening). Do not sum independent process peaks as
unique memory; shared pages and different peak times matter. GPU-process RSS
is not VRAM. Distinguish physical GPU measurements from software-rendering
diagnostics and disclose any diagnostic flags. Follow the hidden-window and
cleanup requirements in the contributor contract.

## 7. Preserve a reproducible report

The existing benchmark CLI emits its own versioned JSON format; keep that
format unchanged. For paired experiments, save an additional machine-readable
report (JSON or JSON Lines) alongside a human-readable summary. Suggested
fields, not a new implemented schema:

| Field group | Contents |
| --- | --- |
| Identity | Full baseline, candidate and harness SHAs; date; workload ID |
| Fixture | Generator version, seed, size, parameters, input digest |
| Environment | Node/runtime version, OS, architecture, CPU, relevant flags, runner type; GPU/driver if relevant |
| Protocol | Cohort ID, warmups, pair count, batch size, order, GC policy, measured scope |
| Raw pairs | Ordered baseline/candidate milliseconds per operation, with execution order |
| Results | Median times, median paired ratio, interval bounds and nominal coverage |
| Verification | Expected/actual output digests, correctness checks, failures, exclusions and limitations |

Publish sanitized raw measurements and the exact harness or its immutable
source link, so a reviewer can reproduce the analysis. Keep hostnames, user
names, local paths and private data out of reports. Do not require a benchmark
to run on a contributor's private collection.

## 8. Pull request checklist

- [ ] Baseline, candidate, workload definitions and reproducible commands/source.
- [ ] Assertion-level regression evidence and required correctness gates.
- [ ] Same-host paired timings, exact runtime and environment, batch and sample counts.
- [ ] Output equivalence, raw measurements, speedup and uncertainty by cohort.
- [ ] All tested workloads, regressions, practical tradeoffs and unsuccessful variants.
- [ ] Clear distinction between measured effects and extrapolations.
- [ ] Honest "Not observed" section (for example real corpus, physical GPU,
  application performance, or memory if not measured).

A benchmark is evidence for a decision, not a substitute for review or a
guarantee that all future inputs will be faster. The owner retains merge and
scope authority.
