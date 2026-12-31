import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { bakeWeb } from '@bake-native/testing';
import { webTarget } from '@bake-native/testing/targets';
import { noInspect, PARITY5_MAC, withoutHosts } from './support/missing-host.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts).
// The deterministic clock on the web: clock/showcase-driven.e2e.ts opens the showcase
// BAKE_DRIVEN_RUNS (10) times on a driven clock and compares every capture with the first run's.
//   web      examples/showcase/dist/web, Chromium, the fake clock (CSS animations on it too);
//            pixels from app.screenshot()
//   macos, ios   not covered: no host has a driven clock (#669)
// Build: node tests/e2e/clock/build.ts; then
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.clock.config.ts --target web
withoutHosts([PARITY5_MAC, noInspect('ios')]);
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
  ],
  workers: 1,
  retries: 0,
  timeout: 900000,
} satisfies E2EConfig;
