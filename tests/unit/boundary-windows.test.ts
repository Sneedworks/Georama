import { describe, expect, it } from 'vitest';
import { selectOwnedListeners, assertInspectorListeners } from '../e2e/boundary-windows.mjs';

describe('Windows boundary listener observations', () => {
  const owners = [{ pid: 10 }, { pid: 11 }];
  const row = (pid: number, address: string, port: number, protocol = 'TCP') => ({ pid, address, port, protocol });
  it('includes owned IPv4, IPv6 and UDP listeners but not unrelated processes', () => {
    expect(selectOwnedListeners([row(10,'127.0.0.1',3000),row(11,'::',4000,'UDP'),row(99,'0.0.0.0',5000)], owners))
      .toEqual([row(10,'127.0.0.1',3000),row(11,'::',4000,'UDP')]);
  });
  it('requires exactly the requested TCP loopback inspector ports', () => {
    expect(() => assertInspectorListeners([row(10,'127.0.0.1',3000),row(11,'127.0.0.1',4000)], [4000,3000])).not.toThrow();
    for (const rows of [
      [row(10,'127.0.0.1',3000)],
      [row(10,'0.0.0.0',3000),row(11,'127.0.0.1',4000)],
      [row(10,'127.0.0.1',3000),row(11,'127.0.0.1',4001)],
      [row(10,'127.0.0.1',3000),row(11,'127.0.0.1',4000,'UDP')],
      [row(10,'127.0.0.1',3000),row(11,'127.0.0.1',4000),row(11,'::1',5000)],
    ]) expect(() => assertInspectorListeners(rows,[3000,4000])).toThrow();
  });
});
