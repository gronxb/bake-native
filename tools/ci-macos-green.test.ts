import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  HERMES_JOB_NAME,
  type JobRow,
  lastResults,
  LOOK_BACK,
  MACOS_JOBS,
  type MacosResult,
  readLastResults,
  runResults,
  type StatusRow,
  statusResults,
} from './ci-macos-green.ts';
import { decideMacosJob, jobBase } from './ci-parity-plan.ts';

const SIGNAL = MACOS_JOBS['signal-engine-and-rust'];
const APPLE = MACOS_JOBS['apple-host'];
const row = (name: string, conclusion: string | null): JobRow => ({ name, conclusion, completed_at: '2026-01-02' });

test('a job counts only when it ran: skipped is no result, and everything but success is no pass', () => {
  const apple = (conclusion: string | null) => runResults(5, [row(APPLE, conclusion)]);
  assert.deepEqual(apple('success'), [{ job: 'apple-host', passed: true, at: '2026-01-02', source: 'run 5' }]);
  for (const conclusion of ['failure', 'timed_out', 'cancelled']) {
    assert.deepEqual(
      apple(conclusion).map(({ passed }) => passed),
      [false],
      conclusion,
    );
  }
  for (const conclusion of ['skipped', 'neutral', 'action_required', null]) assert.deepEqual(apple(conclusion), []);
  // A run dropped while it waited has no jobs.
  assert.deepEqual(runResults(5, []), []);
  assert.deepEqual(runResults(5, [row('Something else', 'success')]), []);
});

test('a failed Hermes build is red for the jobs that waited for it', () => {
  const jobs = [row(HERMES_JOB_NAME, 'failure'), row(SIGNAL, 'skipped'), row(APPLE, 'skipped')];
  assert.deepEqual(
    runResults(5, jobs).map(({ job, passed }) => [job, passed]),
    [
      ['signal-engine-and-rust', false],
      ['apple-host', false],
    ],
  );
  assert.deepEqual(runResults(5, [row(HERMES_JOB_NAME, 'success'), row(APPLE, 'skipped')]), []);
});

const status = (change: Partial<StatusRow> = {}): StatusRow => ({
  context: 'macos/apple-host',
  state: 'success',
  description: 'tree abc',
  created_at: '2026-01-02',
  creator: { login: 'owner' },
  ...change,
});

test('a status counts only for exactly this tree, from the one account, with a final state', () => {
  const read = (change: Partial<StatusRow>) => statusResults([status(change)], 'abc', 'owner');
  assert.deepEqual(read({}), [{ job: 'apple-host', passed: true, at: '2026-01-02', source: 'status of owner' }]);
  for (const state of ['failure', 'error']) assert.equal(read({ state })[0]!.passed, false, state);
  for (const change of [
    { description: 'tree abd' },
    { description: 'tree abcd' },
    { description: 'tree ab' },
    { description: 'abc' },
    { description: null },
    { creator: { login: 'someone' } },
    { creator: { login: 'github-actions[bot]' } },
    { creator: null },
    { state: 'pending' },
    { context: 'macos/hermes' },
    { context: 'CI gate' },
  ]) {
    assert.deepEqual(read(change), [], JSON.stringify(change));
  }
  assert.deepEqual(statusResults([], 'abc', 'owner'), []);
});

test('each job has its own last commit, the newest result of a commit counts, and red stops the search', async () => {
  const of = (job: MacosResult['job'], passed: boolean, at: string): MacosResult => ({ job, passed, at, source: at });
  const table: Record<string, MacosResult[]> = {
    c3: [],
    c2: [of('apple-host', false, '1'), of('apple-host', true, '2')],
    c1: [of('signal-engine-and-rust', false, '1'), of('apple-host', false, '1')],
    c0: [of('signal-engine-and-rust', true, '0')],
  };
  const asked: string[] = [];
  const last = await lastResults(['c3', 'c2', 'c1', 'c0'], async (commit) => {
    asked.push(commit);
    return table[commit]!;
  });
  assert.deepEqual(last, {
    'apple-host': { ...of('apple-host', true, '2'), commit: 'c2' },
    'signal-engine-and-rust': { ...of('signal-engine-and-rust', false, '1'), commit: 'c1' },
  });
  assert.deepEqual(asked, ['c3', 'c2', 'c1']);
  const none = await lastResults(['c3'], async () => []);
  assert.deepEqual(none['apple-host'], { unknown: 'no result in the last 1 commits' });
});

/** main: c2 (HEAD, from pull request 7 with the head `t`), c1, c0. */
function lookup(rows: { statuses?: Record<string, StatusRow[]>; runs?: object[]; jobs?: Record<string, JobRow[]> }) {
  const git: Record<string, string> = {
    [`rev-list --first-parent -n ${LOOK_BACK} HEAD`]: 'c2\nc1\nc0\n',
    'log -1 --format=%s HEAD': 'fix: train 3 (#7)',
    'fetch --quiet --no-tags origin refs/pull/7/head': '',
    'rev-parse FETCH_HEAD': 't\n',
    'rev-parse c2^{tree}': 'tree2\n',
    'rev-parse c1^{tree}': 'tree1\n',
    'rev-parse c0^{tree}': 'tree0\n',
  };
  return {
    repository: 'owner/r',
    git: (args: string[]) => {
      const answer = git[args.join(' ')];
      if (answer === undefined) throw new Error('git ' + args.join(' '));
      return answer;
    },
    api: async (path: string) => {
      if (path === 'actions/workflows/macos.yml/runs?branch=main&status=completed&per_page=100')
        return { workflow_runs: rows.runs ?? [] };
      const commit = /^commits\/(\w+)\/statuses\?per_page=100$/.exec(path)?.[1];
      if (commit) return rows.statuses?.[commit] ?? [];
      const run = /^actions\/runs\/(\d+)\/jobs\?per_page=100$/.exec(path)?.[1];
      if (run && rows.jobs?.[run]) return { jobs: rows.jobs[run] };
      throw new Error(path);
    },
  };
}
const run = (id: number, head_sha: string, change: object = {}) => ({
  id,
  head_sha,
  event: 'push',
  head_branch: 'main',
  head_repository: { full_name: 'owner/r' },
  ...change,
});

test('without any status the jobs of the workflow decide', async () => {
  const last = await readLastResults(
    lookup({
      runs: [run(3, 'c2'), run(2, 'c1'), run(1, 'c0')],
      jobs: {
        3: [],
        2: [row(SIGNAL, 'skipped'), row(APPLE, 'success')],
        1: [row(SIGNAL, 'success'), row(APPLE, 'failure')],
      },
    }),
  );
  assert.deepEqual(
    Object.values(last).map((result) => 'commit' in result && [result.job, result.commit, result.passed]),
    [
      ['signal-engine-and-rust', 'c0', true],
      ['apple-host', 'c1', true],
    ],
  );
});

test('runs of a pull request, another branch or a fork do not count', async () => {
  const jobs = { 1: [row(SIGNAL, 'success'), row(APPLE, 'success')] };
  for (const change of [
    { event: 'pull_request' },
    { head_branch: 'fix/x' },
    { head_repository: { full_name: 'x/r' } },
    { head_repository: null },
    { head_sha: 'other' },
  ]) {
    const last = await readLastResults(lookup({ runs: [run(1, 'c1', change)], jobs }));
    assert.ok('unknown' in last['apple-host'], JSON.stringify(change));
  }
});

test('a status on the head of the merged train counts for its commit on main, when the files are the same', async () => {
  const apple = async (description: string) =>
    (await readLastResults(lookup({ statuses: { t: [status({ description })] } })))['apple-host'];
  const same = await apple('tree tree2');
  assert.ok('commit' in same && same.passed && same.commit === 'c2');
  assert.ok('unknown' in (await apple('tree tree1')));
});

test('an error of GitHub or git is an error, not a missing result', async () => {
  const broken = lookup({ runs: [run(1, 'c1')] });
  await assert.rejects(readLastResults(broken), /actions\/runs\/1\/jobs/);
});

// A (c0) passed, B (c1) changed a macOS file, C (c2) changed only a doc.
for (const [form, jobsOfB] of [
  ['its job was cancelled', [row(SIGNAL, 'cancelled'), row(APPLE, 'cancelled')]],
  ['its whole run was dropped while it waited, without jobs', []],
] as const) {
  test(`a macOS file changed in a commit without a pass still runs the job on the next push: ${form}`, async () => {
    const changed: Record<string, string> = { c0: 'native/jsi/a.cpp\ndocs/a.md\n', c1: 'docs/a.md\n' };
    const decide = async (runs: object[], jobs: Record<string, JobRow[]>) => {
      const source = lookup({ runs, jobs });
      const git = (args: string[]) => (args[0] === 'diff' ? changed[args[3]!]! : source.git(args));
      const last = await readLastResults(source);
      return Object.values(last).map((result) => {
        assert.ok('commit' in result);
        return decideMacosJob('push', result.job, jobBase(result, git)).run;
      });
    };
    const passed = [row(SIGNAL, 'success'), row(APPLE, 'success')];
    const runs = [run(2, 'c1', { conclusion: 'cancelled' }), run(1, 'c0')];
    assert.deepEqual(await decide(runs, { 1: passed, 2: [...jobsOfB] }), [true, true]);
    // The same push after a pass of B skips.
    assert.deepEqual(await decide(runs, { 1: passed, 2: passed }), [false, false]);
  });
}
