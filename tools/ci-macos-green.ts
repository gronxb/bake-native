// Finds, for each macOS job, the last commit of `main` on which it really ran, and whether it passed there.
// Two sources count: the jobs of `.github/workflows/macos.yml`, and commit statuses that the merge queue sets
// after a run on a Mac of its own. No status is needed: without one the workflow's jobs decide. A skipped job
// and a run dropped while it waited (it has no jobs) are no result. A cancelled job is no pass: GitHub also
// reports a job that hit its time limit as cancelled.
import { type GithubApi, type GitRunner, lines, mergedPullHead, treeOf } from './ci-github.ts';

/** Job id and `name` in `macos.yml`. */
export const MACOS_JOBS = {
  'signal-engine-and-rust': 'Signal Engine, Hermes Conformance & Rust Workspace (macOS)',
  'apple-host': 'Apple Host & iOS Simulator (macOS)',
} as const;
export type MacosJob = keyof typeof MACOS_JOBS;
export const HERMES_JOB_NAME = 'Hermes (macOS)';
const JOB_IDS = Object.keys(MACOS_JOBS) as MacosJob[];

/** Commits of `main` to look back. With no result in them the job runs. */
export const LOOK_BACK = 50;

export interface MacosResult {
  readonly job: MacosJob;
  readonly passed: boolean;
  /** ISO time. The newest result of a commit counts. */
  readonly at: string;
  readonly source: string;
}

/** Where a job stands: its last result, or why there is none. */
export type LastResult = (MacosResult & { readonly commit: string }) | { readonly unknown: string };

export interface JobRow {
  readonly name: string;
  readonly conclusion: string | null;
  readonly completed_at: string | null;
}

/** The results of one run of `macos.yml`. */
export function runResults(runId: number, jobs: readonly JobRow[]): MacosResult[] {
  const red = (conclusion: string | null | undefined) =>
    conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'cancelled';
  const hermes = jobs.find(({ name }) => name === HERMES_JOB_NAME);
  return JOB_IDS.flatMap((job) => {
    const row = jobs.find(({ name }) => name === MACOS_JOBS[job]);
    // A failed Hermes build keeps the jobs that need it from running. That is a red result, not a missing one.
    const from = row?.conclusion === 'skipped' && red(hermes?.conclusion) ? hermes : row;
    if (!from || (from.conclusion !== 'success' && !red(from.conclusion))) return [];
    return [{ job, passed: from.conclusion === 'success', at: from.completed_at ?? '', source: `run ${runId}` }];
  });
}

export interface StatusRow {
  readonly context: string;
  readonly state: string;
  readonly description: string | null;
  readonly created_at: string;
  readonly creator: { readonly login: string } | null;
}

/**
 * The results in commit statuses, for exactly the files of `tree`: context `macos/<job id>`, description
 * `tree <hash>`. Only an account with write access can set a status, so a pull request from a fork cannot.
 * `writer` is the one account that counts: a workflow of any branch could write as `github-actions[bot]`.
 * Known limit: everybody who works with the owner's account can write one, also an agent. AGENTS.md leaves
 * them to the merge queue.
 */
export function statusResults(statuses: readonly StatusRow[], tree: string, writer: string): MacosResult[] {
  return statuses.flatMap(({ context, state, description, created_at: at, creator }) => {
    const job = JOB_IDS.find((id) => context === `macos/${id}`);
    if (!job || creator?.login !== writer || description !== `tree ${tree}`) return [];
    if (state !== 'success' && state !== 'failure' && state !== 'error') return [];
    return [{ job, passed: state === 'success', at, source: `status of ${writer}` }];
  });
}

/** Walks `commits`, newest first, until every job has a result. */
export async function lastResults(
  commits: readonly string[],
  resultsOf: (commit: string) => Promise<readonly MacosResult[]>,
): Promise<Record<MacosJob, LastResult>> {
  const found: Partial<Record<MacosJob, LastResult>> = {};
  for (const commit of commits) {
    if (JOB_IDS.every((job) => found[job])) break;
    const results = await resultsOf(commit);
    for (const job of JOB_IDS) {
      const newest = results.filter((result) => result.job === job).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
      if (newest) found[job] ??= { ...newest, commit };
    }
  }
  const unknown = { unknown: `no result in the last ${commits.length} commits` };
  return {
    'signal-engine-and-rust': found['signal-engine-and-rust'] ?? unknown,
    'apple-host': found['apple-host'] ?? unknown,
  };
}

export interface MacosLookup {
  readonly repository: string;
  readonly git: GitRunner;
  readonly api: GithubApi;
}

interface ApiRun {
  readonly id: number;
  readonly event: string;
  readonly head_branch: string;
  readonly head_sha: string;
  readonly head_repository: { readonly full_name: string } | null;
}

/** Reads the last results for the checked-out commit of main. Throws when GitHub or git fails. */
export async function readLastResults({ repository, git, api }: MacosLookup): Promise<Record<MacosJob, LastResult>> {
  const commits = lines(git(['rev-list', '--first-parent', '-n', String(LOOK_BACK), 'HEAD']));
  const { workflow_runs: runs } = (await api(
    'actions/workflows/macos.yml/runs?branch=main&status=completed&per_page=100',
  )) as { workflow_runs: ApiRun[] };
  const ours = runs.filter(
    (run) =>
      run.event !== 'pull_request' && run.head_branch === 'main' && run.head_repository?.full_name === repository,
  );
  const writer = repository.split('/')[0]!;
  const statuses = async (commit: string, tree: string) =>
    statusResults((await api(`commits/${commit}/statuses?per_page=100`)) as StatusRow[], tree, writer);

  return lastResults(commits, async (commit) => {
    const tree = treeOf(git, commit);
    const results = await statuses(commit, tree);
    // This plan starts right after the merge. A result of the train may still be on the train's own commit.
    const pull = commit === commits[0] ? mergedPullHead(git) : null;
    if (pull) results.push(...(await statuses(pull.head, tree)));
    for (const run of ours.filter(({ head_sha }) => head_sha === commit)) {
      const { jobs } = (await api(`actions/runs/${run.id}/jobs?per_page=100`)) as { jobs: JobRow[] };
      results.push(...runResults(run.id, jobs));
    }
    return results;
  });
}
