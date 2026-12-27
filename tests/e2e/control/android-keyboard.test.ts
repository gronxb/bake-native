import assert from 'node:assert/strict';
import { test } from 'vitest';
import { checkKeyboardAfterOpen } from './android-keyboard.ts';

const helper = 'com.callstack.agentdevice.imehelper/.TestInputMethodService';
const real = 'com.google.android.inputmethod.latin/.LatinIME';
const second = { deviceId: 'emulator-5562', session: 'android-1', selection: { platform: 'android' as const } };
const server = 'tcp:127.0.0.1:5038';

function keyboard(current: string) {
  const reads: string[][] = [];
  return {
    reads,
    shell: (serial: string, socket?: string) => (command: string) => {
      assert.match(command, /^settings get secure /);
      reads.push([serial, socket ?? '', command]);
      return command.endsWith('default_input_method') ? current : real;
    },
  };
}

test('after launch the helper is a setup error naming the actual keyboard and worker', () => {
  const { reads, shell } = keyboard(helper);
  const env = { E2E_ANDROID_SERIAL: 'emulator-5560,emulator-5562', E2E_ADB_SERVER_SOCKET: server };
  assert.throws(
    () => checkKeyboardAfterOpen(second, env, shell),
    (e: Error) => e.message.startsWith('SETUP:') && e.message.includes(helper),
  );
  assert.deepEqual(reads[0], [second.deviceId, server, 'settings get secure default_input_method']);
});

test('a phone and an automatically selected device use the bound id and only read the current keyboard', () => {
  const { reads, shell } = keyboard(real);
  checkKeyboardAfterOpen({ ...second, deviceId: 'phone' }, {}, shell);
  checkKeyboardAfterOpen(second, {}, shell);
  assert.deepEqual(reads, [
    ['phone', '', 'settings get secure default_input_method'],
    [second.deviceId, '', 'settings get secure default_input_method'],
  ]);
});

test('an attached worker reads its own lease and refuses a mismatched device', () => {
  const { reads, shell } = keyboard(real);
  const env = { E2E_ANDROID_CLOUD_SESSIONS: 'one,two', E2E_ADB_SERVER_SOCKET: server };
  checkKeyboardAfterOpen(second, env, shell, (session) => 'leased-' + session);
  assert.deepEqual(reads, [['leased-two', server, 'settings get secure default_input_method']]);
  const single = { ...env, E2E_ANDROID_CLOUD_SESSIONS: 'one', E2E_ANDROID_SERIAL: 'other' };
  assert.throws(() => checkKeyboardAfterOpen(second, single, shell, () => 'leased-one'), /SETUP/);
  assert.equal(reads.length, 1);
});

test('a remote device without local adb and apksim never query a local phone', () => {
  const { reads, shell } = keyboard(real);
  for (const env of [
    { E2E_ANDROID_CLOUD_SESSIONS: 'remote' },
    { E2E_ANDROID_CLOUD: '1' },
    { E2E_CONTROL: 'expo' },
    { E2E_ANDROID_SERIAL: 'apksim:one' },
    { AGENT_DEVICE_DAEMON_BASE_URL: 'https://example.org' },
  ])
    checkKeyboardAfterOpen(second, env, shell);
  assert.deepEqual(reads, []);
});
