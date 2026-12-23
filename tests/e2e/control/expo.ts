// The Expo control layer (E2E_CONTROL=expo): one hosted simulator or emulator per worker, leased
// from Expo Simulators when the run starts and stopped when it ends.
//   E2E_IOS_BUILD_ID / E2E_ANDROID_BUILD_ID   the Expo Build that Expo installs on each device.
//       Without one, the engine uploads the local build (E2E_<P>_CLOUD_APP, else the default
//       build output).
//   E2E_EXPO_PROJECT_ID   the Expo project's id. Without it the provider reads
//       extra.eas.projectId from an app config in tests/e2e, which this repository does not have.
//   EXPO_TOKEN            the account (else the session `eas login` stored). Read at lease time
//       only: `e2e list` needs neither a token nor a build.
import { expoSimulators } from '@e2e-dev/eas';
import { existsSync } from 'node:fs';
import { noteUnread } from '../support/device-motion.ts';
import type { MobilePlatform } from '../support/platform.ts';
import { BUNDLE_ID, hostApp } from './app.ts';
import type { ControlLayer, Env, MobileControl } from './types.ts';
import { prepareWindowsHost } from './windows-host.ts';

export interface ExpoPlan {
  /** Options of `expoSimulators()`. */
  provider: { buildId?: string; projectId?: string };
  app: { bundleId: string; appPath?: string };
}

export function expoPlan(platform: MobilePlatform, env: Env, exists: (path: string) => boolean = existsSync): ExpoPlan {
  const buildId = env[`E2E_${platform.toUpperCase()}_BUILD_ID`]?.trim() || undefined;
  const projectId = env.E2E_EXPO_PROJECT_ID?.trim() || undefined;
  // Expo installs its own build. An appPath beside a buildId would upload a second copy.
  const appPath = buildId ? undefined : hostApp(platform, env, exists);
  return {
    provider: { ...(buildId ? { buildId } : {}), ...(projectId ? { projectId } : {}) },
    app: { bundleId: BUNDLE_ID[platform], ...(appPath ? { appPath } : {}) },
  };
}

function control(platform: MobilePlatform, env: Env): MobileControl {
  const plan = expoPlan(platform, env);
  return {
    device: expoSimulators(plan.provider),
    // Drawing the touch indicator after a recording can outlast the attempt on a hosted daemon.
    engineOptions: { videoTouches: false },
    app: plan.app,
    // One simulator per worker slot: E2E_WORKERS sets how many.
    pool: 0,
  };
}

export function expoControl(env: Env = process.env): ControlLayer {
  return {
    name: 'expo',
    ios: control('ios', env),
    android: control('android', env),
    // Expo runs the mobile daemon and owns mobile devices; only a Windows desktop run uses this PC.
    prepareRun: async (argv = process.argv) => {
      for (const platform of ['ios', 'android']) noteUnread(platform, 'Expo leases the device after this check', argv);
      await prepareWindowsHost(env, argv);
    },
  };
}
