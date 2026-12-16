// The local control layer's decisions, without touching a device, a daemon or the disk: which
// kind of device an environment names, and what a run on it needs before its workers start.
import { checkAndroidSerial } from '@bake-native/testing/adb';
import { needsLocalDaemon, targetSelected } from '../mobile-run.ts';
import type { MobilePlatform } from '../support/platform.ts';
import type { Env } from './types.ts';

export type LocalPlan =
  /** Attached agent-device sessions of the device farm, one per worker (E2E_<P>_CLOUD_SESSIONS). */
  | { kind: 'sessions'; sessions: string[]; overflow: boolean }
  /** No session given but E2E_<P>_CLOUD=1: the provider books one device per worker. */
  | { kind: 'allocate' }
  /** A simulator, emulator or phone of this machine, or a pool of them. */
  | { kind: 'device'; device: string | string[]; session?: string }
  /** Nothing named: the engine takes a free booted device. */
  | { kind: 'free'; session?: string };

export function csv(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const one = (list: string[]) => (list.length > 1 ? list : list[0]);

export function localPlan(platform: MobilePlatform, env: Env): LocalPlan {
  const prefix = `E2E_${platform.toUpperCase()}`;
  const sessions = csv(env[`${prefix}_CLOUD_SESSIONS`]);
  const cloud = env[`${prefix}_CLOUD`] === '1';
  if (sessions.length) return { kind: 'sessions', sessions, overflow: cloud };
  if (cloud) return { kind: 'allocate' };

  if (platform === 'ios') {
    const devices = csv(env.E2E_IOS_DEVICE);
    if (!devices.length) return { kind: 'free', session: env.E2E_IOS_SESSION || undefined };
    // One session per simulator, so runs on two simulators never share one.
    const session = env.E2E_IOS_SESSION || (devices.length > 1 ? 'e2e-ios-pool' : `e2e-ios-${devices[0]}`);
    return { kind: 'device', device: one(devices), session };
  }

  const serials = csv(env.E2E_ANDROID_SERIAL);
  for (const serial of serials) checkAndroidSerial(serial);
  // An emulator serial is a device to the engine; a phone also needs its agent-device name.
  const names = csv(env.E2E_ANDROID_DEVICE);
  const device = names.length ? one(names) : one(serials);
  const session = env.E2E_ANDROID_SESSION || undefined;
  return device === undefined ? { kind: 'free', session } : { kind: 'device', device, session };
}

/** How many workers the plan's devices serve at once (0: only the provider knows). */
export function planPool(plan: LocalPlan): number {
  if (plan.kind === 'sessions') return plan.sessions.length;
  if (plan.kind === 'device') return Array.isArray(plan.device) ? plan.device.length : 1;
  return 0;
}

export type RunStep =
  /** Refuse a second run on the same agent-device session, and stop this run's runner at exit. */
  | 'ios-lock'
  /** The simulator must be booted, free, and set up as the tests expect. */
  | 'ios-preflight'
  /** Start the shared daemon from outside the run, so killing the run cannot take it down. */
  | 'ios-daemon'
  | 'android-daemon';

const onThisMachine = (plan: LocalPlan) => plan.kind === 'device' || plan.kind === 'free';

/**
 * What the runner's main process does before its workers start. Nothing for `e2e list`, in a
 * worker, for a target that `--target` leaves out, or for a device the farm leases.
 */
export function localRunSteps(
  plans: Record<MobilePlatform, LocalPlan>,
  env: Env,
  argv: readonly string[],
  mainProcess: boolean,
): RunStep[] {
  if (!mainProcess) return [];
  const steps: RunStep[] = [];
  const { ios, android } = plans;
  if (ios.kind === 'device' && argv.includes('run') && targetSelected('ios', argv)) {
    steps.push('ios-lock');
    // simctl checks only apply to simulators; E2E_IOS_PHYSICAL=1 names a USB iPhone.
    if (env.E2E_IOS_PHYSICAL !== '1') steps.push('ios-preflight');
  }
  if (onThisMachine(ios) && needsLocalDaemon('ios', ios.kind === 'device', [...argv])) steps.push('ios-daemon');
  if (onThisMachine(android) && needsLocalDaemon('android', android.kind === 'device', [...argv])) {
    steps.push('android-daemon');
  }
  return steps;
}
