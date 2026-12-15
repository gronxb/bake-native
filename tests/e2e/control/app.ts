// The Brownfield host each mobile target tests, and where its build lands on this machine.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLES } from '@bake-native/testing/targets';
import type { MobilePlatform } from '../support/platform.ts';
import type { Env } from './types.ts';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

export const BUNDLE_ID: Record<MobilePlatform, string> = {
  ios: BUNDLES.iosBrownfield,
  android: BUNDLES.androidBrownfield,
};

/** The release build of the host: a simulator .app and an APK. */
export const DEFAULT_APP: Record<MobilePlatform, string> = {
  ios: resolve(repoRoot, 'examples/ios-brownfield/build/Build/Products/Release-iphonesimulator/iOSBrownfield.app'),
  android: resolve(repoRoot, 'examples/android-brownfield/app/build/outputs/apk/release/app-release.apk'),
};

/**
 * The build to install on a leased device: E2E_IOS_CLOUD_APP / E2E_ANDROID_CLOUD_APP, else the
 * default build output when it exists. A device that already holds the app needs neither.
 */
export function hostApp(platform: MobilePlatform, env: Env, exists: (path: string) => boolean = existsSync) {
  const given = env[`E2E_${platform.toUpperCase()}_CLOUD_APP`]?.trim();
  if (given) return given;
  return exists(DEFAULT_APP[platform]) ? DEFAULT_APP[platform] : undefined;
}
