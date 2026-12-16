// Builds the planned bundles: the ones on disk that are still good are kept, the rest run through
// the pool, and a stamp records each good build. The disk and the processes are parameters.
import { type BundleStep, type InputState, type Stamp, stampKey, staleReason } from './plan.ts';
import { type Job, type Spawner, runPool, tail } from './run.ts';

export interface BundleDeps {
  spawner: Spawner;
  readStamp: (file: string) => Stamp | null;
  writeStamp: (file: string, stamp: Stamp) => void;
  mtimeMs: (file: string) => number | null;
  now?: () => number;
  log: (line: string) => void;
}

export interface BundleResult {
  step: BundleStep;
  status: 'built' | 'kept' | 'failed';
  ms: number;
  /** A failure: the tail of the build's output. A kept bundle: nothing. A built one: why it was built. */
  detail: string;
}

/** Why each bundle has to be built (null: the one on disk is kept). `--force` builds them all. */
export function bundleStates(
  steps: readonly BundleStep[],
  inputs: InputState | null,
  force: boolean,
  deps: Pick<BundleDeps, 'readStamp' | 'mtimeMs'>,
): { step: BundleStep; reason: string | null }[] {
  return steps.map((step) => ({
    step,
    reason: force
      ? '--force'
      : staleReason({
          command: stampKey(step),
          stamp: deps.readStamp(step.stamp),
          artifactMtimeMs: deps.mtimeMs(step.artifact),
          inputs,
        }),
  }));
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const indent = (text: string) =>
  text
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');

/** One line per bundle as it settles (`✓ web examples/app 7.8s`), a failure with the tail of its output. */
export function bundleLine(result: BundleResult): string {
  const { step, status, ms, detail } = result;
  if (status === 'kept') return `· ${step.id} up to date`;
  if (status === 'built') return `✓ ${step.id} ${seconds(ms)}`;
  return `✗ ${step.id} ${seconds(ms)}${detail ? `\n${indent(detail)}` : ''}`;
}

export async function buildBundles(
  steps: readonly BundleStep[],
  options: {
    jobs: number;
    force: boolean;
    inputs: InputState | null;
    /** Added to every build's environment (the resolved native tools). */
    env?: Record<string, string | undefined>;
  },
  deps: BundleDeps,
): Promise<BundleResult[]> {
  const results = new Map<BundleStep, BundleResult>();
  const settle = (result: BundleResult) => {
    results.set(result.step, result);
    deps.log(bundleLine(result));
  };
  const stale: (Job & { step: BundleStep; reason: string })[] = [];
  for (const { step, reason } of bundleStates(steps, options.inputs, options.force, deps)) {
    if (reason === null) settle({ step, status: 'kept', ms: 0, detail: '' });
    else stale.push({ ...step, env: { ...step.env, ...options.env }, step, reason });
  }
  await runPool(stale, {
    concurrency: options.jobs,
    spawner: deps.spawner,
    now: deps.now,
    onDone: ({ job, ok, code, output, error, startedAt, finishedAt }) => {
      const { step } = job;
      const ms = finishedAt - startedAt;
      // `bake build` exiting 0 without its bundle is a failure too: nothing may be stamped as good.
      const problem = !ok
        ? [tail(output), error ?? `exit ${code}`].filter(Boolean).join('\n')
        : deps.mtimeMs(step.artifact) === null
          ? `bake build exited 0 but did not write ${step.artifact}`
          : null;
      if (problem !== null) return settle({ step, status: 'failed', ms, detail: problem });
      deps.writeStamp(step.stamp, {
        command: stampKey(step),
        inputs: options.inputs?.digest ?? '',
        startedAt,
        finishedAt,
      });
      settle({ step, status: 'built', ms, detail: job.reason });
    },
  });
  return steps.map((step) => results.get(step)!);
}

/** `74 bundles: 70 built, 4 up to date, 0 failed`. */
export function bundleSummary(results: readonly BundleResult[]): string {
  const count = (status: BundleResult['status']) => results.filter((r) => r.status === status).length;
  return `${results.length} bundle${results.length === 1 ? '' : 's'}: ${count('built')} built, ${count('kept')} up to date, ${count('failed')} failed`;
}
