import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { bakeWeb } from '@bake-native/testing';
import { webTarget } from '@bake-native/testing/targets';
import { noInspect, PARITY5_MAC, withoutHosts } from './support/missing-host.ts';

// A pipeline on debug hosts, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts): it needs a
// debug core that serves the inspect transport (driven clock, mocked network, perf snapshot).
// `bake inspect`: one test file (inspect/inspect.e2e.ts) with the clock / net / perf fixtures
// (@bake-native/testing):
//   web      examples/inspect/dist/web served locally, Chromium, a fake clock (initScripts) and
//            e2e.com's own browser.route
//   windows, macos, ios   not covered: no host answers `bake inspect` (#669)
// Build first: pnpm --filter @bake-native/e2e-tests inspect:build; then
//   pnpm --filter @bake-native/e2e-tests inspect --target web [--repeat-each 20]
withoutHosts([noInspect('windows'), noInspect('ios'), PARITY5_MAC]);
export default {
  tests: ['inspect/**/*.e2e.ts'],
  targets: [
    webTarget((o) => bakeWeb(web, o), {
      root: '../../examples/inspect/dist/web',
      browser: 'chromium',
      viewport: { width: 900, height: 700 },
      log: '.e2e/logs/inspect-web.log',
    }),
  ],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
