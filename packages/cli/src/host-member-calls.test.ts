import { hostMembers } from '@bake-native/compiler';
import { expect, test } from 'vitest';
import type { ObjectMethods } from './core-objects.ts';
import { type MemberCall, memberFindings } from './host-member-calls.ts';

const OBJECTS = new Map<string, ObjectMethods>([
  ['Linking', { open: ['openURL'], openTwo: ['canOpenURL', 'openURL'], openSettings: ['openSettings'], listen: [] }],
  ['Keyboard', { dismiss: ['dismiss'] }],
]);
const at = { file: 'src/App.tsx', line: 3, column: 5 };
const find = (target: string, call: Partial<MemberCall>, own: string[] = []) =>
  memberFindings(target, [{ module: 'Linking', ...at, ...call }], (module) => own.includes(module), OBJECTS);
const NOTHING = { moduleMembers: {}, unclearMembers: [], warnings: [] };

test("a method of core's object needs the native members that it calls", () => {
  expect(find('ios', { object: true, member: 'openTwo' }).moduleMembers).toEqual({
    Linking: ['canOpenURL', 'openURL'],
  });
  expect(find('ios', { object: true, member: 'listen' })).toEqual(NOTHING);
  expect(find('ios', { object: true, member: 'toString' })).toEqual(NOTHING);
});

test('a call that hides its member needs all, and one that hides its module needs all of every module', () => {
  const { file, line } = at;
  expect(find('ios', { member: null })).toEqual({
    moduleMembers: { Linking: hostMembers('ios').Linking },
    unclearMembers: [{ module: 'Linking', file, line }],
    warnings: [],
  });
  const open = find('ios', { module: null, member: null });
  expect(open.moduleMembers).toEqual(hostMembers('ios'));
  expect(open.unclearMembers).toHaveLength(Object.keys(hostMembers('ios')).length);
});

test('`hasNative` on a member that a host has needs nothing', () => {
  for (const target of ['ios', 'android', 'mac', 'windows'])
    expect(find(target, { member: 'openURL', guarded: true }), target).toEqual(NOTHING);
});

// An app from 0.13.0 on a phone does not name its members, so `hasNative` is true there for a name nobody knows.
test('`hasNative` on a name that no host ever had is no guard on a phone', () => {
  const guarded = { member: 'opneURL', guarded: true };
  for (const [target, os] of [
    ['ios', 'iOS'],
    ['android', 'Android'],
  ] as const)
    expect(find(target, guarded).warnings).toEqual([expect.stringContaining(`\`Linking.opneURL\` throws on ${os}`)]);
  for (const target of ['mac', 'windows']) expect(find(target, guarded)).toEqual(NOTHING);
});

test('a question, an unused lookup and a module of the app need nothing', () => {
  expect(find('ios', { member: null, probe: true })).toEqual(NOTHING);
  expect(find('ios', { member: null, unused: true })).toEqual(NOTHING);
  expect(find('ios', { member: 'openURL' }, ['Linking'])).toEqual(NOTHING);
  expect(find('ios', { module: 'Greeter', member: 'hello' })).toEqual(NOTHING);
});

test.each<[string, string, Partial<MemberCall>, string | undefined]>([
  ['a missing member', 'ios', { member: 'getInitialURLSync' }, '`Linking.getInitialURLSync` throws on iOS'],
  // `get('Linking')?.` asks for the module, which is there.
  ['a missing member of an optional module', 'ios', { member: 'getInitialURLSync', optional: true }, 'throws on iOS'],
  ['a missing member', 'windows', { member: 'openSettings' }, '`Linking.openSettings` throws on Windows'],
  ["a missing member behind core's object", 'mac', { object: true, member: 'openSettings' }, 'does nothing on macOS'],
  ['a missing module', 'windows', { module: 'Haptics', member: 'impact' }, '`Haptics.impact` throws on Windows'],
  ['a missing module that is optional', 'windows', { module: 'Haptics', member: 'impact', optional: true }, undefined],
  [
    "a missing module behind core's object",
    'windows',
    { module: 'Keyboard', object: true, member: 'dismiss' },
    undefined,
  ],
])('%s on %s: %j', (_, target, call, warning) => {
  const { warnings, moduleMembers } = find(target, call);
  expect(moduleMembers).toEqual({});
  expect(warnings).toEqual(warning ? [expect.stringContaining(warning)] : []);
  if (warning) expect(warnings[0]).toMatch(/^src\/App\.tsx:3:5: warning: .*`import\.meta\.env\.BAKE_TARGET`$/);
});

test('of a module that the host says it brings, only the members in its list need nothing of ours', () => {
  const brings = (module: string, member: string) => module === 'Linking' && ['openURL', 'openShop'].includes(member);
  const need = (call: Partial<MemberCall>) =>
    memberFindings('ios', [{ module: 'Linking', ...at, ...call }], brings, OBJECTS);
  expect(need({ member: 'openURL' })).toEqual(NOTHING);
  expect(need({ member: 'openShop' })).toEqual(NOTHING);
  expect(need({ member: 'openSettings' }).moduleMembers).toEqual({ Linking: ['openSettings'] });
  expect(need({ member: null }).moduleMembers.Linking).toEqual(
    hostMembers('ios').Linking!.filter((name) => name !== 'openURL'),
  );
});
