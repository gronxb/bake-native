#!/usr/bin/env node
// Builds what a `pnpm e2e:<platform>` run needs before it starts (a build helper, not an E2E
// entry point: the suite is run only through the five `pnpm e2e:*` commands).
//   node tests/e2e/prepare.ts <web|macos|windows|ios|android> [--only a,b] [--skip-host]
//        [--skip-bundles] [--jobs n] [--force] [--list] [--abis a,b]
//   web       every catalog example's dist/web (the web target serves the repository root)
//   macos     every catalog example's dist/mac, and tests/e2e/.out/desktop/mac/BakeNative E2E.app
//   windows   every catalog example's dist/windows, and tests/e2e/.out/desktop/windows/
//             (bakenative-app.exe, bakenative-win-probe.exe, the Hermes DLLs)
//   ios, android   the Brownfield host, by its own build (examples/ios-brownfield,
//             examples/android-brownfield/make.ts); the artifact to install is printed
// A bundle that prepare built after the last change to its inputs is kept (--force builds it
// anyway). On macos and windows, a bundle that calls native modules the stock host lacks gets the
// app native module plugin the CLI builds for a packaged app, beside its files
// (prepare/desktop-plugins.ts). Exit code 1 when anything failed; a failed bundle does not stop the others.
// The parts: prepare/plan.ts (what to build, pure), prepare/execute.ts (running it).
import { availableParallelism } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, load } from '../../examples/brownfield-catalog.ts';
import { defaultJobs, parseArgs, usage } from './prepare/args.ts';
import { execute, inspectBundles, pluginSteps } from './prepare/execute.ts';
import { planLines } from './prepare/list.ts';
import { catalogExamples, plan, sourceRoots } from './prepare/plan.ts';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cores = availableParallelism();
const parsed = parseArgs(process.argv.slice(2), cores);
if (!parsed.ok) {
  if (parsed.help) console.log(usage(defaultJobs(cores)));
  else console.error(`prepare: ${parsed.message} (--help lists the platforms and options)`);
  process.exit(parsed.help ? 0 : 2);
}
const { options } = parsed;

const rows = load().rows;
const planned = plan(options.platform, rows, options, {
  repo,
  node: process.execPath,
  path,
  hostOs: process.platform,
  env: process.env,
});
const inside = (file: string) => path.relative(repo, file);
const machine = {
  repo,
  node: process.execPath,
  appId: APP.id,
  roots: sourceRoots(catalogExamples(rows)),
  log: (line: string) => console.log(line),
  // Inside the repository: relative, with forward slashes. Elsewhere (a shared cargo target): as it is.
  show: (file: string) =>
    inside(file).startsWith('..') || path.isAbsolute(inside(file)) ? file : inside(file).replaceAll('\\', '/'),
};

if (options.list) {
  const { states } = inspectBundles(planned, options, machine);
  console.log(planLines(planned, states, options, machine.show, pluginSteps(planned, machine)).join('\n'));
  process.exit(planned.problems.length ? 1 : 0);
}
if (planned.problems.length) {
  for (const problem of planned.problems) console.error(`✗ ${problem}`);
  process.exit(1);
}

const started = Date.now();
const failures = await execute(planned, options, machine);
const took = `${((Date.now() - started) / 1000).toFixed(1)}s`;
if (failures.length) {
  console.log(
    `✗ prepare ${options.platform}: ${failures.length} failed in ${took}\n${failures.map((f) => `    ${f}`).join('\n')}`,
  );
  process.exit(1);
}
console.log(`✓ prepare ${options.platform} in ${took}`);
