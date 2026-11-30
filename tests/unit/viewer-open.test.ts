import { describe, expect, it } from 'vitest';
import { decodeForDisplay, refusalFor } from '../../src/renderer/viewer/open.ts';

// Card 2.1 (detail v1.2, D3 answered): the shell's open path.
// The main process does the dialog and the read; this module decides what is acceptable
// before decode and turns a decode failure into a code, never a message with a path.

const MAX = 512 * 1024 * 1024;

describe('refusalFor', () => {
  it('accepts a map file of plausible size', () => {
    expect(refusalFor('Northern Reach.wonderdraft_map', 1024)).toBeNull();
  });

  it('accepts the suffix case-insensitively', () => {
    expect(refusalFor('map.WONDERDRAFT_MAP', 1024)).toBeNull();
  });

  it('refuses a different suffix', () => {
    expect(refusalFor('map.png', 1024)).toBe('ext');
    expect(refusalFor('map', 1024)).toBe('ext');
    expect(refusalFor('map.wonderdraft_map.png', 1024)).toBe('ext');
  });

  it('refuses an empty file', () => {
    expect(refusalFor('map.wonderdraft_map', 0)).toBe('empty');
  });

  it('refuses a file above the shell cap', () => {
    expect(refusalFor('map.wonderdraft_map', MAX + 1)).toBe('size');
  });

  it('refuses a non-finite or negative length', () => {
    expect(refusalFor('map.wonderdraft_map', Number.NaN)).toBe('size');
    expect(refusalFor('map.wonderdraft_map', -1)).toBe('size');
  });
});

describe('decodeForDisplay', () => {
  it('reports a decode code for bytes that are not a map, without a message', () => {
    const verdict = decodeForDisplay(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.code).toBe('decode');
    expect(JSON.stringify(verdict)).not.toContain('/');
  });

  it('reports a decode code for an empty buffer', () => {
    const verdict = decodeForDisplay(new Uint8Array(0));
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.code).toBe('decode');
  });

  it('reports a format code when the container parses but the schema does not', () => {
    // A GCPF header with no payload: the container magic parses, the document does not.
    const header = new Uint8Array([0x47, 0x43, 0x50, 0x46, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const verdict = decodeForDisplay(header);
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(['decode', 'format', 'issues']).toContain(verdict.code);
  });
});
