import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { bakeIosSim, bakeMac, bakeWeb, bakeWindows } from '@bake-native/testing';
import { webTarget } from '@bake-native/testing/targets';

// A pipeline on debug hosts, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts): it needs a
// debug core that serves the inspect transport (driven clock, mocked network, perf snapshot).
// `bake inspect`: one test file (inspect/inspect.e2e.ts) on web and on the Windows app,
// with the same clock / net / perf fixtures (@bake-native/testing):
//   web      examples/inspect/dist/web served locally, Chromium, a fake clock (initScripts) and
//            e2e.com's own browser.route
//   windows  the debug standalone exe of examples/inspect (a fresh process per attempt, driven
//            clock), located and acted on through `bake inspect` (tree, act): no OS input
//   macos    tests/e2e/parity5/mac Parity5Mac `--serve` with examples/inspect/dist/mac (debug: the
//            localhost inspect transport), same as windows; its core must be a debug one
//            (BAKE_RUST_FEATURES=perf-monitor tools/build-rust-apple.sh) for `act`
//   ios      examples/ios-brownfield with examples/inspect (-BakeE2EOpen inspect) on the booted
//            simulator E2E_IOS_DEVICE (take its .sim-lock), the same: BAKE_APP=examples/inspect
//            examples/ios-brownfield/build-octane.sh, then build and install the app
// Build first: pnpm --filter @bake-native/e2e-tests inspect:build; then
//   pnpm --filter @bake-native/e2e-tests inspect [--target web|windows] [--repeat-each 20]
const exe = process.env.BAKE_INSPECT_EXE ?? '../../examples/windows/dist/BakeNative/bakenative-standalone.exe';
const macExe = process.env.BAKE_INSPECT_MAC_EXE ?? '.e2e/parity5/mac-build/debug/Parity5Mac';
const macOut = '.e2e/inspect-mac';
export default {
  tests: ['inspect/**/*.e2e.ts'],
  targets: [
    webTarget((o) => bakeWeb(web, o), {
      root: '../../examples/inspect/dist/web',
      browser: 'chromium',
      viewport: { width: 900, height: 700 },
      log: '.e2e/logs/inspect-web.log',
    }),
    {
      name: 'windows',
      engine: bakeWindows({ exe }),
      app: {},
    },
    ...(process.env.E2E_IOS_DEVICE
      ? [
          {
            name: 'ios',
            engine: bakeIosSim({
              udid: process.env.E2E_IOS_DEVICE,
              bundleId: 'com.bakenative.examples.brownfield',
              args: ['-BakeE2EOpen', 'inspect'],
            }),
            app: {},
          },
        ]
      : []),
    {
      name: 'macos',
      engine: bakeMac({
        exe: macExe,
        args: [
          '--bundle',
          '../../examples/inspect/dist/mac',
          '--size',
          '900x700',
          '--scheme',
          'light',
          '--out',
          macOut,
          '--serve',
        ],
      }),
      app: {},
    },
  ],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
