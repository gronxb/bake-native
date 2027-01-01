// Decides the result of the last job of `.github/workflows/parity.yml` ("CI gate").
//
// GitHub counts a skipped job as passing, and skips a job whose dependency failed. So the gate reads
// every job's result itself. Every result except success fails, and so does a job this file does not know.
//
// The heavy jobs may be skipped only on `main`, when the plan job says that a merge train passed them on the
// same files (`tools/ci-main-plan.ts`). On a single pull request they do not run, and the gate is red then:
// it is a required check, so a green one would let anybody merge without the full run. For the same reason a
// run by hand of a branch is red after every job passed: its result is on the head commit of a pull request.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The final job downloads only this file. Keep its imports limited to Node built-ins.
export const FAST_ONLY = 'fast checks only, the train runs the rest';

export interface JobNeed {
  readonly result: string;
  readonly outputs?: Readonly<Record<string, string>>;
}

export interface GateDecision {
  readonly passed: boolean;
  /** One sentence for the annotation. */
  readonly summary: string;
  readonly lines: readonly string[];
}

/** Every CI job the gate waits for. */
export const GATED_JOBS: Readonly<Record<string, { readonly heavy: boolean }>> = {
  plan: { heavy: false },
  'js-and-rules': { heavy: false },
  'catalog-bundles': { heavy: true },
  android: { heavy: true },
  'web-and-docs': { heavy: true },
  'unit-tests': { heavy: true },
  'android-modules': { heavy: true },
  windows: { heavy: true },
};

/** Jobs that the plan leaves out when no file that they read changed (`tools/ci-linux-plan.ts`). */
export const PLANNED_JOBS: readonly string[] = ['android-modules', 'windows'];

/** `event` is `github.event_name`, `ref` is `github.ref`. */
export function decideGate(
  needs: Readonly<Record<string, JobNeed | undefined>>,
  event: string | undefined,
  ref?: string,
): GateDecision {
  const lines: string[] = [];
  const failed: string[] = [];
  const notRun: string[] = [];
  const report = (ok: boolean, job: string, text: string): void => {
    if (!ok) failed.push(job);
    lines.push(`${ok ? 'ok  ' : 'FAIL'} ${job}: ${text}`);
  };

  const plan = needs['plan'];
  const planned = plan?.result === 'success' && plan.outputs?.['heavy'] === 'false';
  for (const [job, { heavy }] of Object.entries(GATED_JOBS)) {
    const result = needs[job]?.result;
    // A matrix has one aggregate result. Require a distinct completion output from each runner.
    if (job === 'catalog-bundles' && result === 'success') {
      const missing = [1, 2, 3, 4].filter((shard) => needs[job]?.outputs?.['shard_' + shard] !== 'true');
      if (missing.length) {
        report(false, job, 'missing shard ' + missing.join(', '));
        continue;
      }
    }
    if (result !== 'skipped' || !heavy) {
      report(result === 'success', job, result ?? 'no result');
    } else if (planned && event === 'push') {
      report(true, job, `skipped, ${plan.outputs?.['reason']}`);
    } else if (planned && event === 'pull_request') {
      notRun.push(job);
      lines.push(`     ${job}: did not run`);
    } else if (PLANNED_JOBS.includes(job) && plan?.result === 'success' && plan.outputs?.[job] === 'false') {
      report(true, job, 'skipped, no file that it reads changed');
    } else {
      report(false, job, 'skipped, but the plan did not say so');
    }
  }
  for (const job of Object.keys(needs)) {
    if (!Object.hasOwn(GATED_JOBS, job)) report(false, job, 'not listed in tools/ci-gate.ts');
  }

  const parts: string[] = [];
  if (failed.length) parts.push(`these jobs did not pass: ${failed.join(', ')}.`);
  if (notRun.length) {
    parts.push(`${FAST_ONLY}. ${failed.length ? '' : 'The fast checks passed. '}Did not run: ${notRun.join(', ')}.`);
  }
  if (!parts.length && event === 'workflow_dispatch' && ref !== 'refs/heads/main') {
    parts.push('every Linux job passed, only a train merges.');
  }
  return { passed: parts.length === 0, summary: `CI gate: ${parts.join(' ') || 'every job passed.'}`, lines };
}

export function runGate(): boolean {
  const { NEEDS, EVENT, REF } = process.env;
  const { passed, summary, lines } = decideGate(JSON.parse(NEEDS ?? '{}'), EVENT, REF);
  console.log(lines.join('\n'));
  console.log(passed ? summary : `::error::${summary}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
  }
  return passed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!runGate()) process.exitCode = 1;
}
