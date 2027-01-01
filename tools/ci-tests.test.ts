import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, test } from 'vitest';
import { signalJsStage } from './check-signal-js-stage.ts';
import {
  ALSO_ON_LINUX,
  assignmentProblems,
  assignTests,
  CI_JOBS,
  commandProblem,
  countLines,
  e2eGlobs,
  missingRuns,
  notOnLinux,
  ONLY_IN_CI,
  onlyInCiProblems,
  runProblems,
  shardFiles,
  skippedFiles,
  SLOW_FILES,
  stepsOn,
  testFiles,
  testFilters,
  UNIT_JOB,
  WHOLE_FILE,
  withoutLocalStage,
  type CiJob,
  type Exceptions,
  type FileResult,
  type RunByHand,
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
const NONE: Exceptions = { failing: [], noJob: [], byHand: [] };
const known = (file: string, name: string) => ({ file, test: name, reason: 'old mock', issue: 1 });

describe('which files are tests', () => {
  test('tests of every language and E2E specs are, also in a vendored crate; template files are not', () => {
    const files = [
      'packages/x/a.test.ts',
      'packages/x/a.test.js',
      'packages/x/a.ts',
      'registry/modules/m/MTest.kt',
      'native/uikit-tests/Helper.swift',
      'packages/cli/templates/module/__NAME__Test.kt',
      'tests/e2e/scenarios/a/b.e2e.ts',
      'tests/fonts/test_coverage.py',
      'tests/fonts/coverage.py',
    ];
    assert.deepEqual(testFiles(files, ['native/rust/crates/c/src/lib.rs', 'native/rust/vendor/taffy/src/a.rs']), [
      'native/rust/crates/c/src/lib.rs',
      'native/rust/vendor/taffy/src/a.rs',
      'native/uikit-tests/Helper.swift',
      'packages/x/a.test.js',
      'packages/x/a.test.ts',
      'registry/modules/m/MTest.kt',
      'tests/e2e/scenarios/a/b.e2e.ts',
      'tests/fonts/test_coverage.py',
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
    assert.deepEqual([...copies], [['app/m/MTest.kt', 'registry/modules/m/MTest.kt']]);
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
      'other/ATest.kt: in no CI job',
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

test('a changed test that only the Windows job runs is named', () => {
  const jobs: CiJob[] = [{ name: 'win', platform: 'win32', stages: [], native: [/\.rs$/] }];
  assert.deepEqual(notOnLinux(['a.rs'], assignTests(['a.rs'], new Map(), steps, jobs), jobs), [
    'a.rs: only in win (Windows, before the merge)',
  ]);
});

describe('a changed copy of a registry test', () => {
  const own = 'registry/modules/m/MTest.kt';
  const copy = 'app/m/MTest.kt';
  const line = (job: CiJob, native: RegExp[], byHand: RunByHand[] = []) => {
    const jobs = [{ ...job, native }];
    const blobs = new Map([own, copy].map((f) => [f, '1']));
    return notOnLinux([copy], assignTests([own, copy], blobs, steps, jobs), jobs, {}, byHand);
  };
  const [linux, mac] = JOBS as [CiJob, CiJob];

  test('says where the own file of the registry runs, and not that CI runs it when nothing does', () => {
    const byHand = [{ file: own, command: 'node tools/a.ts', reason: 'why', issue: 1 }];
    assert.deepEqual(line(linux, [], byHand), [
      `${copy}: a copy of ${own}; its original runs only by hand: node tools/a.ts`,
    ]);
    assert.deepEqual(line(linux, []), [`${copy}: a copy of ${own}; its original runs in no CI job`]);
    assert.deepEqual(line(mac, [/^registry\//]), [`${copy}: a copy of ${own}; its original runs only in mac (macOS)`]);
  });

  test('a Linux job that runs the own file is named so', () => {
    assert.deepEqual(line(linux, [/^registry\//]), [`${copy}: a copy of ${own}; its original runs in a Linux job`]);
  });
});

describe('the exceptions list', () => {
  const entry = { file: 'other/ATest.kt', reason: 'needs a device', issue: 1 };
  const listed: Exceptions = { failing: [], noJob: [entry], byHand: [] };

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
    const gone = { ...NONE, failing: [known('packages/gone.test.ts', 'x')] };
    assert.match(assignmentProblems(assign([]), gone, null).join(), /does not run this file/);
    const a = assign(['other/ATest.kt']);
    assert.match(assignmentProblems(a, { ...NONE, noJob: [entry, entry] }, null).join(), /listed twice/);
    assert.match(assignmentProblems(a, { ...NONE, noJob: [{ ...entry, reason: '' }] }, null).join(), /needs a reason/);
  });
});

describe('files that run by hand', () => {
  const command = 'sh android/gradlew --project-dir android :app:test';
  const entry = { file: 'other/ATest.kt', command, reason: 'needs Windows', issue: 1 };
  const byHand = (...list: (typeof entry)[]): Exceptions => ({ ...NONE, byHand: list });
  const problems = (files: string[], list: Exceptions, base: Exceptions | null = null) =>
    assignmentProblems(assign(files), list, base, {}, (path) => ['android', 'android/gradlew'].includes(path)).join();

  test('an entry with a command stands for a job', () => {
    assert.match(problems(['other/ATest.kt'], NONE), /ATest\.kt: no CI job runs this test file/);
    assert.equal(problems(['other/ATest.kt'], byHand(entry)), '');
  });

  test('an entry that is no longer needed is an error', () => {
    assert.match(problems([], byHand(entry)), /remove it from "byHand", a job runs it or the file is gone/);
    const runs = { ...entry, file: 'native/ios/ATests.swift' };
    assert.match(problems(['native/ios/ATests.swift'], byHand(runs)), /remove it from "byHand"/);
  });

  test('the list may grow', () => {
    assert.equal(problems(['other/ATest.kt'], byHand(entry), NONE), '');
  });

  test('an entry without command, reason or issue is an error', () => {
    const without = (part: object) => problems(['other/ATest.kt'], byHand({ ...entry, ...part }));
    for (const command of [undefined, '', ' ']) assert.match(without({ command }), /ATest\.kt: needs a command/);
    for (const reason of [undefined, '', ' ']) assert.match(without({ reason }), /needs a reason and an issue number/);
    for (const issue of [undefined, '1']) assert.match(without({ issue }), /needs a reason and an issue number/);
  });

  test('a file is in one list, once', () => {
    const both = { ...byHand(entry), noJob: [entry] };
    assert.match(problems(['other/ATest.kt'], both), /listed in "noJob" and in "byHand"/);
    assert.match(problems(['other/ATest.kt'], byHand(entry, entry)), /listed twice/);
  });

  test('its command can be typed, and the files it names exist', () => {
    const of = (text: string) => commandProblem(text, (path) => path === 'tools/a.ts');
    assert.equal(of('node tools/a.ts --module x'), null);
    assert.match(of('node tools/gone.ts')!, /names tools\/gone\.ts, which does not exist/);
    assert.match(of('cargo test')!, /names no file/);
    assert.match(of('on a Windows PC, tools/a.ts')!, /without shell syntax/);
    assert.match(of('somehow tools/a.ts')!, /"somehow" is not a program/);
    assert.match(of('cd tools && node tools/a.ts')!, /without shell syntax/);
    assert.match(problems(['other/ATest.kt'], byHand({ ...entry, command: 'sh gone/run.sh' })), /gone\/run\.sh/);
  });

  test('a file of which every test is skipped needs an entry, and a listed file that runs is an error', () => {
    const counts = (file: string, passed: number, skipped: number) => ({ file, passed, failed: 0, skipped });
    const mac = { ...entry, file: 'mac.test.ts' };
    assert.match(skippedFiles([counts('mac.test.ts', 0, 8)], []).join(), /mac\.test\.ts: every test was skipped/);
    assert.deepEqual(skippedFiles([counts('mac.test.ts', 0, 8)], [mac]), []);
    assert.match(skippedFiles([counts('mac.test.ts', 1, 7)], [mac]).join(), /runs now; remove it from "byHand"/);
    assert.deepEqual(skippedFiles([counts('a.test.ts', 1, 7)], []), []);
    // One run of the job skipped it, another did not.
    assert.deepEqual(skippedFiles([counts('a.test.ts', 0, 8), counts('a.test.ts', 8, 0)], []), []);
    // A test that failed ran, and a file without a test skipped none.
    assert.deepEqual(skippedFiles([{ ...counts('a.test.ts', 0, 7), failed: 1 }], []), []);
    assert.deepEqual(skippedFiles([counts('a.test.ts', 0, 0)], []), []);
  });

  test('a changed one is named with its command', () => {
    const a = assign(['packages/mac.test.ts']);
    assert.deepEqual(notOnLinux(['packages/mac.test.ts'], a, JOBS, {}, [{ ...entry, file: 'packages/mac.test.ts' }]), [
      `packages/mac.test.ts: only by hand: ${command}`,
    ]);
  });
});

describe('a file of which every test is skipped fails the command', () => {
  /** Stands in for Vitest: reports one skipped test for each file it is given. */
  const SKIP_ALL = `import { writeFileSync } from 'node:fs';
const [, vitest, , ...args] = process.argv;
if (vitest?.endsWith('vitest.mjs')) {
  const out = args.find((a) => a.startsWith('--outputFile.json=')).split('=')[1];
  const assertionResults = [{ ancestorTitles: [], title: 't', status: 'skipped' }];
  const files = args.filter((a) => !a.startsWith('-'));
  const testResults = files.map((f) => ({ name: process.cwd() + '/' + f, status: 'passed', assertionResults }));
  writeFileSync(out, JSON.stringify({ testResults }));
  process.exit(0);
}`;
  const cli = (args: string[], env: (dir: string) => NodeJS.ProcessEnv) => {
    const dir = mkdtempSync(join(tmpdir(), 'bake-ci-tests-cli-'));
    try {
      const options = { encoding: 'utf8', env: { ...process.env, ...env(dir) }, maxBuffer: 64 << 20 } as const;
      return spawnSync(process.execPath, ['tools/ci-tests-cli.ts', ...args], options);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test('run', () => {
    const { status, stderr } = cli(['run'], (dir) => {
      writeFileSync(join(dir, 'vitest.mjs'), SKIP_ALL);
      return { NODE_OPTIONS: `--import=${pathToFileURL(join(dir, 'vitest.mjs'))}` };
    });
    assert.match(stderr, /✗ tools\/ci-tests\.test\.ts: every test was skipped/);
    assert.equal(status, 1);
  });

  test('a changed file that a command leaves out is named', () => {
    // Since the first commit every file has changed.
    const first = spawnSync('git', ['rev-list', '--max-parents=0', 'HEAD'], { encoding: 'utf8' }).stdout.split(
      '\n',
    )[0]!;
    const local = cli(['check', '--base', first], () => ({}));
    assert.match(local.stdout, /^SKIPPED tools\/ci-tests\.test\.ts: no local stage runs it/m);
    // It has its own `main` and no `#[test]`.
    const linux = cli(['not-on-linux', '--base', first], () => ({ GITHUB_STEP_SUMMARY: '' }));
    assert.match(linux.stdout, /^- native\/rust\/crates\/bake-host-gpui\/tests\/last_window\.rs: only in /m);
  });

  test('counts', () => {
    const { status, stderr } = cli(['counts', '--job', 'web-and-docs'], (dir) => {
      const file = join(dir, 'counts.jsonl');
      writeFileSync(file, JSON.stringify({ file: 'tests/a.test.ts', passed: 0, failed: 0, skipped: 2 }));
      return { BAKE_TEST_COUNTS: file };
    });
    assert.match(stderr, /✗ tests\/a\.test\.ts: every test was skipped/);
    assert.equal(status, 1);
  });
});

describe('E2E specs', () => {
  const config = (list: string) => e2eGlobs('tests/e2e/e2e.config.ts', list);
  const spec = 'tests/e2e/scenarios/a/b.e2e.ts';
  const withSpecs = (globs: RegExp[]) =>
    assignTests([spec], new Map(), steps, JOBS, {}, { rust: new Map(), e2e: globs });

  test('belong to a registered config, and never to a CI job', () => {
    const a = withSpecs(config("  tests: ['scenarios/**/*.e2e.ts'],"));
    assert.deepEqual(a.e2e, [spec]);
    assert.deepEqual([...a.jobs.values()].flat(), []);
    assert.deepEqual(notOnLinux([spec], a, JOBS, {}), [`${spec}: only by hand, with its E2E config`]);
    const lost = withSpecs(config("  tests: ['platform/**/*.e2e.ts'],"));
    assert.match(assignmentProblems(lost, NONE, null).join(), /b\.e2e\.ts: no registered E2E config collects it/);
  });

  test('a glob means what it means to the runner', () => {
    const match = (glob: string, file: string) => config(`tests: ['${glob}']`)[0]!.test(`tests/e2e/${file}`);
    assert.ok(match('a/**/*.e2e.ts', 'a/x.e2e.ts') && match('a/**/*.e2e.ts', 'a/b/c/x.e2e.ts'));
    assert.ok(match('a/*.e2e.ts', 'a/x.e2e.ts') && !match('a/*.e2e.ts', 'a/b/x.e2e.ts'));
    assert.ok(match('a/x.e2e.ts', 'a/x.e2e.ts') && !match('a/x.e2e.ts', 'a/xxe2e.ts'));
  });

  test('a list over several lines and the model QA switch are read; any other list is an error', () => {
    const text =
      "const tests = [\n  // 'old/x.e2e.ts'\n  'a/x.e2e.ts',\n  ...(process.env.QA === '1' ? ['b/*.e2e.ts'] : []),\n];";
    assert.equal(config(text).length, 2);
    for (const bad of [
      'tests: []',
      'tests: [...more]',
      "tests: ['a/x.e2e.ts', more]",
      "tests: ['a/{x,y}.e2e.ts']",
      "tests: ['a/x.e2e.ts', 'a/{x,y}.e2e.ts']",
      'testDir',
    ])
      assert.throws(() => config(bad), /e2e\.config\.ts: cannot read its list of tests/, bad);
  });
});

/** The text of each job in the two workflows, with every command on one line. */
const workflowJobs = new Map(
  ['parity.yml', 'macos.yml'].flatMap((file) => {
    const yml = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    return yml
      .slice(yml.indexOf('\njobs:\n'))
      .split(/\n(?= {2}[\w-]+:\n)/)
      .map((job) => [/^ {2}([\w-]+):/.exec(job)?.[1] ?? '', job.replace(/\\\n\s*/g, '')] as const);
  }),
);

test('the cargo commands of each job are the ones in its workflow', () => {
  for (const { name, cargo = [] } of CI_JOBS) {
    const job = workflowJobs.get(name)!;
    const test = /test_name=(\S+)/.exec(job)?.[1] ?? '';
    const commands = [...job.replace('"$test_name"', test).matchAll(/^\s*(?:run: )?(cargo test .*?)(?: \||$)/gm)];
    assert.deepEqual(
      cargo,
      commands.map((m) => m[1]),
      name,
    );
  }
});

test('the jobs that own the Swift and Rust tests of the registry modules run them', () => {
  const { modules } = CI_JOBS.find((job) => job.name === 'apple-host')!;
  const command = 'run: node tools/registry-module-tests.ts --target';
  const lines = (job: string) =>
    workflowJobs
      .get(job)!
      .split('\n')
      .map((line) => line.trim());
  assert.ok(lines('apple-host').includes(`${command} mac`));
  assert.ok(lines('windows').includes(`${command} windows`));
  for (const module of readdirSync(new URL('../registry/modules', import.meta.url)))
    assert.ok(modules!.test(`registry/modules/${module}/AnyTests.swift`), module);
});

test('no test command of a workflow can fail and leave its job green', () => {
  const runs =
    /\b(?:cargo test|vitest run|pnpm check|swift test)\b|tools\/(?:registry-module-tests|ci-tests-cli|ci-gradle-tests)\.ts/;
  for (const { name } of [...CI_JOBS, { name: UNIT_JOB }]) {
    const job = workflowJobs.get(name)!;
    assert.doesNotMatch(job, /continue-on-error/, name);
    const commands = job.split('\n').filter((line) => runs.test(line) && !/^\s*(?:#|- name:)/.test(line));
    assert.ok(commands.length > 0, name);
    // `|| true`, `; true` and `&` hide the result of a command.
    for (const line of commands) assert.doesNotMatch(line, /\|\||;|&(?!&)/, `${name}: ${line.trim()}`);
  }
  const windows = workflowJobs
    .get('windows')!
    .split('\n')
    .map((line) => line.trim());
  assert.ok(windows.includes('run: pnpm exec vitest run tests/native-programs/desktop-issues.test.ts'));
});

test('the stages of each job are the ones its workflow names', () => {
  for (const { name, stages } of CI_JOBS) {
    const named = [...workflowJobs.get(name)!.matchAll(/pnpm check --only (\S+)/g)].flatMap((m) => m[1]!.split(','));
    // These two only build what the tests need.
    assert.deepEqual(
      stages,
      named.filter((id) => id !== 'js-build' && id !== 'rust-apple'),
      name,
    );
  }
});

describe('a test that only CI runs', () => {
  const jobs: CiJob[] = [
    { name: 'mac', platform: 'darwin', stages: ['b'], native: [/^native\//], modules: /^registry\/\w+\.swift$/ },
    { name: 'windows', platform: 'win32', stages: [], native: [] },
  ];
  const rust = new Map([['windows', new Set(['a/staged.rs', 'a/window.rs'])]]);
  const files = ['native/ATests.swift', 'registry/MTests.swift', 'a/staged.rs', 'a/window.rs', 'tools/b.test.ts'];
  const problems = (...list: RegExp[]) =>
    onlyInCiProblems(
      assignTests(files, new Map(), steps, jobs, {}, { rust, e2e: [] }),
      new Set(['a/staged.rs']),
      jobs,
      list.map((files) => ({ files, reason: 'why' })),
    );

  test('is in the list, and no other test is', () => {
    assert.deepEqual(problems(/^registry/, /window/), []);
    assert.deepEqual(problems(/^registry/), [
      'a/window.rs: no stage runs it; add it to one, or to ONLY_IN_CI with the reason',
    ]);
    assert.match(problems(/window/).join(), /^registry\/MTests\.swift: no stage runs it/);
    assert.deepEqual(problems(/^registry/, /^a/), ['a/staged.rs: a stage runs it, so ONLY_IN_CI must not name it']);
    assert.deepEqual(problems(/^registry/, /window/, /^native/), [
      'native/ATests.swift: a stage runs it, so ONLY_IN_CI must not name it',
    ]);
    assert.deepEqual(problems(/^registry/, /window/, /gone/), ['ONLY_IN_CI: no test file matches /gone/']);
  });

  test('has a reason', () => {
    for (const { files, reason } of ONLY_IN_CI) assert.ok(reason.trim(), String(files));
  });
});

describe('a changed test file without a stage on this computer', () => {
  test('is looked for in the stages of this system', () => {
    const all = { linux: { l: [] }, darwin: { d: [] }, win32: { w: [] } };
    assert.equal(stepsOn(all, 'win32'), all.win32);
    assert.equal(stepsOn(all, 'darwin'), all.darwin);
    assert.equal(stepsOn(all, 'freebsd'), all.linux);
  });

  test('is named with the command that runs it', () => {
    const files = ['packages/new.test.ts', 'tools/a.test.ts', 'native/ios/ATests.swift'];
    assert.deepEqual(withoutLocalStage([...files, 'packages/gone.test.ts'], files, { a: steps().a }), [
      'packages/new.test.ts: no local stage runs it. Run: pnpm exec vitest run packages/new.test.ts',
    ]);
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
