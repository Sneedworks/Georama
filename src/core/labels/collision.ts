/** Portable, font-independent collision filtering for synthetic label boxes. */
export type LabelBox = Readonly<{ x: number; y: number; width: number; height: number }>;
export type LabelCollisionResult =
  | Readonly<{ ok: true; accepted: readonly number[]; rejected: readonly number[] }>
  | Readonly<{ ok: false; code: 'INPUT' | 'LIMIT' }>;

const MAX_BOXES = 4096;
type Extents = Readonly<{ x: number; y: number; right: number; bottom: number }>;

// Delay building the hierarchy until the linear path has accumulated enough
// accepted boxes to matter. Dense inputs that reject early stay on the old path.
const INDEX_THRESHOLD = 64;
type Node = {
  parent: number; left: number; right: number;
  x: number; y: number; rightEdge: number; bottom: number;
  active: boolean;
};

function overlaps(a: Extents, b: Extents): boolean {
  return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;
}

/** Balanced static partition of candidate locations, with bounds populated
 * only by accepted leaves. No rejected box may block a later candidate.
 * Median splits bound tree depth; coordinates are never quantized or rounded.
 */
function buildAcceptedIndex(extents: readonly Extents[]) {
  const nodes: Node[] = [];
  const leaves = new Int32Array(extents.length);
  function build(ids: number[], parent: number): number {
    const id = nodes.length;
    const node: Node = { parent, left: -1, right: -1,
      x: Infinity, y: Infinity, rightEdge: -Infinity, bottom: -Infinity, active: false };
    nodes.push(node);
    if (ids.length === 1) {
      leaves[ids[0]] = id;
      return id;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const i of ids) {
      const e = extents[i];
      minX = Math.min(minX, e.x); maxX = Math.max(maxX, e.x);
      minY = Math.min(minY, e.y); maxY = Math.max(maxY, e.y);
    }
    const axis = maxX - minX >= maxY - minY ? 'x' : 'y';
    ids.sort((a, b) => {
      const x = extents[a][axis], y = extents[b][axis];
      return x < y ? -1 : x > y ? 1 : a - b;
    });
    const mid = Math.floor(ids.length / 2);
    node.left = build(ids.slice(0, mid), id);
    node.right = build(ids.slice(mid), id);
    return id;
  }
  build(Array.from({ length: extents.length }, (_, i) => i), -1);

  function accept(i: number): void {
    const e = extents[i];
    for (let id = leaves[i]; id !== -1; id = nodes[id].parent) {
      const n = nodes[id];
      n.active = true;
      n.x = Math.min(n.x, e.x); n.y = Math.min(n.y, e.y);
      n.rightEdge = Math.max(n.rightEdge, e.right); n.bottom = Math.max(n.bottom, e.bottom);
    }
  }
  function collides(e: Extents, id = 0): boolean {
    const n = nodes[id];
    if (!n.active || e.x >= n.rightEdge || e.right <= n.x || e.y >= n.bottom || e.bottom <= n.y) return false;
    return n.left === -1 || collides(e, n.left) || collides(e, n.right);
  }
  return { accept, collides };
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
  let index: ReturnType<typeof buildAcceptedIndex> | undefined;
  for (let i = 0; i < extents.length; i++) {
    if (!index && accepted.length >= INDEX_THRESHOLD && extents.length - i >= INDEX_THRESHOLD) {
      index = buildAcceptedIndex(extents);
      for (const j of accepted) index.accept(j);
    }
    const candidate = extents[i];
    const collision = index ? index.collides(candidate) : accepted.some(j => overlaps(candidate, extents[j]));
    if (collision) rejected.push(i);
    else {
      accepted.push(i);
      index?.accept(i);
    }
  }
  return { ok: true, accepted, rejected };
}
