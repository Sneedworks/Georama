// Card 2.9, detail v1.2 (D1 to D10): the label tool, core only. Core code: no DOM and no Node APIs.
// Edits one existing label's text and anchor. No create, no delete, and no other field is touched.
import { CommandBus } from './bus.ts';
import type { Command, Verdict } from './command.ts';
import { WD_LIMITS } from '../formats/wonderdraft-map-engine.ts';
import type { Vec2, WdLabel, WdMap } from '../formats/wonderdraft-map.ts';

export type LabelCode = 'index' | 'format' | 'limit' | 'noop' | 'too-large' | 'value';

export type LabelVerdict<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: LabelCode };

// D5 (the owner's undo answer): the label tool's own history, with the path tool's budget.
export const LABEL_HISTORY = { maxSteps: 2 ** 8, maxBytes: 2 ** 27 } as const;

const OK: LabelVerdict<void> = { ok: true, value: undefined };

function fail(code: LabelCode): LabelVerdict<void> {
  return { ok: false, code };
}

function isIndex(v: number, n: number): boolean {
  return Number.isInteger(v) && v >= 0 && v < n;
}

// D8: a control character is any character in Unicode general category Cc, which is U+0000 to U+001F
// and U+007F to U+009F (C0 controls, DEL and the C1 controls). The format itself accepts them; this is
// the tool's own rule.
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

// D4: a text command declares the text before plus the text after; a move changes no text and declares
// no bytes, so the step budget bounds moves.
// A module function, not a method: the declared surface in section 5 is the class's whole surface.
function commitText(bus: CommandBus, label: string, record: WdLabel, before: string, after: string): void {
  const command: Command = {
    label,
    bytes: before.length + after.length,
    apply: () => {
      record.text = after;
    },
    revert: () => {
      record.text = before;
    },
  };
  bus.execute(command);
}

function commitMove(bus: CommandBus, record: WdLabel, before: Vec2, after: Vec2): void {
  const command: Command = {
    label: 'move label',
    bytes: 0,
    apply: () => {
      record.position = { x: after.x, y: after.y };
    },
    revert: () => {
      record.position = { x: before.x, y: before.y };
    },
  };
  bus.execute(command);
}

export class LabelEditor {
  private readonly map: WdMap;
  private readonly bus: CommandBus;

  constructor(map: WdMap, options: { maxSteps: number; maxBytes: number } = LABEL_HISTORY) {
    this.map = map;
    this.bus = new CommandBus(options);
  }

  // The stored text of one label; undefined for a bad index.
  text(index: number): string | undefined {
    if (!isIndex(index, this.map.labels.length)) return undefined;
    return this.map.labels[index].text;
  }

  // The stored anchor of one label as a copy; undefined for a bad index (D6, section 5).
  position(index: number): Vec2 | undefined {
    if (!isIndex(index, this.map.labels.length)) return undefined;
    const { x, y } = this.map.labels[index].position;
    return { x, y };
  }

  setText(index: number, text: string): LabelVerdict<void> {
    if (!isIndex(index, this.map.labels.length)) return fail('index');
    const record = this.map.labels[index];
    if (hasControlCharacter(text)) return fail('format');
    const before = record.text;
    if (before === text) return fail('noop');
    if (text.length > WD_LIMITS.maxStringLength) return fail('limit');
    if (before.length + text.length > this.bus.maxBytes) return fail('too-large');
    commitText(this.bus, 'set label text', record, before, text);
    return OK;
  }

  moveTo(index: number, x: number, y: number): LabelVerdict<void> {
    if (!isIndex(index, this.map.labels.length)) return fail('index');
    const record = this.map.labels[index];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return fail('value');
    const before = record.position;
    if (before.x === x && before.y === y) return fail('noop');
    // D4: a move declares no bytes, so only a negative budget could refuse it.
    if (this.bus.maxBytes < 0) return fail('too-large');
    commitMove(this.bus, record, { x: before.x, y: before.y }, { x, y });
    return OK;
  }

  undo(): Verdict<void> {
    return this.bus.undo();
  }

  redo(): Verdict<void> {
    return this.bus.redo();
  }

  canUndo(): boolean {
    return this.bus.canUndo();
  }

  canRedo(): boolean {
    return this.bus.canRedo();
  }

  stats(): { steps: number; bytes: number } {
    return this.bus.stats();
  }
}
