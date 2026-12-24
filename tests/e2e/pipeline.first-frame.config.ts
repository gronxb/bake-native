import type { E2EConfig } from 'e2e';
import { BUNDLES } from '@bake-native/testing/targets';
import { android } from './android-target';
import { ios, iosRun, selectedTargets } from './ios-target';
import { FIRST_FRAME_MAC, withoutHosts } from './support/missing-host.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts).
// Tap -> first frame of heavy screens (first-frame/first-frame.e2e.ts), from the device's own
// screen recording: no blank frame, within the budget (first-frame/README.md).
//   ios      examples/ios-brownfield (Debug, every example baked, a 10 MB padded showcase):
//            E2E_IOS_DEVICE=<udid> node tests/e2e/first-frame/build.ts
//   android  not supported yet (#665): a tap shows no reliable start, and the app has no stale rows
//   macos    not covered: its host was removed (#652)
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.first-frame.config.ts --target ios
// FIRST_FRAME_REPEAT (10), FIRST_FRAME_EXAMPLES, FIRST_FRAME_BUDGET_MS.
const targets = selectedTargets();
if (targets.includes('android')) throw new Error('first frame on tap: Android is not supported yet (#665)');
// A worker's argv has no --target: it loads the config for the target the main process chose
// (macos runs need no simulator).
const worker = typeof process.send === 'function';
if (targets.includes('ios') || (targets.length === 0 && !(worker && !process.env.E2E_IOS_DEVICE))) {
  iosRun('set it to a booted simulator you hold (the run never picks one)');
}
withoutHosts([FIRST_FRAME_MAC]);
export default {
  tests: ['first-frame/**/*.e2e.ts'],
  targets: [
    ios({ videoTouches: false }),
    android({
      videoTouches: false,
      bundleId: BUNDLES.androidBrownfield,
      serial: process.env.E2E_ANDROID_DEVICE,
    }),
  ],
  actionTimeout: 90000,
  timeout: 1800000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
