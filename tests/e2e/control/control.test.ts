import assert from 'node:assert/strict';
import { test } from 'vitest';
import { BUNDLE_ID, defaultApp, hostApp } from './app.ts';
import { expoControl, expoPlan } from './expo.ts';
import { controlLayer, controlName } from './index.ts';
import { localControl } from './local.ts';
import { type LocalPlan, localPlan, localRunSteps, planPool } from './local-plan.ts';
import { workerCount } from './workers.ts';

const BROWNFIELD = 'com.bakenative.examples.brownfield';
const never = () => false;
const always = () => true;
const free: LocalPlan = { kind: 'free', session: undefined };

test('the control layer is local unless E2E_CONTROL names another', () => {
  assert.equal(controlName({}), 'local');
  assert.equal(controlName({ E2E_CONTROL: '' }), 'local');
  assert.equal(controlName({ E2E_CONTROL: 'local' }), 'local');
  assert.equal(controlName({ E2E_CONTROL: ' expo ' }), 'expo');
  assert.equal(controlLayer({}).name, 'local');
  assert.equal(controlLayer({ E2E_CONTROL: 'expo' }).name, 'expo');
});

test('an unknown control layer is an error, not a fallback to local', () => {
  for (const name of ['cloud', 'Expo', 'eas', 'toString']) {
    assert.throws(() => controlName({ E2E_CONTROL: name }), /unknown control layer \(expected local or expo\)/, name);
    assert.throws(() => controlLayer({ E2E_CONTROL: name }), /unknown control layer/, name);
  }
});

test('both mobile targets test the Brownfield host', () => {
  assert.deepEqual(BUNDLE_ID, { ios: BROWNFIELD, android: BROWNFIELD });
});

// ---- local: which device an environment names

test('attached farm sessions come first, one per worker', () => {
  assert.deepEqual(localPlan('ios', { E2E_IOS_CLOUD_SESSIONS: 'a, b', E2E_IOS_DEVICE: 'UDID' }), {
    kind: 'sessions',
    sessions: ['a', 'b'],
    overflow: false,
  });
  assert.deepEqual(localPlan('android', { E2E_ANDROID_CLOUD_SESSIONS: 'droid', E2E_ANDROID_CLOUD: '1' }), {
    kind: 'sessions',
    sessions: ['droid'],
    overflow: true,
  });
});

test('a platform reads only its own variables', () => {
  assert.deepEqual(localPlan('android', { E2E_IOS_CLOUD_SESSIONS: 'a', E2E_IOS_DEVICE: 'UDID' }), free);
  assert.deepEqual(localPlan('ios', { E2E_ANDROID_CLOUD_SESSIONS: 'a', E2E_ANDROID_SERIAL: 'emulator-5560' }), free);
});

test('E2E_<P>_CLOUD=1 without a session books a device per worker', () => {
  assert.deepEqual(localPlan('ios', { E2E_IOS_CLOUD: '1' }), { kind: 'allocate' });
  assert.deepEqual(localPlan('android', { E2E_ANDROID_CLOUD: '1', E2E_ANDROID_SERIAL: 'emulator-5560' }), {
    kind: 'allocate',
  });
  assert.equal(localPlan('ios', { E2E_IOS_CLOUD: 'true' }).kind, 'free');
});

test('an iOS simulator has a session of its own, a pool shares one name', () => {
  assert.deepEqual(localPlan('ios', { E2E_IOS_DEVICE: 'UDID-1' }), {
    kind: 'device',
    device: 'UDID-1',
    session: 'e2e-ios-UDID-1',
  });
  assert.deepEqual(localPlan('ios', { E2E_IOS_DEVICE: 'UDID-1, UDID-2' }), {
    kind: 'device',
    device: ['UDID-1', 'UDID-2'],
    session: 'e2e-ios-pool',
  });
  assert.deepEqual(localPlan('ios', { E2E_IOS_DEVICE: 'UDID-1', E2E_IOS_SESSION: 'mine' }), {
    kind: 'device',
    device: 'UDID-1',
    session: 'mine',
  });
});

test('an Android device is its serial, or its agent-device name when given', () => {
  assert.deepEqual(localPlan('android', { E2E_ANDROID_SERIAL: 'emulator-5560' }), {
    kind: 'device',
    device: 'emulator-5560',
    session: undefined,
  });
  assert.deepEqual(localPlan('android', { E2E_ANDROID_SERIAL: 'emulator-5560,emulator-5562' }), {
    kind: 'device',
    device: ['emulator-5560', 'emulator-5562'],
    session: undefined,
  });
  assert.deepEqual(
    localPlan('android', { E2E_ANDROID_SERIAL: 'R5CX', E2E_ANDROID_DEVICE: 'SM A185N', E2E_ANDROID_SESSION: 's' }),
    { kind: 'device', device: 'SM A185N', session: 's' },
  );
  assert.deepEqual(localPlan('android', { E2E_ANDROID_DEVICE: 'Pixel 9, Pixel 8' }), {
    kind: 'device',
    device: ['Pixel 9', 'Pixel 8'],
    session: undefined,
  });
});

test('apksim:<instance> Android serials route through the apksimAndroid provider', () => {
  const layer = localControl({ E2E_ANDROID_SERIAL: 'apksim:w1, apksim:w2' });
  assert.equal((layer.android.device as { name: string }).name, 'apksim-android');
  assert.equal(layer.android.pool, 2);
  assert.deepEqual(layer.android.engineOptions, {});
});

test("another project's emulators are refused", () => {
  for (const serial of ['emulator-5554', 'emulator-5556', 'emulator-5558']) {
    assert.throws(() => localPlan('android', { E2E_ANDROID_SERIAL: serial }), /reserved for another project/);
    assert.throws(() => localPlan('android', { E2E_ANDROID_SERIAL: `emulator-5560,${serial}` }), /reserved/);
  }
});

test('nothing named is not an error: the engine takes a free booted device', () => {
  assert.deepEqual(localPlan('ios', {}), free);
  assert.deepEqual(localPlan('android', {}), free);
  assert.deepEqual(localPlan('ios', { E2E_IOS_DEVICE: ' , ' }), free);
  assert.deepEqual(localPlan('ios', { E2E_IOS_SESSION: 'mine' }), { kind: 'free', session: 'mine' });
});

test('the pool is as large as the devices the environment names', () => {
  assert.equal(planPool({ kind: 'sessions', sessions: ['a', 'b', 'c'], overflow: false }), 3);
  assert.equal(planPool({ kind: 'device', device: ['a', 'b'] }), 2);
  assert.equal(planPool({ kind: 'device', device: 'a' }), 1);
  assert.equal(planPool({ kind: 'allocate' }), 0);
  assert.equal(planPool(free), 0);
});

// ---- local: what the target modules get

test('farm sessions become a device provider and the engine installs nothing', () => {
  const layer = localControl({ E2E_IOS_CLOUD_SESSIONS: 'a,b', E2E_ANDROID_CLOUD: '1' });
  for (const control of [layer.ios, layer.android]) {
    assert.equal(typeof control.device, 'object');
    assert.equal((control.device as { name: string }).name, 'agent-device-cloud');
    assert.equal(typeof (control.device as { acquire: unknown }).acquire, 'function');
    assert.deepEqual(control.engineOptions, {});
    assert.deepEqual(control.app, { bundleId: BROWNFIELD });
  }
  assert.equal(layer.ios.pool, 2);
  assert.equal(layer.android.pool, 0);
});

test('a device of this machine is passed by name with its session', () => {
  const layer = localControl({ E2E_IOS_DEVICE: 'UDID-1,UDID-2', E2E_ANDROID_SERIAL: 'emulator-5560' });
  assert.deepEqual(layer.ios, {
    device: ['UDID-1', 'UDID-2'],
    engineOptions: { session: 'e2e-ios-pool' },
    app: { bundleId: BROWNFIELD },
    pool: 2,
  });
  assert.deepEqual(layer.android, {
    device: 'emulator-5560',
    engineOptions: {},
    app: { bundleId: BROWNFIELD },
    pool: 1,
  });
});

test('with nothing set the config still loads: no device, no throw', () => {
  const layer = localControl({});
  assert.deepEqual(layer.ios, { device: undefined, engineOptions: {}, app: { bundleId: BROWNFIELD }, pool: 0 });
  assert.deepEqual(layer.android, { device: undefined, engineOptions: {}, app: { bundleId: BROWNFIELD }, pool: 0 });
  // Listing is not a run: nothing is locked, checked or started.
  layer.prepareRun(['node', 'e2e', 'list', '--target', 'ios']);
});

test('the build to install is the one named, else the default build output when it exists', () => {
  assert.equal(hostApp('ios', { E2E_IOS_CLOUD_APP: ' /tmp/My.app ' }, never), '/tmp/My.app');
  assert.equal(hostApp('android', { E2E_ANDROID_CLOUD_APP: 'a.apk' }, always), 'a.apk');
  assert.equal(hostApp('ios', {}, always), defaultApp('ios', {}));
  assert.match(hostApp('ios', { E2E_IOS_CONFIGURATION: 'Release' }, always)!, /Release-iphonesimulator/);
  assert.equal(hostApp('android', {}, always), defaultApp('android', {}));
  assert.equal(hostApp('ios', {}, never), undefined);
  assert.match(defaultApp('ios', {}).replaceAll('\\', '/'), /tests\/e2e\/\.out\/ios-build\/.*\/iOSBrownfield\.app$/);
  assert.match(defaultApp('android', {}).replaceAll('\\', '/'), /examples\/android-brownfield\/.*\/app-release\.apk$/);
});

// ---- local: what a run needs before its workers start

const device: LocalPlan = { kind: 'device', device: 'UDID-1', session: 'e2e-ios-UDID-1' };
const emulator: LocalPlan = { kind: 'device', device: 'emulator-5560' };
const sessions: LocalPlan = { kind: 'sessions', sessions: ['a'], overflow: false };
const run = (...args: string[]) => ['node', 'e2e', 'run', ...args];

test('a run on a simulator of this machine locks its session, checks it and starts the daemon', () => {
  const plans = { ios: device, android: free };
  assert.deepEqual(localRunSteps(plans, {}, run('--target', 'ios'), true), ['ios-lock', 'ios-preflight', 'ios-daemon']);
  assert.deepEqual(localRunSteps(plans, {}, run(), true), ['ios-lock', 'ios-preflight', 'ios-daemon']);
  assert.deepEqual(localRunSteps(plans, {}, run('-t', 'ios,android', 'scenarios/router'), true), [
    'ios-lock',
    'ios-preflight',
    'ios-daemon',
  ]);
});

test('a USB iPhone skips the simulator checks', () => {
  const steps = localRunSteps({ ios: device, android: free }, { E2E_IOS_PHYSICAL: '1' }, run('--target', 'ios'), true);
  assert.deepEqual(steps, ['ios-lock', 'ios-daemon']);
});

test('a run on an Android device of this machine starts the daemon', () => {
  assert.deepEqual(localRunSteps({ ios: free, android: emulator }, {}, run('--target', 'android'), true), [
    'android-daemon',
  ]);
  assert.deepEqual(localRunSteps({ ios: device, android: emulator }, {}, run(), true), [
    'ios-lock',
    'ios-preflight',
    'ios-daemon',
    'android-daemon',
  ]);
});

test('listing does nothing, whatever the environment names', () => {
  const plans = { ios: device, android: emulator };
  assert.deepEqual(localRunSteps(plans, {}, ['node', 'e2e', 'list'], true), []);
  assert.deepEqual(localRunSteps(plans, {}, ['node', 'e2e', 'list', '--target', 'ios'], true), []);
});

test('a worker does nothing: the main process already did', () => {
  assert.deepEqual(localRunSteps({ ios: device, android: emulator }, {}, run('--target', 'ios'), false), []);
});

test('a target that --target leaves out is left alone', () => {
  const plans = { ios: device, android: emulator };
  for (const target of ['web', 'macos', 'windows', 'macos,windows']) {
    assert.deepEqual(localRunSteps(plans, {}, run('--target', target), true), [], target);
  }
  assert.deepEqual(localRunSteps(plans, {}, run('--target', 'android'), true), ['android-daemon']);
  assert.deepEqual(localRunSteps(plans, {}, run('--target=ios'), true), ['ios-lock', 'ios-preflight', 'ios-daemon']);
});

test('a leased device needs nothing from this machine', () => {
  assert.deepEqual(localRunSteps({ ios: sessions, android: sessions }, {}, run(), true), []);
  assert.deepEqual(localRunSteps({ ios: { kind: 'allocate' }, android: sessions }, {}, run('--device', 'x'), true), []);
});

test('doctor and mcp start the daemon but take no lock', () => {
  const plans = { ios: device, android: emulator };
  assert.deepEqual(localRunSteps(plans, {}, ['node', 'e2e', 'doctor', '--target', 'ios'], true), ['ios-daemon']);
  assert.deepEqual(localRunSteps(plans, {}, ['node', 'e2e', 'mcp'], true), ['ios-daemon', 'android-daemon']);
});

test('with no device named, only --device asks for the daemon', () => {
  const plans = { ios: free, android: free };
  assert.deepEqual(localRunSteps(plans, {}, run('--target', 'ios'), true), []);
  assert.deepEqual(localRunSteps(plans, {}, run('--target', 'ios', '--device', 'iPhone 17'), true), ['ios-daemon']);
});

// ---- expo

test('an Expo build is installed by Expo: the engine gets the bundle id only', () => {
  assert.deepEqual(expoPlan('ios', { E2E_IOS_BUILD_ID: ' build-1 ' }, always), {
    provider: { buildId: 'build-1' },
    app: { bundleId: BROWNFIELD },
  });
  assert.deepEqual(expoPlan('android', { E2E_ANDROID_BUILD_ID: 'build-2', E2E_EXPO_PROJECT_ID: 'project' }, always), {
    provider: { buildId: 'build-2', projectId: 'project' },
    app: { bundleId: BROWNFIELD },
  });
});

test('without an Expo build the engine uploads the local one', () => {
  assert.deepEqual(expoPlan('ios', {}, always), {
    provider: {},
    app: { bundleId: BROWNFIELD, appPath: defaultApp('ios', {}) },
  });
  assert.deepEqual(expoPlan('android', { E2E_ANDROID_CLOUD_APP: 'a.apk' }, never), {
    provider: {},
    app: { bundleId: BROWNFIELD, appPath: 'a.apk' },
  });
  assert.deepEqual(expoPlan('ios', { E2E_ANDROID_BUILD_ID: 'other' }, never), {
    provider: {},
    app: { bundleId: BROWNFIELD },
  });
});

test('the Expo layer builds without a token and leaves recordings plain', () => {
  const layer = expoControl({ E2E_CONTROL: 'expo', E2E_IOS_BUILD_ID: 'build-1' });
  for (const control of [layer.ios, layer.android]) {
    assert.equal(typeof (control.device as { acquire: unknown }).acquire, 'function');
    assert.deepEqual(control.engineOptions, { videoTouches: false });
    assert.equal(control.app.bundleId, BROWNFIELD);
    assert.equal(control.pool, 0);
  }
  assert.equal('appPath' in layer.ios.app, false);
  layer.prepareRun(['node', 'e2e', 'run', '--target', 'ios']);
});

// ---- workers

test('workers: E2E_WORKERS, else the largest mobile pool, else one', () => {
  const pools = (ios: number, android: number) => ({ ios: { pool: ios }, android: { pool: android } }) as never;
  assert.equal(workerCount({}, pools(0, 0)), 1);
  assert.equal(workerCount({}, pools(2, 3)), 3);
  assert.equal(workerCount({}, pools(4, 0)), 4);
  assert.equal(workerCount({ E2E_WORKERS: '6' }, pools(2, 3)), 6);
  assert.equal(workerCount({ E2E_WORKERS: '1' }, pools(2, 3)), 1);
  for (const bad of ['0', '-2', 'many', '']) assert.equal(workerCount({ E2E_WORKERS: bad }, pools(2, 0)), 2, bad);
});
