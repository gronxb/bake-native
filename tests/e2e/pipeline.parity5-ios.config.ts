import type { E2EConfig } from 'e2e';
import { mobile } from '@e2e-dev/mobile';
import { cloudMobileTarget } from '@bake-native/testing/targets';
import { prepareIosHost } from './control/ios-host.ts';
import { singleSimulator } from './control/ios-policy.ts';
import { ios, iosRun, onRunExit } from './ios-target.ts';
import { checkIosLease } from './support/device-motion.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:ios`, e2e.config.ts).
// parity5, iOS leg (parity5/ios.e2e.ts): the test variants in the brownfield app (Debug,
// parity5/build.ts --targets web,ios builds and installs it) against Playwright Chromium:
//   pnpm --filter @bake-native/e2e-tests parity5:ios     build (unless PARITY5_SKIP_BUILD=1), then this run
// Reuses a booted simulator (never creates one): E2E_IOS_DEVICE = its UDID (required). The run
// checks that nobody else holds it, stops this session's XCUITest runner when it ends (iosRun) and
// writes the summary over every leg's cells (parity5/report.ts).
// E2E_IOS_SESSION: the agent-device session name (default e2e-ios-<udid>, one per simulator).
// A locally hosted Simlock lease owns its runner and needs to keep the same session for UI actions.
const session = process.env.E2E_IOS_CLOUD_SESSIONS?.trim();
if (session) {
  if (session.includes(',') || !process.env.E2E_IOS_DEVICE || process.env.E2E_IOS_DEVICE.includes(','))
    throw new Error('parity5 needs one leased session and its local E2E_IOS_DEVICE for simctl captures');
}
await prepareIosHost(process.env, process.argv, () => {
  if (!session && process.argv.includes('run')) iosRun('set it to a free booted simulator (the run never picks one)');
  if (session) checkIosLease();
});
onRunExit('parity5/report.ts');
export default {
  tests: ['parity5/**/*.e2e.ts'],
  targets: [
    singleSimulator(
      session ? cloudMobileTarget(mobile, { platform: 'ios', provider: { sessions: [session] } }) : ios(),
    ),
  ],
  actionTimeout: 90000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
