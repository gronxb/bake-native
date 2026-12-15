// Builds what pipeline.locales.config.ts runs: tests/first-screen-locales (locales en, ko) for web, and
// on a Mac, baked, for mac (dist/mac: app.baked, app.ko.baked) with the debug macOS host
// (Parity5Mac --serve). --target ios also builds examples/ios-brownfield (Debug) with the fixture
// as an extra example, baked (BAKE_FRAME=1), and installs it on E2E_IOS_DEVICE (take its turn first).
// --target android bakes dist/android (app.baked, app.ko.baked, app.ar.baked) for locales/android.e2e.ts,
// which opens it in the bakenative-demo test host.
// --target windows bakes the en and ko variant for the Windows brownfield host.
//   node tests/e2e/locales/build.ts [--target web,mac,ios,android,windows]
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const e2e = join(repo, 'tests/e2e');
const app = join(repo, 'tests/first-screen-locales');
const at = process.argv.indexOf('--target');
const targets = (at > 0 ? process.argv[at + 1] : process.platform === 'darwin' ? 'web,mac' : 'web').split(',');
const bake = (args) =>
  execFileSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), ...args], { stdio: 'inherit', cwd: repo });
const run = (cmd, args, env = process.env) => execFileSync(cmd, args, { stdio: 'inherit', env });

if (targets.includes('web')) bake(['build', '--target', 'web', '--root', app]);
if (targets.includes('android')) bake(['build', '--target', 'android', '--root', app]);
if (targets.includes('windows')) bake(['build', '--target', 'windows', '--root', join(app, 'windows')]);
if (targets.includes('mac')) {
  bake(['build', '--target', 'mac', '--root', app]);
  run('swift', [
    'build',
    '--package-path',
    join(e2e, 'parity5/mac'),
    '--scratch-path',
    join(e2e, '.e2e/parity5/mac-build'),
  ]);
}
if (targets.includes('ios')) {
  const udid = process.env.E2E_IOS_DEVICE;
  if (!udid) throw new Error('set E2E_IOS_DEVICE to a booted simulator you hold (nothing here picks or creates one)');
  const extra = 'locales|tests/first-screen-locales|First screens per locale|en and ko, from locale()';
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
    '-configuration',
    'Debug',
    '-destination',
    `platform=iOS Simulator,id=${udid}`,
    '-derivedDataPath',
    join(e2e, '.out/locales-ios'),
    '-jobs',
    '4',
    'build',
  ]);
  run('xcrun', [
    'simctl',
    'install',
    udid,
    join(e2e, '.out/locales-ios/Build/Products/Debug-iphonesimulator/iOSBrownfield.app'),
  ]);
}
