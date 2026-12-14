import assert from 'node:assert/strict';
import {
  appCustomViewUnits,
  appModuleSources,
  appModules,
  appUnits,
  appViewModules,
} from '@bake-native/codegen';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';

const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));

function run(args) {
  const env = { ...process.env };
  delete env.NODE_ENV;
  const r = spawnSync(process.execPath, [bake, ...args], { encoding: 'utf8', env });
  return { ...r, out: r.stdout + r.stderr };
}

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'bake-native-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('module new, gen and types share a TypeScript contract', () => {
  const root = tmp();
  assert.equal(run(['module', 'new', 'URLSession', '--platform', 'windows', '--root', root]).status, 0);
  const dir = join(root, 'native/url-session');
  assert.deepEqual(readdirSync(dir).sort(), ['URLSession.native.ts', 'url_session.rs']);
  const gen = run(['module', 'gen', join(dir, 'URLSession.native.ts')]);
  assert.equal(gen.status, 0, gen.out);
  assert.deepEqual(readdirSync(join(dir, 'generated')).sort(), [
    'URLSessionSpec.kt',
    'URLSessionSpec.swift',
    'url_session_spec.rs',
  ]);
  // Local codegen must neither add platforms nor turn the Rust contract into a second implementation.
  const modules = appModules(root);
  const [linked] = appUnits('windows', appModuleSources(modules, root, 'windows'));
  assert.deepEqual(
    linked.files.map((file) => file.path),
    ['url_session.rs'],
  );
  assert.match(linked.files[0].text, /use crate::url_session_spec::/);
  assert.deepEqual(modules[0].platforms, ['windows']);
  const declarations = run(['module', 'types', '--root', root]);
  assert.equal(declarations.status, 0, declarations.out);
  assert.match(readFileSync(join(root, 'src/native.d.ts'), 'utf8'), /URLSession: \{/);
});

test('view new and gen: editing the spec updates the component and preserves platform code', () => {
  const root = tmp();
  const create = ['view', 'new', 'GreetingView', '--root', root];
  const first = run(create);
  assert.equal(first.status, 0, first.out);
  const [view] = appViewModules(root);
  assert.equal(view.module, 'GreetingView');
  assert.deepEqual(view.platforms.sort(), ['android', 'ios', 'mac', 'web', 'windows']);
  const spec = join(view.dir, 'GreetingView.native.ts');
  const swift = join(view.dir, 'GreetingView.ios.swift');
  const component = join(view.dir, 'generated/GreetingView.ts');
  assert.ok(view.files.some((file) => file.path === 'generated/GreetingView.ts'));
  const original = readFileSync(component, 'utf8');
  assert.match(original, /@bake-native\/react/);
  assert.match(original, /import \{ renderWeb \} from '\.\.\/GreetingView.web'/);
  const check = ['view', 'gen', spec, '--check'];
  assert.equal(run(check).status, 0);
  const edited = readFileSync(swift, 'utf8').replace('as? String', 'as? String ?? "Hello"');
  writeFileSync(swift, edited);
  writeFileSync(
    spec,
    readFileSync(spec, 'utf8').replace('text?: string;', 'text?: string; count?: number; onValueChanged(): void;'),
  );
  assert.equal(run(check).status, 1);
  assert.equal(readFileSync(component, 'utf8'), original);
  const gen = run(['view', 'gen', spec]);
  assert.equal(gen.status, 0, gen.out);
  const updated = readFileSync(component, 'utf8');
  assert.match(updated, /props: \["count","text"\]/);
  assert.match(updated, /events: \["valueChanged"\]/);
  assert.equal(run(check).status, 0);
  assert.match(run(create).out, /exists/);
  assert.equal(readFileSync(swift, 'utf8'), edited);
});

test('view new follows the configured renderer and omits unused platform sources and imports', () => {
  const root = tmp();
  writeFileSync(join(root, 'bake.config.mjs'), "export default { renderer: 'octane', targets: ['android'] };");
  const result = run(['view', 'new', 'Badge', '--root', root]);
  assert.equal(result.status, 0, result.out);
  const dir = join(root, 'native/badge');
  assert.deepEqual(readdirSync(dir).sort(), ['Badge.kt', 'Badge.native.ts', 'generated', 'index.ts']);
  const binding = readFileSync(join(dir, 'generated/Badge.ts'), 'utf8');
  assert.match(binding, /@bake-native\/octane/);
  assert.doesNotMatch(binding, /renderWeb|\.web/);
  assert.equal(run(['view', 'gen', join(dir, 'Badge.native.ts'), '--check']).status, 0);
});

test('Badge and BadgeView link as distinct native classes on both mobile hosts', () => {
  const root = tmp();
  for (const name of ['Badge', 'BadgeView']) {
    const result = run(['view', 'new', name, '--root', root]);
    assert.equal(result.status, 0, result.out);
  }
  for (const target of ['ios', 'android']) {
    const sources = appModuleSources(appViewModules(root), root, target);
    const classes = appCustomViewUnits(target, sources).map((unit) => unit.class.split('.').at(-1));
    assert.deepEqual(classes, ['BakeBadge', 'BakeBadgeView']);
  }
});

test('reserved names fail before the CLI creates an unusable directory or TypeScript declaration', () => {
  const root = tmp();
  for (const [kind, name] of [
    ['module', 'NativeModule'],
    ['module', 'Promise'],
    ['module', 'Generated'],
    ['module', 'Views'],
    ['view', 'NativeView'],
    ['view', 'View'],
  ]) {
    const result = run([kind, 'new', name, '--root', root]);
    assert.notEqual(result.status, 0);
    assert.match(result.out, /reserved/);
  }
  assert.deepEqual(readdirSync(root), []);
});

test('custom view generation refuses to silently drop contract metadata', () => {
  const root = tmp();
  const create = run(['view', 'new', 'CameraPreview', '--root', root]);
  assert.equal(create.status, 0, create.out);
  const spec = join(root, 'native/camera-preview/CameraPreview.native.ts');
  writeFileSync(
    spec,
    `import type { NativeView } from '@bake-native/core';
/** @permission camera */
export interface CameraPreview extends NativeView {
  /** @default 'Camera' */
  text?: string;
  /** @throttle 100 */
  onFrame(): void;
}`,
  );
  const gen = run(['view', 'gen', spec]);
  assert.notEqual(gen.status, 0);
  assert.match(gen.out, /native\/views\/ for @permission, @default, @throttle/);
});
