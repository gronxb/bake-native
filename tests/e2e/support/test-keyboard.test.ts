import assert from 'node:assert/strict';
import { test } from 'vitest';
import { expectRealKeyboard } from './test-keyboard.ts';

const GBOARD = 'com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME';
const TEST = 'com.callstack.agentdevice.imehelper/.TestInputMethodService';

/** A device whose secure settings are `settings`; anything but a read of one fails. */
const device =
  (settings: Record<string, string>) =>
  (command: string): string => {
    const name = /^settings get secure (\S+)$/.exec(command)?.[1];
    assert.ok(name, `not a read: ${command}`);
    return `${settings[name] ?? 'null'}\n`;
  };

const message = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  return assert.fail('the check let the run start');
};

test('a real keyboard passes and is named; a device without one says so', () => {
  assert.equal(expectRealKeyboard(device({ default_input_method: GBOARD }), 'emulator-5560'), GBOARD);
  assert.equal(expectRealKeyboard(device({}), 'emulator-5560'), 'none');
  // Left over from an earlier session: the keyboard in use counts, not the record.
  const restored = device({ default_input_method: GBOARD, agent_device_ime_helper_previous_ime: TEST });
  assert.equal(expectRealKeyboard(restored, 'emulator-5560', 'mine'), GBOARD);
});

test('the test keyboard of a session stops the run with the commands that open it again', () => {
  const shell = device({ default_input_method: TEST, agent_device_ime_helper_previous_ime: GBOARD });
  const text = message(() => expectRealKeyboard(shell, 'emulator-5560', 'mine'));
  assert.match(text, /^it uses agent-device's test keyboard/);
  const close = text.indexOf('\n  agent-device close --session mine\n');
  const open = text.indexOf('\n  agent-device open --platform android --no-test-ime --session mine --json\n');
  assert.ok(close > 0 && open > close, text);
  assert.match(text, /e2e-qa\/SKILL\.md, step C\.$/);
});

test('without a session the message names the keyboard to switch back to', () => {
  const shell = device({ default_input_method: TEST, agent_device_ime_helper_previous_ime: GBOARD });
  const text = message(() => expectRealKeyboard(shell, 'emulator-5560'));
  assert.ok(text.includes(`\n  adb -s emulator-5560 shell ime set ${GBOARD}\n`), text);
  assert.match(
    message(() => expectRealKeyboard(device({ default_input_method: TEST }), 'emulator-5560')),
    /ime list -s/,
  );
});
