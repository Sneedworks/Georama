import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate as tick } from 'node:timers/promises';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureWindowsSelectedFileHelper } from '../../electron/data/windows-selected-read.ts';
import { configureWindowsAssetHelper } from '../../electron/assets/windows-read.ts';
import { checkSelectedMapAssets } from '../../electron/data/map-asset-check.ts';
import * as config from '../../electron/data/config-file.ts';
import * as discovery from '../../electron/assets/config.ts';
import * as selected from '../../electron/data/selected-file.ts';
import * as stores from '../../electron/assets/store.ts';
import * as wd from '../../src/core/formats/wonderdraft-map-file.ts';
import * as refs from '../../src/core/assets/map-refs.ts';
import { makeAssetCheckFixture, type AssetCheckSyntheticOptions } from '../helpers/asset-check-synthetic.ts';

const cleanups: (() => Promise<void>)[] = [];
beforeAll(async () => {
  if (process.platform !== 'win32') return;
  const root = fileURLToPath(new URL('../../', import.meta.url));
  configureWindowsSelectedFileHelper(root);
  configureWindowsAssetHelper(root);
  for (const helper of ['georama-win-selected-read.exe', 'georama-win-asset-read.exe']) {
    await fs.access(path.join(root, 'out', 'windows', helper));
  }
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
async function fixture(options: AssetCheckSyntheticOptions = {}) {
  const f = await makeAssetCheckFixture({ ...options, userOnly: true });
  cleanups.push(f.cleanup);
  return f;
}
const emptyBuiltin = { waterTexture: '', groundTexture: '', frameTexture: '', pathStyle: '', borderStyle: '' };

describe.skipIf(process.platform !== 'linux' && process.platform !== 'win32')('native user-only map asset orchestration', () => {
  it('reports the real user PNG as valid and all unconfigured built-in references as unresolved', async () => {
    const f = await fixture();
    const discover = vi.spyOn(discovery, 'resolveRoots');
    const create = vi.spyOn(stores, 'createAssetStore');
    const r = await checkSelectedMapAssets(f.mapFile, f.configFile);
    expect(r).toMatchObject({ version: 1, ok: false, groups: 6, checked: 6, valid: 1, unresolved: 5, empty: 0, embeddedSymbols: 1 });
    expect(r.entries).toHaveLength(6);
    expect(r.entries.find(e => e.kind === 'symbol')).toEqual({ kind: 'symbol', reference: 'user://assets/synthetic-pack/trees/tree', locations: ['/symbols/0/texture'], status: 'valid' });
    expect(r.entries.filter(e => e.kind !== 'symbol').every(e => e.status === 'unresolved')).toBe(true);
    expect(r.entries.map(e => e.kind)).toEqual(['border-style', 'frame-texture', 'ground-texture', 'path-style', 'symbol', 'water-texture']);
    expect(Object.isFrozen(r) && Object.isFrozen(r.entries)).toBe(true);
    for (const e of r.entries) expect(Object.isFrozen(e) && Object.isFrozen(e.locations)).toBe(true);
    expect(discover).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledExactlyOnceWith({ installRoot: undefined, userDataRoot: f.userDataRoot });
  });

  it('admits a valid user-only map with empty builtin references, and never reads empty groups', async () => {
    const f = await fixture(emptyBuiltin);
    const original = stores.createAssetStore;
    const calls: unknown[][] = [];
    vi.spyOn(stores, 'createAssetStore').mockImplementation(async opts => {
      const store = await original(opts), read = store.readImage.bind(store);
      store.readImage = async (...args) => { calls.push(args); return read(...args); };
      return store;
    });
    const report = await checkSelectedMapAssets(f.mapFile, f.configFile);
    expect(report).toMatchObject({ ok: true, groups: 6, checked: 1, valid: 1, unresolved: 0, empty: 5 });
    expect(calls).toEqual([['symbol', 'user://assets/synthetic-pack/trees/tree']]);
    expect(report.entries.filter(e => e.status === 'empty').every(e => e.reference === '')).toBe(true);
  });

  it.each(['missing', 'corrupt', 'invalid-ref'] as const)('reports a %s user image without skipping the rest', async kind => {
    const f = await fixture({ ...emptyBuiltin, omitUserPng: kind === 'missing', ...(kind === 'invalid-ref' ? { symbolTexture: 'bad' } : {}) });
    if (kind === 'corrupt') await fs.writeFile(path.join(f.userDataRoot, 'assets', 'synthetic-pack', 'trees', 'tree.png'), new Uint8Array([1, 2, 3]));
    const report = await checkSelectedMapAssets(f.mapFile, f.configFile);
    expect(report).toMatchObject({ ok: false, groups: 6, checked: 1, valid: 0, unresolved: 1, empty: 5 });
    expect(report.entries.find(e => e.kind === 'symbol')?.status).toBe('unresolved');
  });

  it('rejects invalid semantics before inventory and store creation', async () => {
    const f = await fixture({ waterLevel: 1.5 });
    const inventory = vi.spyOn(refs, 'collectMapAssetRefs');
    const store = vi.spyOn(stores, 'createAssetStore');
    await expect(checkSelectedMapAssets(f.mapFile, f.configFile)).rejects.toMatchObject({ name: 'MapAssetCheckError', code: 'VALIDATION', issueCount: 1 });
    expect(inventory).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  it('completes config first and passes the exact native map backing region to the parser', async () => {
    const f = await fixture(emptyBuiltin);
    const originalConfig = config.readSelectedConfigFile;
    let entered!: () => void, release!: () => void;
    const barrier = new Promise<void>(r => { entered = r; }), gate = new Promise<void>(r => { release = r; });
    vi.spyOn(config, 'readSelectedConfigFile').mockImplementation(async name => { entered(); await gate; return originalConfig(name); });
    const originalRead = selected.readSelectedDataFile;
    let mapBytes: Uint8Array | undefined;
    const read = vi.spyOn(selected, 'readSelectedDataFile').mockImplementation(async (name, cap) => {
      const bytes = await originalRead(name, cap); if (name === f.mapFile) mapBytes = bytes; return bytes;
    });
    const parse = vi.spyOn(wd, 'readWdMap');
    const pending = checkSelectedMapAssets(f.mapFile, f.configFile);
    try { await barrier; await tick(); expect(read).not.toHaveBeenCalled(); }
    finally { release(); await pending; }
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledWith(f.mapFile, selected.SELECTED_FILE_LIMITS.maxReadBytes);
    expect(parse).toHaveBeenCalledTimes(1);
    const bytes = parse.mock.calls[0]![0];
    expect(mapBytes).toBeDefined();
    expect(bytes.buffer).toBe(mapBytes!.buffer);
    expect(bytes.byteOffset).toBe(mapBytes!.byteOffset);
    expect(bytes.byteLength).toBe(mapBytes!.byteLength);
  });

  it('awaits real store close and propagates the exact close error', async () => {
    const f = await fixture(emptyBuiltin);
    const original = stores.createAssetStore;
    const marker = new Error('test close failure');
    let closes = 0, entered!: () => void, release!: () => void;
    const barrier = new Promise<void>(r => { entered = r; }), gate = new Promise<void>(r => { release = r; });
    vi.spyOn(stores, 'createAssetStore').mockImplementation(async opts => {
      const s = await original(opts), close = s.close.bind(s);
      s.close = async () => { await close(); closes++; entered(); await gate; throw marker; };
      return s;
    });
    let settled = false;
    const pending = checkSelectedMapAssets(f.mapFile, f.configFile).then(r => { settled = true; return r; }, e => { settled = true; return e; });
    try { await Promise.race([barrier, pending]); await tick(); expect(closes).toBe(1); expect(settled).toBe(false); }
    finally { release(); await pending; }
    expect(await pending).toBe(marker);
    expect(closes).toBe(1);
  });

  it.each(['config', 'map', 'parse', 'validate', 'inventory', 'store'] as const)('preserves %s phase failure identity', async stage => {
    const f = await fixture(emptyBuiltin), marker = new Error('phase-marker');
    if (stage === 'config') vi.spyOn(config, 'readSelectedConfigFile').mockRejectedValueOnce(marker);
    if (stage === 'map') {
      const original = selected.readSelectedDataFile;
      vi.spyOn(selected, 'readSelectedDataFile').mockImplementation(async (name, cap) => {
        if (name === f.mapFile) throw marker;
        return original(name, cap);
      });
    }
    if (stage === 'parse') vi.spyOn(wd, 'readWdMap').mockImplementationOnce(() => { throw marker; });
    if (stage === 'validate') vi.spyOn(wd, 'validateWdMap').mockImplementationOnce(() => { throw marker; });
    if (stage === 'inventory') vi.spyOn(refs, 'collectMapAssetRefs').mockImplementationOnce(() => { throw marker; });
    if (stage === 'store') vi.spyOn(stores, 'createAssetStore').mockRejectedValueOnce(marker);
    await expect(checkSelectedMapAssets(f.mapFile, f.configFile)).rejects.toBe(marker);
  });
});
