import type { E2EConfig } from 'e2e';
import { ios, iosRun } from './ios-target';

// A measurement pipeline, not E2E (that the React chat draws rows further down as it scrolls, on
// every platform, is scenarios/pretext/chat-scroll.e2e.ts). examples/pretext's 10k chat, the Octane
// and the React row of the iOS Brownfield app (pretext-chat/scroll.e2e.ts): the empty bands of the
// chat's scroll container, judged from the app's own capture of the screen, after fast flings, a
// jump to the end and flings back up (pretext-chat/coverage.ts).
//   ios  examples/ios-brownfield (Debug, for its e2e hooks): examples/ios-brownfield/build-octane.sh,
//        then build and install the app on E2E_IOS_DEVICE:
//        E2E_IOS_DEVICE=<udid> pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.pretext-chat-ios.config.ts
// Only a run needs the simulator: `e2e list` loads the config without one.
if (process.argv.includes('run')) iosRun('select the simulator with the brownfield app installed');

export default {
  tests: ['pretext-chat/scroll.e2e.ts'],
  targets: [ios()],
  workers: 1,
  actionTimeout: 30000,
  assertionTimeout: 12000,
  retries: 0,
} satisfies E2EConfig;
