// `--list`: the plan as text. Pure: the caller hands in what the disk says about each bundle.
import type { PluginStep } from './desktop-plugins.ts';
import type { BundleStep, Plan } from './plan.ts';
import type { Job } from './run.ts';

const quote = (arg: string) => (/[\s"]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg);
export const commandLine = (job: Pick<Job, 'command' | 'args'>) => [job.command, ...job.args].map(quote).join(' ');

export function planLines(
  plan: Plan,
  /** Why each bundle would be built (null: kept), in the plan's order. */
  states: readonly { step: BundleStep; reason: string | null }[],
  options: { jobs: number },
  /** A path as the reader should see it (relative to the repository when inside it). */
  show: (path: string) => string,
  /** The desktop bundles whose example may need an app native module plugin. */
  plugins: readonly PluginStep[] = [],
): string[] {
  const lines: string[] = [];
  if (plan.bundles.length) {
    const stale = states.filter((state) => state.reason !== null).length;
    lines.push(
      `bundles: ${plan.bundles.length} (${stale} to build, ${plan.bundles.length - stale} up to date, ${options.jobs} at a time)`,
    );
    for (const { step, reason } of states)
      lines.push(
        `  ${reason === null ? 'keep ' : 'build'}  ${step.id} -> ${show(step.outDir)}${reason === null ? '' : `  (${reason})`}`,
      );
  }
  if (plugins.length) {
    lines.push(`plugins: ${plugins.length} (the CLI decides from each bundle's manifest; cached on its inputs)`);
    for (const step of plugins) lines.push(`  check  ${step.id} -> ${show(step.installed)}`);
  }
  const { host } = plan;
  if (host?.kind === 'desktop') {
    lines.push(`host: ${show(host.app?.layout.app ?? host.stageDir)}`);
    for (const item of host.items) {
      if (item.build) lines.push(`  ${item.name}: ${commandLine(item.build)}`);
      for (const { from, to } of item.copies) lines.push(`  ${item.name}: copy ${show(from)} -> ${show(to)}`);
    }
    if (host.app) {
      lines.push(`  app: ${show(host.app.executable)} -> ${show(host.app.layout.executable)}`);
      lines.push(`  app: write ${show(host.app.layout.infoPlist)}`);
      lines.push(`  app: ${commandLine(host.app.embedHermes)}  (when the host loads Hermes as a framework)`);
      lines.push(`  app: ${commandLine(host.app.codesign)}`);
    }
  } else if (host) {
    lines.push(`host: the Brownfield ${host.platform} app`);
    for (const step of host.steps) lines.push(`  ${commandLine(step)}`);
    if (host.artifact)
      lines.push(`  -> ${show(host.artifact.path)}${host.artifact.suffix ? ` (*${host.artifact.suffix})` : ''}`);
  }
  for (const problem of plan.problems) lines.push(`✗ ${problem}`);
  return [`prepare ${plan.platform}`, ...lines];
}
