import type { E2EConfig } from 'e2e';
import { bakeMac } from '@bake-native/testing';
import { BUNDLES } from '@bake-native/testing/targets';
import { android } from './android-target';
import { ios, iosRun, selectedTargets } from './ios-target';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts).
// Tap -> first frame of heavy screens (first-frame/first-frame.e2e.ts), from the device's own
// screen recording: no blank frame, within the budget (first-frame/README.md).
//   ios      examples/ios-brownfield (Debug, every example baked, a 10 MB padded showcase):
//            E2E_IOS_DEVICE=<udid> node tests/e2e/first-frame/build.ts
//   android  examples/android-brownfield on E2E_ANDROID_SERIAL (the same rows; the launch
//            arguments as `am start -e` extras), release, every example baked, the padded showcase:
//            node examples/android-brownfield/make.ts --e2e --serial <serial>; a phone also needs
//            E2E_ANDROID_DEVICE=<its agent-device name, e.g. "SM A185N"> (an emulator: its serial)
//   macos    FirstFrameMac (first-frame/mac: a catalog list, the screen on the click), the window
//            recorded through ScreenCaptureKit (screen recording permission):
//            node tests/e2e/first-frame/build.ts --target mac (first-frame/mac.e2e.ts)
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.first-frame.config.ts --target ios
// FIRST_FRAME_REPEAT (10), FIRST_FRAME_EXAMPLES, FIRST_FRAME_BUDGET_MS.
const targets = selectedTargets();
// A worker's argv has no --target: it loads the config for the target the main process chose
// (macos runs need no simulator).
const worker = typeof process.send === 'function';
if (targets.includes('ios') || (targets.length === 0 && !(worker && !process.env.E2E_IOS_DEVICE))) {
  iosRun('set it to a booted simulator you hold (the run never picks one)');
}
export default {
  tests: ['first-frame/**/*.e2e.ts'],
  targets: [
    ios({ videoTouches: false }),
    android({
      videoTouches: false,
      bundleId: BUNDLES.androidBrownfield,
      serial: process.env.E2E_ANDROID_DEVICE,
    }),
    {
      name: 'macos',
      // The host starts on its catalog (no Octane screen to wait for) on the real clock.
      engine: bakeMac({
        exe: 'first-frame/mac/.build/out/Products/Debug/FirstFrameMac',
        args: ['--examples', '.out/first-frame/mac/examples'],
        waitForInspect: false,
        driven: false,
      }),
      app: {},
    },
  ],
  actionTimeout: 90000,
  timeout: 1800000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
