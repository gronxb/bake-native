// An app with its own native views (`bake view new`) can be packaged: the package carries the bundle,
// and the output names the views the host app registers.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { writeAppPackages } from '../src/build-package.ts';
import { resolveAppPackageConfig } from '../src/package.js';

const hasJavac = spawnSync('javac', ['-version']).status === 0;

/** A built app whose bundle shows `views`; only Swatch is a view of the app itself. */
function builtApp(target: string, views: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-view-package-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const bundle = join(root, 'dist', target);
  mkdirSync(bundle, { recursive: true });
  mkdirSync(join(root, 'native/swatch'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'swatches', version: '1.0.0' }));
  writeFileSync(
    join(root, 'native/swatch/Swatch.native.ts'),
    "import type { NativeView } from '@bake-native/core';\nexport interface Swatch extends NativeView { text: string }\n",
  );
  for (const file of ['app.hbc', 'app.baked', 'app.css', 'THIRD_PARTY_NOTICES.txt'])
    writeFileSync(join(bundle, file), 'x');
  writeFileSync(join(bundle, 'THIRD_PARTY_NOTICES.json'), '{"format":1,"components":[]}\n');
  writeFileSync(
    join(bundle, 'manifest.json'),
    JSON.stringify({ hermesBytecode: 96, requires: { modules: [], views } }),
  );
  const pkg = resolveAppPackageConfig(root, new Set(), { appId: 'com.acme.swatches', name: 'Swatches' });
  // The runtime does not exist: past the check of the views, an iOS package stops at the framework build.
  const opts = { root, out: join(root, 'dist'), targets: [target], runtime: join(root, 'no-runtime') };
  return { root, write: () => writeAppPackages(opts, { [target]: pkg }) };
}

const refusal = /bake package ios: native views \((.*)\) are not packaged yet/;
const messageOf = (run: Promise<unknown>) =>
  run.then(
    () => '',
    (error: Error) => error.message,
  );

test("bake package ios does not refuse the app's own views", async () => {
  assert.doesNotMatch(await messageOf(builtApp('ios', { Swatch: '0123456789abcdef' }).write()), refusal);
});

test('bake package ios still refuses a view whose glue needs the runtime, and names only that one', async () => {
  const message = await messageOf(builtApp('ios', { Swatch: '0123456789abcdef', Gauge: 'fedcba9876543210' }).write());
  assert.equal(refusal.exec(message)?.[1], 'Gauge');
});

test('a package names the views its host app registers', { skip: !hasJavac }, async () => {
  const views = { Swatch: '0123456789abcdef' };
  const { root, write } = builtApp('android', views);
  assert.deepEqual((await write()).android!.hostViews, ['Swatch']);
  const manifest = JSON.parse(readFileSync(join(root, 'dist/android-package/BakeNativePackage.json'), 'utf8'));
  assert.deepEqual(manifest.provides.views, views, '`bake release check` compares the next bundle with these');
});
