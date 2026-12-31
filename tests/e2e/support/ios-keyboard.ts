// The start of an E2E run on iOS: a field that gets the focus must bring up the on-screen keyboard.
//
// A simulator that once saw a hardware keyboard can keep the on-screen one down, also when the Mac's
// "Connect Hardware Keyboard" is off. The field has the focus and a caret, and every test that waits for
// the keyboard fails. One setting of the simulator decides it. This only reads it.

const DOMAIN = 'com.apple.keyboard.preferences';
const KEY = 'AutomaticMinimizationEnabled';

/**
 * What the simulator says about its on-screen keyboard, for the run's `keyboard:` line. Throws when the
 * setting can keep the keyboard down, with the command that changes it.
 * `spawn` runs a command inside the simulator and returns its stdout; `prefix` is that command's start as
 * a person types it.
 */
export function expectSoftKeyboard(spawn: (...args: string[]) => string, prefix: string): string {
  let value: string;
  try {
    value = spawn('defaults', 'read', DOMAIN, KEY).trim();
  } catch (error: any) {
    if (/does not exist/.test(String(error?.stderr ?? error?.message))) return `${KEY} not set`;
    return `NOT READ, the simulator did not answer for ${KEY}`;
  }
  if (value === '0') return `${KEY} 0, the on-screen keyboard comes up`;
  if (value !== '1') return `NOT READ, ${KEY} is ${JSON.stringify(value)}`;
  throw new Error(
    `has ${KEY} 1, so a field with the focus can stay without the on-screen keyboard. Change it with:\n` +
      `  ${prefix} defaults write ${DOMAIN} ${KEY} -bool NO\n` +
      'No restart is needed.',
  );
}
