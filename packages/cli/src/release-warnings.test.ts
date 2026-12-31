import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUNTIME_PROVIDES } from '@bake-native/compiler';
import { onTestFinished, test, vi } from 'vitest';
import { releaseCommand } from '../cli/release.ts';
import { hostSupplied, missingViews, packagedTarget, releaseWarnings } from './release-warnings.ts';

test('a permission that an unclear call may need is named when the package does not have it', () => {
  const bundle = { unclearPermissions: ['camera', 'microphone'] };
  const [warning, ...more] = releaseWarnings(bundle, { provides: { permissions: ['microphone'] } });
  assert.deepEqual(more, []);
  assert.match(warning!, /cannot judge the permission `camera`/);
  assert.equal(releaseWarnings(bundle, {}).length, 2);
  assert.deepEqual(releaseWarnings({}, {}), []);
});

test('bake release check prints it, whatever the result is', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-release-warnings-'));
  const exitCode = process.exitCode;
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  onTestFinished(() => {
    vi.restoreAllMocks();
    process.exitCode = exitCode;
    rmSync(dir, { recursive: true, force: true });
  });
  const bundle = join(dir, 'manifest.json');
  const against = join(dir, 'BakeNativePackage.json');
  writeFileSync(bundle, JSON.stringify({ unclearPermissions: ['camera'], requires: { nativeModules: ['Greeter'] } }));
  writeFileSync(
    against,
    JSON.stringify({ id: 'shop', requires: ['Greeter'], provides: { runtime: RUNTIME_PROVIDES } }),
  );
  const run = (json: boolean) => releaseCommand({ command: 'release check', bundle, against, json } as any);
  run(false);
  assert.match(log.mock.calls.flat().join('\n'), /! cannot judge the permission `camera`/);
  assert.match(log.mock.calls.flat().join('\n'), /The host app must have registered Greeter\./);
  run(true);
  assert.deepEqual(JSON.parse(String(write.mock.calls.at(-1)![0])).hostSupplied, ['Greeter']);
  assert.match(JSON.parse(String(write.mock.calls.at(-1)![0])).warnings[0], /cannot judge the permission `camera`/);
});

test('the modules and views that the host brings are named when the bundle uses them', () => {
  const bundle = {
    requires: { native: { 'Pay.open': '()' }, nativeModules: ['Greeter', 'Audio'] },
    registryViews: ['Gauge'],
  };
  assert.deepEqual(hostSupplied(bundle, { requires: ['Greeter', 'Unused', 'Pay', 'Gauge'] }), [
    'Gauge',
    'Greeter',
    'Pay',
  ]);
  assert.deepEqual(hostSupplied(bundle, {}), []);
  assert.deepEqual(hostSupplied({}, { requires: ['Greeter'] }), []);
});

test('a view on screen that neither the package nor its host has refuses the update', () => {
  const bundle = { registryViews: ['CameraView', 'Gauge'] };
  const [reason, ...more] = missingViews(bundle, { requires: [], provides: { registryViews: ['CameraView'] } });
  assert.deepEqual(more, []);
  assert.match(reason!, /^view `Gauge`: the installed app does not have it/);
  assert.deepEqual(missingViews(bundle, { requires: ['Gauge'], provides: { registryViews: ['CameraView'] } }), []);
  // A package of version 0.13.0 has no list, so nobody can say that a view is missing.
  assert.deepEqual(missingViews(bundle, { provides: {} }), []);
  assert.equal(
    releaseWarnings(bundle, { provides: {} }).filter((text) => text.includes('cannot judge the view')).length,
    2,
  );
});

test('the target of a package: what it says, else what its file is', () => {
  assert.equal(packagedTarget('shipped/checkout.aar', { platform: 'ios' }), 'ios');
  assert.equal(packagedTarget('shipped/checkout.aar', {}), 'android');
  assert.equal(packagedTarget('shipped/app.APK', {}), 'android');
  for (const file of ['Checkout.xcframework', 'Checkout.xcframework/', 'Checkout.framework\\'])
    assert.equal(packagedTarget(file, {}), 'ios');
  for (const file of ['shipped', 'shipped/BakeNativePackage.json']) assert.equal(packagedTarget(file, {}), undefined);
});

test('a bare package from 0.13.0 passes, and one line says that the target was not compared', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-release-target-'));
  const exitCode = process.exitCode;
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  onTestFinished(() => {
    vi.restoreAllMocks();
    process.exitCode = exitCode;
    rmSync(dir, { recursive: true, force: true });
  });
  const bundle = join(dir, 'manifest.json');
  const against = join(dir, 'BakeNativePackage.json');
  writeFileSync(bundle, JSON.stringify({ target: 'android', requires: {} }));
  const run = (pkg: object) => {
    writeFileSync(against, JSON.stringify({ id: 'shop', provides: { runtime: RUNTIME_PROVIDES }, ...pkg }));
    releaseCommand({ command: 'release check', bundle, against, json: true } as any);
    return JSON.parse(String(write.mock.calls.at(-1)![0]));
  };
  const unknown = run({});
  assert.equal(
    unknown.reasons.some((reason: string) => reason.startsWith('target:')),
    false,
  );
  assert.match(unknown.warnings[0], /^cannot compare the target: .*BakeNativePackage\.json.* the android app$/);
  assert.deepEqual(run({ platform: 'ios' }).reasons, ['target: the bundle is for android, the package is for ios']);
  assert.equal(run({ platform: 'ios' }).warnings, undefined);
});
