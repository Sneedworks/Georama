import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
import { spawn } from 'node:child_process';

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

describe('Windows native helper configuration', () => {
  it('fails closed before trusted startup binds a helper location', async () => {
    const { readWindowsAsset } = await import('../../electron/assets/windows-read.ts');
    expect(await readWindowsAsset('C:\\assets', 'pack/tree.png', 8)).toEqual({ error: 'IO' });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('refuses relative installation roots and rejects rebinding', async () => {
    const { configureWindowsAssetHelper } = await import('../../electron/assets/windows-read.ts');
    expect(() => configureWindowsAssetHelper('relative/checkout')).toThrow();
    const root = fileURLToPath(new URL('../../', import.meta.url));
    expect(() => configureWindowsAssetHelper(root)).not.toThrow();
    expect(() => configureWindowsAssetHelper(root)).toThrow('already configured');
  });

  it.skipIf(process.platform !== 'win32')('rejects installation roots relative to the current drive', async () => {
    const { configureWindowsAssetHelper } = await import('../../electron/assets/windows-read.ts');
    expect(() => configureWindowsAssetHelper('\\assets')).toThrow();
    expect(() => configureWindowsAssetHelper('/assets')).toThrow();
    expect(() => configureWindowsAssetHelper('C:\\assets')).not.toThrow();
  });

  it.skipIf(process.platform !== 'win32')('accepts a fully qualified UNC installation root', async () => {
    const { configureWindowsAssetHelper } = await import('../../electron/assets/windows-read.ts');
    expect(() => configureWindowsAssetHelper('\\\\server\\share\\app')).not.toThrow();
  });
});
