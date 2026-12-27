import assert from 'node:assert/strict';
import { test } from 'vitest';
import { type LaunchPlan, launch, unsupportedOnDesktop } from './launch.ts';
import { PLATFORMS } from './platform.ts';

const BROWNFIELD = 'com.bakenative.examples.brownfield';

const plan: LaunchPlan = {
  web: () => ({ path: '/examples/app/dist/web/?screen=a', clearState: false }),
  ios: () => ['-BakeE2EOpen', 'octane/app'],
  android: () => ['--es', 'open', 'octane/app'],
  desktop: () => ({ example: 'examples/app', screen: 'a' }),
};

/** Fixtures and a desktop launch writer that record every call in order. */
function recorder() {
  const calls: unknown[][] = [];
  return {
    calls,
    app: {
      open: async (...args: unknown[]) => void calls.push(['app.open', ...args]),
      clearState: async () => void calls.push(['app.clearState']),
    },
    device: {
      unstable_raw: { deviceId: 'phone', session: 'test-0', selection: { platform: 'android' as const } },
      openApp: async (...args: unknown[]) => void calls.push(['device.openApp', ...args]),
    },
    deps: {
      checkKeyboard() {},
      writeDesktopLaunch: (...args: unknown[]) => {
        calls.push(['writeDesktopLaunch', ...args]);
        return 'launch.json';
      },
    },
  };
}

test('web opens the path in the app', async () => {
  const { app, device, deps, calls } = recorder();
  await launch({ app, device, platform: 'web' }, plan, deps);
  assert.deepEqual(calls, [['app.open', '/examples/app/dist/web/?screen=a']]);
});

test('web clears browser storage before it opens, when the plan asks', async () => {
  const { app, deps, calls } = recorder();
  await launch({ app, platform: 'web' }, { ...plan, web: () => ({ path: '/x/', clearState: true }) }, deps);
  assert.deepEqual(calls, [['app.clearState'], ['app.open', '/x/']]);
});

test('iOS and Android relaunch the Brownfield host with their own arguments', async () => {
  for (const [platform, launchArguments] of [
    ['ios', ['-BakeE2EOpen', 'octane/app']],
    ['android', ['--es', 'open', 'octane/app']],
  ] as const) {
    const { app, device, deps, calls } = recorder();
    await launch({ app, device, platform }, plan, deps);
    assert.deepEqual(calls, [['device.openApp', BROWNFIELD, { relaunch: true, launchArguments }]], platform);
  }
});

test('a mobile launch needs only the device', async () => {
  const { device, deps, calls } = recorder();
  await launch({ device, platform: 'ios' }, plan, deps);
  assert.equal(calls.length, 1);
});

test('macOS and Windows write the launch file, then open the host with no argument', async () => {
  for (const platform of ['macos', 'windows']) {
    const { app, device, deps, calls } = recorder();
    await launch({ app, device, platform }, plan, deps);
    assert.deepEqual(calls, [['writeDesktopLaunch', platform, { example: 'examples/app', screen: 'a' }], ['app.open']]);
  }
});

test('a launch the desktop host cannot do writes nothing and opens nothing', async () => {
  const { app, deps, calls } = recorder();
  const held = {
    ...plan,
    desktop: () => {
      throw unsupportedOnDesktop('holdHydration');
    },
  };
  await assert.rejects(
    launch({ app, platform: 'windows' }, held, deps),
    /holdHydration is not supported by the desktop host; declare the test with only\(\[\.\.\.\]\)/,
  );
  assert.deepEqual(calls, []);
});

test('an unknown platform is refused instead of launching another host', async () => {
  for (const platform of ['linux', 'ios-cloud', 'android-cloud', 'tvos', '']) {
    const { app, device, deps, calls } = recorder();
    await assert.rejects(launch({ app, device, platform }, plan, deps), /unknown platform/);
    assert.deepEqual(calls, [], platform);
  }
});

test('every platform of the suite has a launch', async () => {
  for (const platform of PLATFORMS) {
    const { app, device, deps, calls } = recorder();
    await launch({ app, device, platform }, plan, deps);
    assert.ok(calls.length >= 1, platform);
  }
});

test('a missing fixture is named', async () => {
  const { app, device, deps } = recorder();
  await assert.rejects(launch({ device, platform: 'web' }, plan, deps), /the app fixture is required on web/);
  await assert.rejects(launch({ app, platform: 'android' }, plan, deps), /the device fixture is required on android/);
  await assert.rejects(launch({ device, platform: 'macos' }, plan, deps), /the app fixture is required on macos/);
});

test('Android setup sees a keyboard change during launch, before the scenario can tap', async () => {
  const { device, deps, calls } = recorder();
  const session = { deviceId: 'emulator-5560', session: 'android-0', selection: { platform: 'android' as const } };
  const checkKeyboard = (raw: typeof session) => {
    assert.deepEqual(calls, [['device.openApp', BROWNFIELD, { relaunch: true, launchArguments: plan.android() }]]);
    assert.equal(raw, session);
    throw new Error('SETUP: helper keyboard');
  };
  await assert.rejects(
    launch({ device: { ...device, unstable_raw: session }, platform: 'android' }, plan, { ...deps, checkKeyboard }),
    /SETUP: helper keyboard/,
  );
});
