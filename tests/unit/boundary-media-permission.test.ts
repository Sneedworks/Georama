import { describe, expect, it, vi } from 'vitest';
import { probeMediaPermission } from '../e2e/boundary-media-permission.mjs';

describe('bounded media permission probe', () => {
  it('observes a delayed rejection beyond the old 500 ms timeout', async () => {
    vi.useFakeTimers();
    try {
      const result = probeMediaPermission({
        getUserMedia: () => new Promise((_, reject) => setTimeout(() => reject(new Error('Permission denied')), 750)),
      }, { video: true });
      await vi.advanceTimersByTimeAsync(750);
      expect(await result).toEqual({ error: 'Error: Permission denied' });
    } finally { vi.useRealTimers(); }
  });
  it('never treats a pending request as a denial and stops a late granted stream', async () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const result = probeMediaPermission({
        getUserMedia: () => new Promise(resolve => setTimeout(() => resolve({ getTracks: () => [{ stop }] }), 200)),
      }, { audio: true }, 100);
      await vi.advanceTimersByTimeAsync(100);
      expect(await result).toEqual({ timeout: true });
      await vi.advanceTimersByTimeAsync(100);
      expect(stop).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('reports granted access as ALLOWED and releases every track', async () => {
    const stops = [vi.fn(), vi.fn()];
    const result = await probeMediaPermission({
      getUserMedia: async () => ({ getTracks: () => stops.map(stop => ({ stop })) }),
    }, { video: true });
    expect(result).toBe('ALLOWED');
    for (const stop of stops) expect(stop).toHaveBeenCalledOnce();
  });
  it('never disguises granted access as denial when track cleanup fails', async () => {
    const stop = vi.fn();
    const result = await probeMediaPermission({
      getUserMedia: async () => ({ getTracks: () => [{ stop: () => { throw new Error('stop failed'); } }, { stop }] }),
    }, { video: true });
    expect(result).toBe('ALLOWED');
    expect(stop).toHaveBeenCalledOnce();
  });
  it('uses the same bounded probe after serialization into the external fixture', async () => {
    const fixtureProbe = Function('return (' + probeMediaPermission.toString() + ')')() as typeof probeMediaPermission;
    expect(await fixtureProbe({ getUserMedia: async () => { throw new Error('Permission denied'); } }, { audio: true }))
      .toEqual({ error: 'Error: Permission denied' });
  });
});
