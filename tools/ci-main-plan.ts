// Decides whether CI on `main` needs its two macOS jobs again. A merge train (branch `train/<n>`) already ran
// them, and its squash commit has the same files, so a second run of 45 minutes tests nothing new.
//
// They still run for every commit that did not come from a train, when a file in the key of a macOS cache
// changed (these jobs save the caches that pull requests restore), once a day (`schedule` in
// `.github/workflows/parity.yml`), and whenever a fact is missing.
import { matchesGlob } from 'node:path';

/** The files whose content is in the key of a cache that a macOS job saves. */
export const MACOS_CACHE_KEY_FILES: readonly string[] = [
  // pnpm store and Playwright
  'pnpm-lock.yaml',
  // SwiftPM
  'Package.swift',
  'Package.resolved',
  // Hermes
  'tools/build-hermes/Package.swift',
  'tools/build-hermes/Plugins/**',
  // Swatinem/rust-cache reads these by itself
  '**/Cargo.toml',
  '**/Cargo.lock',
  '**/rust-toolchain',
  '**/rust-toolchain.toml',
  '**/.cargo/config.toml',
];

/** `name` of the two jobs in `parity.yml`. */
export const MACOS_JOB_NAMES: readonly string[] = [
  'Signal Engine, Hermes Conformance & Rust Workspace (macOS)',
  'Apple Host & iOS Simulator (macOS)',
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
  readonly hermesCacheHit: boolean;
  /** null when the commit names no pull request. */
  readonly train: TrainFacts | null;
}

export interface MainDecision {
  readonly skip: boolean;
  readonly reason: string;
}

export function decideMainMacosJobs({ repository, changedFiles, hermesCacheHit, train }: MainFacts): MainDecision {
  const run = (reason: string): MainDecision => ({ skip: false, reason });
  if (!changedFiles?.length) return run('the changed files are unknown');
  const key = changedFiles.find((file) => MACOS_CACHE_KEY_FILES.some((glob) => matchesGlob(file, glob)));
  if (key) return run(`${key} is in the key of a macOS cache`);
  if (!hermesCacheHit) return run('main has no Hermes cache');
  if (!train) return run('the commit names no pull request');
  const ci = train.runs.find(
    ({ event, branch, repository: from }) =>
      event === 'pull_request' && branch.startsWith('train/') && from === repository,
  );
  if (!ci) return run(`#${train.number} is not a merge train with a CI run`);
  if (!train.containsMain) return run(`main moved after #${train.number} was built`);
  if (!train.sameTree) return run(`main has other files than #${train.number}`);
  if (ci.conclusion !== 'success') return run(`CI of #${train.number} is not green`);
  const missing = MACOS_JOB_NAMES.find(
    (name) => !ci.jobs.some((job) => job.name === name && job.conclusion === 'success'),
  );
  if (missing) return run(`"${missing}" did not pass in #${train.number}`);
  return { skip: true, reason: `both macOS jobs passed on the same files in train #${train.number}` };
}

export interface MainLookup {
  readonly repository: string;
  readonly git: (args: string[]) => string;
  /** GET on `/repos/<repository>/<path>`; throws unless GitHub answers with success. */
  readonly api: (path: string) => Promise<unknown>;
}

/** Reads the facts for the checked-out commit of main. Any problem is a reason to run the jobs. */
export async function planMain({ repository, git, api }: MainLookup, hermesCacheHit: boolean): Promise<MainDecision> {
  try {
    const changedFiles = git(['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']).split(/\r?\n/).filter(Boolean);
    const number = Number(/\(#(\d+)\)$/.exec(git(['log', '-1', '--format=%s', 'HEAD']).trim())?.[1] ?? 0);
    const train = number ? await readTrain({ repository, git, api }, number) : null;
    return decideMainMacosJobs({ repository, changedFiles, hermesCacheHit, train });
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

async function readTrain({ git, api }: MainLookup, number: number): Promise<TrainFacts> {
  git(['fetch', '--quiet', '--no-tags', 'origin', `refs/pull/${number}/head`]);
  const head = git(['rev-parse', 'FETCH_HEAD']).trim();
  const tree = (commit: string) => git(['rev-parse', `${commit}^{tree}`]).trim();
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
    sameTree: tree(head) === tree('HEAD'),
    containsMain: git(['merge-base', head, 'HEAD^1']).trim() === git(['rev-parse', 'HEAD^1']).trim(),
    runs,
  };
}
