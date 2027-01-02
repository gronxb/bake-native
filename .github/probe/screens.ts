// screens.ts <out>: the first screens of all parity5 variants and of every example and benchmark app, as .baked files.
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ALL, VARIANTS, makeVariant } from '../../tests/e2e/parity5/variants.ts';
import { bundledApps, generatedApps, REPO } from '../../tools/example-apps.ts';
import { prepareCoinData } from '../../benchmarks/coin-data.ts';
const run = promisify(execFile), out = process.argv[2]!;
mkdirSync(out, { recursive: true });
prepareCoinData();
const generated = (await generatedApps()).map((app) => ({ name: `benchmarks/.cache/generated/${app.name}`, app }));
for (const { name, app } of generated) app.generate(join(REPO, name));
type Job = { name: string; root: string; target: string };
const jobs: Job[] = [];
for (const name of ALL) {
  const root = makeVariant(name);
  for (const target of ['android', 'mac']) jobs.push({ name: `parity5_${name}`, root, target });
}
for (const name of [...bundledApps(), ...generated.map((g) => g.name)])
  for (const target of ['android', 'mac']) jobs.push({ name: `app_${name.replaceAll('/', '_')}`, root: join(REPO, name), target });
const files = (dir: string): string[] =>
  !existsSync(dir) ? [] : readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith('.baked') ? [join(dir, f)] : []));
// Both targets of one app one after the other, as they share folders.
const [shard, shards] = (process.argv[3] ?? '0/1').split('/').map(Number);
const byRoot = [...Map.groupBy(jobs, (job) => job.root).values()].filter((_, i) => i % shards! === shard).values();
let frames = 0, failed = 0, done = 0;
async function worker() {
  for (const group of byRoot)
    for (const { name, root, target } of group) {
      let problem = '';
      try {
        await run('node', ['packages/cli/dist/bake.js', 'build', '--root', root, '--target', target], { cwd: REPO, env: process.env, maxBuffer: 32 << 20, timeout: 600_000 });
      } catch (error) {
        const { stdout, stderr } = error as { stdout?: string; stderr?: string };
        problem = `${stderr}${stdout}`.trim().split('\n').slice(-3).join(' / ').slice(-400);
      }
      const found = problem ? [] : files(join(root, 'dist', target));
      found.forEach((file, i) => copyFileSync(file, join(out, `${name}@${target}@${i}.baked`)));
      frames += found.length;
      done++;
      if (problem) failed++;
      console.log(`SCREEN ${name} ${target} ${problem ? `FAILED ${problem}` : found.length}`);
    }
}
await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, worker));
console.log(`SCREENS ${ALL.length} variants, ${jobs.length} builds in all shards, here ${done}: ${failed} failed, ${frames} first screens`, Object.keys(VARIANTS).length);
if (!frames) process.exitCode = 1;
