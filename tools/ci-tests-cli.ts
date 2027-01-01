#!/usr/bin/env node
// The CI side of tools/ci-tests.ts:
//   node tools/ci-tests-cli.ts check                every test file has a job or an entry in the exceptions list
//   node tools/ci-tests-cli.ts not-on-linux         changed test files that no Linux job runs; never fails
//   node tools/ci-tests-cli.ts run --shard 1/4      runs that part of the `unit-tests` job
//   node tools/ci-tests-cli.ts counts --job <name>  what the job's Vitest runs did ($BAKE_TEST_COUNTS)
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import {
  ALSO_ON_LINUX,
  assignmentProblems,
  assignTests,
  CI_JOBS,
  countLines,
  e2eGlobs,
  EXCEPTIONS_PATH,
  missingRuns,
  notOnLinux,
  onlyInCiProblems,
  runProblems,
  shardFiles,
  skippedFiles,
  stepsOn,
  testFiles,
  UNIT_JOB,
  withoutLocalStage,
  type CiJob,
  type CiStep,
  type Exceptions,
  type FileCounts,
  type FileResult,
  type StageSteps,
} from './ci-tests.ts';
import { cargoTargets, parseToml, rustFilesRun, rustTokens } from './ci-tests-cargo.ts';
import { E2E_CONFIG, PIPELINE_CONFIGS } from './check-repo-rules.ts';
import { listProblems, RUNNER, SHARED, testNames } from './android-device-tests/list.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: 'string', default: process.env.BAKE_CHECK_BASE || 'origin/main' },
    job: { type: 'string' },
    shard: { type: 'string', default: '1/1' },
  },
});

const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });

function withTempDir<T>(use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'bake-ci-tests-'));
  try {
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The stages of tools/check.ts as they are on `platform`. */
function stageSteps(platform: string): StageSteps {
  return withTempDir((dir) => {
    const file = join(dir, 'steps.json');
    const args = ['tools/check.ts', '--full', '--platform', platform, '--print-steps', file];
    const r = spawnSync(process.execPath, args, { cwd: repo, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`tools/check.ts --print-steps failed:\n${r.stdout}${r.stderr}`);
    return JSON.parse(readFileSync(file, 'utf8')) as StageSteps;
  });
}

function assignment() {
  const blobs = new Map<string, string>();
  for (const line of git('ls-files', '-s', '-z').split('\0').filter(Boolean)) {
    const [meta, file] = line.split('\t') as [string, string];
    blobs.set(file, meta.split(' ')[1]!);
  }
  const tracked = [...blobs.keys()];
  const platforms = [...new Set(CI_JOBS.map((job) => job.platform))];
  const steps = Object.fromEntries(platforms.map((p) => [p, stageSteps(p)])) as Record<CiJob['platform'], StageSteps>;
  const { tests, run, staged } = rustTests(tracked, steps);
  const files = testFiles(tracked, tests);
  const e2e = [E2E_CONFIG, ...PIPELINE_CONFIGS.keys()].flatMap((config) => e2eGlobs(config, read(config)));
  return {
    tracked,
    steps,
    files,
    staged,
    ...assignTests(files, blobs, (job) => steps[job.platform], CI_JOBS, ALSO_ON_LINUX, { rust: run, e2e }),
  };
}

const read = (file: string): string => readFileSync(join(repo, file), 'utf8');

/** The Rust files with a test, the Cargo test targets, and which of them each job compiles and runs. */
function rustTests(tracked: readonly string[], steps: Record<CiJob['platform'], StageSteps>) {
  const marked = git('grep', '--cached', '-lE', '#\\[([a-z_]+::)*test[](]', '--', '*.rs').split('\n').filter(Boolean);
  const rust = tracked.filter((f) => f.endsWith('.rs'));
  // The templates are not packages yet: `bake` fills in their names.
  const paths = tracked.filter((f) => /(?:^|\/)Cargo\.toml$/.test(f) && !f.includes('/templates/'));
  const manifests = new Map(paths.map((path) => [path, parseToml(path, read(path))]));
  const targets = [...manifests].flatMap(([path, toml]) => cargoTargets(path, toml, rust));
  const known = new Set(rust);
  const tokens = new Map<string, string[]>();
  const sources = {
    has: (file: string) => known.has(file),
    tokens: (file: string) => tokens.get(file) ?? tokens.set(file, rustTokens(read(file))).get(file)!,
  };
  const cargoOf = (list: readonly CiStep[]) =>
    list
      .filter(({ cmd, args }) => cmd === 'cargo' && args[0] === 'test')
      .map(({ args }) => args.map((a) => (a.startsWith(repo) ? relative(repo, a).replaceAll('\\', '/') : a)));
  const filesOf = (commands: readonly string[][], platform: CiJob['platform']) =>
    commands.flatMap((args) => [...rustFilesRun(args, platform, manifests, rust, sources)]);
  const run = new Map<string, Set<string>>();
  for (const job of CI_JOBS) {
    const own = (job.cargo ?? []).map((command) => command.split(' ').slice(1));
    const ofStages = cargoOf(job.stages.flatMap((id) => steps[job.platform][id] ?? []));
    run.set(job.name, new Set(filesOf([...own, ...ofStages], job.platform)));
  }
  const staged = new Set(
    Object.entries(steps).flatMap(([platform, stages]) =>
      filesOf(cargoOf(Object.values(stages).flat()), platform as CiJob['platform']),
    ),
  );
  return { tests: [...marked, ...targets.filter((t) => t.kind === 'test').map((t) => t.path)], run, staged };
}

const exceptions = (): Exceptions => JSON.parse(readFileSync(join(repo, EXCEPTIONS_PATH), 'utf8')) as Exceptions;

/** The list at the merge base with main; null in the change that adds the list. */
function baseExceptions(): Exceptions | null {
  const mergeBase = git('merge-base', 'HEAD', o.base).trim();
  if (!git('ls-tree', '--name-only', mergeBase, EXCEPTIONS_PATH).trim()) return null;
  return JSON.parse(git('show', `${mergeBase}:${EXCEPTIONS_PATH}`)) as Exceptions;
}

function finish(problems: readonly string[], ok: string): void {
  for (const p of problems) console.error(`✗ ${p}`);
  if (problems.length) process.exitCode = 1;
  else console.log(`✓ ${ok}`);
}

function check(): void {
  const a = assignment();
  const list = exceptions();
  // A Vitest file that skips every test is in a job and still runs by hand only.
  const byHand = new Set(list.byHand.map((e) => e.file));
  const rows: [string, number][] = [...a.jobs].map(([job, files]) => [job, files.filter((f) => !byHand.has(f)).length]);
  rows.push(['copies of registry tests', a.copies.size]);
  rows.push([`run by hand on a device, NOT by CI: ${RUNNER}, ${testNames().length} tests`, a.device.length]);
  rows.push(['run by hand with a registered E2E config, NOT by CI', a.e2e.length]);
  const files = new Set(a.files);
  rows.push([
    `run by hand, NOT by CI: the commands in ${EXCEPTIONS_PATH}`,
    [...byHand].filter((f) => files.has(f)).length,
  ]);
  rows.push(['run by nothing', a.unowned.filter((f) => !byHand.has(f)).length]);
  rows.push(['in two jobs, macOS and Linux: counted once', -a.shared.length]);
  const sum = rows.reduce((n, [, count]) => n + count, 0);
  for (const [name, count] of rows) console.log(`${String(count).padStart(5)}  ${name}`);
  console.log(`${String(sum).padStart(5)}  sum; tracked test files: ${a.files.length}`);
  // tools/check.ts prints the lines of a green stage that start with this word.
  for (const line of withoutLocalStage(changedFiles(), a.files, stepsOn(a.steps, process.platform)))
    console.log(`SKIPPED ${line}`);
  const exists = (path: string) => a.tracked.some((f) => f === path || f.startsWith(`${path.replace(/\/$/, '')}/`));
  const problems = assignmentProblems(a, list, baseExceptions(), ALSO_ON_LINUX, exists);
  problems.push(...onlyInCiProblems(a, a.staged));
  const texts = (files: readonly string[]) => new Map(files.map((f) => [f, read(f)]));
  const shared = git('ls-files', '-z', '--', SHARED).split('\0').filter(Boolean);
  problems.push(...listProblems(texts(a.device), undefined, texts(shared)));
  if (sum !== a.files.length) problems.push(`the jobs hold ${sum} files, the repository ${a.files.length}`);
  finish(problems, `every test file has a job, is run by hand or has a reason (${list.failing.length} known failures)`);
}

function changedFiles(): string[] {
  const mergeBase = git('merge-base', 'HEAD', o.base).trim();
  return git('diff', '--name-only', '--no-renames', '-z', mergeBase).split('\0').filter(Boolean);
}

/** A list for the reader. A failure to make it is printed and fails nothing. */
function printNotOnLinux(): void {
  let text: string;
  try {
    const found = notOnLinux(changedFiles(), assignment(), CI_JOBS, ALSO_ON_LINUX, exceptions().byHand);
    text = `Changed test files that no Linux job runs: ${found.length || 'none'}\n${found.map((l) => `- ${l}\n`).join('')}`;
  } catch (e) {
    text = `Changed test files that no Linux job runs: unknown (${(e as Error).message.split('\n')[0]})\n`;
  }
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}

interface JsonReport {
  testResults: {
    name: string;
    status: string;
    assertionResults: { ancestorTitles: string[]; title: string; status: string; failureMessages?: string[] }[];
  }[];
}

function readReport(file: string): FileResult[] {
  if (!existsSync(file)) return [];
  const report = JSON.parse(readFileSync(file, 'utf8')) as JsonReport;
  return report.testResults.map((r) => ({
    file: relative(repo, r.name).replaceAll('\\', '/'),
    failed: r.status === 'failed',
    tests: r.assertionResults.map((t) => ({
      name: [...t.ancestorTitles, t.title].join(' > '),
      status: t.status === 'passed' || t.status === 'failed' ? t.status : 'skipped',
      error: stripVTControlCharacters((t.failureMessages ?? []).join('\n')),
    })),
  }));
}

function run(): void {
  const [index, count] = o.shard.split('/').map(Number) as [number, number];
  const selected = shardFiles(assignment().jobs.get(UNIT_JOB)!, index, count);
  // Vitest with no names would run every file.
  if (!selected.length) return finish(runProblems(selected, [], []), '');
  const results = withTempDir((dir) => {
    const report = join(dir, 'report.json');
    const reporters = ['default', ...(process.env.GITHUB_ACTIONS ? ['github-actions'] : []), 'json'];
    const args = [
      join(repo, 'node_modules/vitest/vitest.mjs'),
      'run',
      ...selected,
      // A CI runner has 4 CPUs, and one `bake build` uses them all. With 4 files at a time the same
      // build took 2 to 3 times as long and hit its limit.
      '--maxWorkers=2',
      ...reporters.map((r) => `--reporter=${r}`),
      `--outputFile.json=${report}`,
    ];
    const r = spawnSync(process.execPath, args, { cwd: repo, stdio: 'inherit' });
    if (r.error) throw r.error;
    return readReport(report);
  });
  const files = results.map(({ file, tests }) => {
    const of = (status: string) => tests.filter((t) => t.status === status).length;
    return { file, passed: of('passed'), failed: of('failed'), skipped: of('skipped') };
  });
  console.log(countLines(`${UNIT_JOB} ${o.shard}`, files).join('\n'));
  for (const r of results)
    for (const t of r.tests) if (t.status === 'skipped') console.log(`  skipped: ${r.file} > ${t.name}`);
  const { failing, byHand } = exceptions();
  finish([...runProblems(selected, results, failing), ...skippedFiles(files, byHand)], 'only the listed tests fail');
}

function counts(): void {
  const owned = assignment().jobs.get(o.job ?? '');
  if (!owned) throw new Error(`--job ${o.job}: not a job in tools/ci-tests.ts`);
  const file = process.env.BAKE_TEST_COUNTS;
  const lines = file && existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [];
  const all = lines.map((l) => JSON.parse(l) as FileCounts);
  const ran = new Map(all.map((r) => [r.file, r]));
  console.log(countLines(`${o.job} (owns ${owned.length} test files), Vitest`, [...ran.values()]).join('\n'));
  finish(
    [
      ...missingRuns(owned, new Set(ran.keys())).map((f) => `${f}: belongs to ${o.job}, but no Vitest run reported it`),
      ...skippedFiles(all, exceptions().byHand),
    ],
    'every Vitest file of this job ran',
  );
}

const command = { check, run, counts, 'not-on-linux': printNotOnLinux }[positionals[0] as 'check'];
if (!command)
  throw new Error('usage: node tools/ci-tests-cli.ts check | not-on-linux | run --shard <i>/<n> | counts --job <name>');
try {
  command();
} catch (e) {
  finish([(e as Error).message], '');
}
