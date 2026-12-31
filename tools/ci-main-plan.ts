// Decides whether CI on `main` needs its heavy Linux jobs again. A merge train (branch `train/<n>`) already ran
// them, and its squash commit has the same files, so a second run tests nothing new. A direct-to-main push that
// changes only proven Apple-only or metadata-only paths also skips heavy Linux jobs when the previous main commit
// was already green on Linux (`js-and-rules` still runs on every push).
//
// They still run when a file in the key of a cache that they save changed (pull requests restore main's caches),
// once a day (`schedule` in `.github/workflows/parity.yml`), on manual runs, and whenever a fact is missing.
// A train never replaces the macOS jobs: it does not run them.
import { matchesGlob } from 'node:path';
import { detectPushChangedFiles, type GithubApi, type GitRunner, mergedPullHead, treeOf } from './ci-github.ts';

/** The files whose content is in the key of a cache that a heavy Linux job saves. */
export const LINUX_CACHE_KEY_FILES: readonly string[] = [
  // pnpm store, Playwright and the browser packages
  'pnpm-lock.yaml',
  // Gradle and Robolectric
  'native/android/gradle/libs.versions.toml',
  'native/android/gradle/wrapper/gradle-wrapper.properties',
  'native/android/**/*.gradle.kts',
  // Swatinem/rust-cache reads these by itself
  '**/Cargo.toml',
  '**/Cargo.lock',
  '**/rust-toolchain',
  '**/rust-toolchain.toml',
  '**/.cargo/config.toml',
];

/**
 * Paths that no heavy Linux job (`unit-tests`, `catalog-bundles`, `android`, `web-and-docs`) executes.
 * Fast checks (`js-and-rules`, including `swift-api` and repo rules) still run on every push, and `macos.yml`
 * tests Apple paths independently. Fail-closed: any path outside this list runs the heavy Linux jobs.
 */
export const NON_LINUX_HEAVY_PATHS: readonly RegExp[] = [
  /^native\/(?:uikit|uikit-tests|rust\/apple)\//,
  /^tools\/(?:apple-boot-sim\.ts|apple-host-tests\.ts|build-rust-apple\.sh)$/,
  /^\.changeset\//,
  /^[^/]+\.md$/,
];

/** `name` of the heavy jobs in `parity.yml`, one per shard. */
export const HEAVY_JOB_NAMES: readonly string[] = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((shard) => `Unit Tests (Linux) ${shard}/8`),
  ...[1, 2, 3, 4].map((shard) => `Example bundles (Linux, ${shard}/4)`),
  'Android Host & Kotlin API (Linux)',
  'Web Virtual & Docs (Linux)',
];

export interface TrainFacts {
  readonly number: number;
  /** Files of the train's head commit and of the commit on main are the same. */
  readonly sameTree: boolean;
  /** The commit main had before is part of the train. Then CI, which tests the merge with main, tested the head's files. */
  readonly containsMain: boolean;
  /** Finished CI runs of the head commit, newest first. */
  readonly runs: readonly {
    readonly event: string;
    readonly branch: string;
    readonly repository: string;
    readonly conclusion: string | null;
    readonly jobs: readonly { readonly name: string; readonly conclusion: string | null }[];
  }[];
}

export interface MainFacts {
  readonly repository: string;
  /** null when unknown. */
  readonly changedFiles: readonly string[] | null;
  /** null when the commit names no pull request. */
  readonly train: TrainFacts | null;
  /** True only when the base commit on main already has a green `parity.yml` run. */
  readonly previousMainGreen?: boolean;
}

export interface MainDecision {
  readonly skip: boolean;
  readonly reason: string;
}

export function decideMainLinuxJobs({ repository, changedFiles, train, previousMainGreen }: MainFacts): MainDecision {
  const run = (reason: string): MainDecision => ({ skip: false, reason });
  if (!changedFiles?.length) return run('the changed files are unknown');
  const key = changedFiles.find((file) => LINUX_CACHE_KEY_FILES.some((glob) => matchesGlob(file, glob)));
  if (key) return run(`${key} is in the key of a cache`);
  if (!train) {
    if (previousMainGreen && changedFiles.every((file) => NON_LINUX_HEAVY_PATHS.some((rule) => rule.test(file)))) {
      return { skip: true, reason: 'no heavy Linux job depends on these files' };
    }
    return run('the commit names no pull request');
  }
  const ci = train.runs.find(
    ({ event, branch, repository: from }) =>
      event === 'pull_request' && branch.startsWith('train/') && from === repository,
  );
  if (!ci) return run(`#${train.number} is not a merge train with a CI run`);
  if (!train.containsMain) return run(`main moved after #${train.number} was built`);
  if (!train.sameTree) return run(`main has other files than #${train.number}`);
  if (ci.conclusion !== 'success') return run(`CI of #${train.number} is not green`);
  const missing = HEAVY_JOB_NAMES.find(
    (name) => !ci.jobs.some((job) => job.name === name && job.conclusion === 'success'),
  );
  if (missing) return run(`"${missing}" did not pass in #${train.number}`);
  return { skip: true, reason: `every heavy job passed on the same files in train #${train.number}` };
}

export interface MainLookup {
  readonly repository: string;
  readonly git: GitRunner;
  readonly api: GithubApi;
  readonly before?: string;
}

/** Reads the facts for the checked-out commit of main. Any problem is a reason to run the jobs. */
export async function planMain({ repository, git, api, before }: MainLookup): Promise<MainDecision> {
  try {
    const changedFiles = detectPushChangedFiles(git, before);
    const pull = mergedPullHead(git);
    const train = pull && (await readTrain({ git, api }, pull));
    let previousMainGreen = false;
    if (
      !train &&
      changedFiles?.length &&
      changedFiles.every((file) => NON_LINUX_HEAVY_PATHS.some((rule) => rule.test(file)))
    ) {
      const baseRef = before?.trim() || 'HEAD^1';
      const baseSha = git(['rev-parse', baseRef]).trim();
      previousMainGreen = await readMainWorkflowGreen(api, repository, 'parity.yml', baseSha);
    }
    return decideMainLinuxJobs({ repository, changedFiles, train, previousMainGreen });
  } catch (error) {
    return { skip: false, reason: `the lookup failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

interface ApiRun {
  id: number;
  event: string;
  head_branch: string;
  head_repository: { full_name: string } | null;
  status: string;
  conclusion: string | null;
}

/**
 * True only when the newest completed non-PR run of `workflowFile` on `main` at `sha` succeeded.
 * Fails closed (`false`) if the commit is red, still pending, concurrency-cancelled, or missing.
 */
export async function readMainWorkflowGreen(
  api: GithubApi,
  repository: string,
  workflowFile: string,
  sha: string,
): Promise<boolean> {
  const { workflow_runs } = (await api(`actions/workflows/${workflowFile}/runs?head_sha=${sha}&per_page=10`)) as {
    workflow_runs?: ApiRun[];
  };
  if (!Array.isArray(workflow_runs)) return false;
  const latest = workflow_runs.find(
    (run) =>
      run.status === 'completed' &&
      run.event !== 'pull_request' &&
      run.head_branch === 'main' &&
      run.head_repository?.full_name === repository,
  );
  return latest?.conclusion === 'success';
}

async function readTrain(
  { git, api }: Pick<MainLookup, 'git' | 'api'>,
  { number, head }: { readonly number: number; readonly head: string },
): Promise<TrainFacts> {
  const { workflow_runs } = (await api(`actions/workflows/parity.yml/runs?head_sha=${head}&per_page=20`)) as {
    workflow_runs: ApiRun[];
  };
  const runs = await Promise.all(
    workflow_runs
      .filter(({ status }) => status === 'completed')
      .map(async (run) => {
        const { jobs } = (await api(`actions/runs/${run.id}/jobs?per_page=100`)) as {
          jobs: { name: string; conclusion: string | null }[];
        };
        return {
          event: run.event,
          branch: run.head_branch,
          repository: run.head_repository?.full_name ?? '',
          conclusion: run.conclusion,
          jobs,
        };
      }),
  );
  return {
    number,
    sameTree: treeOf(git, head) === treeOf(git, 'HEAD'),
    containsMain: git(['merge-base', head, 'HEAD^1']).trim() === git(['rev-parse', 'HEAD^1']).trim(),
    runs,
  };
}
