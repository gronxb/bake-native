import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const g = globalThis as any;
const NAMES = ['__bn', '__bnAllowedModules', '__bnAllowedMethods', '__BAKE_TARGET__'];
let before: Record<string, unknown>;
beforeEach(() => {
  before = Object.fromEntries(NAMES.map((name) => [name, g[name]]));
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete g[name];
    else g[name] = value;
  }
});

/** Core in a new root of an app for `target` that has `lists`. */
async function root(target: string, lists: Record<string, string[]>) {
  vi.resetModules();
  g.__BAKE_TARGET__ = target;
  const invokeModule = vi.fn(async () => ({}));
  g.__bn = { invokeModule };
  g.__bnAllowedModules = Object.keys(lists);
  g.__bnAllowedMethods = lists;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  warn.mockClear();
  const { Linking, Share } = await import('./platform.js');
  const { hasNative } = await import('./native.js');
  return { Linking, Share, hasNative, invokeModule, warnings: () => warn.mock.calls.map(([text]) => text) };
}
const TEXT = (name: string) =>
  `${name} does nothing: this app has no native part for it. Ask hasNative('${name}') first.`;

test.each(['ios', 'android', 'mac', 'windows'])('%s: one warning for each member', async (target) => {
  const { Linking, Share, warnings } = await root(target, { Linking: ['canOpenURL'] });
  expect(await Linking.openSettings()).toBeUndefined();
  await Linking.openSettings();
  await Linking.openURL('https://a.b');
  await expect(Share.share({ message: 'x' })).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });
  expect(warnings()).toEqual(['Linking.openSettings', 'Linking.openURL', 'Share.share'].map(TEXT));
});

test('a new root says it again', async () => {
  for (let i = 0; i < 2; i++) {
    const { Linking, warnings } = await root('mac', { Linking: [] });
    await Linking.openSettings();
    expect(warnings()).toEqual([TEXT('Linking.openSettings')]);
  }
});

test('a call behind `hasNative` is silent, and so is one that the app has', async () => {
  const { Linking, hasNative, warnings } = await root('windows', { Linking: ['openURL'] });
  if (hasNative('Linking.openSettings')) await Linking.openSettings();
  await Linking.openURL('https://a.b');
  expect(warnings()).toEqual([]);
});

test('the web, which has no native parts, is silent', async () => {
  const { Linking, warnings } = await root('web', {});
  await Linking.openSettings();
  expect(warnings()).toEqual([]);
});

const targets = ['ios', 'android', 'mac', 'windows', 'web'];
for (const missing of ['module', 'method']) {
  test.each(targets)('%s: Share rejects a missing ' + missing + ' without calling the host', async (target) => {
    const { Share, hasNative, invokeModule, warnings } = await root(target, missing === 'module' ? {} : { Share: [] });
    expect(hasNative('Share.share')).toBe(false);
    if (hasNative('Share.share')) await Share.share({ message: 'x' });
    expect(warnings()).toEqual([]);
    for (let i = 0; i < 2; i++) {
      await expect(Share.share({ message: 'x' })).rejects.toMatchObject({
        code: 'E_UNAVAILABLE',
        message: expect.stringContaining('Share.share'),
      });
    }
    expect(invokeModule).not.toHaveBeenCalled();
    expect(warnings()).toEqual(target === 'web' ? [] : [TEXT('Share.share')]);
  });
}

test.each(targets)('%s: Share forwards each call once and preserves host errors', async (target) => {
  const { Share, hasNative, invokeModule, warnings } = await root(target, { Share: ['share'] });
  expect(hasNative('Share.share')).toBe(true);
  const content = { message: 'x' };
  const error = new Error('host failed');
  invokeModule
    .mockResolvedValueOnce({ action: 'shared' })
    .mockResolvedValueOnce({ action: 'dismissed' })
    .mockRejectedValueOnce(error);
  await expect(Share.share(content)).resolves.toEqual({ action: 'sharedAction' });
  await expect(Share.share(content)).resolves.toEqual({ action: 'dismissedAction' });
  await expect(Share.share(content)).rejects.toBe(error);
  expect(invokeModule.mock.calls).toEqual(Array(3).fill(['Share', 'share', [content]]));
  expect(warnings()).toEqual([]);
});
