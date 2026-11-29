import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAssetFile } from '../../electron/assets/open.ts';
import { configureWindowsAssetHelper } from '../../electron/assets/windows-read.ts';

// Observe the real child returned by the bridge; never substitute a fake reader,
// delay its output, or change its sharing flags.
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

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
  vi.mocked(spawn).mockClear();
});

async function fixture() {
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
  return { root, outside, pack, parked };
}

const refusalCodes = ['PATH', 'MISSING', 'IO'];
const blockedCodes = ['EACCES', 'EPERM', 'EBUSY', 'ENOTEMPTY', 'EEXIST'];

function childStillLive(child: ReturnType<typeof spawn>): boolean {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return false;
  try {
    // Signal zero checks existence only. In addition to the bridge promise and
    // Node's exit observation, sample the actual process at junction completion.
    process.kill(child.pid, 0);
    return true;
  } catch (error) {
    if (['ESRCH', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw error;
  }
}

describe.skipIf(process.platform !== 'win32')('Windows adversarial asset open and substitution', () => {
  it('reads an ordinary inside-root asset without a concurrent replacement (positive control)', async () => {
    const { root } = await fixture();
    expect(new TextDecoder().decode(await readAssetFile(root, 'pack/leaf.png', 32))).toBe('INSIDE');
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('never yields outside-root contents during observed junction replacement', async ({ skip }) => {
    const { root, outside, pack, parked } = await fixture();
    let overlap = 0;
    let blocked = 0;
    let blockedWhileLive = 0;
    let late = 0;
    let insideReads = 0;
    let refused = 0;

    // Multiple bounded attempts sample both startup and later scheduling.
    // A successful rename alone is not evidence of a completed substitution.
    for (let round = 0; round < 24; round++) {
      vi.mocked(spawn).mockClear();
      const start = performance.now();
      let settledAt: number | undefined;
      let exitAt: number | undefined;
      let renameAt: number | undefined;
      let junctionAt: number | undefined;
      let renamed = false;
      let installed = false;
      let classification = 'not-observed';
      const attempt = readAssetFile(root, 'pack/leaf.png', 32).then(
        (bytes) => { settledAt = performance.now(); return { bytes, error: undefined }; },
        (error: { code?: string }) => { settledAt = performance.now(); return { bytes: undefined, error }; },
      );
      try {
        expect(spawn).toHaveBeenCalledTimes(1);
        const child = vi.mocked(spawn).mock.results[0].value;
        expect(child.pid).toBeDefined();
        child.once('exit', () => { exitAt = performance.now(); });
        if (round >= 16) await delay(1 + (round % 3));

        try {
          await fs.rename(pack, parked);
          renamed = true;
          renameAt = performance.now();
        } catch (error) {
          expect(blockedCodes).toContain((error as NodeJS.ErrnoException).code);
          blocked++;
          const live = settledAt === undefined && childStillLive(child);
          if (live) blockedWhileLive++;
          classification = live ? 'rename-blocked-live' : 'rename-blocked-unobserved';
        }
        if (renamed) {
          // Junction creation failure is a fixture failure, not a successful race.
          await fs.symlink(outside, pack, 'junction');
          installed = true;
          junctionAt = performance.now();
          // No additional awaited filesystem operation before this sample.
          // An observed overlap requires installation before public read settlement
          // AND a live native process. This does not locate a particular syscall.
          const live = settledAt === undefined && childStillLive(child);
          if (live) { overlap++; classification = 'junction-installed-live'; }
          else { late++; classification = 'junction-installed-no-observed-overlap'; }
        }
      } finally {
        // Keep a successful junction in place until the public read settles.
        const result = await attempt;
        try {
          if (result.bytes !== undefined) {
            expect(new TextDecoder().decode(result.bytes)).toBe('INSIDE');
            insideReads++;
          } else {
            expect(refusalCodes).toContain(result.error?.code);
            refused++;
          }
          if (renamed) {
            expect(await fs.readFile(path.join(parked, 'leaf.png'), 'utf8')).toBe('INSIDE');
          }
          if (installed) {
            expect((await fs.lstat(pack)).isSymbolicLink()).toBe(true);
            expect(await fs.realpath(pack)).toBe(await fs.realpath(outside));
            expect(await fs.readFile(path.join(pack, 'leaf.png'), 'utf8')).toBe('OUTSIDE-SECRET');
          }
        } finally {
          if (renamed) {
            if (installed) await fs.rm(pack, { recursive: true, force: true });
            await fs.rename(parked, pack);
          }
        }
      }
      const elapsed = (value: number | undefined) => value === undefined ? null : Number((value - start).toFixed(3));
      console.log('ASSET_RACE_ROUND ' + JSON.stringify({
        round, classification, renameMs: elapsed(renameAt), junctionMs: elapsed(junctionAt),
        exitObservedMs: elapsed(exitAt), settledMs: elapsed(settledAt),
      }));
    }
    expect(insideReads + refused).toBe(24);
    expect(overlap + late + blocked).toBe(24);
    expect(await fs.readFile(path.join(outside, 'leaf.png'), 'utf8')).toBe('OUTSIDE-SECRET');
    console.log('ASSET_RACE_EVIDENCE ' + JSON.stringify({
      rounds: 24, overlap, blocked, blockedWhileLive, late, insideReads, refused,
      coverage: overlap > 0 ? 'OBSERVED' : 'INCONCLUSIVE',
    }));
    if (overlap === 0) {
      skip(true, 'INCONCLUSIVE: no completed junction installation observed while the public read and real native process were live');
    }
  }, 90_000);
});
