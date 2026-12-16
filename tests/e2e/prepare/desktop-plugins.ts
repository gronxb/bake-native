// The app native module plugin of a desktop bundle. The stock GPUI host registers only its
// built-in modules; a bundle that calls any other module runs on it as a packaged app does
// (`bake package desktop`, packages/cli/cli/desktop-app.ts): with the plugin the CLI compiles from
// the example's `native/` folder (packages/cli/src/desktop-plugin-build.ts). prepare builds it
// with the CLI's own code, in a child process (desktop-plugin-job.ts), and puts it beside the
// bundle's files, where the launch (tests/e2e/support/desktop-launch.ts) passes it to the host
// with `--plugin`. Pure: the disk is a parameter.
import type { PlatformPath } from 'node:path';
import type { BundleStep } from './plan.ts';
import { type Job, tail } from './run.ts';

export type DesktopTarget = 'mac' | 'windows';

/** packages/cli/src/desktop-plugin-build.ts `MAC_DESKTOP_PLUGIN_FILE` / `WINDOWS_DESKTOP_PLUGIN_FILE`. */
export const PLUGIN_FILE: Record<DesktopTarget, string> = {
  mac: 'libBakeAppModules.dylib',
  windows: 'bake_app_modules.dll',
};

/** The app's module folder (codegen `MODULES_DIR`): a plugin compiles only modules found there. */
export const MODULES_DIR = 'native';

/** The line the job prints its result on (the rest of its output is the compiler's). */
export const RESULT_MARK = 'bake-e2e-plugin:';

export interface PluginStep extends Job {
  /** `plugin <target> <example>`, as the progress lines name it. */
  id: string;
  example: string;
  target: DesktopTarget;
  root: string;
  bundleDir: string;
  /** Where the bundle's plugin goes: beside its files, so a staged copy of the bundle carries it. */
  installed: string;
}

export const isDesktopTarget = (target: string): target is DesktopTarget => target === 'mac' || target === 'windows';

/**
 * One job per desktop bundle whose example has a `native/` folder (the only place a plugin's
 * modules come from), or that has a plugin from an earlier prepare (which the job removes when the
 * bundle no longer needs it). Whether a bundle needs one is the CLI's decision, made by the job
 * from the built bundle's manifest. A bundle that `failed` to build (ids as `BundleStep.id`) has
 * no manifest to decide from: it gets no job, and its plugin is left as it is.
 */
export function planPlugins(
  bundles: readonly BundleStep[],
  ctx: { repo: string; node: string; path: Pick<PlatformPath, 'join'> },
  exists: (path: string) => boolean,
  failed: readonly string[] = [],
): PluginStep[] {
  const { repo, node, path } = ctx;
  const job = path.join(repo, 'tests', 'e2e', 'prepare', 'desktop-plugin-job.ts');
  const steps: PluginStep[] = [];
  for (const bundle of bundles) {
    const { target } = bundle;
    if (!isDesktopTarget(target) || failed.includes(bundle.id)) continue;
    const installed = path.join(bundle.outDir, PLUGIN_FILE[target]);
    if (!exists(path.join(bundle.root, MODULES_DIR)) && !exists(installed)) continue;
    steps.push({
      id: `plugin ${target} ${bundle.example}`,
      example: bundle.example,
      target,
      root: bundle.root,
      bundleDir: bundle.outDir,
      installed,
      command: node,
      // The CLI's sources run as they are: type annotations and its parameter properties need the
      // transform, and the job maps the CLI's `./x.js` imports to `./x.ts` as its build does.
      args: [
        '--experimental-transform-types',
        '--disable-warning=ExperimentalWarning',
        job,
        '--root',
        bundle.root,
        '--target',
        target,
        '--bundle',
        bundle.outDir,
      ],
      cwd: repo,
    });
  }
  return steps;
}

/** What the CLI decided for a bundle (packages/cli/src/desktop-host-plan.ts `DesktopCustomRequirements`). */
export interface Requirements {
  pluginModules: string[];
  unimplementedModules: string[];
  customViews: string[];
  hasIntl: boolean;
}

export interface PluginDecision {
  /** The modules to compile into the plugin (none: the bundle runs on the host's built-ins). */
  modules: string[];
  /**
   * What the stock host cannot give this bundle even with a plugin (the packaged app would need a
   * host built from source, `bake package desktop --bakenative`): reported, not built.
   */
  gaps: string[];
}

/**
 * The CLI functions a decision is made with (packages/cli/src/desktop-plugin-build.ts,
 * packages/cli/src/desktop-host-plan.ts, @bake-native/codegen), and how a source file is read.
 */
export interface PluginCli {
  resolveDesktopPluginUnits: (
    root: string,
    target: DesktopTarget,
  ) => { units: readonly { module: string }[]; unsupported: readonly { module: string; reason: string }[] };
  inspectDesktopCustomRequirements: (input: {
    target: DesktopTarget;
    manifest: unknown;
    appModules: readonly unknown[];
    availablePluginModules: readonly string[];
    unsupportedPluginModules: readonly { module: string; reason: string }[];
    customViews: readonly { name: string; viewName: string; files: readonly { path: string; text: string }[] }[];
    supportsDynamicIntl: boolean;
  }) => Requirements;
  appModules: (root: string) => readonly unknown[];
  appViewModules: (
    root: string,
  ) => readonly { name: string; module?: string | null; dir: string; files: readonly { path: string }[] }[];
  readText: (file: string) => string;
  join: (...parts: string[]) => string;
}

/**
 * What `bake package desktop` decides for a bundle on the prebuilt host
 * (packages/cli/cli/desktop-app.ts): the modules its manifest calls that the host lacks and the
 * example's `native/` folder implements for the target, compiled into one plugin.
 */
export function decidePlugin(cli: PluginCli, root: string, target: DesktopTarget, manifest: unknown): PluginDecision {
  const resolved = cli.resolveDesktopPluginUnits(root, target);
  const customViews = cli.appViewModules(root).map((view) => ({
    name: view.name,
    viewName: view.module ?? view.name,
    files: view.files.map((file) => ({ path: file.path, text: cli.readText(cli.join(view.dir, file.path)) })),
  }));
  const requirements = cli.inspectDesktopCustomRequirements({
    target,
    manifest,
    appModules: cli.appModules(root),
    availablePluginModules: resolved.units.map((unit) => unit.module),
    unsupportedPluginModules: resolved.unsupported,
    customViews,
    // The launch loads no dynamic Intl library: an Intl bundle is reported as a gap.
    supportsDynamicIntl: false,
  });
  return pluginDecision(requirements, target);
}

export function pluginDecision(req: Requirements, target: DesktopTarget): PluginDecision {
  const gaps: string[] = [];
  if (req.unimplementedModules.length)
    gaps.push(`modules without a ${target} plugin implementation: ${req.unimplementedModules.join(', ')}`);
  if (req.customViews.length) gaps.push(`custom desktop views: ${req.customViews.join(', ')}`);
  if (req.hasIntl) gaps.push('the FormatJS Intl library (not loaded by the E2E launch)');
  return { modules: [...req.pluginModules].sort(), gaps };
}

/** What the job reports. */
export type PluginOutcome =
  | { status: 'none'; gaps: string[]; removed: boolean }
  | { status: 'built' | 'kept'; modules: string[]; gaps: string[]; plugin: string }
  | { status: 'failed'; error: string };

/** How the job reaches the CLI and the disk (desktop-plugin-job.ts passes the real ones). */
export interface InstallDeps {
  /** `buildDesktopModulePlugin` of the CLI for these modules: the built plugin, or null when it built none. */
  build: (modules: string[]) => { pluginPath: string; modules: string[]; cached: boolean } | null;
  exists: (path: string) => boolean;
  /** Whether two files have the same bytes. */
  same: (a: string, b: string) => boolean;
  copy: (from: string, to: string) => void;
  remove: (path: string) => void;
}

/**
 * Puts the plugin a decision asks for at `installed` (beside the bundle's files), or removes the
 * one an earlier prepare put there when the bundle no longer needs it. A plugin that does not build
 * is a failure with the end of the compiler's output.
 */
export function installPlugin(decision: PluginDecision, installed: string, deps: InstallDeps): PluginOutcome {
  const { modules, gaps } = decision;
  if (!modules.length) {
    const removed = deps.exists(installed);
    if (removed) deps.remove(installed);
    return { status: 'none', gaps, removed };
  }
  let built: ReturnType<InstallDeps['build']>;
  try {
    built = deps.build(modules);
  } catch (error) {
    // A ToolError's message carries the command and the tool's whole output: its end says why.
    return { status: 'failed', error: tail(error instanceof Error ? error.message : String(error)) };
  }
  if (!built) return { status: 'failed', error: `the CLI built no plugin for ${modules.join(', ')}` };
  const current = deps.exists(installed) && deps.same(built.pluginPath, installed);
  if (!current) deps.copy(built.pluginPath, installed);
  return { status: built.cached && current ? 'kept' : 'built', modules: built.modules, gaps, plugin: installed };
}

export function resultLine(outcome: PluginOutcome): string {
  return `${RESULT_MARK}${JSON.stringify(outcome)}`;
}

/** The job's result from its output, or a failure with the end of its output when it has none. */
export function parseOutcome(output: string, code: number | null, error?: string): PluginOutcome {
  const line = output
    .split(/\r?\n/)
    .reverse()
    .find((text) => text.startsWith(RESULT_MARK));
  if (line) {
    try {
      const parsed = JSON.parse(line.slice(RESULT_MARK.length)) as PluginOutcome;
      if (code === 0 || parsed.status === 'failed') return parsed;
    } catch {
      // Reported below as a job without a result.
    }
  }
  const why = error ?? `the plugin job exited ${code} without a result`;
  return { status: 'failed', error: [tail(output), why].filter(Boolean).join('\n') };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const indent = (text: string) =>
  text
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');

/** One line per plugin as it settles, with what the stock host still lacks for the bundle. */
export function pluginLine(step: Pick<PluginStep, 'id'>, outcome: PluginOutcome, ms: number): string {
  if (outcome.status === 'failed') return `✗ ${step.id} ${seconds(ms)}\n${indent(outcome.error)}`;
  const gaps = outcome.gaps.map((gap) => `\n    ! ${gap}`).join('');
  if (outcome.status === 'none')
    return `· ${step.id}: no plugin needed${outcome.removed ? ' (removed the earlier one)' : ''}${gaps}`;
  const modules = `(${outcome.modules.join(', ')})`;
  return outcome.status === 'kept'
    ? `· ${step.id} up to date ${modules}${gaps}`
    : `✓ ${step.id} ${seconds(ms)} ${modules}${gaps}`;
}
