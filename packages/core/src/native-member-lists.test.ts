// `hasNative('Linking.openURL')` on a phone. A host of this version names its members (`__bnAllowedMethods`). One of
// 0.13.0 does not, so the build tells an update which members came later (`__BAKE_NEW_MEMBERS__`).
import { afterEach, beforeEach, expect, test } from 'vitest';

const g = globalThis as any;
const NAMES = ['__bn', '__bnAllowedModules', '__bnAllowedMethods', '__BAKE_NEW_MEMBERS__'];
let before: Record<string, unknown>;
beforeEach(() => {
  before = Object.fromEntries(NAMES.map((name) => [name, g[name]]));
});
afterEach(() => {
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete g[name];
    else g[name] = value;
  }
});

let copies = 0;
/** Core's registry in a host. `lists`: the members that it names. `later`: what the build wrote into the bundle. */
async function on(lists?: Record<string, string[]>, later?: Record<string, string[]>) {
  g.__bn = { invokeModule: (module: string, member: string) => `${module}.${member}` };
  g.__bnAllowedModules = ['Linking', 'Shop'];
  if (lists) g.__bnAllowedMethods = lists;
  else delete g.__bnAllowedMethods;
  if (later) g.__BAKE_NEW_MEMBERS__ = later;
  else delete g.__BAKE_NEW_MEMBERS__;
  const core = await import(/* @vite-ignore */ new URL(`./native.js?members-${copies++}`, import.meta.url).href);
  return { has: core.hasNative, linking: core.NativeModuleRegistry.get('Linking') };
}
const LATER = { Linking: ['openTomorrow'] };

test('a host of 0.13.0 lacks a member that came later, and has the others', async () => {
  const { has, linking } = await on(undefined, LATER);
  expect(has('Linking.openTomorrow')).toBe(false);
  expect('openTomorrow' in linking).toBe(false);
  expect(() => linking.openTomorrow()).toThrow(expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }));
  expect(has('Linking.openURL')).toBe(true);
  expect(linking.openURL('https://a.b')).toBeInstanceOf(Promise);
});

test('for a name that no host ever had, a host of 0.13.0 cannot say no', async () => {
  const { has } = await on(undefined, LATER);
  expect(has('Linking.opneURL')).toBe(true);
});

test('a host that names its members is asked, not the build', async () => {
  const { has } = await on({ Linking: ['openURL', 'openTomorrow'] }, LATER);
  expect(has('Linking.openTomorrow')).toBe(true);
  expect(has('Linking.opneURL')).toBe(false);
});

// The app registered it with a handler only, so nobody knows its members. It can also be named like one of ours.
test('a module without a list on such a host keeps every member', async () => {
  const { has } = await on({ Shop: ['open'] }, LATER);
  expect(has('Linking.openTomorrow')).toBe(true);
  expect(has('Shop.open')).toBe(true);
  expect(has('Shop.close')).toBe(false);
});

test('a bundle without later members, as every one today, answers as before', async () => {
  const { has } = await on();
  expect(has('Linking.openTomorrow')).toBe(true);
  expect(has('Missing.open')).toBe(false);
});
