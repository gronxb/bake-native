import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { webTarget } from '@bake-native/testing/targets';
import { ios } from './ios-target';

// A recording pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts): its output is the
// videos under docs/public/videos, and it asserts nothing about them.
// Showcase flows (examples/showcase), recorded for the docs: the same app and the same steps on
// web (WebKit at an iPhone viewport, motion on) and iOS (examples/ios-brownfield bundling the
// showcase: BAKE_APP=examples/showcase examples/ios-brownfield/build-octane.sh, then install).
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.showcase.config.ts
export default {
  tests: ['showcase/**/*.e2e.ts'],
  targets: [
    webTarget(web, {
      root: '../../examples/showcase/dist/web',
      viewport: { width: 430, height: 932 },
      colorScheme: 'dark',
      reducedMotion: 'no-preference',
      log: '.e2e/logs/showcase-web.log',
    }),
    ios({ videoTouches: true }),
  ],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
