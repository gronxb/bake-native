// The start of a run: every device it uses must play animations at their normal speed.
//
// Android: a phone is only read, never changed. On an emulator it sets the three animation scales to 1, reads back the values in use and stops the run
// when one is not 1 (animation-scale.ts). It also removes a display size, density or font scale
// that a stopped run left behind (device-display.ts). iOS: reads Reduce Motion and Slow Animations of the
// simulator and stops the run when one is on. macOS and Windows: reads the reduced motion setting of
// this computer and stops the run when it is on. A device this machine cannot ask is reported as
// "not read", never as normal. Each line is printed and kept for the run's summary.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { checkAndroidSerial, RESERVED_ANDROID_SERIALS } from '@bake-native/testing/adb';
import { isApksimSerial } from '@bake-native/testing/providers';
import type { Reporter } from 'e2e';
import { describeOverrides, normalizeDisplay, readDisplayOverrides } from './device-display.ts';
import {
  expectNormalScales,
  formatScales,
  isEmulator,
  normalizeAnimationScales,
  type Shell,
} from './animation-scale.ts';
import { BUNDLES } from '@bake-native/testing/targets';
import { CONFIGURATION_KEY, describeInstalledApp } from '../ios-configuration.ts';
import { expectSoftKeyboard } from './ios-keyboard.ts';
import { expectRealKeyboard } from './test-keyboard.ts';

type Env = Readonly<Record<string, string | undefined>>;
type Exec = (file: string, args: string[], env?: Record<string, string>) => string;

export const csv = (raw: string | undefined) =>
  (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const exec: Exec = (file, args, env = {}) =>
  execFileSync(file, args, {
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 64 << 20,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });

/** `adb shell` on one device, synchronous. `server`: ADB_SERVER_SOCKET of another adb server. */
export function adbShell(serial: string, server?: string, run: Exec = exec): Shell {
  checkAndroidSerial(serial);
  return (command) => run('adb', ['-s', serial, 'shell', command], server ? { ADB_SERVER_SOCKET: server } : {});
}

export type AndroidMotionPlan = { serials: string[]; server?: string } | { unread: string };

/** What the plan asks of this machine: the adb devices, and the device a farm session leased. */
export interface AndroidDevices {
  attached: () => string[];
  leasedBy: (session: string) => string | undefined;
}

/** The adb devices a run uses, or why this machine cannot ask them. */
export function androidMotionPlan(env: Env, { attached, leasedBy }: AndroidDevices): AndroidMotionPlan {
  const server = env.E2E_ADB_SERVER_SOCKET || undefined;
  const serials = csv(env.E2E_ANDROID_SERIAL);
  const names = csv(env.E2E_ANDROID_DEVICE);
  const sessions = csv(env.E2E_ANDROID_CLOUD_SESSIONS);
  if (env.E2E_ANDROID_CLOUD === '1') return { unread: 'the run leases its devices after this check' };
  if (sessions.length) {
    // Serials repeat across machines: only the lease's own adb server proves which device it is.
    if (!server) return { unread: 'a leased device needs E2E_ADB_SERVER_SOCKET, its own adb server, to be read' };
    const leased = sessions.map((session) => leasedBy(session) ?? (sessions.length === 1 ? serials[0] : undefined));
    const missing = sessions.filter((_, i) => !leased[i]);
    return missing.length
      ? { unread: `no adb serial is known for session ${missing.join(', ')}` }
      : { serials: leased as string[], server };
  }
  if ([...names, ...serials].some(isApksimSerial)) return { unread: 'apksim is not an adb device' };
  // The engine takes E2E_ANDROID_DEVICE first; it is a serial, or a phone's name.
  const named = names.filter((name) => /^emulator-\d+$|:\d+$/.test(name));
  if (named.length && named.length === names.length) return { serials: named, server };
  if (serials.length) return { serials, server };
  const found = attached();
  if (found.length === 1) return { serials: found, server };
  if (!found.length) return { unread: 'adb lists no device' };
  throw new Error(`adb lists ${found.join(', ')}: name the run's device with E2E_ANDROID_SERIAL`);
}

const notes: string[] = [];
const note = (line: string, topic = 'animation speed') => {
  notes.push(line);
  // Not stdout: a JSON reporter or a measuring script may own it.
  console.error(`${topic}: ${line}`);
};

/**
 * The start check of one device. An emulator is set to normal speed and to its own display; a phone
 * is only read. Throws when an animation scale in use is not 1, or when an override stays.
 * `keyboard`: also throw on an emulator that uses agent-device's test keyboard (test-keyboard.ts).
 */
export function checkAndroidDevice(serial: string, server?: string, run?: Exec, keyboard?: { session?: string }): void {
  try {
    const shell = adbShell(serial, server, run);
    if (isEmulator(shell)) {
      const scales = formatScales(normalizeAnimationScales(shell));
      const removed = normalizeDisplay(shell);
      note(`android ${serial}: in use ${scales}${removed && `; removed a left-over override (${removed})`}`);
      if (keyboard) note(`android ${serial}: ${expectRealKeyboard(shell, serial, keyboard.session)}`, 'keyboard');
    } else {
      const scales = formatScales(expectNormalScales(shell));
      const kept = describeOverrides(readDisplayOverrides(shell));
      note(`android ${serial} (phone, only read): in use ${scales}${kept && `; its own display settings: ${kept}`}`);
    }
  } catch (error) {
    // The runner prints the message only, not the cause.
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(`android ${serial} is not in its normal state: ${why}`, { cause: error });
  }
}

/** True in the main process of an `e2e run` that includes the target `name`. */
export function startsRun(name: string, argv: readonly string[] = process.argv, worker = !!process.send): boolean {
  if (worker || !argv.includes('run')) return false;
  const targets = argv.flatMap((arg, i) =>
    arg === '--target' || arg === '-t' ? csv(argv[i + 1]) : arg.startsWith('--target=') ? csv(arg.slice(9)) : [],
  );
  return !targets.length || targets.includes(name);
}

const attachedDevices = (server?: string) =>
  exec('adb', ['devices'], server ? { ADB_SERVER_SOCKET: server } : {})
    .split(/\r?\n/)
    .flatMap((line) => /^(\S+)\tdevice$/.exec(line.trimEnd())?.[1] ?? [])
    .filter((serial) => !RESERVED_ANDROID_SERIALS.includes(serial));

/** The device agent-device recorded for an attached session (no record: undefined). */
export function attachedSessionSerial(session: string): string | undefined {
  const root = process.env.AGENT_DEVICE_STATE_DIR || join(homedir(), '.agent-device');
  try {
    const record = JSON.parse(readFileSync(join(root, 'remote-connections', `${session}.json`), 'utf8'));
    return /^android:mobile:(.+)$/.exec(String(record.deviceKey))?.[1];
  } catch {
    return undefined;
  }
}

const checked = new Set<string>();

/**
 * The start check of a config's Android target. Each device once, in the main process only.
 * `serial`: the adb device the config's own tests use, when they name it another way.
 * `realKeyboard`: the run needs a keyboard with a window on an emulator.
 */
export function checkAndroidRun(
  name: string,
  {
    serial,
    env = process.env,
    argv,
    realKeyboard = false,
  }: { serial?: string; env?: Env; argv?: readonly string[]; realKeyboard?: boolean } = {},
): void {
  if (!startsRun(name, argv)) return;
  const server = env.E2E_ADB_SERVER_SOCKET || undefined;
  const plan = serial
    ? { serials: [serial], server }
    : androidMotionPlan(env, { attached: () => attachedDevices(server), leasedBy: attachedSessionSerial });
  if ('unread' in plan) return note(`android: NOT READ, ${plan.unread}`);
  // One serial per session, in the same order.
  const sessions = csv(env.E2E_ANDROID_CLOUD_SESSIONS);
  for (const [i, serial] of plan.serials.entries()) {
    if (checked.has(serial)) continue;
    checkAndroidDevice(serial, plan.server, undefined, realKeyboard ? { session: sessions[i] } : undefined);
    checked.add(serial);
  }
}

// ---- iOS

const SLOW_ANIMATIONS = 'com.apple.UIKit.SimulatorSlowMotionAnimationState';

type Reading = 'on' | 'off' | 'NOT READ';

/** `spawn` runs a command inside the simulator and returns its stdout. */
export function readIosMotion(spawn: (...args: string[]) => string): { reduceMotion: Reading; slow: Reading } {
  const read = (args: string[], value: RegExp, unset?: RegExp): Reading => {
    try {
      const found = value.exec(spawn(...args).trim())?.[1];
      return found === undefined ? 'NOT READ' : found === '0' ? 'off' : 'on';
    } catch (error: any) {
      return unset?.test(String(error?.stderr ?? error?.message)) ? 'off' : 'NOT READ';
    }
  };
  return {
    // A simulator where nobody changed it has no such key.
    reduceMotion: read(
      ['defaults', 'read', 'com.apple.Accessibility', 'ReduceMotionEnabled'],
      /^(\d+)$/,
      /does not exist/,
    ),
    // The Slow Animations menu item is kept as the state of this notification.
    slow: read(['notifyutil', '-g', SLOW_ANIMATIONS], /\s(\d+)$/),
  };
}

/** The start check of one simulator. `set`: the device set of a leased one. */
export function checkIosSimulator(udid: string, set = process.env.E2E_IOS_DEVICE_SET, run: Exec = exec): void {
  const simctl = ['simctl', ...(set ? ['--set', set] : []), 'spawn', udid];
  const { reduceMotion, slow } = readIosMotion((...args) => run('xcrun', [...simctl, ...args]));
  note(`ios ${udid}: Reduce Motion ${reduceMotion}, Slow Animations ${slow}`);
  if (reduceMotion === 'on')
    throw new Error(`simulator ${udid} has Reduce Motion on: turn it off in Settings > Accessibility > Motion`);
  // A command, not a menu: its place differs between Xcode versions, and a leased simulator has none.
  if (slow === 'on')
    throw new Error(
      `simulator ${udid} has Slow Animations on. Turn it off with: ` +
        `xcrun ${simctl.join(' ')} notifyutil -s ${SLOW_ANIMATIONS} 0 -p ${SLOW_ANIMATIONS}`,
    );
}

const leasesIos = (env: Env) => env.E2E_IOS_CLOUD === '1' || csv(env.E2E_IOS_CLOUD_SESSIONS).length > 0;

/** The simulators a run uses, or why this machine cannot ask them. */
function iosPlan(env: Env): { udids: string[]; set?: string } | { unread: string } {
  const udids = csv(env.E2E_IOS_DEVICE);
  const set = env.E2E_IOS_DEVICE_SET || undefined;
  if (leasesIos(env)) {
    if (udids.length && set) return { udids, set };
    return { unread: 'set E2E_IOS_DEVICE and E2E_IOS_DEVICE_SET (tests/e2e/README.md, "Animation speed")' };
  }
  if (env.E2E_IOS_PHYSICAL === '1') return { unread: 'simctl cannot ask a USB iPhone' };
  return udids.length ? { udids, set } : { unread: 'no E2E_IOS_DEVICE' };
}

/** The start check of a leased iOS session or a USB iPhone, which `iosRun` does not look at. */
export function checkIosLease(env: Env = process.env, argv?: readonly string[]): void {
  if (!startsRun('ios', argv)) return;
  const plan = iosPlan(env);
  if ('unread' in plan) note(`ios: NOT READ, ${plan.unread}`);
  else if (leasesIos(env)) for (const udid of plan.udids) checkIosSimulator(udid, plan.set);
}

/** What each simulator of the run says about its on-screen keyboard (ios-keyboard.ts). Only reads. */
export function iosKeyboardLines(env: Env, run: Exec = exec): string[] {
  const plan = iosPlan(env);
  if ('unread' in plan) return [`ios: NOT READ, ${plan.unread}`];
  return plan.udids.map((udid) => {
    const simctl = ['simctl', ...(plan.set ? ['--set', plan.set] : []), 'spawn', udid];
    try {
      const said = expectSoftKeyboard((...args) => run('xcrun', [...simctl, ...args]), `xcrun ${simctl.join(' ')}`);
      return `ios ${udid}: ${said}`;
    } catch (error) {
      throw new Error(`simulator ${udid} ${(error as Error).message}`, { cause: error });
    }
  });
}

/** The start check of the on-screen keyboard, for a run whose tests need one. */
export function checkIosKeyboard(env: Env = process.env, argv?: readonly string[]): void {
  if (startsRun('ios', argv)) for (const line of iosKeyboardLines(env)) note(line, 'keyboard');
}

/** How the app on each simulator of the run was built, as the app says it (ios-configuration.ts). Only reads. */
export function iosAppLines(env: Env, run: Exec = exec): string[] {
  const plan = iosPlan(env);
  if ('unread' in plan) return [`ios: NOT READ, ${plan.unread}`];
  const read = (udid: string): string | undefined => {
    const set = plan.set ? ['--set', plan.set] : [];
    let app: string;
    try {
      app = run('xcrun', ['simctl', ...set, 'get_app_container', udid, BUNDLES.iosBrownfield, 'app']).trim();
    } catch {
      return undefined;
    }
    try {
      return run('plutil', ['-extract', CONFIGURATION_KEY, 'raw', join(app, 'Info.plist')]).trim();
    } catch {
      return '';
    }
  };
  return plan.udids.map((udid) => {
    try {
      return `ios ${udid}: ${describeInstalledApp(read(udid), env)}`;
    } catch (error) {
      throw new Error(`simulator ${udid} ${(error as Error).message}`, { cause: error });
    }
  });
}

/** The start check of the app under test. Its lines are in the summary, so each result names its build. */
export function checkIosApp(env: Env = process.env, argv?: readonly string[]): void {
  if (startsRun('ios', argv)) for (const line of iosAppLines(env)) note(`app ${line}`, 'app');
}

// ---- macOS and Windows

/** Whether this computer shows less motion, asked in the way of its system. */
export function readDesktopMotion(platform: 'macos' | 'windows', run: Exec = exec): Reading {
  try {
    if (platform === 'macos') {
      const value = run('defaults', ['read', 'com.apple.universalaccess', 'reduceMotion']).trim();
      return value === '0' ? 'off' : value === '1' ? 'on' : 'NOT READ';
    }
    const ask = 'Add-Type -AssemblyName PresentationFramework; [Windows.SystemParameters]::ClientAreaAnimation';
    const value = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ask]).trim();
    return value === 'True' ? 'off' : value === 'False' ? 'on' : 'NOT READ';
  } catch (error: any) {
    // A Mac where nobody changed it has no such key.
    return /does not exist/.test(String(error?.stderr ?? error?.message)) ? 'off' : 'NOT READ';
  }
}

/** What to print of this computer. Throws when it shows less motion. It only reads: the setting is the owner's. */
export function expectDesktopMotion(platform: 'macos' | 'windows', run: Exec = exec): string {
  const reduced = readDesktopMotion(platform, run);
  if (reduced === 'on')
    throw new Error(
      'did not run: this computer shows less motion, and apps follow it. Turn animations on in its settings',
    );
  return `${platform}: reduced motion ${reduced}`;
}

/** The start check of a desktop target, which is this computer. */
export function checkDesktopRun(platform: 'macos' | 'windows', argv?: readonly string[]): void {
  if (startsRun(platform, argv)) note(expectDesktopMotion(platform));
}

/** For a control layer whose devices this machine never reaches. */
export function noteUnread(name: string, why: string, argv?: readonly string[]): void {
  if (startsRun(name, argv)) note(`${name}: NOT READ, ${why}`);
}

/** Puts the lines of the start check in the run's summary and its output directory. */
export function deviceMotionReporter(): Reporter {
  return {
    name: 'device-motion',
    reportFiles: (run) =>
      notes.length
        ? [
            {
              path: `${run.outputDir}/device-motion.txt`,
              content: `${notes.join('\n')}\n`,
              label: 'Animation speed',
              note: `(${notes.join('; ')})`,
            },
          ]
        : [],
  };
}
