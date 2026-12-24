import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, onTestFinished, test, vi } from 'vitest';
import { androidSdk } from '../src/mobile-android.ts';
import { mobileDevices, type MobileDevice } from '../src/mobile-devices.ts';
import { selector } from '../src/mobile-selection.ts';

beforeEach(() => vi.stubEnv('ANDROID_SERIAL', undefined));
afterEach(() => vi.unstubAllEnvs());

const neverStart = async (name: string): Promise<never> => assert.fail(`Unexpected emulator start: ${name}`);

function fixture(
  output: (command: string, args: readonly string[]) => string,
  start: Parameters<typeof mobileDevices>[1] = neverStart,
) {
  const calls: string[][] = [];
  const devices = mobileDevices((file, args) => {
    const call = [basename(file).replace(/\.exe$/, ''), ...args];
    calls.push(call);
    return output(call.join(' '), args);
  }, start);
  return { ...devices, calls };
}

test('reject ambiguous or platform-incompatible flags before discovery', () => {
  assert.throws(() => selector('ios', { emulator: 'Phone' }), /only to Android/);
  assert.throws(() => selector('android', { udid: 'x' }), /only to iOS/);
  assert.throws(() => selector('ios', { simulator: 'x', device: true }), /Choose/);
  assert.throws(() => selector('android', { emulator: 'x', serial: 's' }), /Choose/);
  assert.throws(() => selector('android', { serial: '' }), /empty/);
});

test('SDK lookup honors explicit locations and platform defaults', () => {
  assert.equal(androidSdk({ ANDROID_HOME: '/android', ANDROID_SDK_ROOT: '/other' }), '/android');
  assert.equal(androidSdk({ ANDROID_SDK_ROOT: '/other' }), '/other');
  assert.equal(androidSdk({ HOME: '/dev' }, 'darwin').replaceAll('\\', '/'), '/dev/Library/Android/sdk');
  assert.equal(androidSdk({ HOME: '/dev' }, 'linux').replaceAll('\\', '/'), '/dev/Android/Sdk');
  assert.equal(androidSdk({ LOCALAPPDATA: '/dev' }, 'win32').replaceAll('\\', '/'), '/dev/Android/Sdk');
});

const simulatorList = JSON.stringify({
  devices: {
    'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [
      { udid: 'a', name: 'iPhone 17', state: 'Shutdown' },
      { udid: 'b', name: 'iPad', state: 'Booted' },
      { udid: 'c', name: 'iPhone 17', state: 'Shutdown', isAvailable: false },
    ],
    'com.apple.CoreSimulator.SimRuntime.tvOS-26-5': [{ udid: 'd', name: 'Apple TV', state: 'Booted' }],
  },
});

test('choose an available iOS simulator, wait for boot, install and launch by UDID', async () => {
  const api = fixture((command) => (command.startsWith('xcrun simctl list') ? simulatorList : ''));
  assert.equal((await api.selectMobileDevice('ios')).id, 'b');
  const sim = await api.selectMobileDevice('ios', { simulator: 'iPhone 17' });
  assert.deepEqual(sim, {
    target: 'ios',
    kind: 'simulator',
    id: 'a',
    name: 'iPhone 17',
    os: 'iOS 26.5',
    state: 'booted',
  });
  await api.installMobileApp(sim, '/build/My App.app');
  await api.launchMobileApp(sim, 'dev.example');
  assert.deepEqual(api.calls.slice(-5), [
    ['xcrun', 'simctl', 'bootstatus', 'a', '-b'],
    ['xcode-select', '-p'],
    ['open', '-a', 'Simulator', '--args', '-CurrentDeviceUDID', 'a'],
    ['xcrun', 'simctl', 'install', 'a', '/build/My App.app'],
    ['xcrun', 'simctl', 'launch', '--terminate-running-process', 'a', 'dev.example'],
  ]);
  await assert.rejects(api.selectMobileDevice('ios', { simulator: 'iPhone' }), /No available/);
});

test('Xcode 27 opens the selected simulator in Device Hub after it finishes booting', async () => {
  const contents = mkdtempSync(join(tmpdir(), 'Xcode Beta-'));
  onTestFinished(() => rmSync(contents, { recursive: true, force: true }));
  const hub = join(contents, 'Applications/DeviceHub.app');
  mkdirSync(hub, { recursive: true });
  const api = fixture((command) => {
    if (command.startsWith('xcrun simctl list')) return simulatorList;
    if (command === 'xcode-select -p') return join(contents, 'Developer') + '\n';
    if (command.startsWith('open -a Simulator')) throw new Error("Unable to find application named 'Simulator'");
    return '';
  });
  await api.selectMobileDevice('ios', { udid: 'a' });
  assert.deepEqual(api.calls.slice(-3), [
    ['xcrun', 'simctl', 'bootstatus', 'a', '-b'],
    ['xcode-select', '-p'],
    ['open', '-a', hub, 'devices://device/open?id=a'],
  ]);
});

test('same-name simulators require selection in JSON mode, never pick an arbitrary runtime', async () => {
  const api = fixture(() =>
    JSON.stringify({
      devices: { 'iOS-18-5': ['a', 'b'].map((udid) => ({ udid, name: 'iPhone', state: 'Booted' })) },
    }),
  );
  await assert.rejects(api.selectMobileDevice('ios', { simulator: 'iPhone', json: true }), /--udid.*\(a\).*\(b\)/s);
  assert.equal(api.calls.length, 1);
  assert.equal((await api.selectMobileDevice('ios', { udid: 'b' })).id, 'b');
});

test('reuse an iOS simulator already booting before starting a stopped one', async () => {
  const api = fixture(() => simulatorList.replace('Booted', 'Booting'));
  assert.equal((await api.selectMobileDevice('ios')).id, 'b');
  assert.deepEqual(api.calls[1], ['xcrun', 'simctl', 'bootstatus', 'b', '-b']);
});

test('devicectl uses the physical iOS UDID and ignores non-iOS, unavailable and unpaired hardware', async () => {
  let json = '';
  const api = fixture((command, args) => {
    if (command.startsWith('xcrun devicectl list')) {
      json = args.at(-1)!;
      const devices = ['phone', 'inactive', 'watch', 'unpaired'].map((name) => ({
        identifier: 'core-device-id',
        hardwareProperties: { udid: name, platform: name === 'watch' ? 'watchOS' : 'iOS' },
        connectionProperties: {
          transportType: 'wired',
          tunnelState: name === 'inactive' ? 'unavailable' : 'connected',
          pairingState: name === 'unpaired' ? 'unpaired' : 'paired',
        },
        deviceProperties: { name: 'iPhone', osVersionNumber: '26.5' },
      }));
      writeFileSync(json, JSON.stringify({ result: { devices } }));
    }
    return '';
  });
  const phone = await api.selectMobileDevice('ios', { device: true, json: true });
  assert.equal(phone.id, 'phone');
  assert.equal(existsSync(json), false);
  await api.installMobileApp(phone, '/tmp/App.app');
  await api.launchMobileApp(phone, 'dev.example');
  assert.deepEqual(api.calls.slice(-2), [
    ['xcrun', 'devicectl', 'device', 'install', 'app', '--device', 'phone', '/tmp/App.app'],
    ['xcrun', 'devicectl', 'device', 'process', 'launch', '--device', 'phone', '--terminate-existing', 'dev.example'],
  ]);
  await assert.rejects(api.selectMobileDevice('ios', { device: true, udid: 'inactive' }), /disconnected/);
});

const header = 'List of devices attached\r\n';
const attached =
  header + 'emulator-5554 device product:sdk model:sdk_gphone\r\nphone device model:Pixel_9\r\nold unauthorized\r\n';
const androidOutput = (command: string) => {
  switch (command) {
    case 'adb devices -l':
      return attached;
    case 'adb -s emulator-5554 emu avd name':
      return 'Pixel_8\r\nOK\r\n';
    case 'adb -s emulator-5554 shell getprop sys.boot_completed':
      return '1\n';
    case 'adb -s emulator-5554 shell getprop ro.product.cpu.abi':
      return 'x86_64\n';
    case 'adb -s phone shell getprop ro.product.cpu.abi':
      return 'arm64-v8a\n';
    case 'emulator -list-avds':
      return 'Pixel_8\r\nPixel_9\r\n';
    default:
      return assert.fail(`Unexpected command: ${command}`);
  }
};

test('Android discovery lists each AVD once and distinguishes serial, AVD, and physical model', async () => {
  const api = fixture(androidOutput);
  assert.deepEqual(
    (await api.listMobileDevices('android')).map((d) => [d.name, d.id, d.state]),
    [
      ['Pixel_8', 'emulator-5554', 'booted'],
      ['Pixel 9', 'phone', 'connected'],
      ['old', 'old', 'unauthorized'],
      ['Pixel_9', 'avd:Pixel_9', 'shutdown'],
    ],
  );
  assert.equal((await api.selectMobileDevice('android')).abi, 'x86_64');
  assert.equal((await api.selectMobileDevice('android', { device: true })).abi, 'arm64-v8a');
  await assert.rejects(api.selectMobileDevice('android', { device: true, serial: 'emulator-5554' }), /No available/);
  await assert.rejects(api.selectMobileDevice('android', { serial: 'old' }), /unauthorized/);
  await assert.rejects(api.selectMobileDevice('android', { serial: 'typo' }), /matching typo/);
  vi.stubEnv('ANDROID_SERIAL', 'phone');
  assert.equal((await api.selectMobileDevice('android')).id, 'phone');
  assert.equal((await api.selectMobileDevice('android', { emulator: 'Pixel_8' })).id, 'emulator-5554');
});

test('boot only the selected AVD even with other devices attaching, use its own ABI and serial', async () => {
  let started = '';
  const api = fixture(
    (command) => {
      if (command === 'adb devices -l' && started) return attached + 'emulator-5556 device\nemulator-5558 device\n';
      if (command === 'adb -s emulator-5556 emu avd name') return 'Concurrent\nOK\n';
      if (command === 'adb -s emulator-5558 emu avd name') return 'Pixel_9\nOK\n';
      if (command === 'adb -s emulator-5558 shell getprop sys.boot_completed') return '1';
      if (command === 'adb -s emulator-5558 shell getprop ro.product.cpu.abi') return 'arm64-v8a';
      if (command.startsWith('adb -s emulator-5558 install')) return 'Performing Streamed Install\r\nSuccess\r\n';
      if (
        command ===
        'adb -s emulator-5558 shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER dev.example'
      )
        return 'priority=0 preferredOrder=0\r\ndev.example/com.sample.MainActivity\r\n';
      if (command === 'adb -s emulator-5558 shell am start -W -S -n dev.example/com.sample.MainActivity')
        return 'Status: ok\r\nComplete\r\n';
      return androidOutput(command);
    },
    async (name) => {
      started = name;
      return { exitCode: null, signalCode: null };
    },
  );
  const emu = await api.selectMobileDevice('android', { emulator: 'Pixel_9' });
  assert.equal(started, 'Pixel_9');
  assert.equal(emu.id, 'emulator-5558');
  assert.equal(emu.abi, 'arm64-v8a');
  await api.installMobileApp(emu, '/tmp/App Release.apk');
  await api.launchMobileApp(emu, 'dev.example');
  assert.deepEqual(api.calls.at(-3), ['adb', '-s', emu.id, 'install', '-r', '-t', '/tmp/App Release.apk']);
});

test('emulator startup failures and unsupported ABIs fail before build', async () => {
  const failed = fixture(androidOutput, async () => ({ exitCode: 1, signalCode: null }));
  await assert.rejects(failed.selectMobileDevice('android', { emulator: 'Pixel_9' }), /exited during startup/);
  const unsupported = fixture((command) => (command.endsWith('ro.product.cpu.abi') ? 'x86' : androidOutput(command)));
  await assert.rejects(unsupported.selectMobileDevice('android'), /Unsupported Android ABI/);
  const arm32 = fixture((command) => (command.endsWith('ro.product.cpu.abi') ? 'armeabi-v7a' : androidOutput(command)));
  assert.equal((await arm32.selectMobileDevice('android')).abi, 'armeabi-v7a');
});

test('an emulator serial recycled during a build cannot receive the APK', async () => {
  let replaced = false;
  const api = fixture((command) =>
    replaced && command.endsWith('emu avd name') ? 'Different_AVD\nOK\n' : androidOutput(command),
  );
  const emu = await api.selectMobileDevice('android');
  replaced = true;
  await assert.rejects(api.installMobileApp(emu, '/tmp/App.apk'), /Cannot confirm Pixel_8/);
  assert.equal(
    api.calls.some((args) => args.includes('install')),
    false,
  );
});

test('noninteractive Android selection never defaults to a phone or an arbitrary stopped AVD', async () => {
  const api = fixture((command) => {
    if (command === 'adb devices -l') return header + 'phone device model:Pixel_8\n';
    if (command === 'emulator -list-avds') return 'INFO | Emulator version\nPixel_9\nPixel_8\n';
    return assert.fail(command);
  });
  await assert.rejects(api.selectMobileDevice('android', { json: true }), /--emulator.*Pixel_9.*Pixel_8/s);
  const list = await api.listMobileDevices('android');
  assert.deepEqual(
    list.map((d) => d.id),
    ['phone', 'avd:Pixel_9', 'avd:Pixel_8'],
  );
});

test('reject adb failures with successful exit codes and prevent shell interpretation of invalid package IDs', async () => {
  const phone: MobileDevice = { target: 'android', kind: 'device', id: 'phone', name: 'Pixel', state: 'connected' };
  const api = fixture((command) =>
    command.includes('resolve-activity') ? 'dev.example/.MainActivity' : 'Failure [INSTALL_FAILED]\r\n',
  );
  await assert.rejects(api.launchMobileApp(phone, 'dev.example; unwanted'), /Invalid Android application ID/);
  assert.deepEqual(api.calls, []);
  await assert.rejects(api.installMobileApp(phone, '/tmp/App.apk'), /INSTALL_FAILED/);
  await assert.rejects(api.launchMobileApp(phone, 'dev.example'), /launch failed/);
  const other = fixture(() => 'dev.other/.MainActivity');
  await assert.rejects(other.launchMobileApp(phone, 'dev.example'), /launcher Activity/);
  assert.equal(other.calls.length, 1);
});
