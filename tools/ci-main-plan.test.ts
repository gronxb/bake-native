import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesGlob, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import {
  decideMainLinuxJobs,
  HEAVY_JOB_NAMES,
  LINUX_CACHE_KEY_FILES,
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
  jobs: [...HEAVY_JOB_NAMES, 'CI gate'].map((name) => ({ name, conclusion: 'success' })),
};
const train: TrainFacts = { number: 7, sameTree: true, containsMain: true, runs: [run] };
const facts: MainFacts = { repository: 'o/r', changedFiles: ['native/rust/a.rs'], train };

test('main skips the heavy jobs only for the files that a green train tested', () => {
  assert.deepEqual(decideMainLinuxJobs(facts), {
    skip: true,
    reason: 'every heavy job passed on the same files in train #7',
  });
  const withRun = (change: Partial<typeof run>): Partial<MainFacts> => ({
    train: { ...train, runs: [{ ...run, ...change }] },
  });
  const cases: [string, Partial<MainFacts>][] = [
    ['files unknown', { changedFiles: null }],
    ['no files', { changedFiles: [] }],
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
    ...HEAVY_JOB_NAMES.flatMap((name): [string, Partial<MainFacts>][] => [
      [`${name} absent`, withRun({ jobs: run.jobs.filter((job) => job.name !== name) })],
      ...['skipped', 'failure', 'cancelled', null].map((conclusion): [string, Partial<MainFacts>] => [
        `${name} ${conclusion}`,
        withRun({ jobs: run.jobs.map((job) => (job.name === name ? { name, conclusion } : job)) }),
      ]),
    ]),
    ...[
      'pnpm-lock.yaml',
      'native/rust/Cargo.lock',
      'native/rust/crates/bake-core/Cargo.toml',
      '.cargo/config.toml',
      'rust-toolchain.toml',
      'native/android/gradle/libs.versions.toml',
      'native/android/bakenative/build.gradle.kts',
    ].map((file): [string, Partial<MainFacts>] => [file, { changedFiles: ['docs/a.md', file] }]),
  ];
  for (const [name, change] of cases) assert.equal(decideMainLinuxJobs({ ...facts, ...change }).skip, false, name);
});

/** The jobs of parity.yml that the plan can skip, by their text. */
const heavyJobs = parity
  .slice(parity.indexOf('\njobs:\n'))
  .split(/\n(?= {2}[\w-]+:\n)/)
  .filter((job) => /if: needs\.plan\.outputs\.(?:heavy|windows) == 'true'/.test(job));

test('the list names every file in a cache key of a heavy job', () => {
  assert.equal(heavyJobs.length, 5);
  const action = read('actions/node-and-pnpm/action.yml');
  const globs = [...heavyJobs, action]
    .flatMap((text) => [...text.matchAll(/hashFiles\(([^)]*)\)/g)])
    .flatMap(([, files]) => [...files!.matchAll(/'([^']+)'/g)].map(([, file]) => file!));
  assert.ok(globs.includes('native/android/**/*.gradle.kts') && globs.includes('pnpm-lock.yaml'));
  for (const glob of globs) assert.ok(LINUX_CACHE_KEY_FILES.includes(glob), glob);
  assert.ok(LINUX_CACHE_KEY_FILES.some((glob) => matchesGlob('Cargo.lock', glob)));
});

test('the job names are the ones in the workflow, every shard included, and a full run comes every day', () => {
  // A train may skip the Windows job. Its CI gate knows when, and the lookup asks for a green run.
  const names = heavyJobs.filter((job) => job.includes('outputs.heavy')).flatMap((job) => {
    const name = /^ {4}name: (.+)$/m.exec(job)![1]!;
    const shards = /shard: \[(.+)\]/.exec(job)?.[1]!.split(', ');
    return shards ? shards.map((shard) => name.replace('${{ matrix.shard }}', shard)) : [name];
  });
  assert.deepEqual([...HEAVY_JOB_NAMES].sort(), names.sort());
  assert.match(parity, /\n {2}schedule:\n(?: +#.*\n)* {4}- cron: '\d+ \d+ \* \* \*'\n/);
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
  assert.deepEqual(await planMain(lookup()), {
    skip: true,
    reason: 'every heavy job passed on the same files in train #716',
  });
  for (const [name, broken] of Object.entries({
    'by hand': lookup({ 'log -1 --format=%s HEAD': 'fix: something' }),
    'other tree': lookup({ 'rev-parse HEAD^{tree}': 'other' }),
    'main moved': lookup({ 'merge-base head HEAD^1': 'older' }),
    'fetch fails': lookup({ 'fetch --quiet --no-tags origin refs/pull/716/head': undefined }),
    'API fails': lookup({}, () => Promise.reject(new Error('HTTP 502'))),
    'API answers something else': lookup({}, async () => ({})),
  })) {
    assert.equal((await planMain(broken)).skip, false, name);
  }
});

test('a direct-to-main push skips heavy Linux jobs only when every file is non-Linux-heavy and previous main was green', async () => {
  const appleOnly = ['native/uikit/Sources/BakeImageDecodeAndSvg.swift', 'native/uikit-tests/ImageLoadSizeTests.swift'];
  assert.deepEqual(
    decideMainLinuxJobs({ repository: 'o/r', changedFiles: appleOnly, train: null, previousMainGreen: true }),
    { skip: true, reason: 'no heavy Linux job depends on these files' },
  );
  // Fail-closed: previous main not green, mixed Linux file, or cache key file must run heavy jobs.
  assert.equal(
    decideMainLinuxJobs({ repository: 'o/r', changedFiles: appleOnly, train: null, previousMainGreen: false }).skip,
    false,
  );
  assert.equal(
    decideMainLinuxJobs({ repository: 'o/r', changedFiles: [...appleOnly, 'packages/core/src/a.js'], train: null, previousMainGreen: true }).skip,
    false,
  );
  assert.equal(
    decideMainLinuxJobs({ repository: 'o/r', changedFiles: [...appleOnly, 'pnpm-lock.yaml'], train: null, previousMainGreen: true }).skip,
    false,
  );

  // Multi-commit Bakery batch uses `before..HEAD` so an earlier commit touching Linux files is never missed.
  const before = '1'.repeat(40);
  const baseLookup = (diff: string, conclusion: string | null = 'success') => ({
    repository: 'o/r',
    before,
    git: (args: string[]) => {
      const cmd = args.join(' ');
      if (cmd === `merge-base --is-ancestor ${before} HEAD`) return '';
      if (cmd === `diff --name-only --no-renames ${before} HEAD`) return diff;
      if (cmd === 'log -1 --format=%s HEAD') return 'fix(ios): choose an ICO representation\n';
      if (cmd === `rev-parse ${before}`) return before + '\n';
      throw new Error('git ' + cmd);
    },
    api: async (path: string) => {
      assert.equal(path, `actions/workflows/parity.yml/runs?head_sha=${before}&per_page=10`);
      return {
        workflow_runs: [
          { event: 'push', head_branch: 'main', head_repository: { full_name: 'o/r' }, status: 'completed', conclusion },
        ],
      };
    },
  });
  assert.equal((await planMain(baseLookup(appleOnly.join('\n') + '\n', 'success'))).skip, true);
  assert.equal((await planMain(baseLookup(appleOnly.join('\n') + '\n', 'failure'))).skip, false);
  assert.equal((await planMain(baseLookup([...appleOnly, 'packages/cli/src/a.ts'].join('\n') + '\n', 'success'))).skip, false);
});
