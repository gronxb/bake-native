import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { desktopDisplayName, desktopLaunch } from '../src/desktop-launch.ts';

test('desktopDisplayName is app.name, else the package name in Title Case', () => {
  assert.equal(desktopDisplayName('Receipts', 'receipts-app'), 'Receipts');
  assert.equal(desktopDisplayName(undefined, 'receipts-app'), 'Receipts App');
  assert.equal(desktopDisplayName('  ', '@acme/feat-react'), 'Feat React');
  assert.equal(desktopDisplayName(undefined, undefined), undefined);
  assert.equal(desktopDisplayName(undefined, '@acme/'), undefined);
});

test('desktopLaunch gives the host the bundle, the dev server and the app name as window title', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-launch-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'app.hbc'), '');
  const { args, env } = desktopLaunch({
    dir,
    build: 3,
    address: '127.0.0.1:5180',
    title: 'Receipts',
    env: { PATH: 'x' },
    extraEnv: { BAKE_PLUGIN: 'p.dll', SKIPPED: undefined },
  });
  assert.deepEqual(args, ['--bundle', join(dir, 'app.hbc'), '--dev-server', '127.0.0.1:5180', '--title', 'Receipts']);
  assert.deepEqual(env, {
    PATH: 'x',
    BAKE_BUNDLE: resolve(dir),
    BAKE_DEV_SERVER: '127.0.0.1:5180',
    BAKE_DEV_BUILD: '3',
    BAKE_PLUGIN: 'p.dll',
  });
  assert.deepEqual(desktopLaunch({ dir, build: 1, address: undefined, title: undefined, env: {} }).args, [
    '--bundle',
    join(dir, 'app.hbc'),
  ]);
});
