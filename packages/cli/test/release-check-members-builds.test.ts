// An over-the-air update brings JavaScript only. When it calls a member of a built-in module that the installed app
// does not have, `bake release check` must refuse it. Real apps, built for every native target.
import { releaseCheck } from '@bake-native/compiler';
import { describe, expect, test } from 'vitest';
import { app, build, type NativeTarget, packageFor, TARGETS } from './update-members-support.ts';

/** The installed app: its binary can open a link and nothing else of `Linking`. */
const SHIPPED = { Linking: ['openURL'] };
const SYNC = "NativeModuleRegistry.getEnforcing<{ getInitialURLSync(): string }>('Linking')";
const OPEN = "void Linking.openURL('https://a.b');";

const refusals = (target: NativeTarget, manifest: any, members: any = SHIPPED): string[] =>
  releaseCheck({ ...manifest, hermesBytecode: 1 }, packageFor(target, members)).reasons;
const lacks = (member: string) => `\`${member}\`: the package does not have it`;

/** What is expected per target: the check refuses the member, the build warns about it, or nothing. */
type Verdict = 'refused' | 'warned' | 'fits';
const cases: [string, string, string, Record<NativeTarget, Verdict>][] = [
  [
    'calls only what the app has',
    app('Linking', OPEN),
    '',
    { ios: 'fits', android: 'fits', mac: 'fits', windows: 'fits' },
  ],
  [
    'calls one more method of `Linking`',
    app('Linking', `${OPEN} void Linking.openSettings();`),
    'openSettings',
    { ios: 'refused', android: 'refused', mac: 'warned', windows: 'warned' },
  ],
  [
    // `Linking` is JavaScript that comes with the update, so its `typeof` says nothing about the binary.
    'asks our own object with `typeof`',
    app('Linking', "if (typeof Linking.openSettings === 'function') void Linking.openSettings();"),
    'openSettings',
    { ios: 'refused', android: 'refused', mac: 'warned', windows: 'warned' },
  ],
  [
    'calls the native module directly',
    app('NativeModuleRegistry', `console.log(${SYNC}.getInitialURLSync());`),
    'getInitialURLSync',
    { ios: 'warned', android: 'refused', mac: 'refused', windows: 'refused' },
  ],
  [
    'asks the native module with `typeof`',
    app(
      'NativeModuleRegistry',
      `const l = ${SYNC}; if (typeof l.getInitialURLSync === 'function') console.log(l.getInitialURLSync());`,
    ),
    'getInitialURLSync',
    { ios: 'warned', android: 'refused', mac: 'refused', windows: 'refused' },
  ],
  [
    // The phone hosts do not say which members they have, so `hasNative` is true for a missing one.
    'asks the binary with `hasNative`',
    app(
      'NativeModuleRegistry, hasNative',
      `if (hasNative('Linking.getInitialURLSync')) console.log(${SYNC}.getInitialURLSync());`,
    ),
    'getInitialURLSync',
    { ios: 'warned', android: 'refused', mac: 'fits', windows: 'fits' },
  ],
];

describe.each(TARGETS)('an update for %s', (target) => {
  test.concurrent.each(cases)(
    'that %s',
    async (_, source, member, verdicts) => {
      const { manifest, log } = await build(target, { 'src/App.tsx': source });
      const verdict = verdicts[target];
      expect(refusals(target, manifest)).toEqual(verdict === 'refused' ? [lacks(`Linking.${member}`)] : []);
      const warnings = log.split('\n').filter((line) => line.includes(`Linking.${member}`) && line.includes('warning'));
      if (member) expect(warnings).toHaveLength(verdict === 'warned' ? 1 : 0);
      // The manifest gains nothing beyond what the app calls.
      if (!member) expect(manifest.requires.moduleMembers).toEqual({ Linking: ['openURL'] });
      // A new binary has it, so the same update fits there.
      expect(refusals(target, manifest, undefined)).toEqual([]);
    },
    60_000,
  );
});
