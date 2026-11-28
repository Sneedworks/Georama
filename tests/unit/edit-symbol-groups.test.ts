import { describe, expect, it } from 'vitest';
import { CommandBus } from '../../src/core/edit/bus.ts';
import type { Verdict } from '../../src/core/edit/command.ts';
import { SymbolGroups } from '../../src/core/edit/symbol-groups.ts';
import { MAX_SYMBOL_IDS } from '../../src/core/edit/symbol-selection.ts';

function value<T>(verdict: Verdict<T>): T {
  if (!verdict.ok) throw new Error(verdict.code);
  return verdict.value;
}

function setup(maxBytes = 1024) {
  const bus = new CommandBus({ maxSteps: 20, maxBytes });
  const groups = value(SymbolGroups.create([9, 1, 7, 3, 5], bus));
  return { bus, groups };
}

describe('stable symbol groups and selection', () => {
  it('supports replace, add, subtract and toggle without duplicates or history', () => {
    const { bus, groups } = setup();
    expect(value(groups.select([1], [7, 7, 3], 'replace'))).toEqual([3, 7]);
    expect(value(groups.select([1, 3], [3, 7], 'add'))).toEqual([1, 3, 7]);
    expect(value(groups.select([1, 3], [3, 7], 'subtract'))).toEqual([1]);
    expect(value(groups.select([1, 3], [3, 7], 'toggle'))).toEqual([1, 7]);
    expect(value(groups.select([1], [], 'replace'))).toEqual([]);
    expect(bus.canUndo()).toBe(false);
  });

  it('selects and deselects complete groups from any member', () => {
    const { groups } = setup();
    value(groups.group([7, 3]));
    expect(value(groups.select([], [7], 'replace'))).toEqual([3, 7]);
    expect(value(groups.select([1], [3], 'add'))).toEqual([1, 3, 7]);
    expect(value(groups.select([1, 3, 7], [3], 'subtract'))).toEqual([1]);
    expect(value(groups.select([3], [7], 'toggle'))).toEqual([]);
    expect(value(groups.select([1], [7, 3], 'toggle'))).toEqual([1, 3, 7]);
  });

  it('merges complete groups, restores membership on undo, and redoes the same result', () => {
    const { bus, groups } = setup();
    value(groups.group([3, 1]));
    value(groups.group([9, 7]));
    expect(groups.groups()).toEqual([[1, 3], [7, 9]]);
    value(groups.group([3, 9, 5]));
    expect(groups.groups()).toEqual([[1, 3, 5, 7, 9]]);
    value(bus.undo());
    expect(groups.groups()).toEqual([[1, 3], [7, 9]]);
    value(bus.redo());
    expect(groups.groups()).toEqual([[1, 3, 5, 7, 9]]);
    value(groups.ungroup([9]));
    expect(groups.groups()).toEqual([]);
    expect(value(groups.select([], [9], 'replace'))).toEqual([9]);
    value(bus.undo());
    expect(groups.groups()).toEqual([[1, 3, 5, 7, 9]]);
  });

  it('uses stable IDs independent of caller order and copies caller-owned data', () => {
    const bus = new CommandBus({ maxSteps: 20, maxBytes: 1024 });
    const ids = [9, 3, 1];
    const groups = value(SymbolGroups.create(ids, bus));
    ids.reverse();
    ids.push(55);
    const hits = [9, 3];
    value(groups.group(hits));
    hits[0] = 1;
    const snapshot = groups.groups();
    (snapshot[0] as number[]).push(55);
    (snapshot as number[][]).reverse();
    const selected = value(groups.select([], [9], 'replace'));
    (selected as number[]).push(55);
    expect(groups.groups()).toEqual([[3, 9]]);
    expect(value(groups.select([], [3], 'replace'))).toEqual([3, 9]);
    expect(groups.select([], [55], 'replace')).toEqual({ ok: false, code: 'range' });
  });

  it('refuses invalid or no-op changes without recording history', () => {
    const { bus, groups } = setup();
    expect(groups.group([1, 1])).toEqual({ ok: false, code: 'range' });
    expect(groups.group([1, 99])).toEqual({ ok: false, code: 'range' });
    expect(groups.ungroup([1])).toEqual({ ok: false, code: 'noop' });
    expect(groups.select([99], [1], 'replace')).toEqual({ ok: false, code: 'range' });
    expect(groups.select([], [1], 'invalid' as never)).toEqual({ ok: false, code: 'range' });
    expect(bus.canUndo()).toBe(false);
    value(groups.group([3, 1]));
    expect(groups.group([3, 1])).toEqual({ ok: false, code: 'noop' });
    expect(groups.groups()).toEqual([[1, 3]]);
    expect(bus.stats().steps).toBe(1);
  });

  it('checks the roster and command budget before changing state', () => {
    const { bus, groups } = setup(15);
    expect(SymbolGroups.create([1, 1], bus)).toEqual({ ok: false, code: 'range' });
    expect(SymbolGroups.create([-1], bus)).toEqual({ ok: false, code: 'range' });
    expect(SymbolGroups.create(new Array(MAX_SYMBOL_IDS + 1), bus)).toEqual({ ok: false, code: 'too-large' });
    expect(groups.group([1, 3])).toEqual({ ok: false, code: 'too-large' });
    expect(groups.groups()).toEqual([]);
    expect(bus.canUndo()).toBe(false);
  });

  it('participates in existing command-bus transactions and undo ordering', () => {
    const { bus, groups } = setup();
    value(bus.transaction('two groups', () => {
      value(groups.group([1, 3]));
      value(groups.group([7, 9]));
    }));
    expect(bus.stats()).toEqual({ steps: 1, bytes: 32 });
    value(bus.undo());
    expect(groups.groups()).toEqual([]);
    value(bus.redo());
    expect(groups.groups()).toEqual([[1, 3], [7, 9]]);
    value(groups.ungroup([1]));
    value(bus.undo());
    value(bus.undo());
    expect(groups.groups()).toEqual([]);
    value(groups.group([1, 5]));
    expect(bus.canRedo()).toBe(false);
  });
});
