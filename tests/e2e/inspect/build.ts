// Builds what pipeline.inspect.config.ts runs: examples/inspect for web (dist/web), on a Mac the debug
// macOS host and dist/mac, and on Windows the debug
// Windows exes (examples/windows/dist/BakeNative, `--debug`: the inspect pipe is debug-only).
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const run = (args) => execFileSync(process.execPath, args, { stdio: 'inherit', cwd: repo });
run([join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'web', '--root', join(repo, 'examples/inspect')]);
if (process.platform === 'darwin') {
  // The macOS debug host (Parity5Mac --serve) and the bundle it opens.
  run([join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'mac', '--root', join(repo, 'examples/inspect')]);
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
if (process.platform === 'win32') {
  run([join(repo, 'examples/windows/windows.ts'), '--app', 'examples/inspect', '--debug', '--no-run']);
}
