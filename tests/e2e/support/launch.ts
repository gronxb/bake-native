// The one place that turns "open this" into a launch on each of the five targets. A caller
// describes the launch per kind of target (a LaunchPlan); `launch` picks the entry for the running
// platform and refuses a platform it does not know, so nothing falls through to another host.
import { BUNDLES } from '@bake-native/testing/targets';
import { checkKeyboardAfterOpen, type KeyboardWorker } from '../control/android-keyboard.ts';
import { type DesktopLaunchRequest, writeDesktopLaunch } from './desktop-launch.ts';
import { PLATFORMS } from './platform.ts';

/** One launch, spelled for each kind of target. An entry throws where the launch has no meaning. */
export interface LaunchPlan {
  /** The path under the web target's server, and whether browser storage is cleared first. */
  web(): { path: string; clearState?: boolean };
  /** Launch arguments of the iOS Brownfield host. */
  ios(): string[];
  /** `am start` extras of the Android Brownfield host. */
  android(): string[];
  /** What the desktop host opens (macOS and Windows share the host). */
  desktop(): DesktopLaunchRequest;
}

/** The fixtures a launch uses: `app` on web and desktop, `device` on mobile. */
export interface LaunchFixtures {
  platform: string;
  app?: { open(path?: string): Promise<unknown>; clearState?: () => Promise<unknown> };
  device?: {
    readonly unstable_raw: KeyboardWorker;
    openApp(bundleId: string, options: { relaunch: boolean; launchArguments: string[] }): Promise<unknown>;
  };
}

export interface LaunchDeps {
  writeDesktopLaunch: typeof writeDesktopLaunch;
  checkKeyboard: typeof checkKeyboardAfterOpen;
}

/** Android launches skip activity transitions, so a screen is ready when it is shown. */
export const ANDROID_NO_TRANSITIONS = ['--es', 'BakeE2ENoTransitions', '1'];

/** The error of a launch option the desktop host has no equivalent for. */
export function unsupportedOnDesktop(what: string): Error {
  return new Error(`${what} is not supported by the desktop host; declare the test with only([...])`);
}

function need<T>(fixture: T | undefined, name: string, platform: string): T {
  if (!fixture) throw new Error(`launch: the ${name} fixture is required on ${platform}`);
  return fixture;
}

export async function launch(
  { app, device, platform }: LaunchFixtures,
  plan: LaunchPlan,
  deps: LaunchDeps = { writeDesktopLaunch, checkKeyboard: checkKeyboardAfterOpen },
): Promise<unknown> {
  switch (platform) {
    case 'web': {
      const { path, clearState } = plan.web();
      const page = need(app, 'app', platform);
      if (clearState && typeof page.clearState === 'function') await page.clearState();
      return page.open(path);
    }
    case 'ios':
      return need(device, 'device', platform).openApp(BUNDLES.iosBrownfield, {
        relaunch: true,
        launchArguments: plan.ios(),
      });
    case 'android': {
      const phone = need(device, 'device', platform);
      const result = await phone.openApp(BUNDLES.androidBrownfield, {
        relaunch: true,
        launchArguments: plan.android(),
      });
      deps.checkKeyboard(phone.unstable_raw);
      return result;
    }
    case 'macos':
    case 'windows': {
      const request = plan.desktop();
      const host = need(app, 'app', platform);
      deps.writeDesktopLaunch(platform, request);
      // No argument: the only form every engine accepts. The host reads the launch file at start.
      return host.open();
    }
    default:
      throw new Error(`launch: unknown platform ${JSON.stringify(platform)} (expected ${PLATFORMS.join(', ')})`);
  }
}
