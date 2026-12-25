// Bundle every example and benchmark app (tools/example-apps.ts) with the fail-closed checks, without
// Hermes, a host or a device: node tools/check-catalog-bundles.ts <shard 1-4 | app directories>.
// The CLI resolves platform files and folds BAKE_TARGET independently for each target.
import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadBakeConfig, nativeTool } from '../packages/cli/dist/internal.js';
import { prepareCoinData } from '../benchmarks/coin-data.ts';
import { catalogExamples } from '../tests/e2e/prepare/plan.ts';
import { load } from '../examples/brownfield-catalog.ts';
import { catalogShard } from './check-plan.ts';
import { buildProblem, bundledApps, generatedApps, KNOWN_FAILURES, REPO, reportErrors } from './example-apps.ts';

const run = promisify(execFile);
// The web too: a native bundle leaves out what only the web version of an example imports.
const TARGETS = ['android', 'ios', 'mac', 'windows', 'web'];
// The catalog promises every target. Any other app says in its bake.config.ts when it has fewer.
const catalog = new Set(catalogExamples(load().rows));
const generated = new Map((await generatedApps()).map((app) => [`benchmarks/.cache/generated/${app.name}`, app]));
const all = [...bundledApps(), ...generated.keys()];
const args = process.argv.slice(2);
const apps = /^\d*$/.test(args[0] ?? '') ? catalogShard(all, Number(args[0])) : args;
const unknown = apps.filter((app) => !all.includes(app));
if (!apps.length || unknown.length) throw new Error(`No apps to bundle ${unknown.join(', ')}`);
const start = performance.now();
const env = { ...process.env, BAKE_CSS_LINT: nativeTool('bake-css-lint') };
accessSync(env.BAKE_CSS_LINT, constants.X_OK);
if (apps.some((app) => app.includes('/coinlist-'))) prepareCoinData();
const queue = apps.values();
let failures = 0;

async function bundle(app: string, targets: readonly string[]): Promise<string | null> {
  const args = ['packages/cli/dist/bake.js', 'check', '--root', app, '--target', targets.join(','), '--json'];
  try {
    const { stdout } = await run(process.execPath, args, { cwd: REPO, env, maxBuffer: 16 << 20 });
    const report = JSON.parse(stdout);
    const missing = targets.filter((target) => {
      const result = report.targets?.[target];
      // `bake check` reports no bundle size for the web.
      return !result?.ok || !(target === 'web' ? result.checked : result.jsBytes > 0);
    });
    return missing.length ? `Missing JS bundle for ${missing.join(', ')}` : null;
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    return reportErrors(stdout ?? '') || stderr || String(error);
  }
}

async function worker() {
  for (const app of queue) {
    generated.get(app)?.generate(join(REPO, app));
    const declared = catalog.has(app) ? undefined : (await loadBakeConfig(join(REPO, app)))?.targets;
    const targets = TARGETS.filter((target) => !declared || declared.includes(target));
    const problem = targets.length ? buildProblem(app, await bundle(app, targets)) : 'no target';
    if (problem !== null) failures++;
    if (problem === null)
      console.log(
        app,
        app in KNOWN_FAILURES ? `known failure ${KNOWN_FAILURES[app].issue}` : `ok (${targets.join(', ')})`,
      );
    else console.error(app, problem);
  }
}

await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, worker));
const seconds = Math.round((performance.now() - start) / 1000);
console.log(`${apps.length} apps in ${seconds}s, ${failures} failed`);
if (failures) process.exitCode = 1;
