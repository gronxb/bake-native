// The list of built-in members, against the source of every host.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostMembers, joinMembers, newMembers } from '@bake-native/compiler';
import { expect, test } from 'vitest';
import { coreObjects, readCoreObjects } from '../src/core-objects.ts';
import { repo } from './native-link-support.ts';

const read = (path: string) => readFileSync(join(repo, path), 'utf8');
/** `['Linking.openURL']` as `{ Linking: ['openURL'] }`. */
const byModule = (paths: string[]) =>
  paths
    .map((path) => path.split('.'))
    .reduce((all, [module, member]) => joinMembers(all, { [module!]: [member!] }), {});
/** The `"<Module>.<member>"` texts of the lines that `branch` matches. */
const branches = (path: string, branch: RegExp) =>
  byModule([...read(path).matchAll(branch)].flatMap(([line]) => line.match(/[A-Z]\w+\.\w+/g)!));

test('iOS', () => {
  const file = 'native/uikit/Sources/BakeUIKitHostModules.swift';
  expect(branches(file, /^ *case (?:"[A-Z]\w+\.\w+"(?:,\s*)?)+:/gm)).toEqual(hostMembers('ios'));
});

test('Android', () => {
  const file = 'native/android/bakenative/src/main/kotlin/com/bakenative/BakeViewHostModules.kt';
  expect(branches(file, /^ *(?:"[A-Z]\w+\.\w+"(?:,\s*)?)+ ->/gm)).toEqual(hostMembers('android'));
});

test.each(['mac', 'windows'])('%s', (target) => {
  const source = read('native/rust/crates/bake-host-gpui/src/host/runtime/hermes.rs');
  const list = /const DESKTOP_BUILTIN_MODULES[^=]*= &\[([\s\S]*?)\n +\];/.exec(source)![1]!;
  const modules = [...list.matchAll(/\(\s*"(\w+)",\s*&\[([^\]]*)\]/g)].map(([, module, members]) => [
    module,
    [...members!.matchAll(/"(\w+)"/g)].map(([, member]) => member),
  ]);
  expect(joinMembers(Object.fromEntries(modules))).toEqual(hostMembers(target));
});

test("the methods of core's own objects, read from their source", () => {
  expect(Object.fromEntries(coreObjects().methods)).toMatchObject({
    Linking: { openURL: ['openURL'], openSettings: ['openSettings'], addEventListener: [] },
    Share: { share: ['share'], sharedAction: [] },
    Keyboard: { dismiss: ['dismiss'] },
  });
});

test('a method may call another native name, or two, and one that hides its name stops the build', () => {
  const object = (body: string) => `export const Linking = { async open(url) { ${body} } };`;
  const call = (member: string) => `nativeFn(NativeModuleRegistry.get('Linking'), ${member})?.(url);`;
  expect(readCoreObjects(object(call("'canOpenURL'") + call("'openURL'"))).methods.get('Linking')).toEqual({
    open: ['canOpenURL', 'openURL'],
  });
  expect(() => readCoreObjects(object(call('url')))).toThrow('core Linking.open: write nativeFn(');
  expect(() => readCoreObjects(object("NativeModuleRegistry.get('Share').share(url);"))).toThrow('core Linking.open');
});

const none = () => false;
test('a bundle carries the members that its target got after 0.13.0, without the modules of the app', () => {
  const since = { ios: { Linking: ['openTomorrow'], Share: ['shareTwice'] } };
  expect(newMembers('ios', none, since)).toEqual(since.ios);
  expect(newMembers('ios', (module) => module === 'Linking', since)).toEqual({ Share: ['shareTwice'] });
  expect(newMembers('android', none, since)).toEqual({});
});
