// An over-the-air update brings JavaScript only. When it calls a member of a built-in module that the installed app
// does not have, `bake release check` must refuse it. Real apps, built for every native target.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { releaseCheck } from '@bake-native/compiler';
import { expect, test } from 'vitest';
import { packageManifest, resolveAppPackageConfig } from '../src/package.ts';
import { tmp } from './native-link-support.ts';
import { app, build, type Built, type NativeTarget, packageFor, TARGETS } from './update-members-support.ts';

/** The installed app: its binary can open a link and nothing else of these modules. */
const SHIPPED = { Linking: ['openURL'], Storage: [] };
const NATIVE = "const native = NativeModuleRegistry.getEnforcing<any>('Linking');\n";

const refusals = (target: NativeTarget, manifest: any, members?: Record<string, string[]> | null): string[] =>
  releaseCheck({ ...manifest, hermesBytecode: 1 }, packageFor(target, members)).reasons;

/** What is expected of a member: the check refuses it, the build warns that the target never had it, or neither. */
type Verdict = 'refused' | 'throws' | 'does nothing' | 'fits';
const CALLS: [string, string, string, Record<NativeTarget, Verdict>][] = [
  [
    'a method that the shipped app has',
    'Linking.openURL',
    "void Linking.openURL('https://a.b');",
    { ios: 'fits', android: 'fits', mac: 'fits', windows: 'fits' },
  ],
  [
    'one more method of `Linking`',
    'Linking.openSettings',
    'void Linking.openSettings();',
    { ios: 'refused', android: 'refused', mac: 'does nothing', windows: 'does nothing' },
  ],
  [
    // `Linking` is JavaScript that comes with the update, so its `typeof` says nothing about the binary.
    'a method behind `typeof` of our own object',
    'Linking.canOpenURL',
    "if (typeof Linking.canOpenURL === 'function') void Linking.canOpenURL('https://a.b');",
    { ios: 'refused', android: 'refused', mac: 'refused', windows: 'refused' },
  ],
  [
    'a member of the native module',
    'Linking.getInitialURLSync',
    'console.log(native.getInitialURLSync());',
    { ios: 'throws', android: 'refused', mac: 'refused', windows: 'refused' },
  ],
  [
    'a member behind `typeof` of the native module',
    'Linking.openNotificationSettings',
    "if (typeof native.openNotificationSettings === 'function') native.openNotificationSettings();",
    { ios: 'throws', android: 'refused', mac: 'throws', windows: 'throws' },
  ],
  [
    // No iOS app has `Storage.keys`, and one from 0.13.0 cannot say so: `hasNative` is true there.
    'a member behind `hasNative`',
    'Storage.keys',
    "if (hasNative('Storage.keys')) console.log(NativeModuleRegistry.getEnforcing<any>('Storage').keys());",
    { ios: 'throws', android: 'fits', mac: 'fits', windows: 'fits' },
  ],
];

function verdictOf(target: NativeTarget, { manifest, warnings }: Built, member: string): Verdict {
  const refused = refusals(target, manifest, SHIPPED).includes(`\`${member}\`: the package does not have it`);
  const warned = warnings.filter((line) => line.includes(`\`${member}\``));
  expect(warned.length + Number(refused)).toBeLessThan(2);
  if (!warned.length) return refused ? 'refused' : 'fits';
  const os = { ios: 'iOS', android: 'Android', mac: 'macOS', windows: 'Windows' }[target];
  const parts = /^src\/App\.tsx:\d+:\d+: warning: `[\w.]+` (throws|does nothing) on (\w+): .*BAKE_TARGET/.exec(
    warned[0]!,
  );
  expect(parts?.[2]).toBe(os);
  return parts![1] as Verdict;
}

test.concurrent('an update is refused for each member that the shipped app lacks', async () => {
  const body = CALLS.map(([, , call]) => call).join('\n');
  const source = app('Linking, NativeModuleRegistry, hasNative', NATIVE + body);
  const built = await build(TARGETS, { 'src/App.tsx': source });
  for (const [what, member, , expected] of CALLS)
    expect(Object.fromEntries(TARGETS.map((t) => [t, verdictOf(t, built[t], member)])), what).toEqual(expected);
  for (const target of TARGETS) {
    // A new binary has all that this toolchain knows. So has one from 0.13.0: no host got a member since.
    expect(refusals(target, built[target].manifest)).toEqual([]);
    expect(refusals(target, built[target].manifest, null)).toEqual([]);
  }
}, 120_000);

test.concurrent('the manifest of an app gains nothing beyond what it calls', async () => {
  const built = await build(TARGETS, { 'src/App.tsx': app('Linking', "void Linking.openURL('https://a.b');") });
  for (const target of TARGETS) {
    const { manifest, warnings } = built[target];
    expect(manifest.requires.moduleMembers).toEqual({ Linking: ['openURL'] });
    expect(manifest.requires).not.toHaveProperty('unclearMembers');
    expect(warnings.filter((line) => line.includes('Linking'))).toEqual([]);
    expect(refusals(target, manifest, null)).toEqual([]);
  }
}, 120_000);

test('a phone package with its own Linking offers only the methods in its host schema', async (t) => {
  const phones = ['ios', 'android'] as const;
  const url = await build(phones, { 'src/App.tsx': app('Linking', "void Linking.openURL('https://a.b');") });
  const settings = await build(phones, { 'src/App.tsx': app('Linking', 'void Linking.openSettings();') });
  const openURL = { name: 'openURL', kind: 'function', parameters: [{ name: 'url', type: 'string' }], returns: 'void' };
  const schema = JSON.stringify({ version: 1, modules: [{ name: 'Linking', members: [openURL] }] });

  function config(file?: string) {
    const root = tmp(t);
    const bakenative = file === 'host.json' ? { package: { schema: file } } : undefined;
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'probe', bakenative }));
    if (file) writeFileSync(join(root, file), schema);
    return resolveAppPackageConfig(root);
  }

  for (const target of phones) {
    const installed = url[target].manifest;
    const update = settings[target].manifest;
    expect(installed.requires.moduleMembers).toEqual({ Linking: ['openURL'] });
    expect(update.requires.moduleMembers).toEqual({ Linking: ['openSettings'] });
    const standard = packageManifest(config(), installed, { target });
    expect(releaseCheck(installed, standard)).toEqual({ ok: true, reasons: [] });
    expect(releaseCheck(update, standard)).toEqual({ ok: true, reasons: [] });

    for (const file of ['host.json', 'native-modules.json']) {
      const pkg = packageManifest(config(file), installed, { target });
      expect(releaseCheck(installed, pkg)).toEqual({ ok: true, reasons: [] });
      expect(releaseCheck(update, pkg), target + ' ' + file).toEqual({
        ok: false,
        reasons: ['`Linking.openSettings`: the package does not have it'],
      });
      expect(pkg.provides.moduleMembers).toEqual({ ...standard.provides.moduleMembers, Linking: ['openURL'] });
    }
  }
}, 120_000);

test.for(['toString', 'constructor'])(
  'an unused host module named %s does not add a built-in requirement',
  { timeout: 120_000 },
  async (name) => {
    const phones = ['ios', 'android'] as const;
    const read = { name: 'read', kind: 'function', parameters: [], returns: 'void' };
    const built = await build(phones, {
      'native-modules.json': JSON.stringify({ version: 1, modules: [{ name, members: [read] }] }),
      'src/App.tsx': app('', ''),
    });
    for (const target of phones) expect(built[target].manifest.requires.moduleMembers, target).toBeUndefined();
  },
);

test.for(['host.json', 'native-modules.json'])(
  'a host declaration in %s cannot hide an update call',
  { timeout: 120_000 },
  async (file, t) => {
    const phones = ['ios', 'android'] as const;
    function files(method?: 'openURL' | 'openSettings'): Record<string, string> {
      const bakenative =
        file === 'host.json' ? { package: { schema: file, id: 'com.bakenative.app.probe' } } : undefined;
      const files: Record<string, string> = {
        'package.json': JSON.stringify({ name: 'probe', version: '1.0.0', private: true, type: 'module', bakenative }),
      };
      if (method) {
        const parameters = method === 'openURL' ? [{ name: 'url', type: 'string' }] : [];
        const member = { name: method, kind: 'function', parameters, returns: 'void' };
        files[file] = JSON.stringify({ version: 1, modules: [{ name: 'Linking', members: [member] }] });
      }
      return files;
    }
    function config(method?: 'openURL' | 'openSettings') {
      const root = tmp(t);
      for (const [path, text] of Object.entries(files(method))) writeFileSync(join(root, path), text);
      return resolveAppPackageConfig(root);
    }

    const control = await build(phones, { ...files('openURL'), 'src/App.tsx': app('', '') });
    const update = await build(phones, {
      ...files('openURL'),
      'src/App.tsx': app('Linking', "void Linking.openURL('https://a.b');"),
    });
    for (const target of phones) {
      const { manifest, warnings } = update[target];
      const idle = control[target].manifest;
      const restricted = packageManifest(config('openSettings'), idle, { target });
      const available = packageManifest(config('openURL'), idle, { target });
      const standard = packageManifest(config(), idle, { target });
      expect(idle.requires.moduleMembers).toBeUndefined();
      const result = releaseCheck(manifest, restricted);
      expect(result, target).toEqual({ ok: false, reasons: ['`Linking.openURL`: the package does not have it'] });
      expect(manifest.requires.moduleMembers, target).toEqual({ Linking: ['openURL'] });
      expect(releaseCheck(manifest, available)).toEqual({ ok: true, reasons: [] });
      expect(releaseCheck(manifest, standard)).toEqual({ ok: true, reasons: [] });
      expect(releaseCheck(idle, restricted)).toEqual({ ok: true, reasons: [] });
      expect(warnings.filter((line) => line.includes('Linking'))).toEqual([]);
    }
  },
);
