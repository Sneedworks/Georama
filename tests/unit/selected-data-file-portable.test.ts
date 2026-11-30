// Public selected-file contracts shared across the real POSIX and Win32 backends.
// Linux-specific descriptor injection tests stay in selected-data-file{,-strength}.test.ts.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
vi.mock('node:child_process', async original => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
import { SELECTED_FILE_LIMITS, SelectedFileError, readSelectedDataFile } from '../../electron/data/selected-file.ts';
import { configureWindowsSelectedFileHelper } from '../../electron/data/windows-selected-read.ts';

const windows = process.platform === 'win32';
const checkoutRoot = fileURLToPath(new URL('../../', import.meta.url));
const native = (posix: string) => windows ? 'C:' + posix.replaceAll('/', '\\') : posix;
const roots: string[] = [];
beforeAll(async () => {
  if (windows) {
    configureWindowsSelectedFileHelper(checkoutRoot);
    await fs.access(path.join(checkoutRoot, 'out', 'windows', 'georama-win-selected-read.exe'));
  }
});
// A hook return value can be treated as a cleanup callback by Vitest.
// Do not return the callable spawn mock from mockClear().
beforeEach(() => { vi.mocked(spawn).mockClear(); });
afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(spawn).mockClear();
  for (const d of roots.splice(0)) await fs.rm(d, { recursive: true, force: true });
});
async function mkroot(): Promise<string> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'sel-data-portable-')));
  roots.push(base);
  return base;
}
async function fails(promise: Promise<unknown>, code: string) {
  try { await promise; }
  catch (error) {
    expect(error).toBeInstanceOf(SelectedFileError);
    expect(error).toMatchObject({ name: 'SelectedFileError', code });
    expect((error as Error).message).not.toContain(os.tmpdir());
    for (const root of roots) expect((error as Error).message).not.toContain(root);
    return;
  }
  throw new Error(`expected SelectedFileError/${code}`);
}
function observeBackend() {
  const open = vi.spyOn(fs, 'open');
  const lstat = vi.spyOn(fs, 'lstat');
  return () => {
    expect(open).not.toHaveBeenCalled();
    expect(lstat).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  };
}

describe('public selected-file contract: limits and admission', () => {
  it('pins the public limits and reads exact bytes without modifying the source', async () => {
    expect(Object.isFrozen(SELECTED_FILE_LIMITS)).toBe(true);
    expect(SELECTED_FILE_LIMITS).toEqual({ maxReadBytes: 512 * 1024 * 1024, maxPathChars: 4096 });
    const base = await mkroot();
    const file = path.join(base, 'invented.json');
    const payload = new Uint8Array([0, 1, 13, 10, 255, 128, 0, 26]);
    await fs.writeFile(file, payload);
    const before = await fs.stat(file);
    const data = await readSelectedDataFile(file, payload.length);
    expect(data).toBeInstanceOf(Uint8Array);
    expect(data).toEqual(payload);
    expect(await fs.readFile(file)).toEqual(Buffer.from(payload));
    const after = await fs.stat(file);
    expect(after.size).toBe(before.size);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    if (windows) expect(spawn).toHaveBeenCalledTimes(1);
    else expect(spawn).not.toHaveBeenCalled();
  });
  it.each([-1, 0.5, NaN, Infinity, '8', null, undefined, {}, [], true, 536870913])(
    'rejects malformed or raised cap %j before I/O',
    async (cap) => {
      const noBackend = observeBackend();
      await fails(readSelectedDataFile(native('/unused.json'), cap as number), 'LIMIT');
      noBackend();
    },
  );
  it('rejects Number-object, Symbol and throwing caps without coercion', async () => {
    const noBackend = observeBackend();
    await fails(readSelectedDataFile(native('/unused.json'), new Number(8) as unknown as number), 'LIMIT');
    await fails(readSelectedDataFile(native('/unused.json'), Symbol('8') as unknown as number), 'LIMIT');
    const evil = { valueOf() { throw new Error('evil-value'); }, toString() { throw new Error('evil-str'); } };
    await fails(readSelectedDataFile(native('/unused.json'), evil as unknown as number), 'LIMIT');
    noBackend();
  });
  it('checks cap before bad filename, extension and missing source', async () => {
    const noBackend = observeBackend();
    await fails(readSelectedDataFile(native('/bad\0.json'), -1), 'LIMIT');
    await fails(readSelectedDataFile(42 as unknown as string, -1), 'LIMIT');
    await fails(readSelectedDataFile(native('/unused.gdc'), 536870913), 'LIMIT');
    await fails(readSelectedDataFile(native('/definitely-missing-sel-12345.json'), 536870913), 'LIMIT');
    noBackend();
  });
  it('admits the hard cap on tiny and empty files without huge allocation', async () => {
    const base = await mkroot();
    const tiny = path.join(base, 'tiny.json');
    await fs.writeFile(tiny, 'hi');
    expect((await readSelectedDataFile(tiny, 536870912)).length).toBe(2);
    const empty = path.join(base, 'empty.json');
    await fs.writeFile(empty, '');
    expect((await readSelectedDataFile(empty, 536870912)).length).toBe(0);
    expect((await readSelectedDataFile(empty, 0)).length).toBe(0);
    await fails(readSelectedDataFile(tiny, 1), 'LIMIT');
    expect((await readSelectedDataFile(tiny, 2)).length).toBe(2);
    expect((await readSelectedDataFile(tiny, 3)).length).toBe(2);
  });

  it('rejects a real file above the requested cap and then reads it at the exact cap', async () => {
    const base = await mkroot();
    const file = path.join(base, 'chunked.wonderdraft_map');
    // Cross the native helper's 1 MiB read/write chunk without large allocations.
    const payload = Uint8Array.from({ length: 1024 * 1024 + 17 }, (_, i) => (i * 31 + (i >>> 12)) & 255);
    await fs.writeFile(file, payload);
    await fails(readSelectedDataFile(file, payload.length - 1), 'LIMIT');
    const bytes = await readSelectedDataFile(file, payload.length);
    expect(bytes.byteLength).toBe(payload.byteLength);
    expect(Buffer.compare(bytes, payload)).toBe(0);
  });
});
describe('public selected-file contract: lexical admission', () => {
  it.each([null, undefined, 42, {}, [], true])('rejects wrong-typed filename %j before I/O', async (v) => {
    const noBackend = observeBackend();
    await fails(readSelectedDataFile(v as unknown as string, 1024), 'PATH');
    noBackend();
  });
  it('rejects String-object, Symbol and throwing filenames without coercion', async () => {
    const noBackend = observeBackend();
    await fails(readSelectedDataFile(new String('/a.json') as unknown as string, 1024), 'PATH');
    await fails(readSelectedDataFile(Symbol('x') as unknown as string, 1024), 'PATH');
    const evil = { toString() { throw new Error('evil'); }, valueOf() { throw new Error('evil'); } };
    await fails(readSelectedDataFile(evil as unknown as string, 1024), 'PATH');
    noBackend();
  });
  it.each([
    '',
    'relative.json',
    '/a/../b.json',
    '/a//b.json',
    '/a/./b.json',
    '/bad\x00.json',
    '/bad\n.json',
    '/bad\x7f.json',
    '/bad\x9f.json',
  ])('refuses hostile path %j without I/O', async (v) => {
    const noBackend = observeBackend();
    await fails(readSelectedDataFile(v.startsWith('/') ? native(v) : v, 1024), 'PATH');
    noBackend();
  });
  it('refuses unpaired surrogates but allows paired astral', async () => {
    const noBackend = observeBackend();
    const lone1 = native('/a') + String.fromCharCode(0xd800) + '.json';
    const lone2 = native('/a') + String.fromCharCode(0xdc00) + '.json';
    await fails(readSelectedDataFile(lone1, 1024), 'PATH');
    await fails(readSelectedDataFile(lone2, 1024), 'PATH');
    noBackend();
    const base = await mkroot();
    const paired = path.join(base, 'caf\u00e9 \ud83d\ude00.json');
    await fs.writeFile(paired, 'ok');
    expect(new TextDecoder().decode(await readSelectedDataFile(paired, 16))).toBe('ok');
  });

  it.each(['a', 'leaf.PNG', 'code.gdc', 'image.png.gdc', 'x.shader', 'x.js', 'x.png', 'x.JSON', 'x.json.bak', 'x.wonderdraft_map.bak', 'x.json?y', 'x.json/', '/trailing.json/'])(
    'denies unsupported suffix %j before I/O',
    async (v) => {
      const noBackend = observeBackend();
      const filename = native('/unused-' + v);
      const code = windows && (v.includes('?') || v.endsWith('/')) ? 'PATH' : 'EXTENSION';
      await fails(readSelectedDataFile(filename, 1024), code);
      noBackend();
    },
  );
  it('accepts exact .json and .wonderdraft_map suffixes', async () => {
    const base = await mkroot();
    const a = path.join(base, 'm.json');
    const b = path.join(base, 'm.wonderdraft_map');
    await fs.writeFile(a, '1');
    await fs.writeFile(b, '2');
    expect(new TextDecoder().decode(await readSelectedDataFile(a, 8))).toBe('1');
    expect(new TextDecoder().decode(await readSelectedDataFile(b, 8))).toBe('2');
  });
  it('checks path before extension', async () => {
    const noBackend = observeBackend();
    await fails(readSelectedDataFile(native('/bad\x00.gdc'), 1024), 'PATH');
    await fails(readSelectedDataFile('relative.gdc', 1024), 'PATH');
    noBackend();
  });

  it('reads legal literal punctuation and hidden directories on either host', async () => {
    const base = await mkroot();
    for (const name of ['sp ace.json', '%2e%2e.json', '.hidden.json', 'semi;dollar$.json']) {
      const f = path.join(base, name);
      await fs.writeFile(f, 'literal');
      expect(new TextDecoder().decode(await readSelectedDataFile(f, 16))).toBe('literal');
    }
    const hidden = path.join(base, '.hdir');
    await fs.mkdir(hidden);
    const file = path.join(hidden, 'leaf.json');
    await fs.writeFile(file, 'hidden');
    expect(new TextDecoder().decode(await readSelectedDataFile(file, 16))).toBe('hidden');
  });
  it.skipIf(!windows)('rejects ambiguous Windows path forms before launching the helper', async () => {
    const noBackend = observeBackend();
    for (const name of [
      'C:relative.json', 'C:/mixed.json', '\\\\server\\share\\a.json',
      '\\\\?\\C:\\a.json', '\\\\.\\C:\\a.json', 'C:\\a.json:stream',
      'C:\\CON.json', 'C:\\NUL.json', 'C:\\COM1.json', 'C:\\dir.\\a.json',
      'C:\\dir \\a.json', 'C:\\a.json.', 'C:\\a.json ',
    ]) await fails(readSelectedDataFile(name, 16), 'PATH');
    noBackend();
  });
  it.skipIf(!windows)('pins Windows 4095/4096 lexical admission and 4097 pre-spawn refusal', async () => {
    // Mock only the launch to avoid asking the filesystem to open invented paths.
    // This tests the JS boundary, not native support for a 4096-character path.
    const mk = (n: number) => 'C:\\' + 'a'.repeat(n - 8) + '.json';
    const open = vi.spyOn(fs, 'open');
    for (const n of [4095, 4096]) {
      vi.mocked(spawn).mockImplementationOnce(() => { throw new Error('synthetic spawn refusal'); });
      await fails(readSelectedDataFile(mk(n), 16), 'IO');
      expect(spawn).toHaveBeenLastCalledWith(expect.any(String), [mk(n), '16'], expect.objectContaining({ shell: false }));
    }
    expect(spawn).toHaveBeenCalledTimes(2);
    vi.mocked(spawn).mockClear();
    await fails(readSelectedDataFile(mk(4097), 16), 'PATH');
    expect(spawn).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});
describe('public selected-file contract: real files and result ownership', () => {
  it('reports missing short files without leaking paths', async () => {
    const base = await mkroot();
    const missing = path.join(base, 'absent.json');
    await fails(readSelectedDataFile(missing, 1024), 'MISSING');
  });

  it('handles zero files and cap zero without allocation tricks', async () => {
    const base = await mkroot();
    const empty = path.join(base, 'z.json');
    await fs.writeFile(empty, '');
    const a = await readSelectedDataFile(empty, 0);
    expect(a.length).toBe(0);
    expect(a).toBeInstanceOf(Uint8Array);
    const b = await readSelectedDataFile(empty, 0);
    expect(b.length).toBe(0);
    expect(b).not.toBe(a);
    expect(b.buffer).not.toBe(a.buffer);
  });

  it('refuses a real directory as TYPE and leaves it intact', async () => {
    const base = await mkroot();
    const dir = path.join(base, 'directory.json');
    await fs.mkdir(dir);
    await fails(readSelectedDataFile(dir, 16), 'TYPE');
    expect((await fs.stat(dir)).isDirectory()).toBe(true);
  });
  it('returns independent visible byte regions across rereads', async () => {
    const base = await mkroot();
    const file = path.join(base, 'identity.json');
    await fs.writeFile(file, 'xy');
    const first = await readSelectedDataFile(file, 16);
    const second = await readSelectedDataFile(file, 16);
    expect(first).not.toBe(second);
    expect(first).toEqual(new Uint8Array([120, 121]));
    expect(second).toEqual(first);
    first[0] = 0;
    expect(second).toEqual(new Uint8Array([120, 121]));
    expect(await readSelectedDataFile(file, 16)).toEqual(second);
    expect(await fs.readFile(file, 'utf8')).toBe('xy');
  });
});
