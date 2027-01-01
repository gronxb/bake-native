// Which CI job runs which test file. Pure: files, blobs and stage steps come in as arguments
// (tools/ci-tests-cli.ts reads them).
//
// A TypeScript or JavaScript test belongs to the first job whose `pnpm check` stages name it. Every
// other one belongs to `unit-tests`, so a new test file runs without being named anywhere. Swift and
// Kotlin tests belong to the job whose build picks up their directory, Rust tests to the job whose
// `cargo test` compiles them (manifest, module tree, `cfg`). A test file that belongs to no job is an
// error unless tools/ci-test-exceptions.json gives the command that runs it, or says that nothing does.
// Two groups run by hand and never count as run by CI: the Android tests that need a device
// (tools/android-device-tests/) and the E2E specs, which belong to a registered E2E config.
// The files of ALSO_ON_LINUX run in a macOS job and in `unit-tests`.
import { posix } from 'node:path';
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
  readonly platform: 'linux' | 'darwin' | 'win32';
  /** `pnpm check --only <stages>` in its workflow: parity.yml, or macos.yml on a Mac. */
  readonly stages: readonly string[];
  /** Test files that the Swift and Gradle commands of its stages build and run. */
  readonly native: readonly RegExp[];
  /** Test files that its workflow runs with tools/registry-module-tests.ts. No stage starts that script for them. */
  readonly modules?: RegExp;
  /** `cargo test` commands of the workflow itself. Those of the stages come from the stages. */
  readonly cargo?: readonly string[];
}

export const CI_JOBS: readonly CiJob[] = [
  {
    name: 'js-and-rules',
    platform: 'linux',
    stages: ['rules', 'deps', 'names', 'typecheck', 'brownfield', 'react', 'swift-api', 'e2e-helpers', 'licenses'],
    native: [],
  },
  {
    name: 'android',
    platform: 'linux',
    stages: ['android-host', 'android-api', 'kotlin-api'],
    cargo: [
      'cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-host-android --lib --no-default-features --features jvm-test -- host_jni::jvm_test::live_document_commit_direct_writes_and_generational_event_round_trip --exact --show-output',
    ],
    native: [/^native\/android\/bakenative\/src\/test\//],
  },
  // Beside `android`, which is the longest Linux job.
  {
    name: 'android-modules',
    platform: 'linux',
    stages: ['android-modules'],
    native: [
      /^native\/android\/bakenative-demo\/src\/test\//,
      /^examples\/android-brownfield\/app\/src\/test(?:Debug)?\//,
      // The registry modules, and their tests in a real root.
      /^registry\/modules\/[\w-]+\/\w+Test\.kt$/,
      /^native\/android\/registry-modules\/root-tests\//,
    ],
  },
  {
    name: 'web-and-docs',
    platform: 'linux',
    stages: ['web-virtual', 'docs'],
    native: [],
  },
  {
    name: 'signal-engine-and-rust',
    platform: 'darwin',
    stages: ['signal-engine', 'rust'],
    // It shows a window, so no stage runs it on a person's computer.
    cargo: [
      'cargo test --locked --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --test text_lines_paint',
    ],
    native: [],
  },
  {
    name: 'apple-host',
    platform: 'darwin',
    stages: ['apple-host', 'apple-text'],
    native: [/^native\/uikit-tests\//, /^native\/rust\/apple\/Tests\//],
    modules: /^registry\/modules\/[\w-]+\/\w+Tests\.swift$/,
  },
  // Last: it owns only what no Mac runs.
  {
    name: 'windows',
    platform: 'win32',
    stages: [],
    cargo: [
      'cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-text-windows',
      'cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-host-gpui',
      // Without this feature cargo leaves the file out.
      'cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-host-gpui --features layout-dump --test blurred_text',
    ],
    native: [],
    modules: /^registry\/modules\/[\w-]+\/\w+\.rs$/,
  },
];

export interface OnlyInCi {
  readonly files: RegExp;
  readonly reason: string;
}

/** The Swift, Kotlin and Rust tests that a CI job runs and no stage of `pnpm check`, on any system. */
export const ONLY_IN_CI: readonly OnlyInCi[] = [
  {
    files: /^registry\/modules\/[\w-]+\/\w+Tests\.swift$/,
    reason:
      'the modules are in no Swift package of the repository: tools/registry-module-tests.ts --target mac writes one and builds it, 72 s on GitHub',
  },
  {
    files: /^registry\/modules\/[\w-]+\/\w+\.rs$/,
    reason:
      'the modules are in no Cargo workspace: tools/registry-module-tests.ts --target windows writes a package, and only Windows runs all of it',
  },
  {
    files: /\/bake-host-gpui\/tests\/blurred_text\.rs$/,
    reason: 'it needs the feature layout-dump, which counts what is drawn and is off in the workspace build',
  },
  {
    files: /\/bake-host-gpui\/tests\/text_lines_paint\.rs$/,
    reason: 'it shows a window on the screen of the computer and takes a picture of it',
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
const PYTHON_TEST = /(?:^|\/)test_\w+\.py$/;
const E2E_SPEC = /\.e2e\.ts$/;
/** The files that Vitest collects. */
const VITEST_FILE = /\.test\.tsx?$/;

/** Files that look like tests of this repository and are not. */
const NOT_OUR_TESTS: readonly RegExp[] = [
  /^packages\/cli\/templates\//, // `bake module` writes these into an app
  /\/BakeViewHitTest\.kt$/, // hit testing
];

export const isJsTest = (file: string): boolean => JS_TEST.test(file);

/** Every test file among the tracked `files`; `rustTests` are the .rs files with a `#[test]` and the Cargo test targets. */
export function testFiles(files: readonly string[], rustTests: readonly string[]): string[] {
  const found = files.filter((f) => [JS_TEST, NATIVE_TEST, PYTHON_TEST, E2E_SPEC].some((r) => r.test(f)));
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
  /** Copies of a registry module's test in an app, each with the registry's own file: that one counts. */
  readonly copies: ReadonlyMap<string, string>;
  /** Run by hand on an Android device, not by CI. */
  readonly device: readonly string[];
  /** Run by hand with a registered E2E config, not by CI. */
  readonly e2e: readonly string[];
  readonly unowned: readonly string[];
}

/** What file names alone do not tell. */
export interface Found {
  /** The Rust files whose tests each job compiles and runs (tools/ci-tests-cargo.ts). */
  readonly rust: ReadonlyMap<string, ReadonlySet<string>>;
  /** The globs of the registered E2E configs (`e2eGlobs`). */
  readonly e2e: readonly RegExp[];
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
  { rust, e2e: specs }: Found = { rust: new Map(), e2e: [] },
): Assignment {
  const jobs = new Map<string, string[]>([...ciJobs.map((j) => j.name), UNIT_JOB].map((name) => [name, []]));
  const filters = ciJobs.map((job) => {
    const steps = stepsOf(job);
    const unknown = job.stages.filter((id) => !steps[id]);
    if (unknown.length) throw new Error(`${job.name}: tools/check.ts has no stage ${unknown.join(', ')}`);
    return job.stages.flatMap((id) => steps[id]!.flatMap((s) => testFilters(s) ?? []));
  });
  const registry = new Map(files.filter((f) => f.startsWith('registry/')).map((f) => [blobOf.get(f), f]));
  const shared: string[] = [];
  const copies = new Map<string, string>();
  const device: string[] = [];
  const e2e: string[] = [];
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
    const job = ciJobs.find(
      (j) => j.native.some((r) => r.test(file)) || j.modules?.test(file) || rust.get(j.name)?.has(file),
    );
    if (job) jobs.get(job.name)!.push(file);
    else if (E2E_SPEC.test(file)) (specs.some((glob) => glob.test(file)) ? e2e : unowned).push(file);
    else if (isDeviceTest(file)) device.push(file);
    else if (!file.startsWith('registry/') && registry.has(blobOf.get(file)))
      copies.set(file, registry.get(blobOf.get(file))!);
    else unowned.push(file);
  }
  return { jobs, shared, copies, device, e2e, unowned };
}

/** The changed test files that no Linux job runs, or that Linux runs in part: a line each, for a person to read. */
export function notOnLinux(
  changed: readonly string[],
  a: Assignment,
  ciJobs: readonly CiJob[] = CI_JOBS,
  also: Readonly<Record<string, SharedTest>> = ALSO_ON_LINUX,
  byHand: readonly RunByHand[] = [],
): string[] {
  const where = new Map<string, string>();
  for (const f of a.unowned) where.set(f, 'in no CI job');
  for (const f of a.device) where.set(f, 'only by hand, on an Android device');
  for (const f of a.e2e) where.set(f, 'only by hand, with its E2E config');
  for (const { name, platform } of ciJobs)
    if (platform !== 'linux')
      for (const f of a.jobs.get(name) ?? [])
        where.set(f, `only in ${name} (${platform === 'darwin' ? 'macOS' : 'Windows, before the merge'})`);
  for (const f of a.shared) {
    const missing = also[f]?.notOnLinux;
    if (missing) where.set(f, `on Linux in part: ${missing}`);
    else where.delete(f);
  }
  for (const { file, command } of byHand) where.set(file, `only by hand: ${command}`);
  for (const [copy, own] of a.copies)
    where.set(copy, `a copy of ${own}; its original runs ${where.get(own) ?? 'in a Linux job'}`);
  return [...new Set(changed)]
    .filter((f) => where.has(f))
    .sort()
    .map((f) => `${f}: ${where.get(f)}`);
}

/**
 * The Swift, Kotlin and Rust tests of a CI job that no stage runs must be in `list`, and no other file.
 * `staged`: the Rust files that the stages run, each on its own system.
 */
export function onlyInCiProblems(
  a: Assignment,
  staged: ReadonlySet<string>,
  ciJobs: readonly CiJob[] = CI_JOBS,
  list: readonly OnlyInCi[] = ONLY_IN_CI,
): string[] {
  const out: string[] = [];
  const used = new Set<OnlyInCi>();
  for (const job of ciJobs)
    for (const file of a.jobs.get(job.name) ?? []) {
      if (isJsTest(file)) continue;
      const entry = list.find((e) => e.files.test(file));
      if (entry) used.add(entry);
      const inStage = staged.has(file) || job.native.some((r) => r.test(file));
      if (inStage && entry) out.push(`${file}: a stage runs it, so ONLY_IN_CI must not name it`);
      if (!inStage && !entry) out.push(`${file}: no stage runs it; add it to one, or to ONLY_IN_CI with the reason`);
    }
  for (const e of list) if (!used.has(e)) out.push(`ONLY_IN_CI: no test file matches ${e.files}`);
  return out;
}

/** The stages as they are on `platform`; on any other system those of Linux. */
export const stepsOn = (steps: Readonly<Record<CiJob['platform'], StageSteps>>, platform: string): StageSteps =>
  Object.hasOwn(steps, platform) ? steps[platform as CiJob['platform']] : steps.linux;

/** The changed Vitest files that no stage of this computer names: what a person types to run each. */
export function withoutLocalStage(changed: readonly string[], files: readonly string[], local: StageSteps): string[] {
  const named = Object.values(local).flatMap((steps) => steps.flatMap((s) => testFilters(s) ?? []));
  const tests = new Set(files);
  return [...new Set(changed)]
    .filter((f) => VITEST_FILE.test(f) && tests.has(f) && !named.some((n) => f.includes(n)))
    .sort()
    .map((f) => `${f}: no local stage runs it. Run: pnpm exec vitest run ${f}`);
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

/** A file that no CI job runs, with what a person types at the repository root to run it. */
export interface RunByHand extends FileWithoutJob {
  readonly command: string;
}

export interface Exceptions {
  readonly failing: readonly FailingTest[];
  /** Nothing runs these, not even a command. */
  readonly noJob: readonly FileWithoutJob[];
  readonly byHand: readonly RunByHand[];
}

const PROGRAMS = new Set(['cargo', 'gh', 'node', 'pnpm', 'python3', 'sh', 'swift']);

/** Why `command` cannot be typed at the repository root, or null. `exists` knows the tracked files and folders. */
export function commandProblem(command: string, exists: (path: string) => boolean): string | null {
  if (/[^\w\s./:=@-]/.test(command)) return 'needs a plain command, without shell syntax';
  const [program, ...words] = command.trim().split(/\s+/);
  if (!PROGRAMS.has(program!)) return `"${program}" is not a program that runs tests here`;
  const paths = words.filter((w) => w.includes('/'));
  if (!paths.length) return 'its command names no file of the repository';
  const gone = paths.find((path) => !exists(path));
  return gone ? `its command names ${gone}, which does not exist` : null;
}

const keyOf = (e: { file: string; test?: string }): string => (e.test === undefined ? e.file : `${e.file} > ${e.test}`);

/** Problems of the exceptions list and the assignment, one line each. `base` is the list on main. */
export function assignmentProblems(
  a: Assignment,
  list: Exceptions,
  base: Pick<Exceptions, 'failing' | 'noJob'> | null,
  also: Readonly<Record<string, SharedTest>> = {},
  exists: (path: string) => boolean = () => true,
): string[] {
  const out: string[] = [];
  const shared = new Set(a.shared);
  for (const f of Object.keys(also))
    if (!shared.has(f)) out.push(`${f}: remove it from ALSO_ON_LINUX, no macOS job runs it or the file is gone`);
  const noJob = new Set(list.noJob.map((e) => e.file));
  const byHand = new Set(list.byHand.map((e) => e.file));
  for (const f of a.unowned)
    if (!noJob.has(f) && !byHand.has(f))
      out.push(`${f}: ${E2E_SPEC.test(f) ? 'no registered E2E config collects it' : 'no CI job runs this test file'}`);
  const unowned = new Set(a.unowned);
  for (const e of list.noJob)
    if (!unowned.has(e.file)) out.push(`${e.file}: remove it from "noJob", a job runs it or the file is gone`);
  // Which Vitest files skip every test is known only after a run (`skippedFiles`).
  const vitest = new Set([...a.jobs.values()].flat().filter((f) => VITEST_FILE.test(f)));
  for (const e of list.byHand) {
    if (noJob.has(e.file)) out.push(`${e.file}: listed in "noJob" and in "byHand"`);
    if (!unowned.has(e.file) && !vitest.has(e.file))
      out.push(`${e.file}: remove it from "byHand", a job runs it or the file is gone`);
    const problem = e.command?.trim() && commandProblem(e.command, exists);
    if (problem) out.push(`${e.file}: ${problem}`);
  }
  const unit = new Set(a.jobs.get(UNIT_JOB));
  for (const e of list.failing)
    if (!unit.has(e.file)) out.push(`${keyOf(e)}: remove it from "failing", ${UNIT_JOB} does not run this file`);
  for (const e of list.byHand) if (!e.command?.trim()) out.push(`${e.file}: needs a command`);
  for (const kind of ['failing', 'noJob', 'byHand'] as const) {
    const seen = new Set<string>();
    // "byHand" may grow: a test can need what no CI job has.
    const before = base && kind !== 'byHand' ? new Set(base[kind].map(keyOf)) : null;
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
  'packages/cli/test/swift-ui-target-dev.test.ts': 685,
  'tests/fail-closed/apps-markup.test.ts': 425,
  'packages/cli/test/native-link-builds.test.ts': 341,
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

/** The files that ran no test: an error for each that "byHand" does not list, and for each listed one that did run. */
export function skippedFiles(ran: readonly FileCounts[], byHand: readonly RunByHand[]): string[] {
  const listed = new Set(byHand.map((e) => e.file));
  // A job can report a file more than once; one run with a test is enough.
  const active = new Set(ran.filter((c) => c.passed + c.failed > 0).map((c) => c.file));
  const skipped = new Set(ran.filter((c) => c.skipped > 0 && !active.has(c.file)).map((c) => c.file));
  return [
    ...[...skipped].filter((f) => !listed.has(f)).map((f) => `${f}: every test was skipped, so nothing ran it`),
    ...[...active].filter((f) => listed.has(f)).map((f) => `${f}: runs now; remove it from "byHand"`),
  ];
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
  return owned.filter((f) => VITEST_FILE.test(f) && !ran.has(f));
}

/** The `tests` globs of an E2E config as patterns on repository paths. Refuses a list it cannot read in full. */
export function e2eGlobs(config: string, text: string): RegExp[] {
  const code = text.replace(/^\s*\/\/.*$/gm, '');
  // The model QA tests join the list only when their variable is set.
  const list = /\btests(?: =|:) \[((?:[^[\]]|\[[^[\]]*\])*)\]/
    .exec(code)?.[1]!
    .replace(/\.\.\.\(process\.env\.\w+ === '1' \? \[([^[\]]*)\] : \[\]\)/g, '$1');
  const globs = [...(list ?? '').matchAll(/'([^']*)'/g)].map((m) => m[1]!);
  const rest = (list ?? '').replace(/'[^']*'/g, '').replace(/[\s,]/g, '');
  if (!globs.length || rest || globs.some((g) => !/^[\w./*-]+\.e2e\.ts$/.test(g)))
    throw new Error(`${config}: cannot read its list of tests`);
  const wild: Record<string, string> = { '**/': '(?:.*/)?', '*': '[^/]*', '.': '\\.' };
  return globs.map(
    (g) => new RegExp(`^${posix.join(posix.dirname(config), g).replace(/\*\*\/|\*|\./g, (m) => wild[m]!)}$`),
  );
}
