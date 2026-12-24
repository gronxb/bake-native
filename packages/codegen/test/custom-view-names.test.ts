import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { appCustomViewUnits, verifyModules } from '@bake-native/codegen';

function app(views: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-view-names-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [folder, name] of Object.entries(views)) {
    const dir = join(root, 'native', folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${name}.native.ts`),
      `import type { NativeView } from '@bake-native/core';\nexport interface ${name} extends NativeView { text?: string }\n`,
    );
  }
  return root;
}

test('the build names both views and both files when two views share a type number', () => {
  const { errors } = verifyModules(app({ 'dark-tab': 'DarkTab', 'new-view': 'NewView', badge: 'Badge' }));
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /DarkTab \(native\/dark-tab\/DarkTab\.native\.ts\)/);
  assert.match(errors[0]!, /NewView \(native\/new-view\/NewView\.native\.ts\)/);
  assert.match(errors[0]!, /43700.*Rename one of them/);
});

test('the build names both files when two views have the same name', () => {
  const { errors } = verifyModules(app({ first: 'Badge', second: 'Badge' }));
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /native\/first\/Badge\.native\.ts/);
  assert.match(errors[0]!, /native\/second\/Badge\.native\.ts/);
  assert.match(errors[0]!, /Rename one of them/);
});

test('a view may replace a built-in view of its name but not share the number of another', () => {
  assert.deepEqual(verifyModules(app({ 'camera-view': 'CameraView' })).errors, []);
  assert.match(
    verifyModules(app({ badge: 'Badge8755' })).errors.join('\n'),
    /Badge8755 \(native\/badge\/Badge8755\.native\.ts\).*built-in view CameraView.*51575/,
  );
});

for (const target of ['ios', 'android', 'mac', 'windows'])
  test(`${target} registration refuses equal type numbers and equal names`, () => {
    const link = (...names: string[]) =>
      appCustomViewUnits(
        target,
        names.map((module, i) => ({ name: `view-${i}`, module, files: [] })),
      );
    assert.throws(() => link('NewView', 'DarkTab'), /DarkTab.*NewView.*43700/);
    assert.throws(() => link('Badge', 'Badge'), /view-0.*view-1.*Rename one of them/);
    assert.doesNotThrow(() => link('NewView', 'Badge', 'CameraView'));
  });
