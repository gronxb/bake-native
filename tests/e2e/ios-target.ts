// The iOS simulator target every e2e config uses, and what a run on it needs around the tests
// (what the shell wrappers around the flicker and parity5 iOS runs used to do):
//   E2E_IOS_DEVICE   UDID (or name) of an existing booted simulator. There is no default: a run
//                    never picks a simulator on its own, since another project or test may own it.
//   E2E_IOS_SESSION  agent-device session name. Defaults to one per simulator (e2e-ios-<udid>),
//                    so two runs on different simulators never share a session.
//
// Every `e2e run` that includes an ios target (`ios()`, main process only; workers are forked and
// load the config too):
//   - takes the lock of its session name (agent-device-runner.ts `lockSession`): a second run with
//     the same E2E_IOS_SESSION is refused (or waits, E2E_SESSION_LOCK_WAIT_MS) instead of sharing
//     and then cleaning up the first run's sessions and runner;
//   - starts the shared agent-device daemon from a short-lived CLI before any worker
//     (`ensureDaemon`), so the daemon is not a child of this run and a tree kill of this run (a
//     tool timeout) cannot take it, and every other run's sessions, down with it.
//
// `iosRun(hint)`, called by a config that runs on the simulator, in the runner's main process
// only:
//   - before any test: the simulator must be booted and no agent-device session may own it;
//   - when the runner exits (also after a failure or Ctrl-C): agent-device's close keeps the
//     session's XCUITest runner warm for a while, holding the simulator, so the runner of this
//     session is stopped (agent-device-runner.ts: only that runner, found by its runner.log).
// A config that also has a web target and does not call iosRun loads without E2E_IOS_DEVICE;
// only its ios target fails.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mobile } from '@e2e-dev/mobile';
import { resolveCloudBinary } from '@bake-native/testing/providers';
import { iosTarget } from '@bake-native/testing/targets';
import {
  agentDevice,
  liveSession,
  checkFreeSimulator,
  checkSimulatorDefaults,
  checkSimulatorWidgets,
  lockSession,
} from './agent-device-runner.ts';
import { ensureLocalDaemon, selectedTargets } from './mobile-run.ts';
import { checkIosSimulator } from './support/device-motion.ts';

export { selectedTargets };

const here = dirname(fileURLToPath(import.meta.url));

export function iosDevices(): string[] {
  const raw = process.env.E2E_IOS_DEVICE ?? '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function iosDevice(): string {
  return iosDevices()[0] || 'E2E_IOS_DEVICE-is-not-set';
}

export function iosSession(): string {
  const list = iosDevices();
  return process.env.E2E_IOS_SESSION || (list.length > 1 ? 'e2e-ios-pool' : `e2e-ios-${iosDevice()}`);
}

// These actions must use the very session that opened the app, including an attached cloud lease.
export function iosAction(args: string[]): string {
  const cloud = process.env.E2E_IOS_CLOUD_SESSIONS?.trim();
  const session = cloud || (process.env.E2E_IOS_PHYSICAL === '1' ? iosSession() + '-0' : liveSession(iosDevice()));
  if (!session) throw new Error(`no agent-device session holds ${iosDevice()}`);
  const command = [...args, '--session', session];
  const options = { encoding: 'utf8' as const, timeout: 60000 };
  return cloud
    ? execFileSync(resolveCloudBinary(undefined, process.env), command, options)
    : String(agentDevice(command, options));
}

/** The brownfield app on the run's simulator (@bake-native/testing `iosTarget`). */
export function ios(options: Record<string, unknown> = {}) {
  const name = typeof options.name === 'string' ? options.name : 'ios';
  armIosRun(name);
  ensureLocalDaemon(name, Boolean(options.device || process.env.E2E_IOS_DEVICE));
  return iosTarget(mobile, { session: iosSession(), ...options });
}

/** The runner's main process (workers are forked with an IPC channel). */
const isMainProcess = () => typeof process.send !== 'function';

/** Steps for the runner's exit, run before the session lock is released. */
const atExit: Array<() => void> = [];
let locked = false;

/** Session lock for an `e2e run` that includes the ios target `name` (see the top). */
export function armIosRun(name: string): void {
  // Without E2E_IOS_DEVICE the ios target fails on its own; a web-only run needs neither.
  if (locked || !process.env.E2E_IOS_DEVICE || !isMainProcess() || !process.argv.includes('run')) return;
  const only = selectedTargets();
  if (only.length && !only.includes(name)) return;
  locked = true;
  const release = lockSession(iosSession(), { device: iosDevice() });
  process.once('exit', () => {
    for (const step of atExit) {
      try {
        step();
      } catch {
        /* reported by the step */
      }
    }
    release();
  });
}

let armed = false;

/** Preflight and runner cleanup for a config that runs on the simulator (see the top). */
export function iosRun(hint: string): void {
  const devices = iosDevices();
  if (!devices.length) throw new Error(`E2E_IOS_DEVICE is not set: ${hint}`);
  if (!isMainProcess() || armed) return;
  armed = true;
  armIosRun('ios');
  ensureLocalDaemon('ios', true);
  for (const device of devices) {
    checkFreeSimulator(device);
    checkSimulatorDefaults(device);
    checkIosSimulator(device);
    checkSimulatorWidgets(device);
  }
  const session = iosSession();
  const cleanup = () => {
    for (const [idx, device] of devices.entries()) {
      const slotSession = devices.length > 1 ? `${session}-${idx}` : session;
      try {
        execFileSync(
          'node',
          [join(here, 'agent-device-runner.ts'), 'cleanup', '--session', slotSession, '--udid', device],
          {
            stdio: ['ignore', 'inherit', 'inherit'],
            timeout: 120000,
          },
        );
      } catch {
        /* reported by the script itself */
      }
    }
  };
  // Before the session lock is released (no other run may take the session mid-cleanup).
  if (locked) atExit.push(cleanup);
  else process.once('exit', cleanup);
}

/** Runs `node <script>` when the runner exits (main process only), e.g. a summary over the cells. */
export function onRunExit(script: string, args: string[] = []): void {
  // Only after `e2e run` (not `e2e list` or `doctor`, which load the config too).
  if (!isMainProcess() || !process.argv.includes('run')) return;
  process.once('exit', () => {
    try {
      execFileSync('node', [join(here, script), ...args], { stdio: 'inherit', cwd: here });
    } catch {
      /* its own output */
    }
  });
}
