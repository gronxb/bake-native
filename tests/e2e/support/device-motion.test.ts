import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  adbShell,
  androidMotionPlan,
  checkAndroidDevice,
  checkIosSimulator,
  expectDesktopMotion,
  iosAppLines,
  readDesktopMotion,
  readIosMotion,
  startsRun,
} from './device-motion.ts';

const none = { attached: () => assert.fail('asked adb for devices'), leasedBy: () => undefined };
const attached = (...serials: string[]) => ({ ...none, attached: () => serials });
const server = 'tcp:127.0.0.1:5038';

test('devices of this machine are the ones the engine drives', () => {
  const plan = (env: Record<string, string>, devices: any = none): any => androidMotionPlan(env, devices);
  const both = { E2E_ANDROID_SERIAL: 'emulator-5560,emulator-5562' };
  assert.deepEqual(plan(both), { serials: ['emulator-5560', 'emulator-5562'], server: undefined });
  assert.deepEqual(plan({ E2E_ANDROID_DEVICE: 'emulator-5564', E2E_ANDROID_SERIAL: 'x' }).serials, ['emulator-5564']);
  assert.deepEqual(plan({ E2E_ANDROID_DEVICE: 'SM A185N', E2E_ANDROID_SERIAL: 'R5' }).serials, ['R5']);
  assert.deepEqual(plan({}, attached('R5')).serials, ['R5']);
  assert.match(plan({}, attached()).unread, /no device/);
  assert.throws(() => plan({}, attached('R5', 'R6')), /R5, R6.*E2E_ANDROID_SERIAL/);
  assert.match(plan({ E2E_ANDROID_SERIAL: 'apksim:one' }).unread, /apksim/);
});

test('a leased device is read only through its own adb server', () => {
  const lease = { E2E_ANDROID_CLOUD_SESSIONS: 'a', E2E_ANDROID_SERIAL: 'emulator-5560' };
  assert.match((androidMotionPlan(lease, none) as any).unread, /E2E_ADB_SERVER_SOCKET/);
  const known = { ...lease, E2E_ADB_SERVER_SOCKET: server };
  assert.deepEqual(androidMotionPlan(known, none), { serials: ['emulator-5560'], server });
  const pool = { E2E_ANDROID_CLOUD_SESSIONS: 'a,b', E2E_ADB_SERVER_SOCKET: server };
  const leasedBy = (session: string) => `emulator-${session}`;
  assert.deepEqual(androidMotionPlan(pool, { ...none, leasedBy }), { serials: ['emulator-a', 'emulator-b'], server });
  assert.match((androidMotionPlan(pool, none) as any).unread, /session a, b/);
  assert.match((androidMotionPlan({ ...known, E2E_ANDROID_CLOUD: '1' }, none) as any).unread, /leases its devices/);
});

test('the check runs once, in the main process of a run of its target', () => {
  assert.equal(startsRun('android', ['node', 'e2e', 'run'], false), true);
  assert.equal(startsRun('android', ['node', 'e2e', 'run', '--target', 'ios,android'], false), true);
  assert.equal(startsRun('android', ['node', 'e2e', 'run', '--target=web'], false), false);
  assert.equal(startsRun('android', ['node', 'e2e', 'list'], false), false);
  assert.equal(startsRun('android', ['node', 'e2e', 'run'], true), false);
});

test('adb calls name the device and its server, never a reserved one', () => {
  const calls: unknown[] = [];
  adbShell('emulator-5560', server, (...call) => (calls.push(call), ''))('id');
  assert.deepEqual(calls, [['adb', ['-s', 'emulator-5560', 'shell', 'id'], { ADB_SERVER_SOCKET: server }]]);
  assert.throws(() => adbShell('emulator-5554'), /reserved/);
});

/** `hardware` is what the device says; the serial says nothing. */
function fakeAdb(hardware: string, { animator = '1.0', density = '', keyboard = 'null' } = {}) {
  const changes: string[] = [];
  const run = (_file: string, args: string[]) => {
    const command = args.at(-1)!;
    if (command === 'getprop ro.hardware') return hardware;
    if (command.startsWith('getprop')) return '';
    if (command.startsWith('dumpsys'))
      return `  Animation settings: disabled=false window=1.0 transition=1.0 animator=${animator}`;
    if (command === 'wm size') return 'Physical size: 1080x2400';
    if (command === 'wm density') return `Physical density: 420\n${density && `Override density: ${density}`}`;
    if (command === 'settings get secure default_input_method') return keyboard;
    if (command.startsWith('settings get')) return 'null';
    changes.push(command);
    return '';
  };
  return { run, changes };
}

test('an emulator is set to normal speed; one that keeps another speed stops the run', () => {
  const good = fakeAdb('ranchu');
  checkAndroidDevice('R5CT', undefined, good.run);
  assert.equal(good.changes.filter((change) => /^settings put global \S+ 1$/.test(change)).length, 3);
  assert.throws(
    () => checkAndroidDevice('R5CT', undefined, fakeAdb('ranchu', { animator: '4.0' }).run),
    (error: any) => {
      assert.match(error.message, /R5CT/);
      assert.match(error.message, /in use are .*animator=4, expected/);
      return true;
    },
  );
});

test('a phone is only read, whatever its serial looks like', () => {
  for (const serial of ['R5CT', 'emulator-5560', '192.168.0.2:5555']) {
    const phone = fakeAdb('qcom', { density: '380' });
    checkAndroidDevice(serial, undefined, phone.run);
    assert.deepEqual(phone.changes, []);
    const slow = fakeAdb('qcom', { animator: '0.5' });
    assert.throws(() => checkAndroidDevice(serial, undefined, slow.run), /not in its normal state/);
    assert.deepEqual(slow.changes, []);
  }
});

test('an E2E run stops on an emulator with the test keyboard; a phone and a measurement do not', () => {
  const keyboard = 'com.callstack.agentdevice.imehelper/.TestInputMethodService';
  const start = (hardware: string, e2e?: { session?: string }) =>
    checkAndroidDevice('emulator-5560', server, fakeAdb(hardware, { keyboard }).run, e2e);
  assert.throws(() => start('ranchu', { session: 'mine' }), /emulator-5560 .*test keyboard[^]*close --session mine\n/);
  assert.throws(() => start('ranchu', {}), /adb -s emulator-5560 shell ime set/);
  start('ranchu');
  start('qcom', { session: 'mine' });
});

// ---- iOS

const simulator = (reduce: string | Error, slow: string | Error) => (_file: string, args: string[]) => {
  const answer = args.includes('notifyutil') ? slow : reduce;
  if (answer instanceof Error) throw answer;
  return answer;
};
const SLOW = 'com.apple.UIKit.SimulatorSlowMotionAnimationState';
const unset = Object.assign(new Error('failed'), { stderr: 'The domain/default pair does not exist' });

test('a simulator setting is on, off or not read, and a failed read is never off', () => {
  const read = (reduce: string | Error, slow: string | Error) =>
    readIosMotion((...args) => simulator(reduce, slow)('xcrun', args));
  assert.deepEqual(read('0\n', `${SLOW} 0\n`), { reduceMotion: 'off', slow: 'off' });
  assert.deepEqual(read('1\n', `${SLOW} 1\n`), { reduceMotion: 'on', slow: 'on' });
  assert.deepEqual(read(unset, new Error('no such tool')), { reduceMotion: 'off', slow: 'NOT READ' });
  assert.deepEqual(read(new Error('timed out'), ''), { reduceMotion: 'NOT READ', slow: 'NOT READ' });
});

test('a simulator with Reduce Motion or Slow Animations stops the run', () => {
  checkIosSimulator('UDID', undefined, simulator(unset, `${SLOW} 0`));
  assert.throws(() => checkIosSimulator('UDID', undefined, simulator('1', `${SLOW} 0`)), /Reduce Motion on/);
  assert.throws(() => checkIosSimulator('UDID', undefined, simulator('0', `${SLOW} 1`)), /Slow Animations on/);
  assert.throws(
    () => checkIosSimulator('UDID', '/set', simulator('0', `${SLOW} 1`)),
    new RegExp(`xcrun simctl --set /set spawn UDID notifyutil -s ${SLOW} 0 -p ${SLOW}$`),
  );
  const calls: string[][] = [];
  checkIosSimulator('UDID', '/set', (_file, args) => (calls.push(args), '0'));
  assert.deepEqual(calls[0].slice(0, 5), ['simctl', '--set', '/set', 'spawn', 'UDID']);
});

test('the run names how the installed app was built, and stops on the other build', () => {
  const env = { E2E_IOS_DEVICE: 'UDID' };
  const calls: string[][] = [];
  const says = (configuration: string | Error) => (file: string, args: string[]) => {
    calls.push([file, ...args]);
    if (file === 'xcrun') return '/apps/iOSBrownfield.app\n';
    if (configuration instanceof Error) throw configuration;
    return `${configuration}\n`;
  };
  assert.deepEqual(iosAppLines(env, says('Release DEBUG')), ['ios UDID: optimized, DEBUG defined']);
  assert.equal(calls[0].slice(0, 4).join(' '), 'xcrun simctl get_app_container UDID');
  assert.deepEqual(calls[1].slice(0, 4), ['plutil', '-extract', 'BakeBuildConfiguration', 'raw']);
  assert.match(iosAppLines(env, says(new Error('no such key')))[0], /NOT READ/);
  const release = { ...env, E2E_IOS_CONFIGURATION: 'Release' };
  assert.throws(() => iosAppLines(release, says('Release DEBUG')), /simulator UDID has another build of the app/);
  const none = () => {
    throw new Error('no such app');
  };
  assert.match(iosAppLines(release, none)[0], /not installed yet/);
  assert.match(iosAppLines({}, none)[0], /NOT READ, no E2E_IOS_DEVICE/);
});

test('a desktop run stops on a computer that shows less motion, and changes nothing there', () => {
  const says = (value: string) => () => value;
  const fails = (message: string) => () => assert.fail(message);
  assert.equal(readDesktopMotion('windows', says('True\r\n')), 'off');
  assert.equal(readDesktopMotion('windows', says('')), 'NOT READ');
  assert.equal(readDesktopMotion('macos', says('0\n')), 'off');
  assert.equal(readDesktopMotion('macos', fails('The domain/default pair of (…) does not exist')), 'off');
  assert.equal(readDesktopMotion('macos', fails('no such program')), 'NOT READ');
  assert.equal(expectDesktopMotion('windows', says('True')), 'windows: reduced motion off');
  assert.throws(() => expectDesktopMotion('windows', says('False')), /did not run/);
  assert.throws(() => expectDesktopMotion('macos', says('1')), /did not run/);
});
