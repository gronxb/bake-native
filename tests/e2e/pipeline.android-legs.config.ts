import type { E2EConfig } from 'e2e';
import { mobile } from '@e2e-dev/mobile';
import { BUNDLES, cloudMobileTarget } from '@bake-native/testing/targets';
import { android } from './android-target';
import { onRunExit } from './ios-target';
import { APK } from './parity5/android-host.ts';
import { checkAndroidRun } from './support/device-motion.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:android`, e2e.config.ts): the Android legs of
// the measurement suites, in the demo app's test hosts (native/android/bakenative-demo:
// Parity5Activity, DemoActivity), on an emulator this machine's adb server sees (the PC lane:
// BAKE_Win_Pixel; from another machine use pipeline.android-legs-pc.config.ts, the same legs
// through the PC's proxy):
//   flicker/android.e2e.ts        first screen == settled screen (mount, baked, held, cache, prewarm)
//   parity5/android.e2e.ts        the parity5 cells against Chromium (+ self-test cells)
//   a11y/android.e2e.ts           the AccessibilityNodeInfo tree against the core's semantic tree
//   android/capture-focus.e2e.ts  self-test of the capture focus guard (android/focus.ts): no capture
//                                 while the notification shade has focus
//   error-overlay/android.e2e.ts  the red error overlay (needs the debug-featured APK, see the test)
//   locales/android.e2e.ts        first screens per locale (the app's own language) and setLocale
//                                 (node tests/e2e/locales/build.ts --target android first)
// All of them drive the device through the `adb` fixture (tests/e2e/android/fixtures.ts) at device
// pixels; the error overlay also through e2e's locators (agent-device). Build first:
//   node tests/e2e/parity5/build.ts --targets web,android     (variants + bakenative-demo debug APK)
// Env:
//   E2E_ANDROID_SERIAL=emulator-5610   the emulator (never a reserved one; nothing here boots one)
//   FLICKER_ONLY / FLICKER_REPEAT, PARITY5_ONLY, A11Y_ONLY   cell selection (see each test)
//   pnpm --filter @bake-native/e2e-tests pipeline:android-legs [--grep flicker]
// What a screen does is not checked here: the radio group and the soft keyboard's focus rules that
// this config once ran on the demo app are E2E (scenarios/starter-app/controls.e2e.ts,
// scenarios/keyboard-focus/keyboard-focus.e2e.ts, on the Brownfield app with `pnpm e2e:android`).
// The parity5 summary (parity5/report.ts) is written when the run ends. One emulator: one worker.
onRunExit('parity5/report.ts');
const session = process.env.E2E_ANDROID_CLOUD_SESSIONS?.trim();
if (
  session &&
  (session.includes(',') || !process.env.E2E_ANDROID_SERIAL || process.env.E2E_ANDROID_SERIAL.includes(','))
)
  throw new Error('Android capture needs one leased session and its E2E_ANDROID_SERIAL on the selected adb server');
if (session) checkAndroidRun('android-cloud', { serial: process.env.E2E_ANDROID_SERIAL });
export default {
  tests: [
    'flicker/android.e2e.ts',
    'parity5/android.e2e.ts',
    'a11y/android.e2e.ts',
    'error-overlay/android.e2e.ts',
    'android/capture-focus.e2e.ts',
    'locales/android.e2e.ts',
  ],
  targets: [
    session
      ? cloudMobileTarget(mobile, {
          platform: 'android',
          bundleId: BUNDLES.androidDemo,
          provider: { sessions: [session], appPath: APK, bundleId: BUNDLES.androidDemo },
        })
      : android(),
  ],
  actionTimeout: 60000,
  assertionTimeout: 15000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
