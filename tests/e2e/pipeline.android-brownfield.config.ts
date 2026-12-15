import type { E2EConfig } from 'e2e';
import { android } from './android-target';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:android`, e2e.config.ts, on the same app).
// examples/android-brownfield (the "Brownfield" catalog app, com.bakenative.examples.brownfield) on a
// device or emulator this machine's adb server sees, measured through adb: OS frames
// (screenrecord, screencap), logcat timings, checked-in screenshots, pushed test bundles. The app users run is the app the tests run,
// as examples/ios-brownfield is on iOS (android-brownfield/host.ts: the APK, test bundles pushed
// into the app, screens opened through the catalog's test entry):
//   android-brownfield/first-open.e2e.ts   the first open of each Octane screen shows its content
//                                          in its first frame (no blank frames), and so does the
//                                          second
//   android-brownfield/react-shadcn-first-frame.e2e.ts  the React shadcn/ui card in its first
//                                          frame before Hermes starts, adopted with no new view
//   android-brownfield/video.e2e.ts        <video> (examples/video with its bundled clip, a test
//                                          bundle): load, play / pause / currentTime, time
//                                          updates, ended, the event order
//   android-brownfield/zoom-transition.e2e.ts  BakeNative Navigation's zoom: the photo grows from
//                                          its cell to the screen and shrinks back, cover-fitted
//                                          in every OS frame, with no blank or flash frame
// The release APK is built by examples/android-brownfield/make.ts (--no-run) unless
// BAKE_BROWNFIELD_SKIP_BUILD=1 and it exists; BAKE_BROWNFIELD_ABIS picks the ABIs (arm64-v8a).
//   E2E_ANDROID_SERIAL=<adb serial> E2E_ANDROID_DEVICE=<agent-device name, e.g. "SM A185N"> \
//     pnpm --filter @bake-native/e2e-tests pipeline:android-brownfield
// (a phone: agent-device selects it by name; an emulator: its serial works for both)
export default {
  tests: ['android-brownfield/**/*.e2e.ts'],
  targets: [
    android({
      name: 'android-brownfield',
      bundleId: 'com.bakenative.examples.brownfield',
      serial: process.env.E2E_ANDROID_DEVICE,
    }),
  ],
  actionTimeout: 60000,
  assertionTimeout: 15000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
