// Builds what pipeline.clock.config.ts runs: examples/showcase for web (dist/web) and, on a Mac, the
// debug macOS host (Parity5Mac --serve) and dist/mac. The iOS app: BAKE_APP=examples/showcase
// examples/ios-brownfield/build-octane.sh, then build and install examples/ios-brownfield (Debug).
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const app = join(repo, 'examples/showcase');
const run = (args) => execFileSync(process.execPath, args, { stdio: 'inherit', cwd: repo });
run([join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'web', '--root', app]);
if (process.platform === 'darwin') {
  run([join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'mac', '--root', app]);
  execFileSync(
    'swift',
    [
      'build',
      '--package-path',
      join(repo, 'tests/e2e/parity5/mac'),
      '--scratch-path',
      join(repo, 'tests/e2e/.e2e/parity5/mac-build'),
    ],
    { stdio: 'inherit' },
  );
}
