import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const cwd = fileURLToPath(new URL('../../', import.meta.url));
async function cli(args: string[]) {
  try {
    const { stdout, stderr } = await run(process.execPath, ['scripts/check-map-assets.ts', ...args], { cwd, timeout: 15000 });
    return { exit: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code?: unknown; stdout?: string; stderr?: string };
    return { exit: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}
describe('portable map checker CLI syntax only', () => {
  it('prints standalone help without selected files or native setup', async () => {
    const r = await cli(['--help']);
    expect(r.exit).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout?.trim()).toBe('usage: node scripts/check-map-assets.ts --config <config-file> --map <map-file>');
  });
  it.each([
    [], ['--config', 'missing.json'], ['--config', 'missing.json', '--map'],
    ['--config', 'missing.json', '--map', 'missing.wonderdraft_map', 'extra'],
    ['--config', 'missing.json', '--config', 'missing.wonderdraft_map'],
    ['--unknown', 'x', '--map', 'missing.wonderdraft_map'], ['--help', '--config', 'missing.json', '--map'],
  ])('refuses malformed argument vector %j with opaque usage output', async (...args) => {
    const r = await cli(args);
    expect(r.exit).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr?.trim()).toBe('{"ok":false,"error":"USAGE"}');
  });
});
