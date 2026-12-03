import { describe, expect, it, vi } from 'vitest';
import { selectNonOverlappingLabels, type LabelBox } from '../../src/core/labels/collision';

const box = (x: number, y: number, width: number, height: number): LabelBox =>
  ({ x, y, width, height });

describe('D3 portable collision filtering for synthetic label boxes', () => {
  it('keeps earlier labels and rejects overlap in stable input order', () => {
    expect(selectNonOverlappingLabels([
      box(0, 0, 10, 10), box(5, 5, 10, 10), box(10, 0, 10, 10),
    ])).toEqual({ ok: true, accepted: [0, 2], rejected: [1] });
  });

  it('allows touching sides and corners but rejects fractional interior overlap', () => {
    expect(selectNonOverlappingLabels([
      box(0, 0, 2, 2), box(2, 0, 2, 2), box(0, 2, 2, 2),
      box(2, 2, 1, 1), box(1.99, 1.99, 0.1, 0.1),
    ])).toEqual({ ok: true, accepted: [0, 1, 2, 3], rejected: [4] });
  });

  it('does not let a rejected candidate block a later independent label', () => {
    expect(selectNonOverlappingLabels([
      box(0, 0, 10, 2), box(8, 0, 10, 2), box(12, 0, 5, 2),
    ])).toEqual({ ok: true, accepted: [0, 2], rejected: [1] });
  });

  it('accepts the first of duplicate boxes and can return an empty selection', () => {
    expect(selectNonOverlappingLabels([
      box(3, 4, 2, 3), box(3, 4, 2, 3), box(100, 100, 1, 1),
    ])).toEqual({ ok: true, accepted: [0, 2], rejected: [1] });
    expect(selectNonOverlappingLabels([])).toEqual({ ok: true, accepted: [], rejected: [] });
  });

  it('supports negative fractional coordinates and remains immutable', () => {
    const labels = Object.freeze([
      Object.freeze(box(-1.5, -0.5, 0.5, 1)),
      Object.freeze(box(-1, -0.5, 0.5, 1)),
      Object.freeze(box(-1.25, 0, 0.5, 0.25)),
    ]);
    const expected = { ok: true, accepted: [0, 1], rejected: [2] };
    expect(selectNonOverlappingLabels(labels)).toEqual(expected);
    expect(selectNonOverlappingLabels(labels)).toEqual(expected);
    expect(labels[0]).toEqual(box(-1.5, -0.5, 0.5, 1));
  });

  it('rejects malformed boxes and input containers, without throwing', () => {
    expect(selectNonOverlappingLabels(null as never))
      .toEqual({ ok: false, code: 'INPUT' });
    expect(selectNonOverlappingLabels([null as never]))
      .toEqual({ ok: false, code: 'INPUT' });
    expect(selectNonOverlappingLabels([box(0, 0, 0, 1)]))
      .toEqual({ ok: false, code: 'INPUT' });
    expect(selectNonOverlappingLabels([box(0, 0, 1, -1)]))
      .toEqual({ ok: false, code: 'INPUT' });
    expect(selectNonOverlappingLabels([box(NaN, 0, 1, 1)]))
      .toEqual({ ok: false, code: 'INPUT' });
    expect(selectNonOverlappingLabels([box(0, Infinity, 1, 1)]))
      .toEqual({ ok: false, code: 'INPUT' });
    expect(selectNonOverlappingLabels([box(0, 0, 1, 1)], 0))
      .toEqual({ ok: false, code: 'INPUT' });
    expect(selectNonOverlappingLabels([box(0, 0, 1, 1)], 1.5))
      .toEqual({ ok: false, code: 'INPUT' });
  });

  it('rejects derived-coordinate overflow and excessive input counts', () => {
    expect(selectNonOverlappingLabels([box(Number.MAX_VALUE, 0, Number.MAX_VALUE, 1)]))
      .toEqual({ ok: false, code: 'LIMIT' });
    // Finite additions may round a positive width down to zero at extreme x/y.
    expect(selectNonOverlappingLabels([box(Number.MAX_VALUE, 0, 1, 1)]))
      .toEqual({ ok: false, code: 'LIMIT' });
    expect(selectNonOverlappingLabels([box(0, Number.MAX_VALUE, 1, 1)]))
      .toEqual({ ok: false, code: 'LIMIT' });
    expect(selectNonOverlappingLabels([box(0, -Number.MAX_VALUE, 1, Number.MAX_VALUE)]).ok)
      .toBe(true);
    expect(selectNonOverlappingLabels([box(0, 0, 1, 1)], 4097))
      .toEqual({ ok: false, code: 'LIMIT' });
    expect(selectNonOverlappingLabels(Array(4097).fill(box(0, 0, 1, 1))))
      .toEqual({ ok: false, code: 'LIMIT' });
    expect(selectNonOverlappingLabels([box(0, 0, 1, 1)], 1))
      .toEqual({ ok: true, accepted: [0], rejected: [] });
    expect(selectNonOverlappingLabels([box(0, 0, 1, 1), box(2, 0, 1, 1)], 1))
      .toEqual({ ok: false, code: 'LIMIT' });
  });

  it('agrees with an independent pairwise-oracle on fixed-seed synthetic boxes', () => {
    let seed = 0x19a0b4d3;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let batch = 0; batch < 100; batch++) {
      const boxes = Array.from({ length: 12 }, () =>
        box(Math.floor(random() * 13) - 6, Math.floor(random() * 13) - 6,
          1 + Math.floor(random() * 4), 1 + Math.floor(random() * 4)));
      const accepted: number[] = [];
      const rejected: number[] = [];
      for (let i = 0; i < boxes.length; i++) {
        const candidate = boxes[i];
        const isFree = accepted.every(j => {
          const chosen = boxes[j];
          return candidate.x >= chosen.x + chosen.width ||
            chosen.x >= candidate.x + candidate.width ||
            candidate.y >= chosen.y + chosen.height ||
            chosen.y >= candidate.y + candidate.height;
        });
        (isFree ? accepted : rejected).push(i);
      }
      expect(selectNonOverlappingLabels(boxes)).toEqual({ ok: true, accepted, rejected });
    }
  });
});

describe('large label selections', () => {
  function oracle(boxes: readonly LabelBox[]) {
    const accepted: number[] = [], rejected: number[] = [];
    for (let i = 0; i < boxes.length; i++) {
      const c = boxes[i];
      const hit = accepted.some(j => {
        const p = boxes[j];
        return c.x < p.x + p.width && c.x + c.width > p.x &&
          c.y < p.y + p.height && c.y + c.height > p.y;
      });
      (hit ? rejected : accepted).push(i);
    }
    return { ok: true, accepted, rejected };
  }

  it('avoids the quadratic accepted-array scan for sparse large selections', () => {
    const labels = Array.from({ length: 4096 }, (_, i) =>
      box((i % 64) * 4, Math.floor(i / 64) * 4, 2, 2));
    let visits = 0;
    const original = Array.prototype.some;
    const spy = vi.spyOn(Array.prototype, 'some').mockImplementation(function (
      this: unknown[], predicate: (value: unknown, index: number, array: unknown[]) => unknown, thisArg?: unknown,
    ) {
      return original.call(this, (value, index, array) => {
        visits++;
        return predicate.call(thisArg, value, index, array);
      });
    });
    let result: ReturnType<typeof selectNonOverlappingLabels>;
    try { result = selectNonOverlappingLabels(labels); }
    finally { spy.mockRestore(); }
    expect(result).toEqual({ ok: true, accepted: labels.map((_, i) => i), rejected: [] });
    // The small-set linear prefix remains permitted. This counts visits through
    // the old accepted-array scan, not all spatial-index comparisons.
    expect(visits).toBeLessThan(40000);
  });

  it('matches the pairwise oracle after indexing, including touching, huge and mixed extents', () => {
    let seed = 0x7d263ed3;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let batch = 0; batch < 12; batch++) {
      const labels = Array.from({ length: 128 }, (_, i) => box((i % 16) * 4 - 40, Math.floor(i / 16) * 4 - 16, 2, 2));
      for (let i = 0; i < 256; i++) labels.push(box(random() * 160 - 80, random() * 160 - 80,
        random() * 16 + 0.125, random() * 16 + 0.125));
      labels.push(box(-Number.MAX_VALUE, -Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE));
      labels.push(box(Number.MAX_VALUE / 2, Number.MAX_VALUE / 2, Number.MAX_VALUE / 2, Number.MAX_VALUE / 2));
      labels.push(box(-2, -2, 4, 4), box(2, 2, 2, 2), box(2, 2, 2, 2));
      expect(selectNonOverlappingLabels(labels)).toEqual(oracle(labels));
      expect(selectNonOverlappingLabels([...labels].reverse())).toEqual(oracle([...labels].reverse()));
    }
    const dense = Array.from({ length: 4096 }, () => box(0, 0, 1, 1));
    expect(selectNonOverlappingLabels(dense)).toEqual(oracle(dense));
  });
});

describe('adaptive collision gating', () => {
  it('keeps the original scan for medium and heavily overlapping selections', () => {
    const original = Uint8Array;
    const allocations: number[] = [];
    vi.stubGlobal('Uint8Array', new Proxy(original, { construct(target, args, newTarget) {
      if (typeof args[0] === 'number') allocations.push(args[0]);
      return Reflect.construct(target, args, newTarget);
    } }));
    try {
      expect(selectNonOverlappingLabels(Array.from({length: 1024}, (_, i) => box(i * 3, 0, 2, 2))).ok).toBe(true);
      expect(selectNonOverlappingLabels(Array.from({length: 4096}, () => box(0, 0, 2, 2)))).toMatchObject({ok: true, accepted: [0]});
    } finally { vi.unstubAllGlobals(); }
    expect(allocations).toEqual([]);
  });
  it('matches the independent greedy oracle on indexed-size mixed and stripe layouts', () => {
    let seed = 0x126738ab;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (const kind of ['mixed', 'stripes', 'outlier']) {
      const labels = Array.from({length: 4096}, (_, i) => kind === 'stripes'
        ? box(0, i * 2, 10000, 2) : box(random() * 256, random() * 256, 1 + random() * 4, 1 + random() * 4));
      if (kind === 'outlier') labels[4095] = box(1e200, -1e200, 1e190, 1e190);
      const accepted: number[] = [], rejected: number[] = [];
      for (let i = 0; i < labels.length; i++) {
        const c = labels[i];
        const hit = accepted.some(j => { const p = labels[j]; return c.x < p.x + p.width && c.x + c.width > p.x && c.y < p.y + p.height && c.y + c.height > p.y; });
        (hit ? rejected : accepted).push(i);
      }
      expect(selectNonOverlappingLabels(labels)).toEqual({ok: true, accepted, rejected});
    }
  });
});
