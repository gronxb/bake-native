import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildTargets } from '../src/build.ts';
import { aotCommand, checkCommand } from '../src/check-command.ts';

vi.mock('../src/build.ts', () => ({ buildTargets: vi.fn() }));

let root: string;
const out: string[] = [];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bake-check-command-'));
  out.length = 0;
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  rmSync(root, { recursive: true, force: true });
});

const run = async (ok: boolean) => {
  vi.mocked(buildTargets).mockResolvedValue({
    ok,
    targets: { ios: { ok, ms: 1, dir: '/out/ios', entry: '/out/ios/app.js', diagnostics: ok ? [] : ['no'] } },
    diagnostics: [],
    compiled: '',
    compileMs: 0,
  });
  await checkCommand({
    root,
    targets: ['ios'],
    json: true,
    locales: ['en'],
    intl: ['Locale'],
    config: null,
    from: 'x',
  });
  return vi.mocked(buildTargets).mock.lastCall![0];
};

test('bake check gives the build the `intl` list, and no compiler: it stops after the checks', async () => {
  expect(await run(true)).toMatchObject({ root, locales: ['en'], intl: ['Locale'], checkOnly: true, hermesc: null });
  expect(process.exitCode).toBe(0);
  // Nothing was written, so no path of the temporary folder is reported.
  expect(out.join('')).not.toContain('/out/ios');
});

test('bake check ends with exit code 1 when a target fails', async () => {
  await run(false);
  expect(process.exitCode).toBe(1);
});

test('bake check --aot has nothing to check in a React app, and refuses a folder that is not there', async () => {
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/App.tsx'), 'export default () => null;');
  await aotCommand({ root, renderer: 'react', json: true });
  expect(JSON.parse(out.join(''))).toMatchObject({ ok: true, skipped: true, renderer: 'react' });
  await expect(aotCommand({ root: join(root, 'missing') })).rejects.toThrow('Project directory not found');
});
