// What an app without the native part for a built-in member sees. It must not look like a call that worked: core warns
// in the console, or the call throws. A member that does neither stands in QUIET, with the reason.
import { hostMembers } from '@bake-native/compiler';
import { afterEach, expect, test, vi } from 'vitest';
import { coreObjects } from '../src/core-objects.ts';

/** Add a member here only when its silence cannot mislead. Otherwise call `doesNothing` in core's platform.js. */
const QUIET: Record<string, string> = {
  'Linking.canOpenURL': 'answers without the part: true for http and https only',
  'Linking.getInitialURL': 'answers without the part: null, no link opened the app',
  'Keyboard.dismiss': 'nothing to do: without the part there is no keyboard to close',
};

const g = globalThis as any;
const NAMES = ['__bn', '__bnAllowedModules', '__bnAllowedMethods', '__BAKE_TARGET__'];
const before = Object.fromEntries(NAMES.map((name) => [name, g[name]]));
afterEach(() => {
  vi.restoreAllMocks();
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete g[name];
    else g[name] = value;
  }
});

/** The members of `target` that end without a warning and without an error when the app lacks them. */
async function quietMembers(target: string): Promise<string[]> {
  const members = hostMembers(target);
  vi.resetModules();
  g.__BAKE_TARGET__ = target;
  g.__bn = { invokeModule: () => expect.unreachable('the app has no member') };
  g.__bnAllowedModules = Object.keys(members);
  g.__bnAllowedMethods = Object.fromEntries(Object.keys(members).map((module) => [module, []]));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const core: any = await import('../../core/src/platform.js');
  const { NativeModuleRegistry }: any = await import('../../core/src/native.js');

  const quiet: string[] = [];
  for (const [module, names] of Object.entries(members))
    for (const member of names) {
      const path = `${module}.${member}`;
      // The methods of core that call it. An app calls every other member on the native module itself.
      const methods = Object.entries(coreObjects().methods.get(module) ?? {}).filter(([, calls]) =>
        calls.includes(member),
      );
      for (const [method] of methods) {
        warn.mockClear();
        if (module === 'Share' && method === 'share') {
          await expect(core.Share.share({ message: 'Hello' })).rejects.toMatchObject({
            code: 'E_UNAVAILABLE',
            message: expect.stringContaining('Share.share'),
          });
        } else {
          await core[module][method]('https://a.b');
        }
        const said = warn.mock.calls.some(([text]) => String(text).startsWith(`${module}.${method} does nothing: `));
        if (!said) quiet.push(path);
      }
      if (methods.length) continue;
      try {
        NativeModuleRegistry.get(module)[member]();
        quiet.push(path);
      } catch (e) {
        expect(e, path).toMatchObject({ code: 'E_UNKNOWN_FUNCTION' });
      }
    }
  return quiet;
}

test('each member that an app can lack warns, throws or has a reason to be quiet', async () => {
  const quiet = new Set<string>();
  for (const target of ['ios', 'android', 'mac', 'windows'])
    for (const path of await quietMembers(target)) quiet.add(path);
  // Also the other way: a reason for a member that is not quiet any more has to go.
  expect([...quiet].sort()).toEqual(Object.keys(QUIET).sort());
});
