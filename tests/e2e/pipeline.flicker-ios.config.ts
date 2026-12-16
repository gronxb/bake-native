import type { E2EConfig } from 'e2e';
import { ios, iosRun } from './ios-target';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:ios`, e2e.config.ts).
// Snapshot ↔ hydration flicker regression (flicker/snapshot-hydration.e2e.ts): iOS only, on the
// brownfield app built in Debug with every example bundled with its app.baked (BAKE_FRAME=1):
//   pnpm --filter @bake-native/e2e-tests flicker        build + install (ios-build.ts), then this run
//   FLICKER_SKIP_BUILD=1                             reuse the installed app
// Reuses a booted simulator (never creates one): E2E_IOS_DEVICE = its name or UDID. The run checks
// that nobody else holds it and stops this session's XCUITest runner when it ends (iosRun).
// E2E_IOS_SESSION: the agent-device session name (default e2e-ios-<udid>, one per simulator).
iosRun('set it to a free booted simulator (the run never picks one)');
export default {
  tests: ['flicker/**/*.e2e.ts'],
  targets: [ios()],
  // A loaded machine (other simulators, builds) can take longer than 30 s to relaunch the app.
  actionTimeout: 90000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
