/** Portable, font-independent collision filtering for synthetic label boxes. */
export type LabelBox = Readonly<{ x: number; y: number; width: number; height: number }>;
export type LabelCollisionResult =
  | Readonly<{ ok: true; accepted: readonly number[]; rejected: readonly number[] }>
  | Readonly<{ ok: false; code: 'INPUT' | 'LIMIT' }>;

const MAX_BOXES = 4096;
type Extents = Readonly<{ x: number; y: number; right: number; bottom: number }>;

const GRID_SIDE = 32;
const MAX_BUCKETS_PER_BOX = 64;
const MIN_INDEXED_BOXES = 3072;
const GRID_PREFIX = 256;
const MIN_ACCEPTED = 192;

/** Fixed-size broad phase; exact half-open comparisons remain authoritative.
 * Both ends use the same monotone mapping, including the upper-edge bin.
 * Halving first keeps the range finite even across opposite extreme doubles.
 * Underflow or rounded boundaries merely make bins less selective.
 */
function buildAcceptedGrid(extents: readonly Extents[], accepted: readonly number[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const e of extents) {
    minX = Math.min(minX, e.x); minY = Math.min(minY, e.y);
    maxX = Math.max(maxX, e.right); maxY = Math.max(maxY, e.bottom);
  }
  const spanX = maxX / 2 - minX / 2, spanY = maxY / 2 - minY / 2;
  // Avoid replicating long stripe-like boxes across a nearly useless axis.
  // Choose dimensions once from the already validated bounds; correctness
  // is independent of grid resolution.
  let wide = 0, tall = 0;
  for (const e of extents) {
    if (e.right / 2 - e.x / 2 >= spanX / 2) wide++;
    if (e.bottom / 2 - e.y / 2 >= spanY / 2) tall++;
  }
  const columns = wide * 4 >= extents.length * 3 ? 1 : GRID_SIDE;
  const rows = tall * 4 >= extents.length * 3 ? 1 : GRID_SIDE;
  const bin = (value: number, min: number, span: number, side: number): number =>
    span === 0 || side === 1 ? 0 : Math.max(0, Math.min(side - 1, Math.floor(((value / 2 - min / 2) / span) * side)));
  // A far-away box can make all ordinary coordinates collapse into one
  // grid cell. Reject that case before allocating per-box index storage.
  const sampleCounts = new Uint16Array(columns * rows);
  let sampleCount = 0, busiest = 0;
  const sampleStride = Math.max(1, Math.floor(extents.length / 64));
  for (let i = 0; i < extents.length; i += sampleStride) {
    const e = extents[i];
    const cell = bin(e.y, minY, spanY, rows) * columns + bin(e.x, minX, spanX, columns);
    busiest = Math.max(busiest, ++sampleCounts[cell]);
    sampleCount++;
  }
  if (busiest * 4 >= sampleCount * 3) return undefined;
  const bins = new Uint8Array(extents.length * 4);
  const large = new Uint8Array(extents.length);
  for (let i = 0; i < extents.length; i++) {
    const e = extents[i], k = 4 * i;
    const x0 = bin(e.x, minX, spanX, columns), x1 = bin(e.right, minX, spanX, columns);
    const y0 = bin(e.y, minY, spanY, rows), y1 = bin(e.bottom, minY, spanY, rows);
    bins[k] = x0; bins[k + 1] = x1; bins[k + 2] = y0; bins[k + 3] = y1;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_BUCKETS_PER_BOX) large[i] = 1;
  }
  const buckets: Array<number[] | undefined> = new Array(columns * rows);
  const overflow: number[] = [];
  const seen = new Uint16Array(extents.length);
  function accept(i: number): void {
    if (large[i]) { overflow.push(i); return; }
    const k = 4 * i;
    for (let y = bins[k + 2]; y <= bins[k + 3]; y++) {
      for (let x = bins[k]; x <= bins[k + 1]; x++) {
        const cell = y * columns + x;
        (buckets[cell] ??= []).push(i);
      }
    }
  }
  function collides(i: number): boolean {
    const e = extents[i];
    // Large candidates query the accepted set once, not every bucket.
    const extra = large[i] ? accepted : overflow;
    for (const j of extra) {
      const p = extents[j];
      if (e.x < p.right && e.right > p.x && e.y < p.bottom && e.bottom > p.y) return true;
    }
    if (large[i]) return false;
    const k = 4 * i, stamp = i + 1; // MAX_BOXES = 4096, fits in Uint16
    for (let y = bins[k + 2]; y <= bins[k + 3]; y++) {
      for (let x = bins[k]; x <= bins[k + 1]; x++) {
        const bucket = buckets[y * columns + x];
        if (!bucket) continue;
        for (const j of bucket) {
          if (seen[j] === stamp) continue;
          seen[j] = stamp;
          const p = extents[j];
          if (e.x < p.right && e.right > p.x && e.y < p.bottom && e.bottom > p.y) return true;
        }
      }
    }
    return false;
  }
  // Probe broadly spaced future boxes against the already accepted prefix.
  // Count bucket visits and possible comparisons conservatively (duplicates
  // count too). If bounds collapse into crowded buckets or overflow, keep
  // the linear path. The probe never changes the greedy selection.
  function selective(start: number): boolean {
    let estimated = 0, sampled = 0;
    const stride = Math.max(1, Math.floor((extents.length - start) / 64));
    for (let i = start; i < extents.length; i += stride) {
      sampled++;
      if (large[i]) { estimated += accepted.length; continue; }
      const k = 4 * i;
      estimated += overflow.length;
      for (let y = bins[k + 2]; y <= bins[k + 3]; y++) {
        for (let x = bins[k]; x <= bins[k + 1]; x++) {
          estimated += 1 + (buckets[y * columns + x]?.length ?? 0);
        }
      }
    }
    return estimated * 8 < sampled * accepted.length;
  }
  return { accept, collides, selective };
}

// Keep the original inner loop isolated from grid selection and dispatch.
function scanLinear(extents: readonly Extents[], accepted: number[], rejected: number[], start: number, end: number): void {
  for (let i = start; i < end; i++) {
    const candidate = extents[i];
    const collision = accepted.some(j => {
      const prior = extents[j];
      return candidate.x < prior.right && candidate.right > prior.x &&
        candidate.y < prior.bottom && candidate.bottom > prior.y;
    });
    if (collision) rejected.push(i);
    else accepted.push(i);
  }
}

/**
 * Greedily retain candidates in caller order. Earlier accepted labels take
 * precedence; rejected labels never block later candidates. Boxes use
 * half-open axis-aligned extents: touching edges/corners do not collide.
 *
 * Coordinates and extents are finite, widths and heights strictly positive,
 * and every candidate is validated before any selection is made. Outputs
 * are stable input indices; no caller-owned object or array is mutated.
 */
export function selectNonOverlappingLabels(
  boxes: readonly LabelBox[], maxBoxes = MAX_BOXES,
): LabelCollisionResult {
  if (!Array.isArray(boxes) || !Number.isSafeInteger(maxBoxes) || maxBoxes < 1) {
    return { ok: false, code: 'INPUT' };
  }
  if (maxBoxes > MAX_BOXES || boxes.length > maxBoxes) return { ok: false, code: 'LIMIT' };

  const extents: Extents[] = [];
  for (const box of boxes) {
    if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y) ||
        !Number.isFinite(box.width) || !Number.isFinite(box.height) ||
        box.width <= 0 || box.height <= 0) return { ok: false, code: 'INPUT' };
    const right = box.x + box.width;
    const bottom = box.y + box.height;
    if (!Number.isFinite(right) || !Number.isFinite(bottom) ||
        right <= box.x || bottom <= box.y) return { ok: false, code: 'LIMIT' };
    extents.push({ x: box.x, y: box.y, right, bottom });
  }

  const accepted: number[] = [];
  const rejected: number[] = [];
  const count = extents.length;
  if (count < MIN_INDEXED_BOXES) {
    scanLinear(extents, accepted, rejected, 0, count);
  } else {
    scanLinear(extents, accepted, rejected, 0, GRID_PREFIX);
    const grid = accepted.length >= MIN_ACCEPTED ? buildAcceptedGrid(extents, accepted) : undefined;
    if (grid) for (const j of accepted) grid.accept(j);
    if (!grid || !grid.selective(GRID_PREFIX)) {
      scanLinear(extents, accepted, rejected, GRID_PREFIX, count);
    } else {
      for (let i = GRID_PREFIX; i < count; i++) {
        if (grid.collides(i)) rejected.push(i);
        else {
          accepted.push(i);
          grid.accept(i);
        }
      }
    }
  }
  return { ok: true, accepted, rejected };
}
