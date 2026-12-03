export const JFA_MAX_SIDE = 16384;
export const JFA_SENTINEL = 65535;

export type JfaCode = 'INPUT' | 'LIMIT';

export interface ClassGrid {
  readonly width: number;
  readonly height: number;
  readonly land: Uint8Array;
}

export type GridCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: JfaCode; readonly message: string };

export function validateClassGrid(grid: ClassGrid): GridCheck {
  if (typeof grid !== 'object' || grid === null) {
    return { ok: false, code: 'INPUT', message: 'grid must be an object' };
  }
  const width = grid.width;
  const height = grid.height;
  const land = grid.land;
  if (typeof width !== 'number' || !Number.isSafeInteger(width) || width < 1) {
    return { ok: false, code: 'INPUT', message: `invalid width ${String(width)}` };
  }
  if (typeof height !== 'number' || !Number.isSafeInteger(height) || height < 1) {
    return { ok: false, code: 'INPUT', message: `invalid height ${String(height)}` };
  }
  if (!(land instanceof Uint8Array)) {
    return { ok: false, code: 'INPUT', message: 'land must be a Uint8Array' };
  }
  if (land.length !== width * height) {
    return { ok: false, code: 'INPUT', message: `land length ${land.length} does not match ${width}x${height}` };
  }
  for (let i = 0; i < land.length; i++) {
    const v = land[i];
    if (v !== 0 && v !== 1) {
      return { ok: false, code: 'INPUT', message: `land[${i}] is ${String(v)}, want 0 or 1` };
    }
  }
  if (width > JFA_MAX_SIDE) {
    return { ok: false, code: 'LIMIT', message: `width ${width} exceeds ${JFA_MAX_SIDE}` };
  }
  if (height > JFA_MAX_SIDE) {
    return { ok: false, code: 'LIMIT', message: `height ${height} exceeds ${JFA_MAX_SIDE}` };
  }
  return { ok: true };
}

export type JfaVerdict =
  | { readonly ok: true; readonly seeds: Uint16Array; readonly outline: Uint8Array }
  | { readonly ok: false; readonly code: JfaCode; readonly message: string };

export function jumpFloodReference(grid: ClassGrid): JfaVerdict {
  const check = validateClassGrid(grid);
  if (!check.ok) return check;
  const width = grid.width;
  const height = grid.height;
  const land = grid.land;
  // A uniform grid has no coast seeds. The scan exits at the first differing
  // texel on ordinary mixed maps, leaving the propagation hot path unchanged.
  const first = land[0];
  let uniform = land[land.length - 1] === first;
  if (uniform) {
    for (let i = 1; i < land.length - 1; i++) {
      if (land[i] !== first) {
        uniform = false;
        break;
      }
    }
  }
  if (uniform) {
    const seeds = new Uint16Array(2 * width * height);
    seeds.fill(JFA_SENTINEL);
    return { ok: true, seeds, outline: new Uint8Array(width * height) };
  }
  const outline = new Uint8Array(width * height);
  let coastCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const v = land[p];
      let coast = false;
      if (x > 0 && land[p - 1] !== v) coast = true;
      else if (x + 1 < width && land[p + 1] !== v) coast = true;
      else if (y > 0 && land[p - width] !== v) coast = true;
      else if (y + 1 < height && land[p + width] !== v) coast = true;
      outline[p] = coast ? 255 : 0;
      if (coast) coastCount++;
    }
  }
  let cur = new Uint16Array(2 * width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (outline[p] === 255) {
        cur[2 * p] = x;
        cur[2 * p + 1] = y;
      } else {
        cur[2 * p] = JFA_SENTINEL;
        cur[2 * p + 1] = JFA_SENTINEL;
      }
    }
  }
  // A seed at its own coordinate has distance zero in every pass.
  // If every cell is a seed, no propagation or second buffer is needed.
  if (coastCount === width * height) return { ok: true, seeds: cur, outline };
  let nxt = new Uint16Array(2 * width * height);
  const side = width > height ? width : height;
  let passes = 0;
  let cover = 1;
  while (cover < side) {
    passes += 1;
    cover *= 2;
  }
  for (let k = passes - 1; k >= 0; k--) {
    const s = 2 ** k;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      const y0 = y >= s ? y - s : y;
      const y1 = y + s < height ? y + s : y;
      for (let x = 0; x < width; x++) {
        const p = row + x;
        if (outline[p] === 255) {
          nxt[2 * p] = x;
          nxt[2 * p + 1] = y;
          continue;
        }
        let bestDsq = Infinity;
        let bestCy = JFA_SENTINEL;
        let bestCx = JFA_SENTINEL;
        const x0 = x >= s ? x - s : x;
        const x1 = x + s < width ? x + s : x;
        // The clipped stencil includes the centre and each valid neighbour.
        // Row addressing and bounds are outside the innermost seed comparison.
        for (let qy = y0; qy <= y1; qy += s) {
          let q = 2 * (qy * width + x0);
          for (let qx = x0; qx <= x1; qx += s, q += 2 * s) {
            const cx = cur[q];
            if (cx === JFA_SENTINEL) continue;
            const cy = cur[q + 1];
            const dx = cx - x, dy = cy - y;
            const dsq = dx * dx + dy * dy;
            if (dsq < bestDsq ||
                (dsq === bestDsq && (cy < bestCy || (cy === bestCy && cx < bestCx)))) {
              bestDsq = dsq;
              bestCy = cy;
              bestCx = cx;
            }
          }
        }
        nxt[2 * p] = bestCx;
        nxt[2 * p + 1] = bestCy;
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
  }
  return { ok: true, seeds: cur, outline };
}
