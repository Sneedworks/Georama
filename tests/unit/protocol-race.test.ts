// Issue #5, criterion 2: a concurrent rename or symlink swap cannot make an out-of-root body come back.
// Deterministic: each swap runs inside a hooked open(), which is the window between the realpath
// containment check and the open in handleAppRequest (electron/protocol.ts). Node-only; no window.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

vi.mock('electron', () => ({app: {}, protocol: {}, session: {defaultSession: {}}}));
vi.mock('node:fs/promises', async original => {
  const actual = await original<typeof import('node:fs/promises')>();
  return {...actual, open: vi.fn(actual.open), readlink: vi.fn(actual.readlink)};
});

import { handleAppRequest } from '../../electron/protocol.ts';

type FsPromises = typeof import('node:fs/promises');
type OpenFn = FsPromises['open'];
type ReadlinkFn = FsPromises['readlink'];
const openMock = vi.mocked(fs.open) as unknown as {
  mockImplementation(impl: OpenFn): void;
  mockImplementationOnce(impl: OpenFn): void;
};
const readlinkMock = vi.mocked(fs.readlink) as unknown as {
  mockImplementation(impl: ReadlinkFn): void;
  mockImplementationOnce(impl: ReadlinkFn): void;
};

let actual: FsPromises;
let temp: string;
let root: string;
let outside: string;

const get = (pathname: string) =>
  handleAppRequest({url: 'georama://app' + pathname, method: 'GET', headers: new Headers()}, root);

// The attacker's move: the in-root directory becomes a symlink to a directory outside the root.
async function swapParentToOutside(): Promise<void> {
  await fs.rename(path.join(root, 'sub'), path.join(root, 'sub-away'));
  await fs.symlink(outside, path.join(root, 'sub'));
}

// The attacker's move on the file itself: the in-root file becomes a symlink to an outside file.
async function swapFileToOutside(): Promise<void> {
  await fs.rm(path.join(root, 'sub', 'asset.js'));
  await fs.symlink(path.join(outside, 'asset.js'), path.join(root, 'sub', 'asset.js'));
}

beforeEach(async () => {
  actual = await vi.importActual<FsPromises>('node:fs/promises');
  openMock.mockImplementation(actual.open);
  readlinkMock.mockImplementation(actual.readlink);
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'georama-race-'));
  root = path.join(temp, 'renderer');
  outside = path.join(temp, 'outside');
  await fs.mkdir(path.join(root, 'sub'), {recursive: true});
  await fs.mkdir(outside);
  await fs.writeFile(path.join(root, 'sub', 'asset.js'), 'INSIDE');
  await fs.writeFile(path.join(outside, 'asset.js'), 'OUTSIDE_SECRET');
});

afterEach(async () => {
  await fs.rm(temp, {recursive: true, force: true});
});

// Descriptors this process holds (Linux /proc). Equal counts before and after a request show it left no handle.
const openDescriptors = (): number => readdirSync('/proc/self/fd').length;

// A read that never returns must fail the test, not hang it.
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`request still pending after ${ms} ms`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

describe('issue #5 criterion 2: rename and symlink swaps cannot return an out-of-root body', () => {
  it('control: an unswapped in-root file is served', async () => {
    const response = await get('/sub/asset.js');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('INSIDE');
  });

  it('a parent directory swapped to an outside symlink, after the containment check and before the open, returns no outside body', async () => {
    let swapped = false;
    openMock.mockImplementationOnce(async (...args) => {
      await swapParentToOutside();
      swapped = true;
      return actual.open(...args);
    });
    const response = await get('/sub/asset.js');
    const body = await response.text();
    expect(swapped).toBe(true);
    expect(response.status).toBe(403);
    expect(body).toBe('');
  });

  it('a file swapped to an outside symlink after the check and before the open is refused', async () => {
    let swapped = false;
    openMock.mockImplementationOnce(async (...args) => {
      await swapFileToOutside();
      swapped = true;
      return actual.open(...args);
    });
    const response = await get('/sub/asset.js');
    expect(swapped).toBe(true);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });

  it('a parent swap after the open leaves the read on the opened file', async () => {
    let swapped = false;
    openMock.mockImplementationOnce(async (...args) => {
      const handle = await actual.open(...args);
      await swapParentToOutside();
      swapped = true;
      return handle;
    });
    const response = await get('/sub/asset.js');
    expect(swapped).toBe(true);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('INSIDE');
  });

  it('a parent swap after the metadata inspection leaves the read on the opened file', async () => {
    let swapped = false;
    openMock.mockImplementationOnce(async (...args) => {
      const handle = await actual.open(...args);
      const realStat = handle.stat.bind(handle);
      handle.stat = (async () => {
        const metadata = await realStat();
        await swapParentToOutside();
        swapped = true;
        return metadata;
      }) as typeof handle.stat;
      return handle;
    });
    const response = await get('/sub/asset.js');
    expect(swapped).toBe(true);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('INSIDE');
  });

  it('a parent swapped to a sibling directory whose name starts with the root name is refused (the prefix check needs the separator)', async () => {
    const sibling = path.join(temp, 'renderer-evil');
    await fs.mkdir(sibling);
    await fs.writeFile(path.join(sibling, 'asset.js'), 'PREFIX_SECRET');
    let swapped = false;
    openMock.mockImplementationOnce(async (...args) => {
      await fs.rename(path.join(root, 'sub'), path.join(root, 'sub-away'));
      await fs.symlink(sibling, path.join(root, 'sub'));
      swapped = true;
      return actual.open(...args);
    });
    const response = await get('/sub/asset.js');
    const body = await response.text();
    expect(swapped).toBe(true);
    expect(response.status).toBe(403);
    expect(body).toBe('');
  });

  it('a request whose pathname is // resolves to the root directory: 404, not a descriptor refusal (pins the root-equality clause)', async () => {
    const response = await get('//');
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });

  it('refuses with 403 when the descriptor path cannot be read (no /proc): fail closed', async () => {
    readlinkMock.mockImplementationOnce(async () => {
      throw Object.assign(new Error('no /proc'), {code: 'ENOENT'});
    });
    const response = await get('/sub/asset.js');
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('');
  });

  it('a regular file swapped to a FIFO before the open returns at once with no body and leaves no descriptor (issue #5 suggested criterion 4)', async () => {
    let swapped = false;
    openMock.mockImplementationOnce(async (...args) => {
      await fs.rm(path.join(root, 'sub', 'asset.js'));
      execFileSync('mkfifo', [path.join(root, 'sub', 'asset.js')]);
      swapped = true;
      return actual.open(...args);
    });
    const before = openDescriptors();
    const response = await within(get('/sub/asset.js'), 3000);
    const body = await response.text();
    expect(swapped).toBe(true);
    expect(response.status).toBe(404);
    expect(body).toBe('');
    expect(openDescriptors()).toBe(before);
  });

  it('a parent swapped to /dev before the open cannot serve a device node: 403, promptly, no descriptor left (issue #5 suggested criterion 4)', async () => {
    await fs.writeFile(path.join(root, 'sub', 'null'), 'INSIDE_NULL');
    let swapped = false;
    openMock.mockImplementationOnce(async (...args) => {
      await fs.rename(path.join(root, 'sub'), path.join(root, 'sub-away'));
      await fs.symlink('/dev', path.join(root, 'sub'));
      swapped = true;
      return actual.open(...args);
    });
    const before = openDescriptors();
    const response = await within(get('/sub/null'), 3000);
    const body = await response.text();
    expect(swapped).toBe(true);
    expect(response.status).toBe(403);
    expect(body).toBe('');
    expect(openDescriptors()).toBe(before);
  });
});
