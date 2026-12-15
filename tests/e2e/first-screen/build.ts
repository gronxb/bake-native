// Builds what pipeline.first-screen.config.ts runs: tests/first-screen-shift for web and, on a Mac,
// baked for mac with the debug macOS host (Parity5Mac --serve).
//   node tests/e2e/first-screen/build.ts
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const app = join(repo, 'tests/first-screen-shift');
const bake = (args) =>
  execFileSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), ...args], { stdio: 'inherit', cwd: repo });
bake(['build', '--target', 'web', '--root', app]);
if (process.platform === 'darwin') {
  bake(['build', '--target', 'mac', '--root', app]);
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
