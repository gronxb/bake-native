import assert from 'node:assert/strict';
import { test } from 'vitest';
import { iosKeyboardLines } from './device-motion.ts';
import { expectSoftKeyboard } from './ios-keyboard.ts';

const KEY = 'AutomaticMinimizationEnabled';
const missing = () => {
  throw Object.assign(new Error('Command failed'), {
    stderr: `The domain/default pair of (com.apple.keyboard.preferences, ${KEY}) does not exist\n`,
  });
};

test('a simulator that can keep the on-screen keyboard down is refused, with the command that changes it', () => {
  assert.throws(
    () => expectSoftKeyboard(() => '1\n', 'xcrun simctl spawn UDID'),
    new RegExp(`${KEY} 1.*\n  xcrun simctl spawn UDID defaults write com.apple.keyboard.preferences ${KEY} -bool NO\n`),
  );
});

test('the line names what the simulator said', () => {
  const said = (spawn: () => string) => expectSoftKeyboard(spawn, '');
  assert.match(
    said(() => '0\n'),
    /^AutomaticMinimizationEnabled 0,/,
  );
  assert.match(said(missing), /not set$/);
  assert.match(
    said(() => 'maybe'),
    /^NOT READ,.*"maybe"/,
  );
  assert.match(
    said(() => {
      throw new Error('Unable to boot');
    }),
    /^NOT READ,/,
  );
});

const run = (env: Record<string, string>, answer = '0') => {
  const asked: string[][] = [];
  const lines = iosKeyboardLines(env, (file, args) => (asked.push([file, ...args]), answer));
  return { asked, lines };
};

test('every simulator of the run is asked, also a leased one, and only read', () => {
  const read = ['defaults', 'read', 'com.apple.keyboard.preferences', KEY];
  assert.deepEqual(run({ E2E_IOS_DEVICE: 'A,B' }).asked, [
    ['xcrun', 'simctl', 'spawn', 'A', ...read],
    ['xcrun', 'simctl', 'spawn', 'B', ...read],
  ]);
  const lease = { E2E_IOS_CLOUD_SESSIONS: 's', E2E_IOS_DEVICE: 'A' };
  assert.deepEqual(run({ ...lease, E2E_IOS_DEVICE_SET: '/set' }).asked, [
    ['xcrun', 'simctl', '--set', '/set', 'spawn', 'A', ...read],
  ]);
  assert.throws(() => run({ E2E_IOS_DEVICE: 'A' }, '1'), /^Error: simulator A has AutomaticMinimizationEnabled 1/);
  assert.throws(
    () => run({ ...lease, E2E_IOS_DEVICE_SET: '/set' }, '1'),
    /\n {2}xcrun simctl --set \/set spawn A defaults write /,
  );
});

test('a device this machine cannot ask is named, not taken as good', () => {
  const unread = (env: Record<string, string>, why: RegExp) => {
    const { asked, lines } = run(env, '1');
    assert.deepEqual(asked, []);
    assert.equal(lines.length, 1);
    assert.match(lines[0], why);
  };
  unread({ E2E_IOS_CLOUD_SESSIONS: 's', E2E_IOS_DEVICE: 'A' }, /NOT READ, set .*E2E_IOS_DEVICE_SET/);
  unread({ E2E_IOS_PHYSICAL: '1', E2E_IOS_DEVICE: 'A' }, /NOT READ, .*USB/);
  unread({}, /NOT READ, no E2E_IOS_DEVICE/);
});
