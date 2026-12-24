#!/usr/bin/env node
// A measurement, not for main: which steps of the macOS job `signal-engine-and-rust` can run on Linux, how
// long each takes, and whether every Rust test still runs.
//   node tools/ci-trial.ts run <before|mac|linux> <signal-engine|rust>   times each step, prints the test names
//   node tools/ci-trial.ts compare <before log> <mac log> <linux log>    the names before = mac + linux
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Step {
  readonly label: string;
  readonly cmd: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}
export type Part = 'before' | 'mac' | 'linux';
export type Stage = 'signal-engine' | 'rust';

/** The crates that link the Hermes we ship or are the desktop host. */
const HERMES_CRATES = ['bake-jsi', 'bake-host-gpui'];
/** Only bake-jsi turns this feature on. Without it the URL tests of bake-core are not built. */
const LINUX_FEATURES = ['--features', 'bake-core/url-ffi'];
/** The Vitest files that start a program with the Hermes VM. */
const HERMES_TESTS = [
  'packages/cli/test/first-screen-bake.test.ts',
  'packages/cli/test/lazy-chunks.test.ts',
  'packages/core/src/signal/baked-headless.test.ts',
];
/** Whole steps that need Hermes or the desktop host, by a word of their command. */
const HERMES_STEPS = [
  'bake_headless',
  'tools/bench-build.ts',
  'bake_gpui_check',
  'tools/conformance/',
  'tests/native-programs/',
];

const packages = (args: readonly string[]): string[] => args.filter((_, i) => args[i - 1] === '-p');
const withPackages = (args: readonly string[], keep: (name: string) => boolean): string[] =>
  args.filter((a, i) => (a === '-p' ? keep(args[i + 1]!) : args[i - 1] === '-p' ? keep(a) : true));

/** The steps of one part. `before` is the job as it is, with test names in place of `-q`. */
export function partSteps(steps: readonly Step[], part: Part): Step[] {
  const out: Step[] = [];
  for (const s of steps) {
    const test = s.cmd === 'cargo' && s.args[0] === 'test';
    const step: Step = test ? { ...s, args: s.args.filter((a) => a !== '-q') } : s;
    if (part === 'before') {
      out.push(step);
      continue;
    }
    const mac = part === 'mac';
    if (test && step.args.includes('--workspace')) {
      const rest = step.args.filter((a) => a !== '--workspace');
      const args = mac
        ? [...rest, ...HERMES_CRATES.flatMap((c) => ['-p', c])]
        : [...step.args, ...HERMES_CRATES.flatMap((c) => ['--exclude', c]), ...LINUX_FEATURES];
      out.push({ ...step, args });
    } else if (test) {
      const args = withPackages(step.args, (c) => HERMES_CRATES.includes(c) === mac);
      const features = !mac && packages(args).includes('bake-core') ? LINUX_FEATURES : [];
      if (packages(args).length) out.push({ ...step, args: [...args, ...features] });
    } else if (HERMES_TESTS.some((f) => step.args.includes(f))) {
      const args = step.args.filter((a) => !/\.test\.ts$/.test(a) || HERMES_TESTS.includes(a) === mac);
      // On Linux there is no Hermes host. A test that needs one must fail there, not skip.
      const { BAKE_HEADLESS: _, ...env } = step.env ?? {};
      out.push(mac ? { ...step, args } : { ...step, args, env });
    } else if (packages(step.args).includes('bake-css-lint')) {
      out.push(step); // both parts bundle CSS
    } else if (HERMES_STEPS.some((w) => step.args.some((a) => a.includes(w))) === mac) {
      out.push(step);
    }
  }
  return out;
}

/** The tests a `cargo test` output says passed, as `crate file name`, sorted. Throws when they are not as
 *  many as the output's own totals. */
export function passedTests(output: string): string[] {
  const names: string[] = [];
  let at = '';
  let total = 0;
  for (const line of output.replace(/\u001B\[[0-9;]*m/g, '').split(/\r?\n/)) {
    const run = /^\s*Running (?:unittests )?(\S+) \((.+)\)$/.exec(line);
    const doc = /^\s*Doc-tests (\S+)/.exec(line);
    const ok = /^test (.+) \.\.\. ok$/.exec(line);
    const sum = /^test result: \w+\. (\d+) passed/.exec(line);
    if (run) {
      const path = run[2]!.replaceAll('\\', '/');
      const crate =
        /\/build\/([^/]+)\//.exec(path)?.[1] ??
        path
          .split('/')
          .at(-1)!
          .replace(/-[0-9a-f]+(\.exe)?$/, '');
      at = `${crate} ${run[1]!.replaceAll('\\', '/')}`;
    } else if (doc) at = `${doc[1]!.replaceAll('_', '-')} doc`;
    else if (ok) names.push(`${at} ${ok[1]}`);
    else if (sum) total += Number(sum[1]);
  }
  if (names.length !== total) throw new Error(`read ${names.length} test names, the output counts ${total} passed`);
  return names.sort();
}

const RAN = 'RAN-TEST ';
/** The names that `run` printed, out of a job log, with their stage. */
export const loggedTests = (log: string): string[] =>
  log.split(/\r?\n/).flatMap((l) => (l.includes(RAN) ? [l.slice(l.indexOf(RAN) + RAN.length)] : []));

/** What is in one list and not in the other; a name that is there twice counts twice. */
export function difference(before: readonly string[], after: readonly string[]): { lost: string[]; added: string[] } {
  const left = new Map<string, number>();
  for (const n of before) left.set(n, (left.get(n) ?? 0) + 1);
  const added: string[] = [];
  for (const n of after) {
    const c = left.get(n) ?? 0;
    if (c) left.set(n, c - 1);
    else added.push(n);
  }
  return { lost: [...left].flatMap(([n, c]) => Array<string>(c).fill(n)).sort(), added: added.sort() };
}

/** What the log says about a finished step. Output that cannot be read fails this step, never the whole stage. */
export function stepReport(
  stage: Stage,
  step: Step,
  ran: { status: number | null; seconds: string; output: string; error?: string },
): { ok: boolean; lines: string[] } {
  const { status, seconds, output } = ran;
  const head = (result: string) => [
    `STEP ${result} ${seconds} s  ${stage}: ${step.label}`,
    `  $ ${step.cmd} ${step.args.join(' ')}`,
  ];
  const failed = (why?: string) => ({
    ok: false,
    lines: [...head('FAILED'), ...(why ? [why] : []), output.slice(-60_000)],
  });
  if (status !== 0) return failed(ran.error);
  if (step.cmd !== 'cargo' || step.args[0] !== 'test') return { ok: true, lines: head('ok') };
  let names: string[];
  try {
    names = passedTests(output);
  } catch (e) {
    return failed(e instanceof Error ? e.message : String(e));
  }
  return {
    ok: true,
    lines: [
      ...head('ok'),
      ...names.map((n) => `${RAN}${stage} ${n}`),
      ...output.split('\n').filter((l) => /^\s*Finished /.test(l)),
      `TESTS ${names.length} passed  ${stage}: ${step.label}`,
    ],
  };
}

function run(part: Part, stage: Stage): void {
  const repo = resolve(fileURLToPath(import.meta.url), '../..');
  const dir = mkdtempSync(join(tmpdir(), 'bake-ci-trial-'));
  const list = join(dir, 'steps.json');
  // The macOS list on every system: Linux has no native programs step of its own.
  const print = ['tools/check.ts', '--full', '--platform', 'darwin', '--print-steps', list];
  if (spawnSync(process.execPath, print, { cwd: repo, stdio: 'inherit' }).status !== 0) process.exit(1);
  const steps = (JSON.parse(readFileSync(list, 'utf8')) as Record<Stage, Step[]>)[stage];
  let failed = 0;
  for (const s of partSteps(steps, part)) {
    const file = join(dir, 'step.log');
    // One file for both streams: cargo names the test program on stderr, the tests on stdout.
    const fd = openSync(file, 'w');
    const from = performance.now();
    const r = spawnSync(s.cmd, s.args, { cwd: repo, env: { ...process.env, ...s.env }, stdio: ['ignore', fd, fd] });
    const seconds = ((performance.now() - from) / 1000).toFixed(1);
    closeSync(fd);
    const output = readFileSync(file, 'utf8');
    const report = stepReport(stage, s, { status: r.status, seconds, output, error: r.error?.message });
    console.log(report.lines.join('\n'));
    if (!report.ok) failed++;
  }
  rmSync(dir, { recursive: true, force: true });
  // Every step runs, also after a failure: one trial shows all that is wrong.
  // Not process.exit(): on a pipe it drops what is still to be written, and CI saw only the first 64 KB.
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === 'run' && ['before', 'mac', 'linux'].includes(rest[0]!) && ['signal-engine', 'rust'].includes(rest[1]!))
    run(rest[0] as Part, rest[1] as Stage);
  else if (mode === 'compare' && rest.length === 3) {
    const [before, mac, linux] = rest.map((f) => loggedTests(readFileSync(f, 'utf8')));
    const { lost, added } = difference(before!, [...mac!, ...linux!]);
    for (const n of lost) console.log(`lost   ${n}`);
    for (const n of added) console.log(`added  ${n}`);
    console.log(
      `before ${before!.length} = mac ${mac!.length} + linux ${linux!.length}: lost ${lost.length}, added ${added.length}`,
    );
    process.exitCode = !before!.length || lost.length || added.length ? 1 : 0;
  } else {
    console.error('usage: ci-trial.ts run <before|mac|linux> <signal-engine|rust> | compare <before> <mac> <linux>');
    process.exit(2);
  }
}
