import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import {
  appViewImplementation,
  appViewIssue,
  appViewModules,
  appViewSignatures,
  drawnByBakeNative,
} from '../src/index.ts';

const spec = (name: string, props = 'text?: string') =>
  `import type { NativeView } from '@bake-native/core';\nexport interface ${name} extends NativeView { ${props} }\n`;

/** The app view modules of an app with `native/<folder>/<file>` files. */
function views(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-app-views-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(root, 'native', file, '..'), { recursive: true });
    writeFileSync(join(root, 'native', file), text);
  }
  return appViewModules(root);
}

const TARGETS = ['ios', 'android', 'mac', 'windows', 'web'];
const drawn = (view: any) => TARGETS.map((target) => appViewImplementation(view, target));

test('a view is native only on the targets its files implement', () => {
  const [swift] = views({ 'swatch/Swatch.native.ts': spec('Swatch'), 'swatch/Swatch.ios.swift': '' });
  assert.deepEqual(drawn(swift), ['native', null, null, null, null]);
  const [kotlin] = views({ 'swatch/Swatch.native.ts': spec('Swatch'), 'swatch/Swatch.kt': '' });
  assert.deepEqual(drawn(kotlin), [null, 'native', null, null, null]);
  const [web] = views({ 'swatch/Swatch.native.ts': spec('Swatch'), 'swatch/Swatch.web.ts': '' });
  assert.deepEqual(drawn(web), [null, null, null, null, 'native']);
});

test('a Rust file without a view factory draws nothing', () => {
  const [view] = views({ 'swatch/Swatch.native.ts': spec('Swatch'), 'swatch/swatch.rs': 'pub fn helper() {}' });
  assert.deepEqual(drawn(view), [null, null, null, null, null]);
});

test('a portable fallback draws the targets without native code', () => {
  const [view] = views({
    'swatch/Swatch.native.ts': spec('Swatch'),
    'swatch/Swatch.ios.swift': '',
    'swatch/Swatch.portable.tsx': '',
  });
  assert.deepEqual(drawn(view), ['native', 'portable', 'portable', 'portable', 'portable']);
});

test('the error names the view, the target, the file to add and the guard', () => {
  const [view] = views({ 'colour-swatch/ColourSwatch.native.ts': spec('ColourSwatch') });
  const files = {
    ios: 'ColourSwatch.ios.swift',
    android: 'ColourSwatch.kt',
    mac: 'colour_swatch.rs',
    windows: 'colour_swatch.rs',
    web: 'ColourSwatch.web.ts',
  };
  for (const [target, file] of Object.entries(files)) {
    const issue = appViewIssue(view!, target);
    assert.equal(issue.id, 'view-colour-swatch');
    assert.ok(issue.message.startsWith(`ColourSwatch has no ${target} implementation in native/colour-swatch.`));
    assert.ok(issue.message.includes(`add native/colour-swatch/${file},`), issue.message);
    assert.match(issue.message, /import\.meta\.env\.BAKE_TARGET/);
  }
});

test('a built-in view is drawn by BakeNative unless the app brings its own code', () => {
  const [plain] = views({ 'web-view/WebView.native.ts': spec('WebView') });
  assert.equal(drawnByBakeNative(plain!, 'windows', false), true);
  const [own] = views({ 'web-view/WebView.native.ts': spec('WebView'), 'web-view/WebView.ios.swift': '' });
  assert.equal(drawnByBakeNative(own!, 'ios', true), true, 'a registry entry has an empty class on mobile');
  assert.equal(drawnByBakeNative(own!, 'ios', false), false);
  const [other] = views({ 'swatch/Swatch.native.ts': spec('Swatch') });
  assert.equal(drawnByBakeNative(other!, 'ios', true), false);
});

test('signatures are sorted by name and change with the props', () => {
  const both = views({ 'b/B.native.ts': spec('B'), 'a/A.native.ts': spec('A') });
  const signatures = appViewSignatures(both);
  assert.deepEqual(Object.keys(signatures), ['A', 'B']);
  for (const signature of Object.values(signatures)) assert.match(signature, /^[0-9a-f]{16}$/);
  const changed = appViewSignatures(views({ 'a/A.native.ts': spec('A', 'text?: string; size?: number') }));
  assert.notEqual(changed.A, signatures.A);
});
