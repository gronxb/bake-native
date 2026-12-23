import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesGlob, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import {
  decideMainMacosJobs,
  MACOS_CACHE_KEY_FILES,
  MACOS_JOB_NAMES,
  type MainFacts,
  planMain,
  type TrainFacts,
} from './ci-main-plan.ts';

const read = (path: string) =>
  readFileSync(resolve(fileURLToPath(import.meta.url), '../../.github', path), 'utf8').replaceAll('\r\n', '\n');
const parity = read('workflows/parity.yml');

const run: TrainFacts['runs'][number] = {
  event: 'pull_request',
  branch: 'train/7',
  repository: 'o/r',
  conclusion: 'success',
  jobs: [...MACOS_JOB_NAMES, 'CI gate'].map((name) => ({ name, conclusion: 'success' })),
};
const train: TrainFacts = { number: 7, sameTree: true, containsMain: true, runs: [run] };
const facts: MainFacts = { repository: 'o/r', changedFiles: ['native/rust/a.rs'], hermesCacheHit: true, train };

test('main skips the macOS jobs only for the files that a green train tested', () => {
  assert.deepEqual(decideMainMacosJobs(facts), {
    skip: true,
    reason: 'both macOS jobs passed on the same files in train #7',
  });
  const withRun = (change: Partial<typeof run>): Partial<MainFacts> => ({
    train: { ...train, runs: [{ ...run, ...change }] },
  });
  const cases: [string, Partial<MainFacts>][] = [
    ['files unknown', { changedFiles: null }],
    ['no files', { changedFiles: [] }],
    ['no Hermes cache', { hermesCacheHit: false }],
    ['no pull request in the title', { train: null }],
    ['other files', { train: { ...train, sameTree: false } }],
    ['main moved', { train: { ...train, containsMain: false } }],
    ['no run', { train: { ...train, runs: [] } }],
    [
      'newest run is red, an older one is green',
      { train: { ...train, runs: [{ ...run, conclusion: 'failure' }, run] } },
    ],
    ['ordinary pull request', withRun({ branch: 'fix/x' })],
    ['fork with a branch of that name', withRun({ repository: 'x/r' })],
    ['push run', withRun({ event: 'push' })],
    ['cancelled', withRun({ conclusion: 'cancelled' })],
    ...MACOS_JOB_NAMES.flatMap((name): [string, Partial<MainFacts>][] => [
      [`${name} absent`, withRun({ jobs: run.jobs.filter((job) => job.name !== name) })],
      ...['skipped', 'failure', 'cancelled', null].map((conclusion): [string, Partial<MainFacts>] => [
        `${name} ${conclusion}`,
        withRun({ jobs: run.jobs.map((job) => (job.name === name ? { name, conclusion } : job)) }),
      ]),
    ]),
    ...[
      'pnpm-lock.yaml',
      'Package.swift',
      'Package.resolved',
      'native/rust/Cargo.lock',
      'native/rust/crates/bake-core/Cargo.toml',
      '.cargo/config.toml',
      'rust-toolchain.toml',
      'tools/build-hermes/Plugins/BuildHermes/plugin.swift',
    ].map((file): [string, Partial<MainFacts>] => [file, { changedFiles: ['docs/a.md', file] }]),
  ];
  for (const [name, change] of cases) assert.equal(decideMainMacosJobs({ ...facts, ...change }).skip, false, name);
});

/** The jobs of parity.yml that run on a Mac, by their text. */
const macJobs = parity
  .slice(parity.indexOf('\njobs:\n'))
  .split(/\n(?= {2}[\w-]+:\n)/)
  .filter((job) => job.includes('runs-on: xcode-27'));

test('the list names every file in a cache key of a macOS job', () => {
  assert.equal(macJobs.length, 3);
  const action = read('actions/node-and-pnpm/action.yml');
  const globs = [...macJobs, action]
    .flatMap((text) => [...text.matchAll(/hashFiles\(([^)]*)\)/g)])
    .flatMap(([, files]) => [...files!.matchAll(/'([^']+)'/g)].map(([, file]) => file!));
  assert.ok(globs.includes('Package.swift') && globs.includes('pnpm-lock.yaml'));
  for (const glob of globs) assert.ok(MACOS_CACHE_KEY_FILES.includes(glob), glob);
  // The Hermes key is made by the plan job.
  for (const [, glob] of /HERMES_PLUGIN_HASH: (.*)/.exec(parity)![1]!.matchAll(/'([^']+)'/g)) {
    assert.ok(MACOS_CACHE_KEY_FILES.includes(glob!), glob);
  }
  assert.ok(MACOS_CACHE_KEY_FILES.some((glob) => matchesGlob('Cargo.lock', glob)));
});

test('the job names are the ones in the workflow, and a full run comes every day', () => {
  for (const name of MACOS_JOB_NAMES)
    assert.ok(
      macJobs.some((job) => job.includes(`    name: ${name}\n`)),
      name,
    );
  assert.match(parity, /\n {2}schedule:\n(?: +#.*\n)* {4}- cron: '\d+ \d+ \* \* \*'\n/);
  // In main's group a push would replace the daily run while it waits.
  assert.match(parity, /group: ci-\$\{\{ github\.event_name == 'schedule' && 'daily' \|\| github\.ref \}\}/);
});

test('the lookup reads the train from the title and runs the jobs when anything fails', async () => {
  const answers: Record<string, string> = {
    'diff --name-only --no-renames HEAD^1 HEAD': 'docs/a.md\nnative/rust/a.rs\n',
    'log -1 --format=%s HEAD': 'fix: train 1 (#706 one build) (#716)\n',
    'fetch --quiet --no-tags origin refs/pull/716/head': '',
    'rev-parse FETCH_HEAD': 'head\n',
    'rev-parse head^{tree}': 'tree\n',
    'rev-parse HEAD^{tree}': 'tree\n',
    'rev-parse HEAD^1': 'before\n',
    'merge-base head HEAD^1': 'before\n',
  };
  const lookup = (changes: Record<string, string | undefined> = {}, api?: () => Promise<unknown>) => ({
    repository: 'o/r',
    git: (args: string[]) => {
      const answer = { ...answers, ...changes }[args.join(' ')];
      if (answer === undefined) throw new Error('git ' + args.join(' '));
      return answer;
    },
    api: async (path: string) => {
      if (api) return api();
      if (path === 'actions/workflows/parity.yml/runs?head_sha=head&per_page=20') {
        const common = { event: 'pull_request', head_branch: 'train/1', head_repository: { full_name: 'o/r' } };
        return { workflow_runs: [{ ...common, id: 5, status: 'completed', conclusion: 'success' }] };
      }
      assert.equal(path, 'actions/runs/5/jobs?per_page=100');
      return { jobs: run.jobs };
    },
  });
  assert.deepEqual(await planMain(lookup(), true), {
    skip: true,
    reason: 'both macOS jobs passed on the same files in train #716',
  });
  assert.equal((await planMain(lookup(), false)).skip, false);
  for (const [name, broken] of Object.entries({
    'by hand': lookup({ 'log -1 --format=%s HEAD': 'fix: something' }),
    'other tree': lookup({ 'rev-parse HEAD^{tree}': 'other' }),
    'main moved': lookup({ 'merge-base head HEAD^1': 'older' }),
    'fetch fails': lookup({ 'fetch --quiet --no-tags origin refs/pull/716/head': undefined }),
    'API fails': lookup({}, () => Promise.reject(new Error('HTTP 502'))),
    'API answers something else': lookup({}, async () => ({})),
  })) {
    assert.equal((await planMain(broken, true)).skip, false, name);
  }
});
