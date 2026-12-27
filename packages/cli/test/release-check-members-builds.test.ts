// An over-the-air update brings JavaScript only. When it calls a member of a built-in module that the installed app
// does not have, `bake release check` must refuse it. Real apps, built for every native target.
import { releaseCheck } from '@bake-native/compiler';
import { expect, test } from 'vitest';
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
    // The phone hosts do not say which members they have, so `hasNative` is true for a missing one.
    'a member behind `hasNative`',
    'Storage.keys',
    "if (hasNative('Storage.keys')) console.log(NativeModuleRegistry.getEnforcing<any>('Storage').keys());",
    { ios: 'throws', android: 'refused', mac: 'fits', windows: 'fits' },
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
