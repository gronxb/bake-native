// Decides whether CI on `main` needs its heavy Linux jobs again. A merge train (branch `train/<n>`) already ran
// them, and its squash commit has the same files, so a second run tests nothing new.
//
// They still run for every commit that did not come from a train, when a file in the key of a cache that they
// save changed (pull requests restore main's caches), once a day (`schedule` in
// `.github/workflows/parity.yml`), and whenever a fact is missing. A train never replaces the macOS jobs: it
// does not run them.
import { matchesGlob } from 'node:path';
import { type GithubApi, type GitRunner, lines, mergedPullHead, treeOf } from './ci-github.ts';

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

/** `name` of the heavy jobs in `parity.yml`, one per shard. */
export const HEAVY_JOB_NAMES: readonly string[] = [
  ...[1, 2, 3, 4, 5, 6].map((shard) => `Unit Tests (Linux) ${shard}/6`),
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
}

export interface MainDecision {
  readonly skip: boolean;
  readonly reason: string;
}

export function decideMainLinuxJobs({ repository, changedFiles, train }: MainFacts): MainDecision {
  const run = (reason: string): MainDecision => ({ skip: false, reason });
  if (!changedFiles?.length) return run('the changed files are unknown');
  const key = changedFiles.find((file) => LINUX_CACHE_KEY_FILES.some((glob) => matchesGlob(file, glob)));
  if (key) return run(`${key} is in the key of a cache`);
  if (!train) return run('the commit names no pull request');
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
}

/** Reads the facts for the checked-out commit of main. Any problem is a reason to run the jobs. */
export async function planMain({ repository, git, api }: MainLookup): Promise<MainDecision> {
  try {
    const changedFiles = lines(git(['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']));
    const pull = mergedPullHead(git);
    const train = pull && (await readTrain({ git, api }, pull));
    return decideMainLinuxJobs({ repository, changedFiles, train });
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
