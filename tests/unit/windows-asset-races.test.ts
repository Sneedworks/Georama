import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readAssetFile } from '../../electron/assets/open.ts';
import { configureWindowsAssetHelper } from '../../electron/assets/windows-read.ts';

const fixtures: string[] = [];
beforeAll(async () => {
  if (process.platform === 'win32') {
    const checkoutRoot = fileURLToPath(new URL('../../', import.meta.url));
    configureWindowsAssetHelper(checkoutRoot);
    await fs.access(path.join(checkoutRoot, 'out', 'windows', 'georama-win-asset-read.exe'));
  }
});
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fs.rm(fixture, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

describe.skipIf(process.platform !== 'win32')('Windows adversarial asset open and substitution', () => {
  it('never yields outside-root contents while a directory is replaced by a junction', async () => {
    // Use the actual temporary directory, not a possible runner junction alias;
    // the adversarial test substitutes its own explicitly created junction.
    const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'georama-asset-race-')));
    fixtures.push(base);
    const root = path.join(base, 'root');
    const outside = path.join(base, 'outside');
    const pack = path.join(root, 'pack');
    const parked = path.join(base, 'parked');
    await fs.mkdir(pack, { recursive: true });
    await fs.mkdir(outside);
    await fs.writeFile(path.join(pack, 'leaf.png'), 'INSIDE');
    await fs.writeFile(path.join(outside, 'leaf.png'), 'OUTSIDE-SECRET');

    let insideReads = 0;
    // Round zero is a positive control: complete the read before replacement.
    // The remaining twelve rounds race the read against directory replacement.
    for (let round = 0; round < 13; round++) {
      const attempt = readAssetFile(root, 'pack/leaf.png', 32)
        .then((bytes) => ({ bytes, error: undefined }), (error: { code?: string }) => ({ bytes: undefined, error }));
      if (round === 0) await attempt;
      let renamed = false;
      try {
        try {
          await fs.rename(pack, parked);
          renamed = true;
          expect(await fs.readFile(path.join(parked, 'leaf.png'), 'utf8')).toBe('INSIDE');
          await fs.symlink(outside, pack, 'junction');
          expect((await fs.lstat(pack)).isSymbolicLink()).toBe(true);
        } catch (error) {
          // An already-held no-delete-share handle should block replacement.
          expect(['EACCES', 'EPERM', 'EBUSY', 'ENOTEMPTY', 'EEXIST']).toContain(
            (error as NodeJS.ErrnoException).code,
          );
        }
      } finally {
        // Keep the substituted junction in place until the attempt completes.
        await attempt;
        if (renamed) {
          await fs.rm(pack, { recursive: true, force: true });
          await fs.rename(parked, pack);
        }
      }
      const result = await attempt;
      if (result.bytes !== undefined) {
        expect(new TextDecoder().decode(result.bytes)).toBe('INSIDE');
        insideReads++;
      } else {
        expect(['PATH', 'MISSING', 'IO']).toContain(result.error?.code);
      }
    }
    expect(insideReads).toBeGreaterThan(0);
    expect(await fs.readFile(path.join(outside, 'leaf.png'), 'utf8')).toBe('OUTSIDE-SECRET');
  }, 35_000);
});
