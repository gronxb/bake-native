// `bake release check` compares the built-in members that an update calls with those of the installed app.
import { REQUIRES_FORMAT, releaseCheck, RUNTIME_PROVIDES } from '@bake-native/compiler';
import { describe, expect, test } from 'vitest';
import { type NativeTarget, packageFor, TARGETS } from './update-members-support.ts';

const digest = RUNTIME_PROVIDES.batch;
const seed = { count: 0, hash: 'cbf29ce484222325' };
const bundle = (target: string, moduleMembers?: Record<string, string[]>) => ({
  target,
  hermesBytecode: 1,
  hostProtocol: RUNTIME_PROVIDES.hostProtocol,
  batchDigest: '0x1',
  requires: {
    format: REQUIRES_FORMAT,
    batch: { stream: digest.stream, seed, ops: {} },
    ...(moduleMembers && { moduleMembers }),
  },
});
const reasons = (target: NativeTarget, members: Record<string, string[]> | undefined, pkg: any) =>
  releaseCheck(bundle(target, members), pkg).reasons;

describe.each(TARGETS)('an update for %s', (target) => {
  test('fits when the package has every member that it calls', () => {
    expect(reasons(target, { Linking: ['openURL'] }, packageFor(target))).toEqual([]);
  });

  test('is refused by name when the package lacks a member', () => {
    expect(
      reasons(target, { Linking: ['openSettings', 'openURL'] }, packageFor(target, { Linking: ['openURL'] })),
    ).toEqual(['`Linking.openSettings`: the package does not have it']);
  });

  test('is refused when a package from 0.13.0 cannot have the member', () => {
    expect(reasons(target, { Linking: ['openURL', 'openTomorrow'] }, packageFor(target, null))).toEqual([
      '`Linking.openTomorrow`: the package does not have it',
    ]);
  });

  test('from an older bake, without the list, is judged as before', () => {
    expect(reasons(target, undefined, packageFor(target, null))).toEqual([]);
  });

  test('is refused for the package of another target, before any member is compared', () => {
    for (const other of TARGETS.filter((t) => t !== target)) {
      const found = reasons(target, { Linking: ['openTomorrow'] }, packageFor(other));
      expect(found).toEqual([expect.stringMatching(new RegExp(`${target}.*${other}`))]);
    }
  });
});

// `Linking.openSettings` on macOS and Windows: 0.13.0 has it on the phones only. When a later desktop host gets it,
// bundles start to require it, and a 0.13.0 app must not take them.
test('a member that a desktop host gets after 0.13.0 needs a new app there, and none on the phones', () => {
  const verdict = (target: NativeTarget) => reasons(target, { Linking: ['openSettings'] }, packageFor(target, null));
  expect(TARGETS.map(verdict)).toEqual([
    [],
    [],
    [expect.stringContaining('openSettings')],
    [expect.stringContaining('openSettings')],
  ]);
});

// Members of the app's own and of registry modules were compared already, by name and signature.
test('a missing member of a registry module is refused', () => {
  const update = bundle('ios');
  const pkg = packageFor('ios');
  pkg.provides.native = { 'Haptic.impact': 'a' };
  Object.assign(update.requires, { native: { 'Haptic.impact': 'a', 'Haptic.pulse': 'b' } });
  expect(releaseCheck(update, pkg).reasons).toEqual(['native.Haptic.pulse: the package no longer provides it']);
});
