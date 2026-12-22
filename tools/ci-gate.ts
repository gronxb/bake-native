// Decides the result of the last job of `.github/workflows/parity.yml` ("CI gate").
//
// GitHub counts a skipped job as passing, and skips a job whose dependency failed. So the gate reads
// every job's result itself: a job may be skipped only when the plan job said this change does not
// need it (`tools/ci-parity-plan.ts`). Every other result except success fails, and so does a job
// this file does not know.
//
// A draft pull request never passes: its macOS jobs do not run, and GitHub keeps the result for the
// commit when the draft is marked ready, until the new run has its own.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface JobNeed {
  readonly result: string;
  readonly outputs?: Readonly<Record<string, string>>;
}

export interface GateDecision {
  readonly passed: boolean;
  readonly lines: readonly string[];
}

/** Every CI job the gate waits for. A planned job names the `plan` output that says if it must run. */
export const GATED_JOBS: Readonly<Record<string, { readonly planOutput?: string }>> = {
  'js-and-rules': {},
  'catalog-bundles': { planOutput: 'catalog_bundles' },
  android: {},
  'web-and-docs': {},
  'unit-tests': {},
  plan: {},
  hermes: { planOutput: 'hermes' },
  'signal-engine-and-rust': { planOutput: 'signal_engine_and_rust' },
  'apple-host': { planOutput: 'apple_host' },
};

/** `draft` is 'true' or 'false', as the workflow writes it. Any other value fails. */
export function decideGate(
  needs: Readonly<Record<string, JobNeed | undefined>>,
  draft: string | undefined,
): GateDecision {
  const lines: string[] = [];
  let passed = true;
  const report = (ok: boolean, job: string, text: string): void => {
    passed &&= ok;
    lines.push(`${ok ? 'ok  ' : 'FAIL'} ${job}: ${text}`);
  };

  const plan = needs['plan'];
  for (const [job, { planOutput }] of Object.entries(GATED_JOBS)) {
    const result = needs[job]?.result;
    // A matrix has one aggregate result. Require a distinct completion output from each runner.
    if (job === 'catalog-bundles' && result === 'success') {
      const missing = [1, 2, 3, 4].filter((shard) => needs[job]?.outputs?.['shard_' + shard] !== 'true');
      if (missing.length) {
        report(false, job, 'missing shard ' + missing.join(', '));
        continue;
      }
    }
    if (result !== 'skipped' || planOutput === undefined) {
      report(result === 'success', job, result ?? 'no result');
    } else if (plan?.result === 'success' && plan.outputs?.[planOutput] === 'false') {
      report(true, job, 'skipped, this change does not need it');
    } else if (draft === 'true') {
      report(false, job, 'did not run, this pull request is a draft');
    } else {
      report(false, job, 'skipped, but the plan did not say so');
    }
  }
  for (const job of Object.keys(needs)) {
    if (!Object.hasOwn(GATED_JOBS, job)) report(false, job, 'not listed in tools/ci-gate.ts');
  }
  if (draft === 'true') {
    report(false, 'not complete', 'this pull request is a draft. Mark it ready for review to start the full run');
  } else if (draft !== 'false') {
    report(false, 'draft state', `expected true or false, got ${draft ?? 'nothing'}`);
  }
  return { passed, lines };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const draft = process.env.DRAFT;
  const { passed, lines } = decideGate(JSON.parse(process.env.NEEDS ?? '{}'), draft);
  console.log(lines.join('\n'));
  if (!passed) {
    console.log(
      draft === 'true'
        ? '::error::CI gate: not complete, this pull request is a draft. Mark it ready for review to start the full run'
        : '::error::CI gate: a job did not pass, see the FAIL lines above',
    );
    process.exitCode = 1;
  }
}
