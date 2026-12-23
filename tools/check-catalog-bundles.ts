// Run the native JS bundler and fail-closed checks without Hermes, a host or a device.
// The CLI resolves platform files and folds BAKE_TARGET independently for each target.
import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { availableParallelism } from 'node:os';
import { promisify } from 'node:util';
import { nativeTool } from '../packages/cli/dist/internal.js';
import { catalogShard } from './check-plan.ts';
import { load } from '../examples/brownfield-catalog.ts';
import { catalogExamples } from '../tests/e2e/prepare/plan.ts';

const run = promisify(execFile);
const targets = ['android', 'ios', 'mac', 'windows'];
const examples = catalogShard(catalogExamples(load().rows), Number(process.argv[2]));
if (!examples.length) throw new Error('Empty Brownfield catalog');
const start = performance.now();
const env = { ...process.env, BAKE_CSS_LINT: nativeTool('bake-css-lint') };
accessSync(env.BAKE_CSS_LINT, constants.X_OK);
const queue = examples.values();
let failures = 0;

async function worker() {
  for (const example of queue) {
    const args = ['packages/cli/dist/bake.js', 'check', '--root', example, '--target', targets.join(','), '--json'];
    try {
      const { stdout } = await run(process.execPath, args, { env, maxBuffer: 16 << 20 });
      const report = JSON.parse(stdout);
      for (const target of targets) {
        const result = report.targets?.[target];
        if (!result?.ok || !(result.jsBytes > 0)) throw new Error(`Missing JS bundle for ${target}`);
      }
      console.log(example, 'ok');
    } catch (error) {
      failures++;
      const { stdout, stderr } = error as { stdout?: string; stderr?: string };
      console.error(example, stdout || stderr || error);
    }
  }
}

await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, worker));
const seconds = Math.round((performance.now() - start) / 1000);
console.log(`${examples.length} examples x ${targets.length} targets in ${seconds}s, ${failures} examples failed`);
if (failures) process.exitCode = 1;
