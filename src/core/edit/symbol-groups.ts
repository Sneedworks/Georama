// D2: flat, session-local symbol membership and selection using the existing command bus.
import type { CommandBus } from './bus.ts';
import type { Verdict } from './command.ts';
import { isSymbolId, MAX_SYMBOL_IDS, type SelectionMode } from './symbol-selection.ts';

type Group = readonly number[];

interface Expanded {
  readonly ids: number[];
  readonly groups: ReadonlySet<Group>;
}

function sorted(ids: ReadonlySet<number>): number[] {
  return Array.from(ids).sort((a, b) => a - b);
}

/**
 * A fixed roster of caller-assigned stable IDs, not positions in a render or file array.
 * Groups are disjoint, flat, at least two members; singleton symbols have no group.
 * Selection is caller-owned (not recorded in undo); membership changes use the shared bus.
 * No map records, textures, transforms, or on-disk formats are modified.
 */
export class SymbolGroups {
  private readonly byMember = new Map<number, Group>();

  private readonly roster: ReadonlySet<number>;
  private readonly bus: CommandBus;

  private constructor(roster: ReadonlySet<number>, bus: CommandBus) {
    this.roster = roster;
    this.bus = bus;
  }

  static create(ids: readonly number[], bus: CommandBus): Verdict<SymbolGroups> {
    if (!Array.isArray(ids)) return { ok: false, code: 'range' };
    if (ids.length > MAX_SYMBOL_IDS) return { ok: false, code: 'too-large' };
    const roster = new Set<number>();
    for (const id of ids) {
      if (!isSymbolId(id) || roster.has(id)) return { ok: false, code: 'range' };
      roster.add(id);
    }
    return { ok: true, value: new SymbolGroups(roster, bus) };
  }

  /** Independent snapshots, sorted by ID within groups and by first ID across groups. */
  groups(): readonly Group[] {
    return Array.from(new Set(this.byMember.values()), group => [...group]).sort((a, b) => a[0]! - b[0]!);
  }

  /** Expand both current selection and hits to whole groups; toggle is symmetric difference. */
  select(current: readonly number[], hits: readonly number[], mode: SelectionMode): Verdict<readonly number[]> {
    if (mode !== 'replace' && mode !== 'add' && mode !== 'subtract' && mode !== 'toggle') {
      return { ok: false, code: 'range' };
    }
    const before = this.expand(current);
    if (!before.ok) return before;
    const picked = this.expand(hits);
    if (!picked.ok) return picked;
    if (mode === 'replace') return { ok: true, value: picked.value.ids };
    const result = new Set(before.value.ids);
    for (const id of picked.value.ids) {
      if (mode === 'subtract' || (mode === 'toggle' && result.has(id))) result.delete(id);
      else result.add(id);
    }
    return { ok: true, value: sorted(result) };
  }

  /** Merge whole touched groups and any ungrouped hits into one group. */
  group(ids: readonly number[]): Verdict<void> {
    const expanded = this.expand(ids);
    if (!expanded.ok) return expanded;
    const { ids: members, groups } = expanded.value;
    if (members.length < 2) return { ok: false, code: 'range' };
    const before = [...groups];
    if (before.length === 1 && before[0]!.length === members.length) return { ok: false, code: 'noop' };
    return this.record('group symbols', before, [members]);
  }

  /** Dissolve all touched groups; the symbols themselves are unchanged. */
  ungroup(ids: readonly number[]): Verdict<void> {
    const expanded = this.expand(ids);
    if (!expanded.ok) return expanded;
    const before = [...expanded.value.groups];
    if (before.length === 0) return { ok: false, code: 'noop' };
    return this.record('ungroup symbols', before, []);
  }

  private expand(ids: readonly number[]): Verdict<Expanded> {
    if (!Array.isArray(ids)) return { ok: false, code: 'range' };
    if (ids.length > MAX_SYMBOL_IDS) return { ok: false, code: 'too-large' };
    const result = new Set<number>();
    const groups = new Set<Group>();
    for (const id of ids) {
      if (!this.roster.has(id)) return { ok: false, code: 'range' };
      const group = this.byMember.get(id);
      if (group === undefined) result.add(id);
      else if (!groups.has(group)) {
        groups.add(group);
        for (const member of group) result.add(member);
      }
    }
    return { ok: true, value: { ids: sorted(result), groups } };
  }

  private record(label: string, before: readonly Group[], after: readonly Group[]): Verdict<void> {
    // Account for the numeric membership payload retained by this command, not JS object overhead.
    // No full roster or symbol payload is copied into history.
    const bytes = 8 * [...before, ...after].reduce((sum, group) => sum + group.length, 0);
    if (bytes > this.bus.maxBytes) return { ok: false, code: 'too-large' };
    const replace = (remove: readonly Group[], add: readonly Group[]): void => {
      for (const group of remove) for (const id of group) this.byMember.delete(id);
      for (const group of add) for (const id of group) this.byMember.set(id, group);
    };
    this.bus.execute({
      label, bytes,
      apply: () => replace(before, after),
      revert: () => replace(after, before),
    });
    return { ok: true, value: undefined };
  }
}
