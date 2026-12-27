// `hasNative('Linking.openURL')` on a phone. A host of this version names its members (`__bnAllowedMethods`). One of
// 0.13.0 does not, so the build tells an update which members came later (`__BAKE_NEW_MEMBERS__`).
import { afterEach, beforeEach, expect, test } from 'vitest';

const g = globalThis as any;
const NAMES = [
  '__bn',
  '__bnAllowedModules',
  '__bnAllowedMethods',
  '__bnModuleConstants',
  '__bnFailedConstants',
  '__BAKE_NEW_MEMBERS__',
];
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
  const registry = core.NativeModuleRegistry;
  return { has: core.hasNative, registry, linking: registry.get('Linking') };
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

/** `currency` threw when the app registered Shop, so the host throws that error again when it is read. */
test('the error for a missing name reads no constant and makes no method', async () => {
  const { registry } = await on({ Linking: ['openURL'], Shop: ['currency', 'open'] });
  const asked: string[] = [];
  g.__bnFailedConstants = { Shop: ['currency'] };
  g.__bn.invokeModule = (module: string, member: string) => {
    asked.push(`${module}.${member}`);
    throw Object.assign(new Error('no currency'), { code: 'E_CURRENCY' });
  };
  const shop = registry.getEnforcing('Shop');
  expect(() => shop.missing()).toThrow(
    expect.objectContaining({
      code: 'E_UNKNOWN_FUNCTION',
      message: 'native.Shop has no member "missing" (has: currency, open)',
    }),
  );
  expect(asked).toEqual([]);
  expect(() => shop.currency).toThrow(expect.objectContaining({ code: 'E_CURRENCY' }));
});

/** An app can register a module again while its page runs. The host then sets the three globals once more. */
test('a module registered again: constants, methods and failed constants are those of now', async () => {
  const { has, registry } = await on({ Shop: ['currency'] });
  const shop = registry.getEnforcing('Shop');
  g.__bnModuleConstants = { Shop: { currency: 'USD' } };
  expect(shop.currency).toBe('USD');
  Object.assign(g, { __bnAllowedMethods: { Shop: ['open'] }, __bnModuleConstants: { Shop: {} } });
  expect([has('Shop.currency'), has('Shop.open'), shop.open()]).toEqual([false, true, 'Shop.open']);
  Object.assign(g, {
    __bnAllowedMethods: { Shop: ['currency', 'open'] },
    __bnModuleConstants: { Shop: { open: 'always' } },
  });
  expect([shop.currency(), shop.open]).toEqual(['Shop.currency', 'always']);
  Object.assign(g, { __bnModuleConstants: {}, __bnFailedConstants: { Shop: ['open'] } });
  expect([has('Shop.open'), shop.open]).toEqual([true, 'Shop.open']);
  Object.assign(g, { __bnModuleConstants: { Shop: { open: 'again' } }, __bnFailedConstants: {} });
  expect(shop.open).toBe('again');
});
