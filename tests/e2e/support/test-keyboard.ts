// The start of an E2E run on Android: the keyboard in use must be one that shows a window.
//
// agent-device can switch a device to a test keyboard of its own. That one accepts text and counts as
// shown, but draws nothing and covers nothing, so a test of what the keyboard covers cannot pass.
// `agent-device open --no-test-ime` does not switch it on, and does not switch it off either: only
// closing the session that switched it on brings the earlier keyboard back.
import type { Shell } from './animation-scale.ts';

/** The package of agent-device's test keyboard. */
const TEST_KEYBOARD = 'com.callstack.agentdevice.imehelper';
/** Where agent-device keeps the keyboard it replaced. */
const PREVIOUS_KEYBOARD = 'agent_device_ime_helper_previous_ime';
const GUIDE = '.agents/skills/e2e-qa/SKILL.md, step C';

/**
 * The keyboard in use, as `package/service`. Throws when it is the test keyboard, with the commands
 * that bring the real one back. Changes nothing on the device.
 * `session`: the agent-device session of the run, when it names one.
 */
export function expectRealKeyboard(shell: Shell, serial: string, session?: string): string {
  const setting = (name: string) => {
    const value = shell(`settings get secure ${name}`).trim();
    return value === 'null' ? '' : value;
  };
  const keyboard = setting('default_input_method');
  if (!keyboard.startsWith(`${TEST_KEYBOARD}/`)) return keyboard || 'none';
  const before = setting(PREVIOUS_KEYBOARD) || '<one of `ime list -s`>';
  const fix = session
    ? [
        `agent-device close --session ${session}`,
        `agent-device open --platform android --no-test-ime --session ${session} --json`,
      ]
    : [`adb -s ${serial} shell ime set ${before}`];
  throw new Error(
    `it uses agent-device's test keyboard (${keyboard}), which shows no window. ${
      session
        ? 'Open the session again with --no-test-ime (this can lease another device)'
        : 'Close the agent-device session that uses it. If none is left, switch back'
    }:\n${fix.map((command) => `  ${command}\n`).join('')}See ${GUIDE}.`,
  );
}
