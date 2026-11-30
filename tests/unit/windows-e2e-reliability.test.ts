import { describe, expect, it } from 'vitest';
import { observeOwnedProcesses, remainingOwnedProcesses } from '../e2e/windows-process-tree.mjs';
import { waitForEditorReady } from '../e2e/windows-editor-ready.mjs';

const p = (pid: number, parent: number, created: number, profile = false) => ({ pid, parent, created, profile });
describe('Windows test process identities', () => {
  it('includes nested descendants and profile-marked orphans, not unrelated Electron instances', () => {
    const root = p(10, 1, 100);
    const rows = [p(12, 11, 120), p(13, 99, 125, true), p(11, 10, 110), root, p(20, 1, 90)];
    const owned = observeOwnedProcesses(rows, root, []);
    expect(owned.map(x => x.pid).sort()).toEqual([10, 11, 12, 13]);
  });
  it('keeps observed children after their parents exit, but ignores recycled PIDs', () => {
    const root = p(10, 1, 100);
    const previous = [root, p(11, 10, 110), p(12, 11, 120)];
    const rows = [p(10, 1, 500), p(11, 10, 510), p(12, 11, 120), p(13, 12, 130)];
    const owned = observeOwnedProcesses(rows, root, previous);
    expect(remainingOwnedProcesses(rows, owned).map(x => x.pid).sort()).toEqual([12, 13]);
  });
  it('does not follow a dead parent PID into a new unrelated process tree', () => {
    const root = p(10, 1, 100);
    const rows = [p(10, 1, 500), p(11, 10, 510), p(20, 10, 90)];
    expect(remainingOwnedProcesses(rows, observeOwnedProcesses(rows, root, [root]))).toEqual([]);
  });
});
describe('Windows editor readiness', () => {
  it('waits for complete editor and working preload rather than target discovery', async () => {
    let calls = 0;
    const child = { exitCode: null, signalCode: null };
    await waitForEditorReady({ evaluate: async () => ++calls >= 3 }, child, { timeoutMs: 500, intervalMs: 1 });
    expect(calls).toBe(4);
  });
  it('allows a transient navigation context replacement, but checks liveness after evaluation', async () => {
    let calls = 0;
    const child = { exitCode: null as number | null, signalCode: null };
    await waitForEditorReady({ evaluate: async () => {
      if (++calls === 1) throw new Error('Execution context was destroyed');
      return true;
    } }, child, { timeoutMs: 500, intervalMs: 1 });
    expect(calls).toBe(3);
    await expect(waitForEditorReady({ evaluate: async () => {
      child.exitCode = 1;
      return true;
    } }, child, { timeoutMs: 500, intervalMs: 1 })).rejects.toThrow(/exited/);
  });

  it('recovers from a slow document probe within the overall deadline', async () => {
    let calls = 0;
    const child = { exitCode: null, signalCode: null };
    await waitForEditorReady({ evaluate: async () => {
      if (++calls === 1) throw new Error('Runtime.evaluate timed out');
      return true;
    } }, child, { timeoutMs: 500, intervalMs: 1 });
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it('does not repeat a timed-out preload IPC request', async () => {
    let ipc = 0;
    const child = { exitCode: null, signalCode: null };
    await expect(waitForEditorReady({ evaluate: async (expression) => {
      if (expression.includes('await window.georama.getAppInfo()')) {
        ipc++;
        throw new Error('Runtime.evaluate timed out');
      }
      return true;
    } }, child, { timeoutMs: 500, intervalMs: 1 })).rejects.toThrow(/preload IPC.*timed out/i);
    expect(ipc).toBe(1);
  });

  it('bounds repeated document response timeouts and never issues IPC', async () => {
    let ipc = 0;
    const child = { exitCode: null, signalCode: null };
    await expect(waitForEditorReady({ evaluate: async (expression) => {
      if (expression.includes('await window.georama.getAppInfo()')) ipc++;
      throw new Error('Runtime.evaluate timed out');
    } }, child, { timeoutMs: 30, intervalMs: 2 })).rejects.toThrow(/not ready.*Runtime.evaluate timed out/);
    expect(ipc).toBe(0);
  });
  it('rejects an invalid IPC result', async () => {
    const child = { exitCode: null, signalCode: null };
    await expect(waitForEditorReady({ evaluate: async expression => !expression.includes('await window.georama.getAppInfo()') }, child, { timeoutMs: 500, intervalMs: 1 })).rejects.toThrow(/unexpected application information/);
  });
  it('fails early when Electron exits instead of treating a blank page as ready', async () => {
    const child = { exitCode: 1, signalCode: null };
    await expect(waitForEditorReady({ evaluate: async () => true }, child, { timeoutMs: 500, intervalMs: 1 })).rejects.toThrow(/exited/);
  });
  it('does not retry a dead debugger or accept a permanently unready renderer', async () => {
    const child = { exitCode: null, signalCode: null };
    await expect(waitForEditorReady({ evaluate: async () => { throw new Error('Debugger connection closed'); } }, child, { timeoutMs: 500, intervalMs: 1 })).rejects.toThrow(/Debugger connection closed/);
    await expect(waitForEditorReady({ evaluate: async () => false }, child, { timeoutMs: 15, intervalMs: 1 })).rejects.toThrow(/not ready/);
  });
});
