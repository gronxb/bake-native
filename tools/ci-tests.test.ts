import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, test } from 'vitest';
import {
  assignmentProblems,
  assignTests,
  countLines,
  missingRuns,
  runProblems,
  shardFiles,
  slowestFirst,
  SLOW_FILES,
  testFiles,
  testFilters,
  UNIT_JOB,
  WHOLE_FILE,
  type CiJob,
  type Exceptions,
  type FileResult,
} from './ci-tests.ts';
import SlowestFirstSequencer from './vitest-slowest-first.ts';

const VITEST = '/repo/node_modules/vitest/vitest.mjs';
const vitestStep = (...args: string[]) => ({ cmd: 'node', args: [VITEST, 'run', ...args] });
/** What the `vitest run` commands of a workflow name, over continued lines. */
const workflowFilters = (yml: string) =>
  [...yml.replace(/\\\r?\n\s*/g, ' ').matchAll(/\bvitest run\b([^\n]*)/g)].flatMap(
    ([, args]) => testFilters(vitestStep(...args!.trim().split(/\s+/))) ?? [],
  );
const JOBS: CiJob[] = [
  { name: 'rules', platform: 'linux', stages: ['a'], native: [] },
  { name: 'mac', platform: 'darwin', stages: ['b'], native: [/^native\/ios\//] },
];
const steps = () => ({ a: [vitestStep('tools/a.test.ts')], b: [vitestStep('tools/', '--maxWorkers=2')] });
const assign = (files: string[], blobs: [string, string][] = []) => assignTests(files, new Map(blobs), steps, JOBS);
const NONE: Exceptions = { failing: [], noJob: [] };
const known = (file: string, name: string) => ({ file, test: name, reason: 'old mock', issue: 1 });

describe('which files are tests', () => {
  test('TypeScript, JavaScript, Swift, Kotlin and Rust tests are, vendored and template files are not', () => {
    const files = [
      'packages/x/a.test.ts',
      'packages/x/a.test.js',
      'packages/x/a.ts',
      'registry/modules/m/MTest.kt',
      'native/uikit-tests/Helper.swift',
      'packages/cli/templates/module/__NAME__Test.kt',
    ];
    assert.deepEqual(testFiles(files, ['native/rust/crates/c/src/lib.rs', 'native/rust/vendor/taffy/src/a.rs']), [
      'native/rust/crates/c/src/lib.rs',
      'native/uikit-tests/Helper.swift',
      'packages/x/a.test.js',
      'packages/x/a.test.ts',
      'registry/modules/m/MTest.kt',
    ]);
  });

  test('a step names tests through Vitest, the oracle config or node --test', () => {
    assert.deepEqual(testFilters(vitestStep('a.test.ts', '--maxWorkers=2')), ['a.test.ts']);
    assert.deepEqual(testFilters(vitestStep('--config', 'vitest.oracle.config.ts')), ['.oracle.test.ts']);
    assert.deepEqual(testFilters({ cmd: 'node', args: ['--test', 'b.test.js'] }), ['b.test.js']);
    assert.equal(testFilters({ cmd: 'cargo', args: ['run', '-p', 'x'] }), null);
  });
});

describe('one job per file', () => {
  test('the first job that names a file owns it and a new file goes to the unit job', () => {
    const { jobs, unowned } = assign([
      'native/ios/ATests.swift',
      'packages/new.test.ts',
      'tools/a.test.ts',
      'tools/b.test.ts',
    ]);
    assert.deepEqual(
      [...jobs],
      [
        ['rules', ['tools/a.test.ts']],
        ['mac', ['native/ios/ATests.swift', 'tools/b.test.ts']],
        [UNIT_JOB, ['packages/new.test.ts']],
      ],
    );
    assert.deepEqual(unowned, []);
  });

  test('a native or plain JavaScript test that no job builds or names has no job', () => {
    assert.deepEqual(assign(['packages/x.test.js', 'other/ATest.kt']).unowned, [
      'packages/x.test.js',
      'other/ATest.kt',
    ]);
  });

  test('only an identical copy of a registry test counts as a copy', () => {
    const { copies, unowned } = assign(
      ['registry/modules/m/MTest.kt', 'app/m/MTest.kt', 'app/changed/MTest.kt'],
      [
        ['registry/modules/m/MTest.kt', '1'],
        ['app/m/MTest.kt', '1'],
        ['app/changed/MTest.kt', '2'],
      ],
    );
    assert.deepEqual(copies, ['app/m/MTest.kt']);
    assert.deepEqual(unowned, ['registry/modules/m/MTest.kt', 'app/changed/MTest.kt']);
  });

  test('an Android test that needs a device is in no job and in its own group', () => {
    const file = 'native/android/bakenative/src/androidTest/kotlin/com/bakenative/ATest.kt';
    const { jobs, device, unowned } = assign([file, 'other/src/androidTest/kotlin/ATest.kt']);
    assert.deepEqual([...jobs.values()].flat(), []);
    assert.deepEqual(device, [file]);
    assert.deepEqual(unowned, ['other/src/androidTest/kotlin/ATest.kt']);
  });

  test('a stage that check.ts does not have is an error', () => {
    assert.throws(() => assignTests([], new Map(), () => ({ a: [] }), JOBS), /no stage b/);
  });
});

describe('the exceptions list', () => {
  const entry = { file: 'other/ATest.kt', reason: 'needs a device', issue: 1 };
  const listed: Exceptions = { failing: [], noJob: [entry] };

  test('a file without a job needs an entry', () => {
    const a = assign(['other/ATest.kt']);
    assert.match(assignmentProblems(a, NONE, null).join(), /ATest\.kt: no CI job runs this test file/);
    assert.deepEqual(assignmentProblems(a, listed, null), []);
  });

  test('may only shrink', () => {
    const a = assign(['other/ATest.kt', 'packages/x.test.ts']);
    assert.match(assignmentProblems(a, listed, NONE).join(), /"noJob" may only shrink/);
    assert.deepEqual(assignmentProblems(a, listed, listed), []);
    const more = { ...listed, failing: [known('packages/x.test.ts', 'new')] };
    assert.match(assignmentProblems(a, more, listed).join(), /"failing" may only shrink/);
  });

  test('old, repeated and unexplained entries are errors', () => {
    assert.match(assignmentProblems(assign([]), listed, null).join(), /a job runs it or the file is gone/);
    const gone = { failing: [known('packages/gone.test.ts', 'x')], noJob: [] };
    assert.match(assignmentProblems(assign([]), gone, null).join(), /does not run this file/);
    const a = assign(['other/ATest.kt']);
    assert.match(assignmentProblems(a, { failing: [], noJob: [entry, entry] }, null).join(), /listed twice/);
    assert.match(
      assignmentProblems(a, { failing: [], noJob: [{ ...entry, reason: '' }] }, null).join(),
      /needs a reason/,
    );
  });
});

describe('a run', () => {
  const F = 'packages/x.test.ts';
  const result = (status: 'passed' | 'failed' | 'skipped', failed = status === 'failed'): FileResult[] => [
    { file: F, failed, tests: [{ name: 's > t', status }] },
  ];

  test('passes when only listed tests fail', () => {
    assert.deepEqual(runProblems([F], result('passed'), []), []);
    assert.deepEqual(runProblems([F], result('failed'), [known(F, 's > t')]), []);
  });

  test('fails on an unlisted failure, in a test or in the file', () => {
    assert.match(runProblems([F], result('failed'), []).join(), /s > t: failed/);
    assert.match(runProblems([F], [{ file: F, failed: true, tests: [] }], []).join(), /\(file\): failed/);
    assert.deepEqual(runProblems([F], [{ file: F, failed: true, tests: [] }], [known(F, WHOLE_FILE)]), []);
  });

  test('fails when a listed test fails for another reason', () => {
    const failed = [
      { file: F, failed: true, tests: [{ name: 's > t', status: 'failed' as const, error: 'Error: no row 3' }] },
    ];
    assert.deepEqual(runProblems([F], failed, [{ ...known(F, 's > t'), error: 'no row' }]), []);
    assert.match(runProblems([F], failed, [{ ...known(F, 's > t'), error: 'no column' }]).join(), /another reason/);
  });

  test('fails when a listed test passes, is skipped or is gone', () => {
    assert.match(runProblems([F], result('passed'), [known(F, 's > t')]).join(), /passes now/);
    assert.match(runProblems([F], result('passed'), [known(F, WHOLE_FILE)]).join(), /passes now/);
    assert.match(runProblems([F], result('skipped'), [known(F, 's > t')]).join(), /was skipped/);
    assert.match(runProblems([F], result('passed'), [known(F, 'old name')]).join(), /does not exist/);
  });

  test('fails when it has no files or Vitest ran other files than the selected ones', () => {
    assert.match(runProblems([], [], []).join(), /selected no test files/);
    assert.match(runProblems([F], [], []).join(), /did not run it/);
    assert.match(runProblems(['packages/y.test.ts'], result('passed'), []).join(), /belongs to another job or shard/);
  });

  test('a job must report each Vitest file it owns', () => {
    assert.deepEqual(missingRuns([F, 'a.test.js', 'ATest.kt'], new Set()), [F]);
    assert.deepEqual(missingRuns([F], new Set([F])), []);
  });

  test('the log names each file with its counts, then the sum', () => {
    const files = [
      { file: 'b.test.ts', passed: 2, failed: 0, skipped: 1 },
      { file: 'a.test.ts', passed: 3, failed: 1, skipped: 0 },
    ];
    assert.deepEqual(countLines('unit-tests 1/4', files), [
      '  a.test.ts: 3 passed, 1 failed',
      '  b.test.ts: 2 passed, 1 skipped',
      'unit-tests 1/4: 2 files, 5 passed, 1 failed, 1 skipped',
    ]);
  });

  test('shards hold every file once', () => {
    const files = ['a', 'b', 'c', 'd', 'e'];
    assert.deepEqual([1, 2, 3].flatMap((i) => shardFiles(files, i, 3)).sort(), files);
    assert.throws(() => shardFiles(files, 0, 3));
    assert.throws(() => shardFiles(files, 4, 3));
  });

  test('slow files are spread by their time, not by their place in the list', () => {
    const files = ['a', 'b', 'c', 'd', 'e', 'f'];
    const slow = { a: 90, c: 50, e: 45 };
    const shards = [1, 2].map((i) => shardFiles(files, i, 2, slow));
    assert.deepEqual(shards, [
      ['a', 'b', 'f'],
      ['c', 'd', 'e'],
    ]);
  });

  test('a shard starts its slow files first, the slowest at the front, and keeps the order of the others', () => {
    const slow = { b: 20, d: 90, e: 45 };
    assert.deepEqual(
      slowestFirst(['a', 'b', 'c', 'd', 'e'], (f) => f, slow),
      ['d', 'e', 'b', 'a', 'c'],
    );
  });

  test('Vitest is given the files of its project in that order', async () => {
    const [slowest, second] = Object.entries(SLOW_FILES).sort((a, b) => b[1] - a[1]);
    const root = process.cwd();
    const spec = (file: string) => ({ moduleId: join(root, file), project: { name: '', config: { sequence: {} } } });
    const ctx = { config: { root }, cache: { getTestSpecificationResult: () => ({ failed: false, duration: 1 }) } };
    const files = ['tools/a.test.ts', second![0], slowest![0]].map(spec);
    const sorted = await new SlowestFirstSequencer(ctx as never).sort(files as never);
    assert.deepEqual(
      sorted.map((s) => relative(root, s.moduleId).replaceAll('\\', '/')),
      [slowest![0], second![0], 'tools/a.test.ts'],
    );
  });

  test('every slow file exists', () => {
    for (const file of Object.keys(SLOW_FILES))
      assert.ok(existsSync(new URL('../' + file, import.meta.url)), `${file}: remove it from SLOW_FILES`);
  });
});

// Only the unit job reads the list. Another workflow that names a listed test fails for a known reason.
describe('workflows that start Vitest themselves', () => {
  test('their filters are read over continued lines, without options', () => {
    assert.deepEqual(
      workflowFilters('run: pnpm exec vitest run a.test.ts --maxWorkers=2 \\\n    tools/x\n  - run: ls'),
      ['a.test.ts', 'tools/x'],
    );
  });

  test('they run no test of the exceptions list', () => {
    const root = new URL('../', import.meta.url);
    const { failing }: Exceptions = JSON.parse(readFileSync(new URL('tools/ci-test-exceptions.json', root), 'utf8'));
    const workflows = new URL('.github/workflows/', root);
    const clashes = readdirSync(workflows).flatMap((workflow) => {
      const filters = workflowFilters(readFileSync(new URL(workflow, workflows), 'utf8'));
      return failing
        .filter(({ file }) => filters.some((filter) => file.includes(filter)))
        .map(({ file, test: name }) => `${workflow}: ${file} > ${name}`);
    });
    assert.deepEqual(clashes, []);
  });
});
