// The Brownfield host each mobile target tests, and where its build lands on this machine.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLES } from '@bake-native/testing/targets';
import { iosAppPath, iosConfiguration } from '../ios-configuration.ts';
import type { MobilePlatform } from '../support/platform.ts';
import type { Env } from './types.ts';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

export const BUNDLE_ID: Record<MobilePlatform, string> = {
  ios: BUNDLES.iosBrownfield,
  android: BUNDLES.androidBrownfield,
};

/** What `node tests/e2e/prepare.ts <platform>` builds: the simulator .app (ios-configuration.ts) and the release APK. */
export function defaultApp(platform: MobilePlatform, env: Env): string {
  return platform === 'ios'
    ? iosAppPath(resolve(repoRoot, 'tests/e2e/.out/ios-build'), iosConfiguration(env))
    : resolve(repoRoot, 'examples/android-brownfield/app/build/outputs/apk/release/app-release.apk');
}

/**
 * The build to install on a leased device: E2E_IOS_CLOUD_APP / E2E_ANDROID_CLOUD_APP, else the
 * default build output when it exists. A device that already holds the app needs neither.
 */
export function hostApp(platform: MobilePlatform, env: Env, exists: (path: string) => boolean = existsSync) {
  const given = env[`E2E_${platform.toUpperCase()}_CLOUD_APP`]?.trim();
  if (given) return given;
  const built = defaultApp(platform, env);
  return exists(built) ? built : undefined;
}
