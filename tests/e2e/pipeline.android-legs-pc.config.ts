import type { E2EConfig } from 'e2e';
import { mobile } from '@e2e-dev/mobile';
import { pcAndroidTarget } from '@bake-native/testing/targets';
import { checkAndroidRun } from './support/device-motion.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:android`, e2e.config.ts): the Android legs of
// pipeline.android-legs.config.ts on the Windows PC's emulator, driven from this machine over
// Tailscale (no emulator here). The PC runs `agent-device proxy` (token auth, policy: one serial, no device-shutdown);
// the demo app (native/android/bakenative-demo, com.bakenative.demo) must already be installed there,
// with the examples/app bundle in its assets (an APK assembled before examples/app/dist/android
// was built has none and stops on launch: "BakeNative bundle ... has no app.hbc").
//   BAKE_PC_AGENT_DEVICE_URL    http://<pc tailnet IP or name>:4310/agent-device
//   BAKE_PC_AGENT_DEVICE_TOKEN  the proxy's --daemon-auth-token (never logged)
//   BAKE_PC_ANDROID_SERIAL      the emulator's serial on the PC
//   pnpm --filter @bake-native/e2e-tests pipeline:android-legs-pc
// The flicker, parity5 and a11y Android tests run here too: they drive the device through the
// `adb` fixture, so they also need the PC's adb server, e.g. through an SSH tunnel
// (E2E_ADB_SERVER_SOCKET=tcp:127.0.0.1:15037; the adb client must be the PC's platform-tools
// version), and the demo app installed there with Parity5Activity (bundles from
// `parity5/build.ts --targets web,android --no-apk`). The error overlay test needs the
// debug-featured APK and runs on the PC (pipeline.android-legs.config.ts).
// One emulator: one worker. The tests' `[pc-android]` lines time each step (round trips over
// the tailnet included).
// The serial the tests' own adb uses (android/fixtures.ts).
checkAndroidRun('android-pc', { serial: process.env.E2E_ANDROID_SERIAL || process.env.BAKE_PC_ANDROID_SERIAL });
export default {
  tests: ['pc-android/**/*.e2e.ts', 'flicker/android.e2e.ts', 'parity5/android.e2e.ts', 'a11y/android.e2e.ts'],
  targets: [pcAndroidTarget(mobile)],
  actionTimeout: 60000,
  // A screenshot through the PC proxy takes 1.5 to 3.5 s (screencap itself about 0.3 s) and
  // sometimes more than the 5 s default.
  assertionTimeout: 15000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
