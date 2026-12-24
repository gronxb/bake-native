// Builds what pipeline.inspect.config.ts runs: examples/inspect for web (dist/web).
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const run = (args) => execFileSync(process.execPath, args, { stdio: 'inherit', cwd: repo });
run([join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'web', '--root', join(repo, 'examples/inspect')]);
