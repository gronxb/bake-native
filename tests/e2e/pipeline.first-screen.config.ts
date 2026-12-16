import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { bakeMac } from '@bake-native/testing';
import { webTarget } from '@bake-native/testing/targets';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts).
// First screen → first commit → the update with the real values (first-screen/shift.e2e.ts) on
// tests/first-screen-shift:
//   web    dist/web: no baked first screen; the layout shifts the page records (Chromium's
//          PerformanceObserver) are reported
//   macos  Parity5Mac --bundle dist/mac (baked app.baked) on a debug-featured core
//          (BAKE_RUST_FEATURES=perf-monitor tools/build-rust-apple.sh): the core's adoption report,
//          first commit shift 0 px (a contract), the settle shift recorded
// Build: node tests/e2e/first-screen/build.ts; then
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.first-screen.config.ts [--target web|macos]
const bundle = '../first-screen-shift/dist';
const macExe = process.env.BAKE_INSPECT_MAC_EXE ?? '.e2e/parity5/mac-build/debug/Parity5Mac';
export default {
  tests: ['first-screen/**/*.e2e.ts'],
  targets: [
    webTarget(web, { root: `${bundle}/web`, browser: 'chromium', log: '.e2e/logs/first-screen-web.log' }),
    {
      name: 'macos',
      engine: bakeMac({
        exe: macExe,
        args: [
          '--bundle',
          `${bundle}/mac`,
          '--size',
          '402x874',
          '--scheme',
          'light',
          '--out',
          '.e2e/first-screen-mac',
          '--serve',
        ],
      }),
      app: {},
    },
  ],
  actionTimeout: 60000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
