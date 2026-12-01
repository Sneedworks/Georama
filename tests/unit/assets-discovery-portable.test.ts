import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configFilePath, ConfigError, resolveRoots } from '../../electron/assets/config.ts';

const windows = process.platform === 'win32';
const dirs: string[] = [];
async function fixture() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'georama-discovery-')));
  dirs.push(base);
  const home = path.join(base, 'home');
  const appData = path.join(base, 'appdata');
  await fs.mkdir(home, { recursive: true });
  const env = windows ? { APPDATA: appData } : {};
  const conventionalInstall = path.join(home, 'Games', 'Wonderdraft');
  const conventionalData = windows ? path.join(appData, 'Wonderdraft') : path.join(home, '.config', 'Wonderdraft');
  return { base, home, appData, env, conventionalInstall, conventionalData };
}
async function install(dir: string) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'Wonderdraft.pck'), '');
  return dir;
}
async function data(dir: string) {
  await fs.mkdir(path.join(dir, 'assets'), { recursive: true });
  return dir;
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

describe('native configuration location and discovery', () => {
  it('uses the native configuration directory and rejects noncanonical home paths', async () => {
    const f = await fixture();
    const env = windows ? { APPDATA: f.appData, XDG_CONFIG_HOME: '/ignored' } : { XDG_CONFIG_HOME: f.appData };
    expect(configFilePath(env, f.home)).toBe(path.join(f.appData, 'georama', 'config.json'));
    expect(() => configFilePath(env, 'relative')).toThrow(ConfigError);
    if (windows) {
      for (const APPDATA of [undefined, '', 'relative', '/unix', String.raw`C:\a\..\b`]) {
        expect(() => configFilePath({ APPDATA }, f.home)).toThrow(ConfigError);
      }
    } else {
      expect(configFilePath({}, f.home)).toBe(path.join(f.home, '.config', 'georama', 'config.json'));
    }
  });

  it('chooses env, then config, then conventional roots for both kinds', async () => {
    const f = await fixture();
    const i = await install(path.join(f.base, 'env-i')), u = await data(path.join(f.base, 'env-u'));
    const ci = await install(path.join(f.base, 'cfg-i')), cu = await data(path.join(f.base, 'cfg-u'));
    await install(f.conventionalInstall); await data(f.conventionalData);
    const config = { wonderdraftInstall: ci, wonderdraftUserData: cu };
    const env = { ...f.env, GEORAMA_WONDERDRAFT_DIR: i, GEORAMA_WONDERDRAFT_USERDATA: u };
    const a = await resolveRoots({ env, config, home: f.home });
    expect(a.install).toEqual({ path: i, origin: 'env' });
    expect(a.userData).toEqual({ path: u, origin: 'env' });
    expect(a.alsoFound).toEqual([
      { path: ci, origin: 'config', kind: 'install' },
      { path: f.conventionalInstall, origin: 'conventional', kind: 'install' },
      { path: cu, origin: 'config', kind: 'userData' },
      { path: f.conventionalData, origin: 'conventional', kind: 'userData' },
    ]);
    expect(a.rejected).toEqual([]);
    const b = await resolveRoots({ env: f.env, config, home: f.home });
    expect(b.install).toEqual({ path: ci, origin: 'config' });
    expect(b.userData).toEqual({ path: cu, origin: 'config' });
    const c = await resolveRoots({ env: f.env, config: {}, home: f.home });
    expect(c.install).toEqual({ path: f.conventionalInstall, origin: 'conventional' });
    expect(c.userData).toEqual({ path: f.conventionalData, origin: 'conventional' });
  });

  it.each(['', '   ', 'relative', 'missing'])('distinguishes empty from invalid explicit roots (%j)', async value => {
    const f = await fixture();
    await install(f.conventionalInstall); await data(f.conventionalData);
    const v = value === 'missing' ? path.join(f.base, 'missing') : value;
    const r = await resolveRoots({ env: { ...f.env, GEORAMA_WONDERDRAFT_DIR: v }, config: {}, home: f.home });
    expect(r.userData).toEqual({ path: f.conventionalData, origin: 'conventional' });
    if (value === '') {
      expect(r.install).toEqual({ path: f.conventionalInstall, origin: 'conventional' });
      expect(r.rejected).toEqual([]);
    } else {
      expect(r.install).toBeNull();
      expect(r.rejected).toEqual([expect.objectContaining({ path: v, origin: 'env', kind: 'install' })]);
      expect(r.alsoFound.filter(x => x.kind === 'install')).toEqual([]);
    }
  });

  it('does not discard a valid env root because a subsequent config candidate is invalid', async () => {
    const f = await fixture();
    const i = await install(path.join(f.base, 'env-i'));
    const invalid = path.join(f.base, 'missing');
    const r = await resolveRoots({ env: { ...f.env, GEORAMA_WONDERDRAFT_DIR: i },
      config: { wonderdraftInstall: invalid }, home: f.home });
    expect(r.install).toEqual({ path: i, origin: 'env' });
    expect(r.rejected).toEqual([expect.objectContaining({ path: invalid, origin: 'config', kind: 'install' })]);
  });

  it('requires a regular PCK marker and a directory for assets', async () => {
    const f = await fixture();
    const i = path.join(f.base, 'bad-install'), u = path.join(f.base, 'bad-data');
    await fs.mkdir(path.join(i, 'Wonderdraft.pck'), { recursive: true });
    await fs.mkdir(u); await fs.writeFile(path.join(u, 'assets'), '');
    const r = await resolveRoots({ env: f.env, home: f.home, config: { wonderdraftInstall: i, wonderdraftUserData: u } });
    expect(r.install).toBeNull(); expect(r.userData).toBeNull();
    expect(r.rejected.map(x => [x.kind, x.origin])).toEqual([['install', 'config'], ['userData', 'config']]);
  });

  it('retains the native scan policy, including refusal to scan Windows mounts', async () => {
    const f = await fixture();
    const mount = path.join(f.base, 'mount');
    const i = await install(path.join(mount, 'install'));
    const u = await data(path.join(mount, 'user'));
    await fs.writeFile(path.join(u, 'config.ini'), '');
    const r = await resolveRoots({ env: f.env, config: {}, home: f.home, mounts: [mount], scan: true });
    if (windows) {
      expect(r).toEqual({ install: null, userData: null, rejected: [], alsoFound: [] });
    } else {
      expect(r.install).toEqual({ path: i, origin: 'scan' });
      expect(r.userData).toEqual({ path: u, origin: 'scan' });
    }
  });

  it.skipIf(!windows)('uses ProgramFiles and APPDATA ahead of later Windows conventional roots', async () => {
    const f = await fixture();
    const program = path.join(f.base, 'Program Files'), local = path.join(f.base, 'Local');
    const i = await install(path.join(program, 'Wonderdraft'));
    await install(f.conventionalInstall);
    await install(path.join(local, 'Programs', 'Wonderdraft'));
    const u = await data(f.conventionalData); await data(path.join(local, 'Wonderdraft'));
    const r = await resolveRoots({ env: { ...f.env, ProgramFiles: program, LOCALAPPDATA: local }, config: {}, home: f.home });
    expect(r.install).toEqual({ path: i, origin: 'conventional' });
    expect(r.userData).toEqual({ path: u, origin: 'conventional' });
    expect(r.alsoFound.map(x => x.path)).toEqual([f.conventionalInstall, path.join(local, 'Programs', 'Wonderdraft'), path.join(local, 'Wonderdraft')]);
  });
});
