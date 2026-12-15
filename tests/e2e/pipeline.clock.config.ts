import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { bakeIosSim, bakeMac, bakeWeb } from '@bake-native/testing';
import { webTarget } from '@bake-native/testing/targets';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts).
// The deterministic clock on Apple and the web: clock/showcase-driven.e2e.ts opens the showcase
// BAKE_DRIVEN_RUNS (10) times on a driven clock and compares every capture with the first run's.
//   web      examples/showcase/dist/web, Chromium, the fake clock (CSS animations on it too);
//            pixels from app.screenshot()
//   macos    tests/e2e/parity5/mac Parity5Mac --serve with examples/showcase/dist/mac (debug: the
//            localhost inspect transport, `bake inspect capture`); a debug core for `act`
//            (BAKE_RUST_FEATURES=perf-monitor tools/build-rust-apple.sh)
//   ios      examples/ios-brownfield with the showcase (-BakeE2EOpen showcase) on the booted
//            simulator E2E_IOS_DEVICE (take its turn first): BAKE_APP=examples/showcase
//            examples/ios-brownfield/build-octane.sh, then build and install the debug app
// Build: node tests/e2e/clock/build.ts; then
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.clock.config.ts [--target web|macos|ios]
const macExe = process.env.BAKE_INSPECT_MAC_EXE ?? '.e2e/parity5/mac-build/debug/Parity5Mac';
export default {
  tests: ['clock/**/*.e2e.ts'],
  targets: [
    webTarget((o) => bakeWeb(web, o), {
      root: '../../examples/showcase/dist/web',
      browser: 'chromium',
      viewport: { width: 430, height: 932 },
      colorScheme: 'dark',
      reducedMotion: 'no-preference',
      log: '.e2e/logs/clock-web.log',
    }),
    {
      name: 'macos',
      engine: bakeMac({
        exe: macExe,
        args: [
          '--bundle',
          '../../examples/showcase/dist/mac',
          '--size',
          '430x932',
          '--scheme',
          'dark',
          '--out',
          '.e2e/clock-mac',
          '--serve',
        ],
      }),
      app: {},
    },
    ...(process.env.E2E_IOS_DEVICE
      ? [
          {
            name: 'ios',
            // The hash leaves out the status bar and the navigation bar's back button (UIKit animates it).
            engine: bakeIosSim({
              udid: process.env.E2E_IOS_DEVICE,
              bundleId: 'com.bakenative.examples.brownfield',
              args: ['-BakeE2EOpen', 'showcase'],
              captureSkipTop: 0.13,
            }),
            app: {},
          },
        ]
      : []),
  ],
  workers: 1,
  retries: 0,
  timeout: 900000,
} satisfies E2EConfig;
