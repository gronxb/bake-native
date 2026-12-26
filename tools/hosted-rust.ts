// Only for one hosted run, not for main: Rust tests at a commit of their own, each step with its expected result.
//   node hosted-rust.ts <plan.json> <name of the step>
// Green only when exactly the expected tests failed and all of `passed` ran and passed. A compile error is no "expected red".
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Step {
  readonly commit: string;
  /** What comes after `cargo test --manifest-path native/rust/Cargo.toml`. */
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  /** Exactly these tests fail, by the end of their name. */
  readonly failed: readonly string[];
  /** These ran and passed. */
  readonly passed: readonly string[];
  /** The number of passed tests of all programs together. */
  readonly count?: number;
  /** Texts that the log has, and texts that it must not have. */
  readonly has?: readonly string[];
  readonly hasNot?: readonly string[];
  /** First ask cargo for the list of the tests, without `env`, and compare it with what ran. The list has these texts. */
  readonly listHas?: readonly string[];
}

/** The tests of cargo's own list that did not run, or ran and are not on it. */
export function lost(list: string, log: string): string[] {
  const count = new Map<string, number>();
  const add = (name: string, by: number) => count.set(name, (count.get(name) ?? 0) + by);
  for (const [, name] of list.matchAll(/^(\S+): test$/gm)) add(name!, 1);
  if (!count.size) return ['cargo listed no test'];
  for (const [, name] of log.matchAll(/^test (\S+)(?: - should panic)? \.\.\. (?:ok|FAILED|ignored)/gm)) add(name!, -1);
  return [...count].flatMap(([name, n]) =>
    n > 0 ? [`${name} is on the list and did not run`] : n < 0 ? [`${name} ran and is not on the list`] : [],
  );
}

/** What differs from the expected result. Empty: exactly that was counted. */
export function differences(log: string, status: number | null, step: Step): string[] {
  const broken = /^error(?:\[E\d+\])?: .*(?:could not compile|cannot find|mismatched).*$/m.exec(log)?.[0];
  if (broken) return [`the build failed: ${broken}`];
  const results = [...log.matchAll(/^test (\S+)(?: - should panic)? \.\.\. (ok|FAILED|ignored)/gm)];
  if (!results.length) return [`no test ran (cargo ended with ${status})`];
  const found: string[] = [];
  const failed = results.filter(([, , result]) => result === 'FAILED').map(([, name]) => name!);
  const is = (name: string, end: string) => name === end || name.endsWith(`::${end}`);
  for (const end of step.failed) if (!failed.some((name) => is(name, end))) found.push(`${end} did not fail`);
  for (const name of failed)
    if (!step.failed.some((end) => is(name, end))) found.push(`${name} failed, and nobody expected it`);
  for (const end of step.passed)
    if (!results.some(([, name, result]) => is(name!, end) && result === 'ok'))
      found.push(`${end} did not run and pass`);
  const sum = [...log.matchAll(/^test result: \w+\. (\d+) passed;/gm)].reduce((all, [, n]) => all + Number(n), 0);
  if (step.count !== undefined && sum !== step.count) found.push(`${sum} tests passed, expected ${step.count}`);
  for (const text of step.has ?? []) if (!log.includes(text)) found.push(`the log does not have: ${text}`);
  for (const text of step.hasNot ?? []) if (log.includes(text)) found.push(`the log has: ${text}`);
  if ((status !== 0) !== step.failed.length > 0) found.push(`cargo ended with ${status}`);
  return found;
}

function run(command: string, args: readonly string[]): void {
  console.log(`$ ${command} ${args.join(' ')}`);
  if (spawnSync(command, args, { stdio: 'inherit' }).status !== 0) {
    console.error(`::error::setup failed, no test ran: ${command}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [plan, name] = process.argv.slice(2);
  const step = (JSON.parse(readFileSync(plan!, 'utf8')) as Record<string, Step>)[name!];
  if (!step) throw new Error(`no step ${name}`);
  run('git', ['fetch', '--no-tags', '--depth=1', 'origin', step.commit]);
  run('git', ['checkout', '--force', '--detach', step.commit]);
  run('git', ['clean', '-fdq', 'native', 'tools']);
  const args = ['test', '--manifest-path', 'native/rust/Cargo.toml', ...step.args];
  const cargo = (more: readonly string[], env: Step['env']) => {
    console.log(`$ ${JSON.stringify(env ?? {})} cargo ${[...args, ...more].join(' ')}`);
    const { stdout, status } = spawnSync('sh', ['-c', 'exec cargo "$@" 2>&1', 'sh', ...args, ...more], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 1 << 29,
      timeout: 45 * 60_000,
      env: { ...process.env, ...env },
    });
    console.log(stdout);
    return { stdout, status };
  };
  const list = step.listHas && cargo(['--', '--list'], undefined);
  const { stdout, status } = cargo([], step.env);
  const found = differences(stdout, status, step);
  if (list) {
    found.push(...lost(list.stdout, stdout));
    for (const text of step.listHas!) if (!list.stdout.includes(text)) found.push(`the list does not have: ${text}`);
  }
  for (const line of found) console.error(`::error::${name}: ${line}`);
  if (found.length) process.exit(1);
  console.log(`${name}, at ${step.commit}: as expected, ${step.failed.length} red`);
}
