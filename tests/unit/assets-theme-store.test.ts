import { themeJson } from '../helpers/asset-store-synthetic.ts';
export { themeJson } from '../helpers/asset-store-synthetic.ts';
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildPck } from '../helpers/pck-synthetic.ts';
import { createAssetStore } from '../../electron/assets/store.ts';
import type { AssetStore } from '../../electron/assets/store.ts';

const openStores: AssetStore[] = [];
const fixtures: string[] = [];

async function makeDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  fixtures.push(dir);
  return dir;
}

async function waitForCondition(cond: () => boolean, ms: number, what: string): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error(`deadline waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function fileHandleProto(base: string): Promise<Record<string, unknown>> {
  const probePath = path.join(base, 'probe');
  await fs.writeFile(probePath, 'x');
  const probe = await fs.open(probePath, 'r');
  const proto = Object.getPrototypeOf(probe) as Record<string, unknown>;
  await probe.close();
  return proto;
}

async function tick(times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

afterEach(async () => {
  for (const store of openStores.splice(0)) {
    await store.close();
  }
  for (const dir of fixtures.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});


describe('theme store RED: missing readTheme method', () => {
  it('reads a builtin theme from the archive', async () => {
    const base = await makeDir('georama-theme-red-');
    const installRoot = path.join(base, 'install');
    await fs.mkdir(installRoot, { recursive: true });
    await fs.writeFile(
      path.join(installRoot, 'Wonderdraft.pck'),
      buildPck([{ path: 'res://themes/synthetic/Willow.wonderdraft_theme', data: themeJson() }]),
    );
    const store = await createAssetStore({ installRoot });
    openStores.push(store);
    const asset = await store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme');
    expect(asset.key).toBe('theme:pck:res://themes/synthetic/Willow.wonderdraft_theme');
    expect(asset.file.waterTexture).toBe('synthetic-water');
    expect(Object.isFrozen(asset)).toBe(true);
    expect(Object.isFrozen(asset.ref)).toBe(true);
  });
});


describe('theme store vertical 3: caps, order and decoder strictness', () => {
  it('enforces exact byte caps len-1/len/len+1 on both sources, 0, 1MiB and 1MiB+1', async () => {
    const bytes = themeJson();
    const base = await makeDir('georama-theme-v3a-');
    const installRoot = path.join(base, 'install');
    await fs.mkdir(installRoot, { recursive: true });
    await fs.writeFile(
      path.join(installRoot, 'Wonderdraft.pck'),
      buildPck([{ path: 'res://themes/synthetic/Willow.wonderdraft_theme', data: bytes }]),
    );
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), bytes);
    const store = await createAssetStore({ installRoot, userDataRoot });
    openStores.push(store);
    const pckRef = 'res://themes/synthetic/Willow.wonderdraft_theme';
    const userRef = 'user://themes/synthetic/Willow.wonderdraft_theme';
    for (const ref of [pckRef, userRef]) {
      await expect(store.readTheme(ref, bytes.length - 1)).rejects.toMatchObject({ code: 'LIMIT' });
      expect((await store.readTheme(ref, bytes.length)).file.waterTexture).toBe('synthetic-water');
      expect((await store.readTheme(ref, bytes.length + 1)).file.waterTexture).toBe('synthetic-water');
      await expect(store.readTheme(ref, 0)).rejects.toMatchObject({ code: 'LIMIT' });
      expect((await store.readTheme(ref, 1048576)).file.waterTexture).toBe('synthetic-water');
      await expect(store.readTheme(ref, 1048577)).rejects.toMatchObject({ code: 'LIMIT' });
    }
  });

  it('surfaces native MISSING for absent themes on both sources without fallback', async () => {
    const { makePng } = await import('../helpers/pck-synthetic.ts');
    const png = makePng({ width: 2, height: 3 });
    const base = await makeDir('georama-theme-v3g-');
    const installRoot = path.join(base, 'install');
    await fs.mkdir(installRoot, { recursive: true });
    await fs.writeFile(
      path.join(installRoot, 'Wonderdraft.pck'),
      buildPck([{ path: 'res://sprites/synthetic/tree.wonderdraft_image', data: png }]),
    );
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Other.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ installRoot, userDataRoot });
    openStores.push(store);
    // Present image/sibling files must not satisfy a theme read on either source.
    await expect(store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme')).rejects.toMatchObject({
      code: 'MISSING',
    });
    await expect(store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme')).rejects.toMatchObject({
      code: 'MISSING',
    });
  });


  it('reports missing-source ROOT before BUSY and defaults to 1MiB', async () => {
    const base = await makeDir('georama-theme-v3i-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), themeJson());
    // No install root: hold all four shared slots with user reads, then a PCK
    // ref must still report ROOT (not BUSY).
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const proto = await fileHandleProto(base);
    const origRead = proto['read'] as (...args: never[]) => Promise<unknown>;
    let entered = 0;
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    proto['read'] = async function (this: unknown, ...args: never[]): Promise<unknown> {
      entered += 1;
      await gate;
      return origRead.apply(this, args);
    };
    const ref = 'user://themes/synthetic/Willow.wonderdraft_theme';
    const held = [store.readTheme(ref), store.readTheme(ref), store.readTheme(ref), store.readTheme(ref)];
    const pending: Array<Promise<unknown>> = held.map((p) => p.catch(() => undefined as never));
    try {
      await waitForCondition(() => entered >= 4, 5000, 'four user theme reads to reach IO');
      await expect(store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme')).rejects.toMatchObject({
        code: 'ROOT',
      });
    } finally {
      releaseGate();
      proto['read'] = origRead;
      await Promise.allSettled(pending);
    }
    // Default cap is the 1MiB theme ceiling.
    expect((await store.readTheme(ref)).file.groundTexture).toBe('synthetic-ground');
  });
});

describe('theme store vertical 4: mixed admission and close drain', () => {
  function folderJson(): Uint8Array {
    return new TextEncoder().encode(
      JSON.stringify({ name: 'synthetic folder', radius: 3, offset_x: 1, offset_y: -2, draw_mode: 'normal' }),
    );
  }

  it('admits four mixed image+symbol+theme reads and rejects a fifth per method without IO', async () => {
    const { makePng } = await import('../helpers/pck-synthetic.ts');
    const pngA = makePng({ width: 2, height: 3 });
    const pngB = makePng({ width: 4, height: 1 });
    const base = await makeDir('georama-theme-v4a-');
    const installRoot = path.join(base, 'install');
    await fs.mkdir(installRoot, { recursive: true });
    await fs.writeFile(
      path.join(installRoot, 'Wonderdraft.pck'),
      buildPck([
        { path: 'res://sprites/synthetic/tree.wonderdraft_image', data: pngA },
        { path: 'res://sprites/synthetic/.wonderdraft_symbols', data: folderJson() },
        { path: 'res://themes/synthetic/Willow.wonderdraft_theme', data: themeJson() },
      ]),
    );
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', 'tree.png'), pngA);
    await fs.writeFile(path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', 'bush.png'), pngB);
    await fs.writeFile(
      path.join(userDataRoot, 'assets', 'synthetic-pack', 'trees', '.wonderdraft_symbols'),
      folderJson(),
    );
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ installRoot, userDataRoot });
    openStores.push(store);
    const proto = await fileHandleProto(base);
    const origRead = proto['read'] as (...args: never[]) => Promise<unknown>;
    let entered = 0;
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    proto['read'] = async function (this: unknown, ...args: never[]): Promise<unknown> {
      entered += 1;
      await gate;
      return origRead.apply(this, args);
    };
    const p1 = store.readImage('symbol', 'res://sprites/synthetic/tree');
    const p2 = store.readSymbolSet('res://sprites/synthetic/tree');
    const p3 = store.readImage('symbol', 'user://assets/synthetic-pack/trees/tree');
    const p4 = store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme');
    const held: Array<Promise<unknown>> = [p1, p2, p3, p4];
    try {
      await waitForCondition(() => entered >= 4, 5000, 'four mixed reads to reach IO');
      async function expectBusy(fifth: Promise<unknown>): Promise<void> {
        let fifthError: unknown;
        let fifthDone = false;
        fifth.then(
          () => {
            fifthDone = true;
          },
          (error: unknown) => {
            fifthError = error;
            fifthDone = true;
          },
        );
        held.push(fifth.catch(() => undefined as never));
        await waitForCondition(() => fifthDone || entered > 4, 5000, 'fifth to settle or extra IO');
        expect(entered).toBe(4);
        expect(fifthDone).toBe(true);
        expect(fifthError).toMatchObject({ name: 'AssetStoreError', code: 'BUSY' });
      }
      await expectBusy(store.readImage('symbol', 'user://assets/synthetic-pack/trees/bush'));
      await expectBusy(store.readSymbolSet('user://assets/synthetic-pack/trees/bush'));
      await expectBusy(store.readTheme('res://themes/synthetic/Willow.wonderdraft_theme'));
    } finally {
      releaseGate();
      proto['read'] = origRead;
      await Promise.allSettled(held);
    }
    expect((await store.readImage('symbol', 'res://sprites/synthetic/tree')).bytes).toEqual(pngA);
    expect((await store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme')).file.waterTexture).toBe(
      'synthetic-water',
    );
  });

  it('close waits for an admitted user theme read with the archive fd still open', async () => {
    const { makePng } = await import('../helpers/pck-synthetic.ts');
    const png = makePng({ width: 2, height: 3 });
    const base = await makeDir('georama-theme-v4b-');
    const installRoot = path.join(base, 'install');
    await fs.mkdir(installRoot, { recursive: true });
    await fs.writeFile(
      path.join(installRoot, 'Wonderdraft.pck'),
      buildPck([{ path: 'res://sprites/synthetic/tree.wonderdraft_image', data: png }]),
    );
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ installRoot, userDataRoot });
    openStores.push(store);
    const pckPath = path.join(installRoot, 'Wonderdraft.pck');
    let archiveFd = -1;
    for (const name of await fs.readdir('/proc/self/fd')) {
      try {
        const link = await fs.readlink(`/proc/self/fd/${name}`);
        if (link === pckPath) archiveFd = Number(name);
      } catch {
        /* fd raced closed */
      }
    }
    expect(archiveFd).toBeGreaterThanOrEqual(0);
    const archiveFdState = async (): Promise<string | null> => {
      try {
        return await fs.readlink(`/proc/self/fd/${archiveFd}`);
      } catch {
        return null;
      }
    };
    const proto = await fileHandleProto(base);
    const origRead = proto['read'] as (...args: never[]) => Promise<unknown>;
    let entered = 0;
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    proto['read'] = async function (this: unknown, ...args: never[]): Promise<unknown> {
      entered += 1;
      await gate;
      return origRead.apply(this, args);
    };
    const userPending = store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme');
    try {
      await waitForCondition(() => entered >= 1, 5000, 'user theme read to reach IO');
      const closing = store.close();
      await tick(2);
      expect(await archiveFdState()).toBe(pckPath);
      releaseGate();
      await closing;
      const asset = await userPending;
      expect(asset.key).toBe('theme:user:themes/synthetic/Willow.wonderdraft_theme');
      const after = await archiveFdState();
      expect(after === null || after !== pckPath).toBe(true);
      await expect(store.readImage('symbol', 'res://sprites/synthetic/tree')).rejects.toMatchObject({
        code: 'CLOSED',
      });
      await expect(store.readSymbolSet('res://sprites/synthetic/tree')).rejects.toMatchObject({ code: 'CLOSED' });
      await expect(store.readTheme('user://themes/synthetic/Willow.wonderdraft_theme')).rejects.toMatchObject({
        code: 'CLOSED',
      });
    } finally {
      releaseGate();
      proto['read'] = origRead;
      await Promise.allSettled([userPending.catch(() => undefined as never)]);
    }
  });

  it('user-only close settles the public theme read before close resolves', async () => {
    const base = await makeDir('georama-theme-v4c-');
    const userDataRoot = path.join(base, 'user');
    await fs.mkdir(path.join(userDataRoot, 'themes', 'synthetic'), { recursive: true });
    await fs.writeFile(path.join(userDataRoot, 'themes', 'synthetic', 'Willow.wonderdraft_theme'), themeJson());
    const store = await createAssetStore({ userDataRoot });
    openStores.push(store);
    const proto = await fileHandleProto(base);
    const origRead = proto['read'] as (...args: never[]) => Promise<unknown>;
    let entered = 0;
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    proto['read'] = async function (this: unknown, ...args: never[]): Promise<unknown> {
      entered += 1;
      await gate;
      return origRead.apply(this, args);
    };
    const order: string[] = [];
    const ref = 'user://themes/synthetic/Willow.wonderdraft_theme';
    const rp = store.readTheme(ref).then((value) => {
      order.push('read');
      return value;
    });
    const pending: Array<Promise<unknown>> = [rp.catch(() => undefined as never)];
    try {
      await waitForCondition(() => entered >= 1, 5000, 'theme read to reach IO');
      const cp = store.close().then(() => {
        order.push('close');
      });
      pending.push(cp);
      await tick(3);
      expect(order).toEqual([]);
      releaseGate();
      const asset = await rp;
      await cp;
      expect(order).toEqual(['read', 'close']);
      expect(asset.key).toBe('theme:user:themes/synthetic/Willow.wonderdraft_theme');
    } finally {
      releaseGate();
      proto['read'] = origRead;
      await Promise.allSettled(pending);
    }
  });
});
