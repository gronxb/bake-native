// Runs a plan against the real disk and processes: the bundles (kept or built, several at once),
// then the host. Every failure is reported and counted; none stops the rest.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Options } from './args.ts';
import { type BundleResult, buildBundles, bundleStates, bundleSummary } from './bundles.ts';
import { type DesktopHostPlan, buildDesktopHost } from './desktop-host.ts';
import { type PluginStep, parseOutcome, planPlugins, pluginLine } from './desktop-plugins.ts';
import { mtimeMs, readStamp, snapshotInputs, writeStamp } from './inputs.ts';
import { commandLine } from './list.ts';
import type { MobileHostPlan } from './mobile-host.ts';
import type { Plan } from './plan.ts';
import { type Job, captured, inherited, runPool } from './run.ts';
import { cargoEnv, resolveNativeTools, toolEnvironment } from './toolchain.ts';

export interface Machine {
  repo: string;
  node: string;
  /** The Brownfield app's id (examples/brownfield-catalog.ts `APP.id`), for the install hint. */
  appId: string;
  /** The files and directories whose change makes a bundle stale (plan.ts `sourceRoots`). */
  roots: string[];
  log: (line: string) => void;
  /** A path as the reader should see it. */
  show: (path: string) => string;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const disk = { readStamp, mtimeMs };

/** What the disk says about the plan's bundles: the input state and why each would be built. */
export function inspectBundles(plan: Plan, options: Pick<Options, 'force'>, machine: Pick<Machine, 'repo' | 'roots'>) {
  const inputs = plan.bundles.length ? snapshotInputs(machine.repo, machine.roots) : null;
  return { inputs, states: bundleStates(plan.bundles, inputs, options.force, disk) };
}

/** The plugin jobs of the plan's desktop bundles but the `failed` ones (desktop-plugins.ts `planPlugins`). */
export const pluginSteps = (
  plan: Plan,
  machine: Pick<Machine, 'repo' | 'node'>,
  failed: readonly string[] = [],
): PluginStep[] => planPlugins(plan.bundles, { repo: machine.repo, node: machine.node, path: { join } }, existsSync, failed);

/**
 * The app native module plugin of every desktop bundle that was built or kept (a failed bundle has
 * no manifest to decide from). Two at a time: a cold plugin is a cargo build of its own.
 */
async function runPlugins(plan: Plan, options: Options, machine: Machine, failed: readonly string[]) {
  const steps = pluginSteps(plan, machine, failed);
  if (!steps.length) return [];
  const started = Date.now();
  const results = await runPool(steps, {
    concurrency: Math.min(options.jobs, 2),
    spawner: captured(cargoEnv()),
    onDone: ({ job, code, output, error, startedAt, finishedAt }) =>
      machine.log(pluginLine(job, parseOutcome(output, code, error), finishedAt - startedAt)),
  });
  const failures = results.filter(
    (result) => parseOutcome(result.output, result.code, result.error).status === 'failed',
  );
  machine.log(
    `${plan.platform} ${steps.length} plugin${steps.length === 1 ? '' : 's'}: ${failures.length} failed in ${seconds(Date.now() - started)}`,
  );
  return failures.map((result) => result.job.id);
}

async function runBundles(plan: Plan, options: Options, machine: Machine): Promise<string[]> {
  const { log, repo, node } = machine;
  const started = Date.now();
  const { inputs, states } = inspectBundles(plan, options, machine);
  const stale = states.filter((state) => state.reason !== null).length;
  let env: Record<string, string> = {};
  if (stale && plan.platform !== 'web') {
    log(`▸ hermesc and bake-css-lint for bake build (once, for ${stale} bundle${stale === 1 ? '' : 's'})`);
    const { found, error } = await resolveNativeTools(repo, node, cargoEnv());
    if (!found) {
      log(`✗ ${error}: ${stale} of ${states.length} bundles were not built`);
      return ['the native tools'];
    }
    env = toolEnvironment(found);
  }
  const results: BundleResult[] = await buildBundles(
    plan.bundles,
    { jobs: options.jobs, force: options.force, inputs, env },
    { spawner: captured(), readStamp, writeStamp, mtimeMs, log },
  );
  log(`${plan.platform} ${bundleSummary(results)} in ${seconds(Date.now() - started)}`);
  return results.filter((result) => result.status === 'failed').map((result) => result.step.id);
}

async function runDesktopHost(host: DesktopHostPlan, machine: Machine): Promise<string[]> {
  const { log, show } = machine;
  const run = inherited(cargoEnv());
  const results = await buildDesktopHost(host, {
    run: (job: Job) => {
      log(`▸ ${commandLine(job)}`);
      return run(job);
    },
    capture: (command, args) => execFileSync(command, args, { encoding: 'utf8' }),
    exists: existsSync,
    mkdir: (path) => void mkdirSync(path, { recursive: true }),
    remove: (path) => rmSync(path, { recursive: true, force: true }),
    copy: copyFileSync,
    write: writeFileSync,
    makeExecutable: (path) => chmodSync(path, 0o755),
    dirname,
  });
  for (const result of results) {
    if (result.ok)
      log(`✓ ${host.platform} ${result.name}${result.staged.map((path) => `\n    ${show(path)}`).join('')}`);
    else log(`✗ ${host.platform} ${result.name}: ${result.error}`);
  }
  return results.filter((result) => !result.ok).map((result) => `${host.platform} ${result.name}`);
}

async function runMobileHost(host: MobileHostPlan, machine: Machine): Promise<string[]> {
  const { log, show, appId } = machine;
  const run = inherited();
  for (const step of host.steps) {
    log(`▸ ${commandLine(step)}`);
    const outcome = await run(step);
    if (outcome.code !== 0) {
      log(`✗ ${host.platform} host: ${step.id} failed (${outcome.error ?? `exit ${outcome.code}`})`);
      return [`${host.platform} host ${step.id}`];
    }
  }
  if (!host.artifact) {
    log(`✓ ${host.platform} bundles`);
    return [];
  }
  const { path, suffix } = host.artifact;
  const file = suffix ? listed(path).find((name) => name.endsWith(suffix)) : undefined;
  const artifact = suffix ? file && join(path, file) : existsSync(path) ? path : undefined;
  if (!artifact) {
    log(`✗ ${host.platform} host: the build left no ${suffix ? `${suffix} in ` : ''}${show(path)}`);
    return [`${host.platform} host artifact`];
  }
  log(`✓ ${host.platform} host ${artifact}`);
  log(`  install: agent-device install ${appId} "${artifact}" --session <session>`);
  return [];
}

const listed = (dir: string) => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};

/** Runs the plan. Returns what failed (empty: everything is built or up to date). */
export async function execute(plan: Plan, options: Options, machine: Machine): Promise<string[]> {
  const failures: string[] = [];
  if (plan.bundles.length) {
    const failed = await runBundles(plan, options, machine);
    failures.push(...failed, ...(await runPlugins(plan, options, machine, failed)));
  }
  if (plan.host?.kind === 'desktop') failures.push(...(await runDesktopHost(plan.host, machine)));
  else if (plan.host) failures.push(...(await runMobileHost(plan.host, machine)));
  return failures;
}
