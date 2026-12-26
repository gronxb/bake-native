// The local control layer (E2E_CONTROL unset or `local`): devices of this machine, or sessions
// leased from the maintainer's device farm. The environment names them:
//   E2E_IOS_CLOUD_SESSIONS / E2E_ANDROID_CLOUD_SESSIONS   attached agent-device sessions, one per
//       worker (E2E_<P>_CLOUD=1 also books more when workers outnumber them; alone it books all).
//       E2E_<P>_CLOUD_APP, else the default build output, is installed where the app is missing.
//   E2E_IOS_DEVICE (+ E2E_IOS_SESSION, E2E_IOS_PHYSICAL=1 for a USB iPhone)
//   E2E_ANDROID_SERIAL / E2E_ANDROID_DEVICE (+ E2E_ANDROID_SESSION)
//       a simulator, emulator or phone of this machine, or a comma-separated pool.
//   nothing: the engine takes a free booted device.
import { agentDeviceCloud, apksimAndroid, isApksimDevicePool } from '@bake-native/testing/providers';
import { armIosRun, iosRun } from '../ios-target.ts';
import { ensureLocalDaemon } from '../mobile-run.ts';
import {
  checkAndroidRun,
  checkDesktopRun,
  checkIosApp,
  checkIosKeyboard,
  checkIosLease,
} from '../support/device-motion.ts';
import type { MobilePlatform } from '../support/platform.ts';
import { BUNDLE_ID, hostApp } from './app.ts';
import { prepareIosHost } from './ios-host.ts';
import { type LocalPlan, localPlan, localRunSteps, planPool } from './local-plan.ts';
import type { ControlLayer, Env, MobileControl } from './types.ts';
import { prepareWindowsHost } from './windows-host.ts';

/** The runner's main process: workers are forked with an IPC channel. */
const isMainProcess = () => typeof process.send !== 'function';

function control(platform: MobilePlatform, plan: LocalPlan, env: Env): MobileControl {
  const app = { bundleId: BUNDLE_ID[platform] };
  const pool = planPool(plan);
  if (plan.kind === 'device' || plan.kind === 'free') {
    if (platform === 'android' && plan.kind === 'device' && isApksimDevicePool(plan.device)) {
      const appPath = hostApp(platform, env);
      return {
        device: apksimAndroid({
          serials: plan.device,
          ...(appPath ? { appPath } : {}),
          bundleId: app.bundleId,
        }),
        engineOptions: {},
        app,
        pool,
      };
    }
    return {
      device: plan.kind === 'device' ? plan.device : undefined,
      engineOptions: plan.session ? { session: plan.session } : {},
      app,
      pool,
    };
  }
  const appPath = hostApp(platform, env);
  return {
    // The provider installs the build itself, so the engine's app stays { bundleId }.
    device: agentDeviceCloud({
      ...(plan.kind === 'sessions' ? { sessions: plan.sessions, overflow: plan.overflow } : {}),
      ...(appPath ? { appPath } : {}),
      bundleId: app.bundleId,
    }),
    engineOptions: {},
    app,
    pool,
  };
}

/**
 * Reserve the Mac before preflight or provider acquisition. Attached Simlock sessions share
 * the host too, even though only local devices need the session lock and daemon steps.
 */
export async function prepareLocalRun(
  plans: Record<MobilePlatform, LocalPlan>,
  env: Env = process.env,
  argv: readonly string[] = process.argv,
): Promise<void> {
  const steps = localRunSteps(plans, env, argv, isMainProcess());
  await prepareIosHost(env, argv, () => {
    if (steps.includes('ios-preflight')) {
      // Takes the session lock and starts the daemon too, before it looks at the simulator.
      iosRun('set it to a free booted simulator (or comma-separated pool) with the brownfield app installed');
    } else if (steps.includes('ios-lock')) {
      armIosRun('ios');
    }
    if (steps.includes('ios-daemon')) ensureLocalDaemon('ios', plans.ios.kind === 'device');
    if (!steps.includes('ios-preflight')) checkIosLease(env, argv);
    checkIosKeyboard(env, argv);
    checkIosApp(env, argv);
  });
  if (steps.includes('android-daemon')) ensureLocalDaemon('android', plans.android.kind === 'device');
  checkAndroidRun('android', { env, argv, realKeyboard: true });
  if (process.platform === 'darwin') checkDesktopRun('macos', argv);
  if (process.platform === 'win32') checkDesktopRun('windows', argv);
  await prepareWindowsHost(env, argv);
}

export function localControl(env: Env = process.env): ControlLayer {
  const plans = { ios: localPlan('ios', env), android: localPlan('android', env) };
  return {
    name: 'local',
    ios: control('ios', plans.ios, env),
    android: control('android', plans.android, env),
    prepareRun: (argv = process.argv) => prepareLocalRun(plans, env, argv),
  };
}
