import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAssetStore, SYMBOL_STORE_LIMITS, THEME_STORE_LIMITS, type AssetStore } from '../../electron/assets/store.ts';
import { configureWindowsAssetHelper } from '../../electron/assets/windows-read.ts';
import { makePng } from '../helpers/pck-synthetic.ts';
import { folderJson, imagesJson, themeJson, withIhdrWidth } from '../helpers/asset-store-synthetic.ts';

const openStores: AssetStore[] = [];
const fixtures: string[] = [];
beforeAll(async () => {
  if (process.platform !== 'win32') return;
  const checkoutRoot = fileURLToPath(new URL('../../', import.meta.url));
  configureWindowsAssetHelper(checkoutRoot);
  await fs.access(path.join(checkoutRoot, 'out', 'windows', 'georama-win-asset-read.exe'));
});
async function makeDir(prefix: string): Promise<string> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  fixtures.push(dir);
  return dir;
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const store of openStores.splice(0)) await store.close();
  for (const dir of fixtures.splice(0)) await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

// These tests use the real host reader, not a mock PCK backend.
describe.skipIf(process.platform !== 'linux' && process.platform !== 'win32')('portable image store contracts', () => {
  it('reads a user image from the user data root with exact bytes and key', async () => {
    const png = makePng({ width: 2, height: 3 });
    const base = await makeDir('georama-store-v2-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', 'tree.png'), png);
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const img = await store.readImage('symbol', 'user://assets/synthetic-pack/trees/tree');
    expect(img.key).toBe('user:synthetic-pack/trees/tree.png');
    expect(img.info.width).toBe(2);
    expect(img.info.height).toBe(3);
    expect(img.bytes).toEqual(png);
  });

  it('supports an empty store with zero IO and a working close', async () => {
    const emptyA = await createAssetStore();
    openStores.push(emptyA);
    const emptyB = await createAssetStore({});
    openStores.push(emptyB);
    await expect(emptyA.readImage('symbol', 'res://sprites/synthetic/tree')).rejects.toMatchObject({ code: 'ROOT' });
    await expect(emptyB.readImage('symbol', 'user://assets/p/f')).rejects.toMatchObject({ code: 'ROOT' });
    await emptyA.close();
    await emptyB.close();
    await expect(emptyA.readImage('symbol', 'res://sprites/synthetic/tree')).rejects.toMatchObject({ code: 'CLOSED' });
  });

  it('validates the whole PNG and preserves typed failures without caching', async () => {
    const good = makePng({ width: 2, height: 3 });
    const badCrc = Uint8Array.from(good);
    badCrc[41] ^= 0x01;
    const zeroWidth = withIhdrWidth(good, 0);
    const badSig = Uint8Array.from(good);
    badSig[0] = 0;
    const truncated = good.subarray(0, 20);
    const base = await makeDir('georama-store-v4f-');
    const userDataRoot = path.join(base, 'user');
    const dir = path.join(userDataRoot, 'assets', 'p', 't');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'good.png'), good);
    await fs.writeFile(path.join(dir, 'badcrc.png'), badCrc);
    await fs.writeFile(path.join(dir, 'zerow.png'), zeroWidth);
    await fs.writeFile(path.join(dir, 'badsig.png'), badSig);
    await fs.writeFile(path.join(dir, 'short.png'), truncated);
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    await expect(store.readImage('symbol', 'user://assets/p/t/badcrc')).rejects.toMatchObject({
      name: 'PngError',
      code: 'CRC',
    });
    await expect(store.readImage('symbol', 'user://assets/p/t/zerow')).rejects.toMatchObject({
      name: 'PngError',
      code: 'IHDR',
    });
    await expect(store.readImage('symbol', 'user://assets/p/t/badsig')).rejects.toMatchObject({
      name: 'PngError',
      code: 'SIGNATURE',
    });
    await expect(store.readImage('symbol', 'user://assets/p/t/short')).rejects.toMatchObject({ name: 'PngError' });
    const first = await store.readImage('symbol', 'user://assets/p/t/good');
    const second = await store.readImage('symbol', 'user://assets/p/t/good');
    expect(first.bytes).toEqual(good);
    expect(second.bytes).toEqual(good);
    expect(first.bytes).not.toBe(second.bytes);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.ref)).toBe(true);
    expect(Object.isFrozen(first.info)).toBe(true);
    expect(Object.isFrozen(first.bytes)).toBe(false);
    first.bytes[0] ^= 0xff;
    const third = await store.readImage('symbol', 'user://assets/p/t/good');
    expect(third.bytes).toEqual(good);
  });

  it('closes a user-only store cleanly', async () => {
    const base = await makeDir('georama-store-v5d-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'p'), { recursive: true });
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    await store.close();
    await store.close();
    await expect(store.readImage('symbol', 'user://assets/p/f')).rejects.toMatchObject({ code: 'CLOSED' });
  });
});

describe.skipIf(process.platform !== 'linux' && process.platform !== 'win32')('portable symbol metadata store contracts', () => {
  it('reads a user folder symbol set with exact virtual key', async () => {
    const base = await makeDir('georama-symbol-v2a-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    await fs.writeFile(
      path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'),
      folderJson(),
    );
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const asset = await store.readSymbolSet('user://assets/synthetic-pack/trees/tree');
    expect(asset.key).toBe('user:synthetic-pack/trees/.wonderdraft_symbols');
    expect(asset.file).toMatchObject({ shape: 'folder', entry: { name: 'synthetic folder', radius: 3 } });
    expect(Object.isFrozen(asset)).toBe(true);
    expect(Object.isFrozen(asset.ref)).toBe(true);
  });

  it('keeps untrusted keys in the Map including __proto__ and constructor', async () => {
    const enc = new TextEncoder();
    const text = `{"tree":${JSON.stringify({ name: 'tree', radius: 1, offset_x: 0, offset_y: 0, draw_mode: 'normal' })},"constructor":${JSON.stringify({ name: 'c', radius: 1, offset_x: 0, offset_y: 0, draw_mode: 'normal' })},"__proto__":${JSON.stringify({ name: 'p', radius: 1, offset_x: 0, offset_y: 0, draw_mode: 'normal' })}}`;
    const base = await makeDir('georama-symbol-v2c-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    await fs.writeFile(
      path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'),
      enc.encode(text),
    );
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const asset = await store.readSymbolSet('user://assets/synthetic-pack/trees/tree');
    if (asset.file.shape !== 'images') throw new Error('expected images shape');
    expect(asset.file.entries.get('__proto__')).toMatchObject({ name: 'p' });
    expect(asset.file.entries.get('constructor')).toMatchObject({ name: 'c' });
    expect(asset.file.entries.size).toBe(3);
  });

  it('does not cache: mutating one parsed map cannot affect a reread', async () => {
    const base = await makeDir('georama-symbol-v2d-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    await fs.writeFile(
      path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'),
      imagesJson(),
    );
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const first = await store.readSymbolSet('user://assets/synthetic-pack/trees/tree');
    if (first.file.shape !== 'images') throw new Error('expected images shape');
    const firstEntries = first.file.entries as unknown as Map<string, { radius: number }>;
    firstEntries.delete('tree');
    (firstEntries.get('rock') as { radius: number }).radius = 999;
    const second = await store.readSymbolSet('user://assets/synthetic-pack/trees/tree');
    if (second.file.shape !== 'images') throw new Error('expected images shape');
    expect(second.file.entries.size).toBe(2);
    expect(second.file.entries.get('rock')).toMatchObject({ radius: 0 });
    expect(second.file.entries).not.toBe(first.file.entries);
  });

  it('publishes the exact frozen 1MiB symbol ceiling', () => {
    expect(SYMBOL_STORE_LIMITS).toEqual({ maxReadBytes: 1048576 });
    expect(Object.isFrozen(SYMBOL_STORE_LIMITS)).toBe(true);
  });

  it('enforces exact byte caps len-1/len/len+1, 0, 1MiB and rejects 1MiB+1', async () => {
    const base = await makeDir('georama-symbol-v3a-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    const bytes = folderJson();
    await fs.writeFile(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'), bytes);
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://assets/synthetic-pack/trees/tree';
    await expect(store.readSymbolSet(ref, bytes.length - 1)).rejects.toMatchObject({ code: 'LIMIT' });
    expect((await store.readSymbolSet(ref, bytes.length)).key).toBe(
      'user:synthetic-pack/trees/.wonderdraft_symbols',
    );
    expect((await store.readSymbolSet(ref, bytes.length + 1)).key).toBe(
      'user:synthetic-pack/trees/.wonderdraft_symbols',
    );
    await expect(store.readSymbolSet(ref, 0)).rejects.toMatchObject({ code: 'LIMIT' });
    expect((await store.readSymbolSet(ref, 1048576)).key).toBe('user:synthetic-pack/trees/.wonderdraft_symbols');
    await expect(store.readSymbolSet(ref, 1048577)).rejects.toMatchObject({ code: 'LIMIT' });
  });

  it('rejects malformed caps without coercion or IO', async () => {
    const store = await createAssetStore();
    openStores.push(store);
    let coercions = 0;
    const caps: unknown[] = [-1, 1.5, NaN, Infinity, -Infinity, 1048577, Number.MAX_SAFE_INTEGER + 1, null,
      '1', false, Symbol('cap'), { valueOf() { coercions++; throw new Error('must not coerce'); } }];
    const { default: fsPromises } = await import('node:fs/promises');
    const origOpen = fsPromises.open;
    let opens = 0;
    (fsPromises as unknown as Record<string, unknown>)['open'] = async (...args: unknown[]) => {
      opens += 1;
      return (origOpen as unknown as (...a: unknown[]) => Promise<unknown>)(...args);
    };
    try {
      for (const cap of caps) {
        await expect(store.readSymbolSet('res://sprites/synthetic/tree', cap as number)).rejects.toMatchObject({
          code: 'LIMIT',
        });
      }
    } finally {
      (fsPromises as unknown as Record<string, unknown>)['open'] = origOpen;
    }
    expect(coercions).toBe(0);
    expect(opens).toBe(0);
  });

  it('validates cap before bad refs and before CLOSED; resolves before CLOSED', async () => {
    const base = await makeDir('georama-symbol-v3b-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    await fs.writeFile(
      path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'),
      folderJson(),
    );
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    await expect(store.readSymbolSet('bogus', NaN)).rejects.toMatchObject({ code: 'LIMIT' });
    await store.close();
    await expect(store.readSymbolSet('res://sprites/synthetic/tree', NaN)).rejects.toMatchObject({ code: 'LIMIT' });
    await expect(store.readSymbolSet('bogus')).rejects.toMatchObject({ name: 'RefError' });
    await expect(store.readSymbolSet('res://sprites/synthetic/tree')).rejects.toMatchObject({ code: 'CLOSED' });
    await expect(store.readSymbolSet('user://assets/synthetic-pack/trees/tree')).rejects.toMatchObject({
      code: 'CLOSED',
    });
  });

  it('rejects invalid UTF-8 as ENCODING inside otherwise valid JSON', async () => {
    const good = folderJson();
    const bad = Uint8Array.from(good);
    const quote = bad.indexOf(0x22);
    bad[quote + 1] = 0xff;
    const base = await makeDir('georama-symbol-v3c-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'), bad);
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    await expect(store.readSymbolSet('user://assets/synthetic-pack/trees/tree')).rejects.toMatchObject({
      name: 'AssetJsonError',
      code: 'ENCODING',
    });
    await fs.writeFile(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'), good);
    const retry = await store.readSymbolSet('user://assets/synthetic-pack/trees/tree');
    expect(retry.file.shape).toBe('folder');
  });

  it('rejects a BOM as SYNTAX and bad JSON as SYNTAX', async () => {
    const enc = new TextEncoder();
    const base = await makeDir('georama-symbol-v3d-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    const leaf = path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols');
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://assets/synthetic-pack/trees/tree';
    await fs.writeFile(leaf, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(folderJson())]));
    await expect(store.readSymbolSet(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code: 'SYNTAX' });
    await fs.writeFile(leaf, enc.encode('{not json'));
    await expect(store.readSymbolSet(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code: 'SYNTAX' });
    await fs.writeFile(leaf, enc.encode('[1,2]'));
    await expect(store.readSymbolSet(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code: 'SHAPE' });
    await fs.writeFile(leaf, folderJson());
    expect((await store.readSymbolSet(ref)).file.shape).toBe('folder');
  });

  it('preserves SHAPE and TYPE failures from the parser', async () => {
    const enc = new TextEncoder();
    const base = await makeDir('georama-symbol-v3e-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    const leaf = path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols');
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://assets/synthetic-pack/trees/tree';
    const cases: Array<[unknown, string]> = [
      [{ radius: 3, offset_x: 1, offset_y: -2, draw_mode: 'normal' }, 'SHAPE'],
      [{}, 'SHAPE'],
      [{ name: 'x', radius: -1, offset_x: 0, offset_y: 0, draw_mode: 'normal' }, 'TYPE'],
      [{ name: 'x', radius: '3', offset_x: 0, offset_y: 0, draw_mode: 'normal' }, 'TYPE'],
      [{ name: 'x', radius: 3, offset_x: 0, offset_y: 0 }, 'SHAPE'],
    ];
    for (const [body, code] of cases) {
      await fs.writeFile(leaf, enc.encode(JSON.stringify(body)));
      await expect(store.readSymbolSet(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code });
    }
    await fs.writeFile(leaf, folderJson());
    expect((await store.readSymbolSet(ref)).file.shape).toBe('folder');
  });

  it('rejects oversize backend files with LIMIT before allocation', async () => {
    const base = await makeDir('georama-symbol-v3g-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    const filler = `{"name":"${'x'.repeat(100)}","radius":1,"offset_x":0,"offset_y":0,"draw_mode":"normal"}`;
    await fs.writeFile(
      path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'),
      new TextEncoder().encode(filler),
    );
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://assets/synthetic-pack/trees/tree';
    await expect(store.readSymbolSet(ref, 10)).rejects.toMatchObject({ code: 'LIMIT' });
    expect((await store.readSymbolSet(ref)).file.shape).toBe('folder');
  });
});

describe.skipIf(process.platform !== 'linux' && process.platform !== 'win32')('portable theme metadata store contracts', () => {
  it('reads a user theme with the exact relative key', async () => {
    const base = await makeDir('georama-theme-v2a-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const asset = await store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme');
    expect(asset.key).toBe('theme:user:themes/synthetic/Willow.wonderdraft_theme');
    expect(asset.ref).toEqual({ source: 'user', path: 'themes/synthetic/Willow.wonderdraft_theme' });
    expect(asset.file.waterTexture).toBe('synthetic-water');
    expect(asset.file.groundTexture).toBe('synthetic-ground');
    expect(Object.isFrozen(asset)).toBe(true);
    expect(Object.isFrozen(asset.ref)).toBe(true);
  });

  it('reads a user theme below assets/p/themes under the original user root', async () => {
    const base = await makeDir('georama-theme-v2b-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'p', 'themes'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'assets', 'p', 'themes', 'X.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const asset = await store.readTheme('user://assets/p/themes/X.wonderdraft_theme');
    expect(asset.key).toBe('theme:user:assets/p/themes/X.wonderdraft_theme');
    expect(asset.file.waterTexture).toBe('synthetic-water');
  });

  it('exposes label presets in a Map, lists unknown keys, and nulls absent optionals', async () => {
    const base = await makeDir('georama-theme-v2c-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    const enc = new TextEncoder();
    const body = JSON.parse(new TextDecoder().decode(themeJson())) as Record<string, unknown>;
    body['zzz_extra'] = 1;
    body['aaa_extra'] = 2;
    await fs.writeFile(
      path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'),
      enc.encode(JSON.stringify(body)),
    );
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const asset = await store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme');
    const preset = asset.file.labelPresets.get('synthetic');
    expect(preset).toMatchObject({ fontName: 'Synthetic Font', fontSize: 12, fontOutlineWidth: 1 });
    expect(preset?.fontColor).toMatchObject({ r: 0.1, g: 0.2, b: 0.3, a: 1 });
    expect(asset.file.labelPresets.size).toBe(1);
    expect(asset.file.unknownKeys).toEqual(['aaa_extra', 'zzz_extra']);
    expect(asset.file.waterColors).toBe(null);
    expect(asset.file.waterColorNames).toBe(null);
    expect(asset.file.groundColorNames).toBe(null);
    expect(asset.file.groundColors).toHaveLength(1);
    expect(asset.file.symbolCustomColors).toHaveLength(1);
  });

  it('does not cache: mutating one parsed theme cannot affect a reread', async () => {
    const base = await makeDir('georama-theme-v2d-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://themes/synthetic/Willow.wonderdraft_theme';
    const first = await store.readTheme(ref);
    (first.file.groundColors as unknown as Array<{ r: number }>).pop();
    (first.file.labelPresets as Map<string, unknown>).delete('synthetic');
    const second = await store.readTheme(ref);
    expect(second.file.groundColors).toHaveLength(1);
    expect(second.file.labelPresets.size).toBe(1);
    expect(second.file.labelPresets).not.toBe(first.file.labelPresets);
    expect(second.file).not.toBe(first.file);
  });

  it('publishes the exact frozen 1MiB theme ceiling', () => {
    expect(THEME_STORE_LIMITS).toEqual({ maxReadBytes: 1048576 });
    expect(Object.isFrozen(THEME_STORE_LIMITS)).toBe(true);
  });

  it('rejects malformed caps without coercion or IO', async () => {
    const store = await createAssetStore();
    openStores.push(store);
    let coercions = 0;
    const caps: unknown[] = [-1, 1.5, NaN, Infinity, -Infinity, 1048577, Number.MAX_SAFE_INTEGER + 1, null,
      '1', false, Symbol('cap'), { valueOf() { coercions++; throw new Error('must not coerce'); } }];
    const { default: fsPromises } = await import('node:fs/promises');
    const origOpen = fsPromises.open;
    let opens = 0;
    (fsPromises as unknown as Record<string, unknown>)['open'] = async (...args: unknown[]) => {
      opens += 1;
      return (origOpen as unknown as (...a: unknown[]) => Promise<unknown>)(...args);
    };
    try {
      for (const cap of caps) {
        await expect(
          store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme', cap as number),
        ).rejects.toMatchObject({ code: 'LIMIT' });
      }
    } finally {
      (fsPromises as unknown as Record<string, unknown>)['open'] = origOpen;
    }
    expect(coercions).toBe(0);
    expect(opens).toBe(0);
  });

  it('validates cap before bad refs and before CLOSED; resolves before CLOSED', async () => {
    const base = await makeDir('georama-theme-v3b-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    await expect(store.readTheme('bogus', NaN)).rejects.toMatchObject({ code: 'LIMIT' });
    await store.close();
    await expect(store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme', NaN)).rejects.toMatchObject({
      code: 'LIMIT',
    });
    await expect(store.readTheme('bogus')).rejects.toMatchObject({ name: 'ThemeRefError' });
    await expect(store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme')).rejects.toMatchObject({
      code: 'CLOSED',
    });
    await expect(store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme')).rejects.toMatchObject({
      code: 'CLOSED',
    });
  });

  it('rejects wrong extensions before any backend read, even for fake entries', async () => {
    // No roots at all: a resolver failure must surface before ROOT/CLOSED/IO.
    const store = await createAssetStore();
    openStores.push(store);
    await expect(store.readTheme('res://themes/synthetic/Willow.gd')).rejects.toMatchObject({
      name: 'ThemeRefError',
      code: 'EXTENSION',
    });
    await expect(store.readTheme('user://themes/synthetic/Willow.png')).rejects.toMatchObject({
      name: 'ThemeRefError',
      code: 'EXTENSION',
    });
    // A valid ref with no roots configured reports ROOT, not a backend error.
    await expect(store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme')).rejects.toMatchObject({
      code: 'ROOT',
    });
    await expect(store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme')).rejects.toMatchObject({
      code: 'ROOT',
    });
  });

  it('accepts a zero cap through validation and reports missing ROOT next', async () => {
    // No roots: cap 0 is a legal cap, so the failure must be ROOT (not LIMIT).
    const store = await createAssetStore();
    openStores.push(store);
    await expect(store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme', 0)).rejects.toMatchObject({
      code: 'ROOT',
    });
    await expect(store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme', 0)).rejects.toMatchObject({
      code: 'ROOT',
    });
  });

  it('passes the stricter native user-reader PATH through without loosening it', async () => {
    const base = await makeDir('georama-theme-v3c-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(userDataRoot, { recursive: true });
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    // ':' passes the theme resolver but the native reader refuses it.
    await expect(store.readTheme('user://themes/a:b/X.wonderdraft_theme')).rejects.toMatchObject({
      name: 'AssetFileError',
      code: 'PATH',
    });
  });

  it('rejects invalid UTF-8 as ENCODING with a valid-controls retry', async () => {
    const good = themeJson();
    const bad = Uint8Array.from(good);
    const quote = bad.indexOf(0x22);
    bad[quote + 1] = 0xff;
    const base = await makeDir('georama-theme-v3d-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    const leaf = path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme');
    await fs.writeFile(leaf, bad);
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://themes/synthetic/Willow.wonderdraft_theme';
    await expect(store.readTheme(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code: 'ENCODING' });
    await fs.writeFile(leaf, good);
    expect((await store.readTheme(ref)).file.waterTexture).toBe('synthetic-water');
  });

  it('rejects a BOM as SYNTAX and bad JSON as SYNTAX/SHAPE with retry', async () => {
    const enc = new TextEncoder();
    const base = await makeDir('georama-theme-v3e-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    const leaf = path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme');
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://themes/synthetic/Willow.wonderdraft_theme';
    await fs.writeFile(leaf, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(themeJson())]));
    await expect(store.readTheme(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code: 'SYNTAX' });
    await fs.writeFile(leaf, enc.encode('{not json'));
    await expect(store.readTheme(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code: 'SYNTAX' });
    await fs.writeFile(leaf, enc.encode('[1,2]'));
    await expect(store.readTheme(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code: 'SHAPE' });
    await fs.writeFile(leaf, themeJson());
    expect((await store.readTheme(ref)).file.waterTexture).toBe('synthetic-water');
  });

  it('preserves SHAPE and TYPE failures from the theme parser', async () => {
    const enc = new TextEncoder();
    const base = await makeDir('georama-theme-v3f-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    const leaf = path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme');
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://themes/synthetic/Willow.wonderdraft_theme';
    const full = JSON.parse(new TextDecoder().decode(themeJson())) as Record<string, unknown>;
    const missingWater = { ...full };
    delete missingWater['water_texture'];
    const badColor = { ...full, coastline_color: 'nope' };
    const badNumber = { ...full, water_hue: 'zero' };
    const badPresetMissing = {
      ...full,
      label_presets: { synthetic: { font_name: 'x' } },
    };
    const badPresetType = {
      ...full,
      label_presets: { synthetic: { font_name: 'x', font_size: 'big' } },
    };
    const cases: Array<[unknown, string]> = [
      [missingWater, 'SHAPE'],
      [{}, 'SHAPE'],
      [badColor, 'TYPE'],
      [badNumber, 'TYPE'],
      [badPresetMissing, 'SHAPE'],
      [badPresetType, 'TYPE'],
    ];
    for (const [body, code] of cases) {
      await fs.writeFile(leaf, enc.encode(JSON.stringify(body)));
      await expect(store.readTheme(ref)).rejects.toMatchObject({ name: 'AssetJsonError', code });
    }
    await fs.writeFile(leaf, themeJson());
    expect((await store.readTheme(ref)).file.waterTexture).toBe('synthetic-water');
  });

  it('rejects oversize backend files with LIMIT before allocation', async () => {
    const base = await makeDir('georama-theme-v3h-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const ref = 'user://themes/synthetic/Willow.wonderdraft_theme';
    await expect(store.readTheme(ref, 10)).rejects.toMatchObject({ code: 'LIMIT' });
    expect((await store.readTheme(ref)).file.waterTexture).toBe('synthetic-water');
  });
});

describe.skipIf(process.platform !== 'linux' && process.platform !== 'win32')('user-only shared admission and close', () => {
  it('shares four admission slots across images, symbols and themes and drains all admitted real reads', async () => {
    const root = await makeDir('georama-user-store-drain-');
    const dir = path.join(root, 'assets', 'synthetic-pack', 'trees');
    const themes = path.join(root, 'themes', 'synthetic');
    await fs.mkdir(dir, { recursive: true });
    await fs.mkdir(themes, { recursive: true });
    const png = makePng({ width: 2, height: 3 });
    await fs.writeFile(path.join(dir, 'tree.png'), png);
    await fs.writeFile(path.join(dir, '.wonderdraft_symbols'), folderJson());
    await fs.writeFile(path.join(themes, 'X.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ userDataRoot: root });
    openStores.push(store);
    const imageRef = 'user://assets/synthetic-pack/trees/tree';
    const themeRef = 'user://themes/synthetic/X.wonderdraft_theme';
    // No await between calls: the store reserves slots before its first IO await.
    const admitted = [store.readImage('symbol', imageRef), store.readSymbolSet(imageRef),
      store.readTheme(themeRef), store.readImage('symbol', imageRef)];
    const all = Promise.allSettled(admitted);
    const refused = [store.readImage('symbol', imageRef), store.readSymbolSet(imageRef), store.readTheme(themeRef)];
    const refusedAll = Promise.allSettled(refused);
    const missingRoot = store.readImage('symbol', 'res://sprites/synthetic/tree').catch((e: unknown) => e);
    let completed = 0;
    for (const p of admitted) void p.then(() => { completed++; }, () => { completed++; });
    const closed = store.close().then(() => completed);
    const late = store.readTheme(themeRef).catch((e: unknown) => e);
    expect(await missingRoot).toMatchObject({ name: 'AssetStoreError', code: 'ROOT' });
    expect(await late).toMatchObject({ name: 'AssetStoreError', code: 'CLOSED' });
    for (const result of await refusedAll) {
      expect(result).toMatchObject({ status: 'rejected', reason: { name: 'AssetStoreError', code: 'BUSY' } });
    }
    const results = await all;
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
    expect(await closed).toBe(4);
    expect(results[0]).toMatchObject({ value: { bytes: png } });
    expect(results[1]).toMatchObject({ value: { file: { shape: 'folder' } } });
    expect(results[2]).toMatchObject({ value: { file: { waterTexture: 'synthetic-water' } } });
    expect(results[3]).toMatchObject({ value: { bytes: png } });
  });
});
