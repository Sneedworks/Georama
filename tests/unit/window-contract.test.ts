// Regression test for the window.georama contract that tests/e2e/windows-launch.mjs asserts
// on a real Windows run (line 88: Object.keys(window.georama) must be ['getAppInfo']; line 91:
// the object is frozen). The Windows job cannot run on Linux, so this runs the preload itself
// with the 'electron' module replaced by a recorder, under the same env the Windows test sets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({
  exposed: new Map<string, unknown>(),
}));

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, api: unknown) => {
      bridge.exposed.set(name, api);
    },
  },
  ipcRenderer: {
    invoke: () => Promise.resolve(undefined),
  },
}));

describe('preload: window.georama contract (windows-launch.mjs:88-91)', () => {
  beforeEach(() => {
    bridge.exposed.clear();
    vi.resetModules();
    vi.stubEnv('GEORAMA_E2E', '1');
    vi.stubEnv('GEORAMA_DEVTOOLS', '0');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('exposes exactly getAppInfo on window.georama, and freezes it', async () => {
    await import('../../electron/preload.ts');
    const api = bridge.exposed.get('georama');
    expect(api).toBeDefined();
    expect(Object.keys(api as object)).toEqual(['getAppInfo']);
    expect(Object.isFrozen(api)).toBe(true);
  });
});
