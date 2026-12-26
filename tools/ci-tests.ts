// Which CI job runs which test file. Pure: files, blobs and stage steps come in as arguments
// (tools/ci-tests-cli.ts reads them).
//
// A TypeScript or JavaScript test belongs to the first job whose `pnpm check` stages name it. Every
// other one belongs to `unit-tests`, so a new test file runs without being named anywhere. Swift,
// Kotlin and Rust tests belong to the job whose build picks up their directory. A test file that
// belongs to no job is an error unless tools/ci-test-exceptions.json gives the reason. The Android tests
// that need a device are a group of their own: a person runs them, no CI job (tools/android-device-tests/).
// The files of ALSO_ON_LINUX run in a macOS job and in `unit-tests`.
import { isDeviceTest } from './android-device-tests/list.ts';

export const UNIT_JOB = 'unit-tests';
export const EXCEPTIONS_PATH = 'tools/ci-test-exceptions.json';
/** The `test` of an entry whose file fails before or outside its tests (an import, a `beforeAll`). */
export const WHOLE_FILE = '(file)';

export interface CiStep {
  readonly cmd: string;
  readonly args: readonly string[];
}

/** What tools/check.ts --print-steps writes: the commands of every stage. */
export type StageSteps = Readonly<Record<string, readonly CiStep[]>>;

export interface CiJob {
  readonly name: string;
  readonly platform: 'linux' | 'darwin';
  /** `pnpm check --only <stages>` in .github/workflows/parity.yml. */
  readonly stages: readonly string[];
  /** Native test files that the job's Swift, Gradle and cargo commands build and run. */
  readonly native: readonly RegExp[];
}

export const CI_JOBS: readonly CiJob[] = [
  {
    name: 'js-and-rules',
    platform: 'linux',
    stages: ['rules', 'deps', 'names', 'brownfield', 'react', 'swift-api', 'e2e-helpers', 'licenses'],
    native: [],
  },
  {
    name: 'android',
    platform: 'linux',
    stages: ['android-host', 'android-api', 'kotlin-api'],
    // jvm_test.rs needs the feature `jvm-test`, which only this job turns on.
    native: [
      /^native\/android\/bakenative\/src\/test\//,
      /\/host_jni\/jvm_test\.rs$/,
      // The modules that the android-host stage names, and their tests in a real root.
      /^registry\/modules\/(audio|screen-utils)\/\w+Test\.kt$/,
      /^native\/android\/registry-modules\/root-tests\//,
    ],
  },
  { name: 'web-and-docs', platform: 'linux', stages: ['web-virtual', 'docs'], native: [] },
  {
    name: 'signal-engine-and-rust',
    platform: 'darwin',
    stages: ['signal-engine', 'rust'],
    // bake-text-windows is empty off Windows.
    native: [/^native\/rust\/crates\/(?!bake-text-windows\/)/],
  },
  {
    name: 'apple-host',
    platform: 'darwin',
    stages: ['apple-host', 'apple-text'],
    native: [/^native\/uikit-tests\//, /^native\/rust\/apple\/Tests\//],
  },
];

export interface SharedTest {
  /** Why the macOS job runs it as well. */
  readonly reason: string;
  /** What its tests leave out on Linux, although they pass there. */
  readonly notOnLinux?: string;
}

/** Tests that a macOS job names and `unit-tests` runs as well, before the merge. */
export const ALSO_ON_LINUX: Readonly<Record<string, SharedTest>> = {
  'packages/cli/test/first-screen-bake.test.ts': {
    reason: 'its last tests start the Hermes host, which does not build on Linux',
    notOnLinux: 'the tests that start the Hermes host are skipped',
  },
  'packages/cli/test/lazy-chunks.test.ts': {
    reason: 'its tests start the built bundles in the Hermes host, which does not build on Linux',
    notOnLinux: 'the bundles are built and compared, but not started in Hermes',
  },
  'packages/cli/test/native-dev.test.ts': {
    reason: 'its patches are bytecode, and each system has a hermesc of its own',
  },
  'packages/cli/test/vite-config.test.ts': {
    reason: 'it builds for iOS with the hermesc of the system, in a temporary folder that is a link on macOS',
  },
  'tools/check-cargo-outputs.test.ts': {
    reason: 'the rust stage runs it first, to stop before a cargo build that would fail',
  },
};

const JS_TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const NATIVE_TEST = /Tests?\.(?:swift|kt)$|\/androidTest\/.*\.kt$|\/(?:uikit-tests|Tests)\/.*\.swift$/;

/** Files that look like tests of this repository and are not. */
const NOT_OUR_TESTS: readonly RegExp[] = [
  /^native\/rust\/vendor\//, // a vendored crate's own tests
  /^packages\/cli\/templates\//, // `bake module` writes these into an app
  /\/BakeViewHitTest\.kt$/, // hit testing
];

export const isJsTest = (file: string): boolean => JS_TEST.test(file);

/** Every test file among the tracked `files`; `rustTests` are the .rs files with a `#[test]`. */
export function testFiles(files: readonly string[], rustTests: readonly string[]): string[] {
  const found = files.filter((f) => JS_TEST.test(f) || NATIVE_TEST.test(f));
  return [...new Set([...found, ...rustTests])].filter((f) => !NOT_OUR_TESTS.some((r) => r.test(f))).sort();
}

/** The path filters of a step that runs tests by name, or null for any other command. */
export function testFilters({ args }: CiStep): string[] | null {
  const nodeTest = args.indexOf('--test');
  if (nodeTest >= 0) return args.slice(nodeTest + 1).filter((a) => !a.startsWith('-'));
  const run = args.indexOf('run');
  if (run < 1 || !/vitest\.mjs$/.test(args[run - 1]!)) return null;
  const rest = args.slice(run + 1);
  const config = rest.indexOf('--config');
  // The oracle config selects by pattern, with no names on the command line.
  if (config >= 0 && rest[config + 1] === 'vitest.oracle.config.ts') return ['.oracle.test.ts'];
  return rest.filter((a) => !a.startsWith('-'));
}

export interface Assignment {
  readonly jobs: ReadonlyMap<string, readonly string[]>;
  /** In two jobs: a macOS job and `unit-tests`. */
  readonly shared: readonly string[];
  /** Copies of a registry module's test in an app: the registry's own file is the one that counts. */
  readonly copies: readonly string[];
  /** Run by hand on an Android device, not by CI. */
  readonly device: readonly string[];
  readonly unowned: readonly string[];
}

/**
 * Gives each test file to one job, and the ones of `also` to `unit-tests` too. `stepsOf` returns a job's
 * stages on that job's platform.
 */
export function assignTests(
  files: readonly string[],
  blobOf: ReadonlyMap<string, string>,
  stepsOf: (job: CiJob) => StageSteps,
  ciJobs: readonly CiJob[] = CI_JOBS,
  also: Readonly<Record<string, SharedTest>> = ALSO_ON_LINUX,
): Assignment {
  const jobs = new Map<string, string[]>([...ciJobs.map((j) => j.name), UNIT_JOB].map((name) => [name, []]));
  const filters = ciJobs.map((job) => {
    const steps = stepsOf(job);
    const unknown = job.stages.filter((id) => !steps[id]);
    if (unknown.length) throw new Error(`${job.name}: tools/check.ts has no stage ${unknown.join(', ')}`);
    return job.stages.flatMap((id) => steps[id]!.flatMap((s) => testFilters(s) ?? []));
  });
  const registry = new Set(files.filter((f) => f.startsWith('registry/')).map((f) => blobOf.get(f)));
  const shared: string[] = [];
  const copies: string[] = [];
  const device: string[] = [];
  const unowned: string[] = [];
  for (const file of files) {
    if (isJsTest(file)) {
      const at = filters.findIndex((names) => names.some((n) => file.includes(n)));
      // Vitest does not collect plain JavaScript tests; `node --test` must name them.
      if (at < 0 && !/\.tsx?$/.test(file)) unowned.push(file);
      else jobs.get(at < 0 ? UNIT_JOB : ciJobs[at]!.name)!.push(file);
      if (also[file] && ciJobs[at]?.platform === 'darwin') {
        jobs.get(UNIT_JOB)!.push(file);
        shared.push(file);
      }
      continue;
    }
    const job = ciJobs.find((j) => j.native.some((r) => r.test(file)));
    if (job) jobs.get(job.name)!.push(file);
    else if (isDeviceTest(file)) device.push(file);
    else if (!file.startsWith('registry/') && registry.has(blobOf.get(file))) copies.push(file);
    else unowned.push(file);
  }
  return { jobs, shared, copies, device, unowned };
}

/** The changed test files that no Linux job runs, or that Linux runs in part: a line each, for a person to read. */
export function notOnLinux(
  changed: readonly string[],
  a: Assignment,
  ciJobs: readonly CiJob[] = CI_JOBS,
  also: Readonly<Record<string, SharedTest>> = ALSO_ON_LINUX,
): string[] {
  const where = new Map<string, string>();
  for (const f of a.unowned) where.set(f, 'no CI job runs it');
  for (const f of a.device) where.set(f, 'only by hand, on an Android device');
  for (const f of a.copies) where.set(f, "a copy, CI runs the registry's own file");
  for (const { name, platform } of ciJobs)
    if (platform === 'darwin') for (const f of a.jobs.get(name) ?? []) where.set(f, `only in ${name} (macOS)`);
  for (const f of a.shared) {
    const missing = also[f]?.notOnLinux;
    if (missing) where.set(f, `on Linux in part: ${missing}`);
    else where.delete(f);
  }
  return [...new Set(changed)]
    .filter((f) => where.has(f))
    .sort()
    .map((f) => `${f}: ${where.get(f)}`);
}

export interface FailingTest {
  readonly file: string;
  /** Suite and test names joined with ' > ', or `(file)`. */
  readonly test: string;
  /** Text of the failure. Any other failure of this test is an error. */
  readonly error?: string;
  readonly reason: string;
  readonly issue: number;
}

export interface FileWithoutJob {
  readonly file: string;
  readonly reason: string;
  readonly issue: number;
}

export interface Exceptions {
  readonly failing: readonly FailingTest[];
  readonly noJob: readonly FileWithoutJob[];
}

const keyOf = (e: { file: string; test?: string }): string => (e.test === undefined ? e.file : `${e.file} > ${e.test}`);

/** Problems of the exceptions list and the assignment, one line each. `base` is the list on main. */
export function assignmentProblems(
  a: Assignment,
  list: Exceptions,
  base: Exceptions | null,
  also: Readonly<Record<string, SharedTest>> = {},
): string[] {
  const out: string[] = [];
  const shared = new Set(a.shared);
  for (const f of Object.keys(also))
    if (!shared.has(f)) out.push(`${f}: remove it from ALSO_ON_LINUX, no macOS job runs it or the file is gone`);
  const noJob = new Set(list.noJob.map((e) => e.file));
  for (const f of a.unowned) if (!noJob.has(f)) out.push(`${f}: no CI job runs this test file`);
  const unowned = new Set(a.unowned);
  for (const e of list.noJob)
    if (!unowned.has(e.file)) out.push(`${e.file}: remove it from "noJob", a job runs it or the file is gone`);
  const unit = new Set(a.jobs.get(UNIT_JOB));
  for (const e of list.failing)
    if (!unit.has(e.file)) out.push(`${keyOf(e)}: remove it from "failing", ${UNIT_JOB} does not run this file`);
  for (const kind of ['failing', 'noJob'] as const) {
    const seen = new Set<string>();
    const before = base && new Set(base[kind].map(keyOf));
    for (const e of list[kind]) {
      const key = keyOf(e);
      if (seen.has(key)) out.push(`${key}: listed twice in "${kind}"`);
      seen.add(key);
      if (!e.reason?.trim() || !Number.isInteger(e.issue)) out.push(`${key}: needs a reason and an issue number`);
      if (before && !before.has(key)) out.push(`${key}: "${kind}" may only shrink; fix the test or give it a job`);
    }
  }
  return out;
}

/** Files of 20 s or more, in seconds on a CI runner. Only the proportions matter: they spread the shards. */
export const SLOW_FILES: Readonly<Record<string, number>> = {
  'tests/fail-closed/apps-markup.test.ts': 425,
  'packages/cli/test/native-link-builds.test.ts': 341,
  'packages/cli/test/swift-ui-target-dev.test.ts': 314,
  'tests/fail-closed/filter-shadcn.test.ts': 281,
  'tests/fail-closed/apps-first-screen.test.ts': 241,
  'tests/fail-closed/apps-ui.test.ts': 220,
  'tests/fail-closed/renderer-rules.test.ts': 201,
  'packages/cli/test/native-deps.test.ts': 195,
  'tests/fail-closed/app-rules.test.ts': 187,
  'tests/fail-closed/apps-globals.test.ts': 174,
  'tests/aot-check/aot-check.test.ts': 173,
  'packages/cli/test/lazy-chunks.test.ts': 156,
  'tests/fail-closed/first-frame.test.ts': 152,
  'tests/fail-closed/platform-files.test.ts': 141,
  'packages/cli/test/dev-web-changed-files.test.ts': 134,
  'packages/cli/test/native-link-modules.test.ts': 127,
  'tests/fail-closed/renderer-first-screen.test.ts': 119,
  'tests/fail-closed/renderer-output.test.ts': 112,
  'packages/cli/test/dev.test.ts': 90,
  'tests/fail-closed/apps-assets.test.ts': 65,
  'packages/cli/test/symbolication.test.ts': 49,
  'tests/bake-config/bake-config.test.ts': 44,
  'packages/cli/test/screens.test.ts': 41,
  'tests/e2e/streaming-chat/streaming-chat.test.ts': 38,
  'tests/e2e/web-brownfield/web.test.ts': 37,
  'packages/octane/test/pressable-display.web.test.ts': 35,
  'packages/cli/test/web-favicon.test.ts': 35,
  'packages/cli/test/native.test.ts': 34,
  'packages/cli/test/first-screen-bake.test.ts': 32,
  'packages/cli/test/unsupported-noop.test.ts': 27,
  'packages/cli/test/web-prefetch.test.ts': 23,
  'tests/native-modules/custom-view.test.ts': 23,
  'packages/cli/test/export-condition.test.ts': 22,
  'packages/cli/test/native-dev.test.ts': 21,
};

/**
 * Shard `index` of `count` (from 1). Each slow file, slowest first, goes to the shard with the least
 * slow work so far; the other files go round in turn.
 */
export function shardFiles(
  files: readonly string[],
  index: number,
  count: number,
  slow: Readonly<Record<string, number>> = SLOW_FILES,
): string[] {
  if (!Number.isInteger(index) || !Number.isInteger(count) || index < 1 || index > count)
    throw new Error(`shard ${index}/${count}: expected 1/n to n/n`);
  const load = Array.from({ length: count }, () => 0);
  const shardOf = new Map<string, number>();
  for (const file of files.filter((f) => slow[f]).sort((a, b) => slow[b]! - slow[a]!)) {
    const least = load.indexOf(Math.min(...load));
    load[least]! += slow[file]!;
    shardOf.set(file, least);
  }
  let next = 0;
  for (const file of files) if (!shardOf.has(file)) shardOf.set(file, next++ % count);
  return files.filter((file) => shardOf.get(file) === index - 1);
}

export interface FileCounts {
  readonly file: string;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
}

/** The log of what ran: a line per file, sorted by name, then the sum. */
export function countLines(title: string, files: readonly FileCounts[]): string[] {
  const text = (c: Omit<FileCounts, 'file'>) =>
    `${c.passed} passed` + (c.failed ? `, ${c.failed} failed` : '') + (c.skipped ? `, ${c.skipped} skipped` : '');
  const sum = (key: 'passed' | 'failed' | 'skipped') => files.reduce((n, f) => n + f[key], 0);
  const total = { passed: sum('passed'), failed: sum('failed'), skipped: sum('skipped') };
  const sorted = [...files].sort((a, b) => (a.file < b.file ? -1 : 1));
  return [...sorted.map((f) => `  ${f.file}: ${text(f)}`), `${title}: ${files.length} files, ${text(total)}`];
}

export interface TestResult {
  readonly name: string;
  readonly status: 'passed' | 'failed' | 'skipped';
  readonly error?: string;
}

export interface FileResult {
  readonly file: string;
  /** The file itself failed: an import, a hook, or no test in it. */
  readonly failed: boolean;
  readonly tests: readonly TestResult[];
}

/** Compares a finished run with the list: only listed tests may fail, and each of them must. */
export function runProblems(
  selected: readonly string[],
  results: readonly FileResult[],
  failing: readonly FailingTest[],
): string[] {
  if (!selected.length) return ['this run selected no test files'];
  const out: string[] = [];
  const byFile = new Map(results.map((r) => [r.file, r]));
  for (const file of selected) if (!byFile.has(file)) out.push(`${file}: selected, but Vitest did not run it`);
  const wanted = new Set(selected);
  for (const file of byFile.keys())
    if (!wanted.has(file)) out.push(`${file}: ran, but belongs to another job or shard`);
  const listed = new Set(failing.map(keyOf));
  const red = new Set<string>();
  for (const r of results) {
    const names = r.tests.filter((t) => t.status === 'failed').map((t) => t.name);
    if (r.failed && !names.length) names.push(WHOLE_FILE);
    for (const test of names) {
      const key = keyOf({ file: r.file, test });
      red.add(key);
      if (!listed.has(key)) out.push(`${key}: failed`);
    }
  }
  for (const e of failing) {
    if (!wanted.has(e.file) || !byFile.has(e.file)) continue;
    if (red.has(keyOf(e))) {
      const error = byFile.get(e.file)!.tests.find((t) => t.name === e.test)?.error ?? '';
      if (e.error && !error.includes(e.error)) out.push(`${keyOf(e)}: failed for another reason than "${e.error}"`);
      continue;
    }
    const status = byFile.get(e.file)!.tests.find((t) => t.name === e.test)?.status;
    const why =
      status === 'skipped' ? 'was skipped' : status || e.test === WHOLE_FILE ? 'passes now' : 'does not exist';
    out.push(`${keyOf(e)}: ${why}; remove it from ${EXCEPTIONS_PATH}`);
  }
  return out;
}

/** Files of a job that its Vitest runs did not report. */
export function missingRuns(owned: readonly string[], ran: ReadonlySet<string>): string[] {
  // Native files and `node --test` files are not Vitest's.
  return owned.filter((f) => /\.test\.tsx?$/.test(f) && !ran.has(f));
}
