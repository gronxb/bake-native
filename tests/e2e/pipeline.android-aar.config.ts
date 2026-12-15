import type { E2EConfig } from 'e2e';
import { android } from './android-target';

// A packaging check, not E2E (E2E is `pnpm e2e:android`, e2e.config.ts): the runtime AAR
// (tools/build-android-aar, `pnpm android:aar`) as a consumer app uses it. tests/android-runtime-aar is
// a Gradle app that depends on the built AAR only (no source of the runtime), with a generated
// module and an app-declared native view; android-runtime-aar/consumer.e2e.ts installs its debug
// APK (BAKE_ANDROID_AAR_APK, else the fixture's own build output) and checks that the module
// answers and the view's event updates the screen.
//   E2E_ANDROID_SERIAL=<adb serial> \
//     pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.android-aar.config.ts
export default {
  tests: ['android-runtime-aar/consumer.e2e.ts'],
  targets: [android({ name: 'android-aar', bundleId: 'com.bakenative.aarapp' })],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
