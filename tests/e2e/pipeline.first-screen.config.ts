import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { webTarget } from '@bake-native/testing/targets';
import { PARITY5_MAC, withoutHosts } from './support/missing-host.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts).
// First screen → first commit → the update with the real values (first-screen/shift.e2e.ts) on
// tests/first-screen-shift:
//   web    dist/web: no baked first screen; the layout shifts the page records (Chromium's
//          PerformanceObserver) are reported
//   macos  not covered: its host was removed (#669). The test wants the core's adoption report: first
//          commit shift 0 px (a contract), the settle shift recorded
// Build: node tests/e2e/first-screen/build.ts; then
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.first-screen.config.ts --target web
const bundle = '../first-screen-shift/dist';
withoutHosts([PARITY5_MAC]);
export default {
  tests: ['first-screen/**/*.e2e.ts'],
  targets: [webTarget(web, { root: `${bundle}/web`, browser: 'chromium', log: '.e2e/logs/first-screen-web.log' })],
  actionTimeout: 60000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
