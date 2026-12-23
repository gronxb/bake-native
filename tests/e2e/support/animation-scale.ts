// Android's three animation scales: the values in use, not the values in the settings table.
//
// WindowManagerService keeps each scale in a field and hands the animator one to every app
// (`ValueAnimator.setDurationScale(getCurrentAnimatorScale())`). When a setting changes, it reads
// the table with the field's present value as the default. So deleting a setting keeps the last
// scale in use, while `settings get` says `null`. `dumpsys window windows` prints the fields
// (API 28 to 36; `dumpsys window` without an argument leaves the line out).
//
// Every device call is synchronous, so a scale can also be put back in a signal or exit handler.

/** Runs one `adb shell` command and returns its stdout. Throws when the command fails. */
export type Shell = (command: string) => string;

export interface AnimationScales {
  window: number;
  transition: number;
  animator: number;
}

const SETTING: Record<keyof AnimationScales, string> = {
  window: 'window_animation_scale',
  transition: 'transition_animation_scale',
  animator: 'animator_duration_scale',
};
const SCALES = Object.keys(SETTING) as (keyof AnimationScales)[];
export const NORMAL_SCALES: Readonly<AnimationScales> = { window: 1, transition: 1, animator: 1 };

const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const same = (a: number, b: number) => Math.abs(a - b) < 0.001;
export const formatScales = (scales: Partial<AnimationScales>) =>
  SCALES.filter((name) => scales[name] !== undefined)
    .map((name) => `${name}=${scales[name]}`)
    .join(' ');

/** The scales in use in a `dumpsys window windows` text, or undefined when it does not say. */
export function parseAnimationScales(dump: string): AnimationScales | undefined {
  const line = /Animation settings: disabled=(true|false) window=(\S+) transition=(\S+) animator=(\S+)/.exec(dump);
  if (!line) return undefined;
  const [window, transition, animator] = line.slice(2).map(Number);
  if (![window, transition, animator].every(Number.isFinite)) return undefined;
  // Battery saver can turn animations off (its `disable_animation` policy, off by default on API 34):
  // the system then uses 0, whatever the fields hold.
  if (line[1] === 'true') return { window: 0, transition: 0, animator: 0 };
  return { window, transition, animator };
}

export function readAnimationScales(shell: Shell): AnimationScales {
  const scales = parseAnimationScales(shell('dumpsys window windows'));
  if (!scales) throw new Error('`dumpsys window windows` does not print the animation scales in use');
  return scales;
}

/** Waits for the window manager to take over the new settings (it does so on its own thread). */
function waitForScales(
  shell: Shell,
  want: Partial<AnimationScales>,
  sleep: (ms: number) => void,
  retries = 20,
): AnimationScales {
  for (let attempt = 0; ; attempt++) {
    const now = readAnimationScales(shell);
    if (SCALES.every((name) => want[name] === undefined || same(now[name], want[name]))) return now;
    if (attempt === retries)
      throw new Error(`the animation scales in use are ${formatScales(now)}, expected ${formatScales(want)}`);
    sleep(100);
  }
}

const put = (shell: Shell, name: keyof AnimationScales, value: string | number) =>
  shell(`settings put global ${SETTING[name]} ${value}`);

/**
 * True only when the device says it is an emulator. A phone may be someone's own, so its settings
 * are never changed. A device that does not say counts as a phone.
 */
export function isEmulator(shell: Shell): boolean {
  const property = (name: string) => shell(`getprop ${name}`).trim();
  return (
    property('ro.kernel.qemu') === '1' ||
    property('ro.boot.qemu') === '1' ||
    /^(goldfish|ranchu)$/.test(property('ro.hardware'))
  );
}

/** Reads the values in use and changes nothing. Throws when one is not 1. */
export function expectNormalScales(shell: Shell): AnimationScales {
  return waitForScales(shell, NORMAL_SCALES, () => {}, 0);
}

/** Sets all three scales to 1 and returns the values then in use. Throws when one is not 1. */
export function normalizeAnimationScales(shell: Shell, sleep = pause): AnimationScales {
  for (const name of SCALES) put(shell, name, 1);
  return waitForScales(shell, NORMAL_SCALES, sleep);
}

/** What the helper needs of `process` (tests pass a fake). */
export type SignalHost = Pick<NodeJS.Process, 'on' | 'off' | 'listenerCount' | 'kill' | 'pid' | 'platform'>;

/**
 * Runs `body` with other animation scales, then puts the earlier settings back: also when `body` or
 * a device call fails, and when this process exits or gets a stop signal. A process killed
 * outright cannot do it; the next run's start check does. Refuses a phone.
 */
export async function withAnimationScales<T>(
  shell: Shell,
  want: Partial<AnimationScales>,
  body: () => T | Promise<T>,
  { host = process, sleep = pause }: { host?: SignalHost; sleep?: (ms: number) => void } = {},
): Promise<T> {
  if (!isEmulator(shell)) throw new Error('animation scales are only changed on an emulator, never on a phone');
  const names = SCALES.filter((name) => want[name] !== undefined);
  const before = names.map((name) => {
    const value = shell(`settings get global ${SETTING[name]}`).trim();
    return { name, value: value && value !== 'null' ? value : undefined };
  });

  let restored = false;
  const restore = () => {
    if (restored) return;
    for (const { name, value } of before) put(shell, name, value ?? 1);
    // Deleting before 1 is in use would keep the test's scale: the default is the value in use.
    waitForScales(shell, Object.fromEntries(before.map(({ name, value }) => [name, Number(value ?? 1)])), sleep);
    for (const { name, value } of before) {
      if (value === undefined) shell(`settings delete global ${SETTING[name]}`);
    }
    restored = true;
  };
  const report = (error: unknown) => console.error('animation scales were not restored:', error);
  const onExit = () => {
    try {
      restore();
    } catch (error) {
      report(error);
    }
  };
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', host.platform === 'win32' ? 'SIGBREAK' : 'SIGHUP'];
  const onSignal = (signal: NodeJS.Signals) => {
    onExit();
    release();
    // Our listener replaced the default action. Without another listener, stop as asked.
    if (host.listenerCount(signal) === 0) host.kill(host.pid, signal);
  };
  const release = () => {
    host.off('exit', onExit);
    for (const signal of signals) host.off(signal, onSignal);
  };

  host.on('exit', onExit);
  for (const signal of signals) host.on(signal, onSignal);
  let result: T;
  try {
    for (const name of names) put(shell, name, want[name]!);
    waitForScales(shell, want, sleep);
    result = await body();
  } catch (error) {
    // This failure is the one to show; one of the restore is only printed.
    onExit();
    release();
    throw error;
  }
  try {
    restore();
  } finally {
    release();
  }
  return result;
}
