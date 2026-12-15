import type { E2EConfig } from 'e2e';
import { android } from './android-target';

// A measurement pipeline, not E2E (the pack's behavior on every platform is scenarios/holo-cards/,
// `pnpm e2e:<platform>`). Pixel scans of the standalone Holo Cards app (examples/holo-cards, the
// Octane original, `bake build --target android`) on an Android device, read with `adb screencap`
// while adb holds a touch down (the `adb` fixture of android/fixtures.ts):
//   holo-cards/printed-card.e2e.ts   the creature's printed colors survive repeated flips, and
//                                    the next card still tilts
//   holo-cards/tilted-seam.e2e.ts    a card tilted hard toward a corner does not split along the
//                                    seams of its tiles (the shear term of the affine transform)
//   E2E_ANDROID_SERIAL=<adb serial> \
//     pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.holo-cards-android.config.ts
export default {
  tests: ['holo-cards/*.e2e.ts'],
  targets: [android({ name: 'holo-cards-android', bundleId: 'com.bakenative.examples.holocards' })],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
