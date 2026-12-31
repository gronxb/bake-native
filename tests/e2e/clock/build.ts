// Builds what pipeline.clock.config.ts runs: examples/showcase for web (dist/web).
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const app = join(repo, 'examples/showcase');
const run = (args) => execFileSync(process.execPath, args, { stdio: 'inherit', cwd: repo });
run([join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'web', '--root', app]);
