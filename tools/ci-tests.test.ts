import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'vitest';
import { signalJsStage } from './check-signal-js-stage.ts';
import {
  ALSO_ON_LINUX,
  assignmentProblems,
  assignTests,
  CI_JOBS,
  countLines,
  missingRuns,
  notOnLinux,
  runProblems,
  shardFiles,
  SLOW_FILES,
  testFiles,
  testFilters,
  UNIT_JOB,
  WHOLE_FILE,
  type CiJob,
  type Exceptions,
  type FileResult,
} from './ci-tests.ts';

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

describe('a macOS test that Linux runs too', () => {
  const also = { 'tools/b.test.ts': { reason: 'why', notOnLinux: 'the host is not started' } };
  const share = (files: string[], list = also) => assignTests(files, new Map(), steps, JOBS, list);

  test('is in both jobs; the other files of the macOS job stay there', () => {
    const { jobs, shared } = share(['tools/b.test.ts', 'tools/c.test.ts']);
    assert.deepEqual(jobs.get('mac'), ['tools/b.test.ts', 'tools/c.test.ts']);
    assert.deepEqual(jobs.get(UNIT_JOB), ['tools/b.test.ts']);
    assert.deepEqual(shared, ['tools/b.test.ts']);
  });

  test('a file that no macOS job names is in one job, and its entry is an error', () => {
    const list = {
      'packages/x.test.ts': { reason: 'why', notOnLinux: '' },
      'tools/a.test.ts': { reason: 'why', notOnLinux: '' },
    };
    const a = assignTests(['packages/x.test.ts', 'tools/a.test.ts'], new Map(), steps, JOBS, list);
    assert.deepEqual([...a.jobs.values()].flat().sort(), ['packages/x.test.ts', 'tools/a.test.ts']);
    assert.deepEqual(a.shared, []);
    const problems = assignmentProblems(a, NONE, null, list);
    assert.equal(problems.length, 2);
    assert.match(problems.join(), /packages\/x\.test\.ts: remove it from ALSO_ON_LINUX/);
    assert.deepEqual(assignmentProblems(share(['tools/b.test.ts']), NONE, null, also), []);
  });

  test('every entry has a reason and its file exists', () => {
    for (const [file, { reason }] of Object.entries(ALSO_ON_LINUX)) {
      assert.ok(reason.trim(), file);
      assert.ok(existsSync(new URL('../' + file, import.meta.url)), file);
    }
  });

  test('the signal-js stage is in no CI job, so its files belong to the unit tests', () => {
    assert.deepEqual(
      CI_JOBS.filter((job) => job.stages.includes('signal-js')),
      [],
    );
    const step = (label: string, cmd: string, args: string[]) => ({ label, cmd: 'node', args: [cmd, ...args] });
    const files = signalJsStage(step, VITEST, {})['signal-js']!().flatMap((s) => testFilters(s) ?? []);
    assert.ok(files.includes('packages/octane/src/renderer.test.ts'));
    for (const file of files) assert.ok(existsSync(new URL('../' + file, import.meta.url)), file);
    assert.deepEqual(assignTests(files, new Map(), steps, JOBS).jobs.get(UNIT_JOB), files);
  });
});

describe('the changed test files that no Linux job runs', () => {
  const also = {
    'tools/part.test.ts': { reason: 'why', notOnLinux: 'the host is not started' },
    'tools/whole.test.ts': { reason: 'why' },
  };
  const files = [
    'native/ios/ATests.swift',
    'other/ATest.kt',
    'packages/x.test.ts',
    'tools/a.test.ts',
    'tools/b.test.ts',
    'tools/part.test.ts',
    'tools/whole.test.ts',
  ];
  const listed = (changed: string[]) =>
    notOnLinux(changed, assignTests(files, new Map(), steps, JOBS, also), JOBS, also);

  test('names Swift and macOS tests, files without a job, and what Linux leaves out', () => {
    assert.deepEqual(listed(files), [
      'native/ios/ATests.swift: only in mac (macOS)',
      'other/ATest.kt: no CI job runs it',
      'tools/b.test.ts: only in mac (macOS)',
      'tools/part.test.ts: on Linux in part: the host is not started',
    ]);
  });

  test('names only changed files, and no file that is not a test or is gone', () => {
    assert.deepEqual(listed(['tools/b.test.ts', 'src/a.ts', 'tools/gone.test.ts']), [
      'tools/b.test.ts: only in mac (macOS)',
    ]);
    assert.deepEqual(listed([]), []);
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
