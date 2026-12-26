#!/usr/bin/env node
// Builds the brownfield app for the flicker run (Debug, or E2E_IOS_CONFIGURATION; every example bundled with its baked
// app.baked: BAKE_FRAME=1 build-octane.sh) and installs it on E2E_IOS_DEVICE. The run itself is
// pipeline.flicker-ios.config.ts, which checks the simulator and cleans up after it.
//   node tests/e2e/ios-build.ts          (pnpm --filter @bake-native/e2e-tests flicker runs it first)
//   FLICKER_SKIP_BUILD=1                  do nothing (reuse the installed app)
// Build output: tests/e2e/.out/ios-build (git-ignored).
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFreeSimulator } from './agent-device-runner.ts';
import { iosAppPath, iosBuildArguments, iosHooksConfiguration } from './ios-configuration.ts';

const e2e = dirname(fileURLToPath(import.meta.url));
const repo = join(e2e, '../..');
if (process.env.FLICKER_SKIP_BUILD) process.exit(0);
const udid = process.env.E2E_IOS_DEVICE;
if (!udid) throw new Error('set E2E_IOS_DEVICE to a free booted simulator (nothing here picks or creates one)');
// Another session owning the simulator must not get this app installed under it.
checkFreeSimulator(udid);
const configuration = iosHooksConfiguration();
const derived = join(e2e, '.out/ios-build');
const run = (cmd, args, env = process.env) => execFileSync(cmd, args, { stdio: 'inherit', env });

// flicker/snapshot-hydration.e2e.ts also opens `controls` and `swift-ui`, which the app's
// catalog no longer lists: bundled here as extra rows (BAKE_EXTRA_EXAMPLES).
const extra = [
  'controls|tests/controls|Native controls|class="native" buttons and fields, disabled states',
  'swift-ui|examples/swift-ui|SwiftUI components|Tab bar, Form, sheet, Liquid Glass (@bake-native/octane/ui/swift-ui)',
].join('\n');
run(join(repo, 'examples/ios-brownfield/build-octane.sh'), [], {
  ...process.env,
  BAKE_FRAME: '1',
  BAKE_EXTRA_EXAMPLES: extra,
});
run('xcodebuild', [
  '-quiet',
  '-project',
  join(repo, 'examples/ios-brownfield/iOSBrownfield.xcodeproj'),
  '-scheme',
  'iOSBrownfield',
  ...iosBuildArguments(derived, configuration),
  '-destination',
  `platform=iOS Simulator,id=${udid}`,
  'build',
]);
run('xcrun', ['simctl', 'install', udid, iosAppPath(derived, configuration)]);
