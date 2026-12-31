// `__BAKE_NEW_MEMBERS__`: what an update tells itself about a phone app from 0.13.0, which does not name its members.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { type NativeCapabilities, nativeDefines, newMembersDefine } from '../src/build-bundle.ts';
import { resolveAppPackageConfig } from '../src/package.ts';

const SINCE = vi.hoisted(() => ({
  ios: { Linking: ['openTomorrow'], Share: ['shareTwice'] },
  android: { Linking: ['openTomorrow'] },
}));
// No phone has a later member yet, so a whole build is asked with the table above.
vi.mock('@bake-native/compiler', async (original) => {
  const compiler = await original<typeof import('@bake-native/compiler')>();
  const newMembers: typeof compiler.newMembers = (target, own, since = SINCE) =>
    compiler.newMembers(target, own, since);
  return { ...compiler, newMembers };
});

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function app(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'bake-new-members-'));
  roots.push(root);
  for (const [path, text] of Object.entries({ 'package.json': '{"name":"probe"}', ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const PACKAGED = JSON.stringify({ name: 'probe', bakenative: { package: { name: 'Probe' } } });
const define = (target: string, root: string) => newMembersDefine(target, { root }, SINCE);

test('the bundle carries the later members of its own target', () => {
  const root = app();
  expect(define('ios', root)).toEqual({ __BAKE_NEW_MEMBERS__: JSON.stringify(SINCE.ios) });
  expect(define('android', root)).toEqual({ __BAKE_NEW_MEMBERS__: JSON.stringify(SINCE.android) });
  expect(define('mac', root)).toEqual({});
});

test("the app's own copy of a module counts on the targets that it is written for", () => {
  const root = app({
    'native/linking/Linking.native.ts':
      "import { NativeModule } from '@bake-native/core';\nexport interface Linking extends NativeModule { openShop(): void }\n",
    'native/linking/Linking.swift': 'final class Linking: LinkingSpec {}\n',
  });
  expect(define('ios', root)).toEqual({ __BAKE_NEW_MEMBERS__: '{"Share":["shareTwice"]}' });
  expect(define('android', root)).toEqual({ __BAKE_NEW_MEMBERS__: JSON.stringify(SINCE.android) });
});

/** native-modules.json: what the app says that its host brings. */
const written = (...members: string[]) =>
  JSON.stringify({
    version: 1,
    modules: [{ name: 'Linking', members: members.map((name) => ({ kind: 'function', name })) }],
  });

test('a member that the host app is said to bring is not taken away, with and without a package entry', () => {
  const later = { __BAKE_NEW_MEMBERS__: JSON.stringify(SINCE.android) };
  for (const config of ['{"name":"probe"}', PACKAGED]) {
    const root = app({ 'package.json': config, 'native-modules.json': written('openURL', 'openTomorrow') });
    expect(define('android', root), config).toEqual({});
    expect(define('ios', root), config).toEqual({ __BAKE_NEW_MEMBERS__: '{"Share":["shareTwice"]}' });
    // The same module without the method: the host does not have it.
    const old = app({ 'package.json': config, 'native-modules.json': written('openURL') });
    expect(define('android', old), config).toEqual(later);
  }
});

test('`bake package` and both kinds of `bake dev` bundle ask the same file', () => {
  const root = app({ 'native-modules.json': written('openTomorrow') });
  const packages = { appPackages: { android: resolveAppPackageConfig(root) } };
  for (const opts of [{ root }, { root, ...packages }])
    for (const hmr of [false, true])
      expect(nativeDefines('android', opts, {} as NativeCapabilities, false, hmr)).not.toHaveProperty(
        '__BAKE_NEW_MEMBERS__',
      );
});

test('a native view does not own the name of a module', () => {
  const root = app({
    'native/linking/Linking.native.ts':
      "import { NativeView } from '@bake-native/core';\nexport interface Linking extends NativeView { title: string }\n",
    'native/linking/Linking.swift': 'final class Linking: LinkingSpec {}\n',
  });
  expect(define('ios', root)).toEqual({ __BAKE_NEW_MEMBERS__: JSON.stringify(SINCE.ios) });
});

const SPEC =
  "import { NativeModule } from '@bake-native/core';\nexport interface Linking extends NativeModule { openShop(): void }\n";

test('a module for Android alone takes no name from iOS in an app that is a package', () => {
  const root = app({
    'package.json': PACKAGED,
    'native/linking/Linking.native.ts': SPEC,
    'native/linking/Linking.kt': 'class Linking : LinkingSpec()\n',
  });
  expect(define('ios', root)).toEqual({ __BAKE_NEW_MEMBERS__: JSON.stringify(SINCE.ios) });
  expect(define('android', root)).toEqual({});
});

test('a module with a spec and no native file is the one of the host app, on each phone', () => {
  for (const files of [{}, { 'package.json': PACKAGED }]) {
    const root = app({ ...files, 'native/linking/Linking.native.ts': SPEC });
    expect(define('ios', root)).toEqual({ __BAKE_NEW_MEMBERS__: '{"Share":["shareTwice"]}' });
    expect(define('android', root)).toEqual({});
  }
});

test('a bundle of `bake dev` carries the same members as a built one', () => {
  const root = app();
  for (const hmr of [false, true]) {
    const all = nativeDefines('ios', { root }, {} as NativeCapabilities, false, hmr);
    expect(all.__BAKE_NEW_MEMBERS__, `hmr ${hmr}`).toBe(JSON.stringify(SINCE.ios));
  }
});

test('a bundle carries nothing while no phone has a later member', () => {
  expect(newMembersDefine('ios', { root: app() }, {})).toEqual({});
});
