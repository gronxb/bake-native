import assert from 'node:assert/strict';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { desktopBundleDir, desktopBundlePlugin, desktopLaunchArgs, desktopLaunchFile } from './desktop-launch.ts';

const e2eRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = resolve(e2eRoot, '../..');

test('each desktop platform has its own launch file under .e2e/desktop', () => {
  // `null`: no stage directory, whatever this machine's checkout would get.
  assert.equal(desktopLaunchFile('macos', null, {}), join(resolve(e2eRoot), '.e2e', 'desktop', 'macos.args.json'));
  assert.equal(desktopLaunchFile('windows', null, {}), join(resolve(e2eRoot), '.e2e', 'desktop', 'windows.args.json'));
  assert.ok(isAbsolute(desktopLaunchFile('macos', null, {})));
});

test('E2E_DESKTOP_RUN gives a run its own launch file', () => {
  assert.equal(
    desktopLaunchFile('windows', null, { E2E_DESKTOP_RUN: 'shard-2' }),
    join(resolve(e2eRoot), '.e2e', 'desktop', 'windows.shard-2.args.json'),
  );
  assert.equal(
    desktopLaunchFile('macos', '/stage/checkout', { E2E_DESKTOP_RUN: 'a' }),
    join('/stage/checkout', 'macos.a.args.json'),
  );
  assert.throws(() => desktopLaunchFile('macos', null, { E2E_DESKTOP_RUN: '../x' }), /E2E_DESKTOP_RUN/);
});

test('a staged platform has its launch file in the stage directory', () => {
  assert.equal(desktopLaunchFile('macos', '/stage/checkout', {}), join('/stage/checkout', 'macos.args.json'));
});

test('a launch names the bundle it is given in place of the built one', () => {
  const args = desktopLaunchArgs('macos', { example: 'examples/app', screen: 'a' }, '/stage/bundles/examples__app');
  assert.deepEqual(args.slice(0, 2), ['--bundle', '/stage/bundles/examples__app']);
  assert.deepEqual(args.slice(-2), ['--screen', 'a']);
});

test('the bundle is the default output of bake build for that platform', () => {
  assert.equal(desktopBundleDir('examples/router', 'macos'), join(repoRoot, 'examples', 'router', 'dist', 'mac'));
  assert.equal(
    desktopBundleDir('tests/registry-modules', 'windows'),
    join(repoRoot, 'tests', 'registry-modules', 'dist', 'windows'),
  );
});

test('a plain launch names the bundle and the scenario window', () => {
  assert.deepEqual(desktopLaunchArgs('macos', { example: 'examples/app' }), [
    '--bundle',
    join(repoRoot, 'examples', 'app', 'dist', 'mac'),
    '--width',
    '402',
    '--height',
    '874',
  ]);
});

test('screen, params and a fresh state follow the window size', () => {
  const args = desktopLaunchArgs('windows', {
    example: 'examples/scheme-auth',
    screen: '/thread/42',
    params: { tab: 'files', title: "it's 100% (ok)" },
    clearState: true,
  });
  assert.deepEqual(args.slice(2), [
    '--width',
    '402',
    '--height',
    '874',
    '--screen',
    '/thread/42',
    '--params',
    '{"tab":"files","title":"it\'s 100% (ok)"}',
    '--fresh-state',
  ]);
  assert.equal(args[1], join(repoRoot, 'examples', 'scheme-auth', 'dist', 'windows'));
});

test('empty params and a false clearState add nothing', () => {
  const args = desktopLaunchArgs('macos', { example: 'examples/app', params: {}, clearState: false, screen: '' });
  assert.equal(args.length, 6);
});

test('the launch file is a JSON array of strings, the format --args-file reads', () => {
  const args = desktopLaunchArgs('macos', { example: 'examples/app', params: { a: '1' } });
  const reread = JSON.parse(JSON.stringify(args));
  assert.ok(Array.isArray(reread) && reread.every((arg) => typeof arg === 'string'));
  assert.ok(!reread.includes('--args-file'));
});

test('a bundle with a native module plugin hands it to the host, under the file name each host loads', () => {
  const seen: string[] = [];
  const has = (path: string) => (seen.push(path), true);
  assert.equal(desktopBundlePlugin('macos', '/b', has), join('/b', 'libBakeAppModules.dylib'));
  assert.equal(desktopBundlePlugin('windows', '/b', has), join('/b', 'bake_app_modules.dll'));
  assert.equal(desktopBundlePlugin('macos', '/b', () => false), undefined);
  assert.deepEqual(seen, [join('/b', 'libBakeAppModules.dylib'), join('/b', 'bake_app_modules.dll')]);

  const args = desktopLaunchArgs('macos', { example: 'examples/app', screen: 'a' }, '/b', '/b/plugin.dylib');
  assert.deepEqual(args.slice(-4), ['--screen', 'a', '--plugin', '/b/plugin.dylib']);
});

test('a platform without a desktop host is refused', () => {
  for (const platform of ['web', 'ios', 'android', 'linux']) {
    assert.throws(() => desktopLaunchFile(platform as never), /not a desktop platform/);
    assert.throws(() => desktopBundleDir('examples/app', platform as never), /not a desktop platform/);
    assert.throws(() => desktopLaunchArgs(platform as never, { example: 'examples/app' }), /not a desktop platform/);
  }
  assert.throws(() => desktopBundleDir('', 'macos'), /example directory is required/);
});
