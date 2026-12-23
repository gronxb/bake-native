// An app with its own native views can be packaged and linked: a package carries the bundle and says
// which views the host app registers, and `bake native link` generates that registration.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { app, bake, missingTool } from './custom-view-app.ts';

test('bake package ios does not refuse an app for its own views', async (t) => {
  const missing = missingTool();
  if (missing) return t.skip(missing);
  const { root } = await app('react');
  // The runtime does not exist, so the package stops at the framework build on every machine. The
  // refusal of a view comes before that.
  const { stdout, stderr } = bake('package', 'ios', '--root', root, '--runtime', join(root, 'no-runtime'));
  assert.doesNotMatch(stdout + stderr, /are not packaged yet|native views \(/);
  const manifest = JSON.parse(readFileSync(join(root, 'dist/ios/manifest.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.requires.views), ['Dial', 'Swatch']);
});

test('bake native link registers the views a bundle shows, and refuses a changed spec', async (t) => {
  const missing = missingTool();
  if (missing) return t.skip(missing);
  const { root, signature } = await app('react');
  const built = bake('build', '--root', root, '--target', 'ios');
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const out = join(root, 'linked');
  const link = () =>
    bake('native', 'link', '--root', root, '--target', 'ios', '--bundle', join(root, 'dist/ios'), '--out', out);
  const linked = link();
  assert.equal(linked.status, 0, linked.stdout + linked.stderr);
  const registry = readFileSync(join(out, 'Sources/BakeNativeAppModules/BakeNativeAppModules.swift'), 'utf8');
  for (const name of ['Dial', 'Swatch']) assert.match(registry, new RegExp(`"${name}"\\) \\{ Bake${name}\\(`));

  const before = signature('Swatch');
  const spec = join(root, 'native/swatch/Swatch.native.ts');
  writeFileSync(spec, readFileSync(spec, 'utf8').replace('text: string', 'text: string;\n  size?: number'));
  assert.notEqual(signature('Swatch'), before);
  const stale = link();
  assert.notEqual(stale.status, 0);
  assert.match(stale.stdout + stale.stderr, new RegExp(`Swatch signature ${before}.*${signature('Swatch')}`));
});
