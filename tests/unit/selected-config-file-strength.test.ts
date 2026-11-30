import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { configureWindowsSelectedFileHelper } from '../../electron/data/windows-selected-read.ts';
vi.mock('node:child_process', async original => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
import { SelectedFileError } from '../../electron/data/selected-file.ts';
import * as selected from '../../electron/data/selected-file.ts';
import * as text from '../../src/core/assets/asset-json.ts';
import * as config from '../../electron/assets/config.ts';
import { readSelectedConfigFile } from '../../electron/data/config-file.ts';

const windows = process.platform === 'win32';
const native = (posix: string) => windows ? 'C:' + posix.replaceAll('/', '\\') : posix;
const checkoutRoot = fileURLToPath(new URL('../../', import.meta.url));
beforeAll(async () => {
  if (windows) {
    configureWindowsSelectedFileHelper(checkoutRoot);
    await fs.access(path.join(checkoutRoot, 'out', 'windows', 'georama-win-selected-read.exe'));
  }
});
beforeEach(() => { vi.mocked(spawn).mockClear(); });
const roots: string[] = [];
async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'config-strength-')));
  roots.push(root);
  const file = path.join(root, 'owned.json');
  await fs.writeFile(file, '{}');
  return { root, file };
}
afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(spawn).mockClear();
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

it('forwards opaque filename spellings unchanged and admits selected map suffix JSON', async () => {
  const { root } = await fixture();
  const names = ['caf\u00e9.json', 'cafe\u0301.json', '%2e%2e.json', 'sp ace.json', '.hidden.json', 'data.wonderdraft_map'];
  if (!windows) names.push('back\\slash.json', 'colon:name.json');
  else names.push('semi;dollar$.json');
  for (let i = 0; i < names.length; i++) {
    await fs.writeFile(path.join(root, names[i]!), JSON.stringify({ mapRoots: [native(`/invented/marker-${i}`)] }));
  }
  const reader = vi.spyOn(selected, 'readSelectedDataFile');
  for (let i = 0; i < names.length; i++) {
    const filename = path.join(root, names[i]!);
    expect(await readSelectedConfigFile(filename)).toEqual({ mapRoots: [native(`/invented/marker-${i}`)] });
    expect(reader).toHaveBeenNthCalledWith(i + 1, filename, 65536);
  }
  expect(reader).toHaveBeenCalledTimes(names.length);
});
it('does not trim a refused filename into an existing selected file', async () => {
  const { file } = await fixture();
  const opener = vi.spyOn(fs, 'open');
  await expect(readSelectedConfigFile(file + ' ')).rejects.toBeInstanceOf(SelectedFileError);
  await expect(readSelectedConfigFile(file + ' ')).rejects.toMatchObject({ code: windows ? 'PATH' : 'EXTENSION' });
  expect(opener).not.toHaveBeenCalled();
  expect(spawn).not.toHaveBeenCalled();
});
it.skipIf(windows)('awaits an explicit real-close entry event and reporting gate before decoding', async () => {
  const { file } = await fixture();
  let release!: () => void;
  let notify!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const entered = new Promise<void>(r => { notify = r; });
  const open = fs.open.bind(fs);
  let nativeRead: FileHandle['read'] | undefined;
  vi.spyOn(fs, 'open').mockImplementation(async (p, flags, ...rest) => {
    const h = await open(p as string, flags as number, ...(rest as []));
    if (p === file) {
      const close = h.close.bind(h);
      nativeRead = h.read.bind(h);
      Object.defineProperty(h, 'close', { configurable: true, value: async () => {
        await close();
        notify();
        await gate;
      } });
    }
    return h;
  });
  const decoder = vi.spyOn(text, 'decodeAssetText');
  const promise = readSelectedConfigFile(file);
  try {
    await entered;
    await tick();
    expect(decoder).not.toHaveBeenCalled();
    await expect(nativeRead!(new Uint8Array(1), 0, 1, 0)).rejects.toMatchObject({ code: 'EBADF' });
  } finally {
    release();
    await promise;
  }
  expect(decoder).toHaveBeenCalledTimes(1);
});

it('does not decode or parse before the selected-reader promise resolves', async () => {
  const { file } = await fixture();
  const realReader = selected.readSelectedDataFile;
  let release!: () => void;
  let notify!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const ready = new Promise<void>(r => { notify = r; });
  const reader = vi.spyOn(selected, 'readSelectedDataFile').mockImplementationOnce(async (name, cap) => {
    const bytes = await realReader(name, cap);
    notify();
    await gate;
    return bytes;
  });
  const decoder = vi.spyOn(text, 'decodeAssetText');
  const parser = vi.spyOn(config, 'parseConfig');
  const pending = readSelectedConfigFile(file);
  // Observe rejection immediately, even if the actual backend fails before ready.
  const outcome = pending.then(value => ({ value }), error => ({ error }));
  try {
    const state = await Promise.race([ready.then(() => 'ready'), outcome.then(() => 'settled')]);
    expect(state).toBe('ready');
    await tick();
    expect(reader).toHaveBeenCalledWith(file, 65536);
    expect(decoder).not.toHaveBeenCalled();
    expect(parser).not.toHaveBeenCalled();
  } finally {
    release();
    await outcome;
  }
  expect(await pending).toEqual({});
  expect(decoder).toHaveBeenCalledTimes(1);
  expect(parser).toHaveBeenCalledTimes(1);
});
