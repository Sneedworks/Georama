import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { configureWindowsAssetHelper } from '../../electron/assets/windows-read.ts';
vi.mock('node:child_process', async original => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
import { AssetFileError, ASSET_FILE_LIMITS, readAssetFile } from '../../electron/assets/open.ts';

const fixtures: string[] = [];
const windows = process.platform === 'win32';
const native = (posix: string) => windows ? 'C:' + posix.replaceAll('/', '\\') : posix;
beforeAll(async () => {
  if (!windows) return;
  const checkoutRoot = fileURLToPath(new URL('../../', import.meta.url));
  configureWindowsAssetHelper(checkoutRoot);
  await fs.access(path.join(checkoutRoot, 'out', 'windows', 'georama-win-asset-read.exe'));
});
beforeEach(() => { vi.mocked(spawn).mockClear(); });
function observeBackend() {
  const open = vi.spyOn(fs, 'open');
  const realpath = vi.spyOn(fs, 'realpath');
  return () => {
    expect(open).not.toHaveBeenCalled();
    expect(realpath).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  };
}
async function fixture() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'georama-asset-file-')));
  fixtures.push(base);
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  await fs.mkdir(path.join(root, 'pack'), { recursive: true });
  await fs.mkdir(outside);
  await fs.writeFile(path.join(root, 'pack', 'leaf.png'), 'inside');
  await fs.writeFile(path.join(outside, 'leaf.png'), 'outside-secret');
  return { base, root, outside };
}
afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(spawn).mockClear();
  for (const dir of fixtures.splice(0)) await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});
async function fails(promise: Promise<unknown>, code: string) {
  try { await promise; } catch (error) {
    expect(error).toBeInstanceOf(AssetFileError);
    expect((error as AssetFileError).code).toBe(code);
    expect((error as Error).message).not.toContain(os.tmpdir());
    for (const root of fixtures) expect((error as Error).message).not.toContain(root);
    return;
  }
  throw new Error(`expected AssetFileError/${code}`);
}

describe.skipIf(process.platform !== 'linux' && process.platform !== 'win32')('public native asset reader contracts', () => {
  it('reads exact bytes below the authorized directory without writing them', async () => {
    const { root } = await fixture();
    const data = await readAssetFile(root, 'pack/leaf.png', 6);
    expect(data).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(data)).toBe('inside');
    expect(await fs.readFile(path.join(root, 'pack/leaf.png'), 'utf8')).toBe('inside');
  });

  it('refuses traversal and executable extensions before any filesystem access', async () => {
    const open = vi.spyOn(fs, 'open');
    await fails(readAssetFile(native('/nonexistent-asset-root'), '../outside/leaf.png'), 'PATH');
    await fails(readAssetFile(native('/nonexistent-asset-root'), 'pack/code.gdc'), 'EXTENSION');
    expect(open).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each([
    '../leaf.png', '/leaf.png', 'a//leaf.png', 'a/./leaf.png', 'a/../leaf.png',
    'a/.hidden/leaf.png', 'a/.wonderdraft_symbols/leaf.png', 'a/leaf.png/',
    'a\\leaf.png', 'a/leaf\0.png', 'a/leaf\n.png', 'a/x:y.png', 'a/x?.png',
    'a/\ud800.png', 'a/\udfff.png', 'a/\ufeff.png', 'a/\u202e.png',
    `${'s/'.repeat(16)}leaf.png`, `${'é'.repeat(128)}.png`,
  ])('refuses hostile relative path %j without I/O', async (relative) => {
    const open = vi.spyOn(fs, 'open');
    const canonicalize = vi.spyOn(fs, 'realpath');
    await fails(readAssetFile(native('/nonexistent-asset-root'), relative), 'PATH');
    expect(open).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    expect(canonicalize).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each([null, undefined, 42, '', 'relative', '/a/../b', '/a//b', '/bad\0root'])(
    'rejects malformed root %j', async (root) => {
      const noBackend = observeBackend();
      await fails(readAssetFile(root as string, 'leaf.png'), 'PATH');
      noBackend();
    },
  );

  it.each([-1, 0.5, NaN, Infinity, '8', null, ASSET_FILE_LIMITS.maxBytes + 1])(
    'rejects malformed or raised byte cap %j before I/O', async (cap) => {
      const open = vi.spyOn(fs, 'open');
      await fails(readAssetFile(native('/missing'), 'leaf.png', cap as number), 'LIMIT');
      expect(open).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    },
  );

  it('pins empty, exact, too-small and global byte limits', async () => {
    const { root } = await fixture();
    expect(Object.isFrozen(ASSET_FILE_LIMITS)).toBe(true);
    expect(ASSET_FILE_LIMITS).toEqual({ maxBytes: 64 * 1024 * 1024, maxPathChars: 4096, maxSegments: 16, maxSegmentBytes: 255 });
    await fails(readAssetFile(root, 'pack/leaf.png', 5), 'LIMIT');
    expect((await readAssetFile(root, 'pack/leaf.png', 6)).length).toBe(6);
    await fs.writeFile(path.join(root, 'pack', 'empty.png'), '');
    expect((await readAssetFile(root, 'pack/empty.png', 0)).length).toBe(0);
    await fails(readAssetFile(root, 'pack/leaf.png', 0), 'LIMIT');
    const huge = await fs.open(path.join(root, 'pack', 'huge.png'), 'w');
    try { await huge.truncate(ASSET_FILE_LIMITS.maxBytes + 1); } finally { await huge.close(); }
    await fails(readAssetFile(root, 'pack/huge.png'), 'LIMIT');
  });

  it('accepts metadata dotfiles, astral names, opaque percent names and the exact segment-byte boundary', async () => {
    const { root } = await fixture();
    const exact = `${'é'.repeat(125)}a.png`;
    expect(Buffer.byteLength(exact)).toBe(255);
    for (const name of ['.wonderdraft_symbols', 'paper.wonderdraft_theme', 'leaf.wonderdraft_image', 'café 😀.png', '%2e%2e.png', exact]) {
      await fs.writeFile(path.join(root, 'pack', name), 'data');
      expect(new TextDecoder().decode(await readAssetFile(root, `pack/${name}`))).toBe('data');
    }
  });

  it('accepts exactly sixteen path segments beneath the root', async () => {
    const { root } = await fixture();
    const dirs = Array.from({ length: 15 }, (_, i) => `level${i}`);
    await fs.mkdir(path.join(root, ...dirs), { recursive: true });
    await fs.writeFile(path.join(root, ...dirs, 'leaf.png'), 'deep');
    expect(new TextDecoder().decode(await readAssetFile(root, [...dirs, 'leaf.png'].join('/')))).toBe('deep');
  });

  it.each([null, undefined, 42, {}, [], true])('rejects wrong-typed relative input %j before I/O', async (relative) => {
    const canonicalize = vi.spyOn(fs, 'realpath');
    await fails(readAssetFile(native('/unused'), relative as string), 'PATH');
    expect(canonicalize).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each(['a', 'leaf.PNG', 'code.gdc', 'image.png.gdc'])('denies unsupported suffix %j before I/O', async (relative) => {
    const canonicalize = vi.spyOn(fs, 'realpath');
    await fails(readAssetFile(native('/unused'), relative), 'EXTENSION');
    expect(canonicalize).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('refuses native malformed root spellings without either backend', async () => {
    const noBackend = observeBackend();
    const bad = windows
      ? [String.raw`C:relative`, String.raw`C:\a\..\b`, String.raw`C:\a\\b`, String.raw`\\server\share`,
        String.raw`C:\NUL`, String.raw`C:\a.`, String.raw`C:\a `]
      : ['/a/../b', '/a//b', '//a', '/a\ud800b'];
    for (const root of bad) await fails(readAssetFile(root, 'leaf.png'), 'PATH');
    noBackend();
  });

  it('preserves independent returned bytes and refuses missing and directory files through real native IO', async () => {
    const { root } = await fixture();
    const first = await readAssetFile(root, 'pack/leaf.png');
    const second = await readAssetFile(root, 'pack/leaf.png');
    first[0] = 0;
    expect(new TextDecoder().decode(second)).toBe('inside');
    expect(new TextDecoder().decode(await readAssetFile(root, 'pack/leaf.png'))).toBe('inside');
    await fs.mkdir(path.join(root, 'folder.png'));
    await fails(readAssetFile(root, 'folder.png'), 'TYPE');
    await fails(readAssetFile(root, 'absent.png'), 'MISSING');
    if (windows) expect(spawn).toHaveBeenCalledTimes(5);
    else expect(spawn).not.toHaveBeenCalled();
  });

});
