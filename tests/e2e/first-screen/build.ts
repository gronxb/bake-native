// Builds what pipeline.first-screen.config.ts runs: tests/first-screen-shift for web.
//   node tests/e2e/first-screen/build.ts
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const app = join(repo, 'tests/first-screen-shift');
const bake = (args) =>
  execFileSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), ...args], { stdio: 'inherit', cwd: repo });
bake(['build', '--target', 'web', '--root', app]);
