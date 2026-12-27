// The list of built-in members, against the source of every host, and against what core itself calls.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostMembers, joinMembers, MEMBERS_0_13_0 } from '@bake-native/compiler';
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

// The rest of core calls native members without the app naming them, so the check of an update does not see these
// calls. They must stay with what every installed app has.
test('core calls no other built-in member than those of 0.13.0', () => {
  const folder = join(repo, 'packages/core/src');
  const callers = readdirSync(folder).flatMap((file) => {
    if (!file.endsWith('.js') || file === 'platform.js' || file === 'native.js') return [];
    const source = readFileSync(join(folder, file), 'utf8');
    return [...source.matchAll(/NativeModuleRegistry\.get\w*\('(\w+)'\)/g)].map(([, module]) => [file, module]);
  });
  expect(callers).toEqual([
    ['app-state.js', 'BakeDialogs'],
    ['dialogs.js', 'BakeDialogs'],
  ]);
  const alerts = [...read('packages/core/src/app-state.js').matchAll(/ method\('(\w+)'\)/g)].map(([, name]) => name);
  expect(alerts).toContain('showAlert');
  for (const members of Object.values(MEMBERS_0_13_0))
    expect(members.BakeDialogs).toEqual(expect.arrayContaining([...alerts, 'alert', 'confirm', 'prompt']));
});
