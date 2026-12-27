// Only for one hosted run, not for main: test classes of several lanes, each at its own commit, each with its expected result.
//   node hosted-extra.ts <plan.json> <name of the step>
// Green only when exactly the expected tests ran, each with the expected result. A test that is expected red has to fail with
// exactly the named lines, or with any line if none are named. A compile error, a crash or a lost test is no "expected red".
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Step {
  /** The tree that is built. */
  readonly commit: string;
  /** Files of other commits that are laid over it. */
  readonly files?: Readonly<Record<string, string>>;
  /** The Rust library is another one than in the step before. */
  readonly rust?: boolean;
  /** What xcodebuild runs: classes, or single tests. */
  readonly only: readonly string[];
  /** More arguments for xcodebuild, in the compile step too. */
  readonly args?: readonly string[];
  /** The tests of this registry module run instead, all of them. */
  readonly module?: string;
  /** Class/test: "passed", each of its failures as "<line>: <how the message ends>" in any order, or "failed" for any failure. */
  readonly expected: Readonly<Record<string, Expected>>;
}

/** `must`: red at each of these lines, as often as it is named, and besides them only at `may`. `failed`: red, and only at these lines. `stops`: like `must`, or it stops the process. `open`: nobody knows; printed, and if red then only at these lines. */
type Expected =
  | 'passed'
  | 'failed'
  | readonly string[]
  | { readonly must: readonly number[]; readonly may?: readonly number[] }
  | { readonly failed: readonly number[] }
  | { readonly stops: readonly number[]; readonly may?: readonly number[] }
  | { readonly open: readonly number[] };

/** The registry tests ask xcodebuild to be quiet, and then no line says which tests ran. */
export function loud(tool: string): string {
  const parts = tool.split(/^ *'-quiet',\n/m);
  if (parts.length !== 2) throw new Error(`-quiet is there ${parts.length - 1} times, expected once`);
  return parts.join('');
}

interface TestNode {
  readonly nodeType: string;
  readonly nodeIdentifier?: string;
  readonly result?: string;
  readonly children?: readonly TestNode[];
}

/**
 * What the result file of xcodebuild says about one test: `xcresulttool get test-results tests`. Another program can write
 * into the middle of a line of the log, and then the log does not say that the test ran. Only the result of exactly this test
 * counts, once. Anything else is "did not run".
 */
export function savedResult(saved: string | undefined, test: string): string {
  if (!saved) return 'did not run';
  const results: string[] = [];
  const read = (node: TestNode) => {
    if (node.nodeType === 'Test Case' && node.nodeIdentifier?.replace(/\(\)$/, '') === test)
      results.push(node.result ?? 'unknown');
    node.children?.forEach(read);
  };
  try {
    (JSON.parse(saved) as { testNodes: TestNode[] }).testNodes.forEach(read);
  } catch {
    return 'did not run';
  }
  if (results.length > 1) return `ran ${results.length} times`;
  return { Passed: 'passed', Failed: 'failed', Skipped: 'skipped' }[results[0] ?? ''] ?? 'did not run';
}

/** What differs from the expected result. Empty: exactly that was counted. `saved` is asked only for a test the log lost. */
export function differences(log: string, expected: Step['expected'], saved?: () => string | undefined): string[] {
  const found: string[] = [];
  const results = new Map<string, string>();
  for (const [, name, test, result] of log.matchAll(
    /^Test Case '-\[(?:\w+\.)?(\w+) (\w+)\]' (passed|failed|skipped) \(/gm,
  )) {
    const key = `${name}/${test}`;
    if (results.has(key)) found.push(`${key} ran twice`);
    results.set(key, result!);
  }
  const errors = [...log.matchAll(/:(\d+): error: -\[(?:\w+\.)?(\w+) (\w+)\] : (.*)$/gm)];
  for (const [test, want] of Object.entries(expected)) {
    const result = results.get(test) ?? savedResult(saved?.(), test);
    if (typeof want === 'object' && 'stops' in want) {
      const [name, method] = test.split('/');
      // After the last test nothing is started again: then the test began, has no result line, and the result file says failed.
      const stopped =
        new RegExp(`^Restarting after unexpected exit, crash, .*\\b${name}[./]${method}\\b`, 'm').test(log) ||
        (!results.has(test) && result === 'failed');
      const own = errors.filter(([, , one, other]) => one === name && other === method);
      if (result !== 'failed' && !stopped) found.push(`${test}: ${result}, expected failed or a stopped process`);
      if (!own.length && !stopped) found.push(`${test}: no line says why it failed`);
      const at = own.map(([, line]) => Number(line));
      for (const line of new Set([...want.stops, ...at])) {
        const count = (all: readonly number[]) => all.filter((one) => one === line).length;
        const wanted = count(want.stops);
        if (want.may?.includes(line) || (stopped ? count(at) <= wanted : count(at) === wanted)) continue;
        found.push(`${test}: ${count(at)} failures in line ${line}, expected ${wanted}`);
      }
      continue;
    }
    const open = typeof want === 'object' && 'open' in want;
    const status = want === 'passed' ? 'passed' : 'failed';
    if (open ? result !== 'passed' && result !== 'failed' : result !== status)
      found.push(`${test}: ${result}, expected ${open ? 'a result' : status}`);
    const own = errors.filter(([, , name, method]) => `${name}/${method}` === test);
    if (typeof want === 'object' && 'must' in want) {
      const at = own.map(([, line]) => Number(line));
      for (const line of new Set([...want.must, ...at])) {
        const count = (all: readonly number[]) => all.filter((one) => one === line).length;
        const wanted = count(want.must);
        if (count(at) < wanted || (count(at) > wanted && !want.may?.includes(line)))
          found.push(`${test}: ${count(at)} failures in line ${line}, expected ${wanted}`);
      }
      continue;
    }
    if (want === 'failed' || (typeof want === 'object' && !Array.isArray(want))) {
      if (!own.length && result === 'failed') found.push(`${test}: no line says why it failed`);
      const lines = want === 'failed' ? undefined : 'open' in want ? want.open : (want as { failed: number[] }).failed;
      for (const [, line, , , text] of own)
        if (lines && !lines.includes(Number(line))) found.push(`${test}: not expected: ${line}: ${text}`);
      continue;
    }
    const left = want === 'passed' ? [] : [...(want as readonly string[])];
    for (const [, line, , , text] of own) {
      const at = left.findIndex((one) => {
        const [, where, end] = /^(\d+): (.*)$/.exec(one)!;
        return where === line && text!.replace(/[ -]+$/, '').endsWith(end!);
      });
      if (at < 0) found.push(`${test}: not expected: ${line}: ${text}`);
      else left.splice(at, 1);
    }
    for (const end of left) found.push(`${test}: this failure is missing: ${end}`);
  }
  for (const test of results.keys()) if (!Object.hasOwn(expected, test)) found.push(`${test} is not on the list`);
  return found;
}

/** Why no test ran, or nothing if one did. A fault before the tests is no red test. */
export function noTest(log: string, status: number | null): string | undefined {
  if (/^Test Case '/m.test(log)) return undefined;
  const line = /^.*\berror: .*$/m.exec(log)?.[0];
  return line ? `the build failed, no test ran: ${line}` : `setup failed, no test ran (the tool ended with ${status})`;
}

/** The first compile error in a file of the tree. A linker error is none: the Rust library can be the one of another commit. */
export function compileError(log: string): string | undefined {
  return /[^\s/]+\.(?:swift|h|m|mm|c):\d+:\d+: (?:fatal )?error: .*$/m.exec(log)?.[0];
}

/** Builds the tests of each commit once, before any test runs. Returns why a commit does not compile. */
function check(plan: Readonly<Record<string, Step>>, device: string): Record<string, string> {
  const broken: Record<string, string> = {};
  const commits = new Map(
    Object.values(plan).flatMap((step) => (step.module || step.files ? [] : [[step.commit, step.args ?? []] as const])),
  );
  for (const [commit, more] of commits) {
    run('git', ['fetch', '--no-tags', '--depth=1', 'origin', commit]);
    run('git', ['checkout', '--force', '--detach', commit]);
    run('git', ['clean', '-fdq', 'native', 'tools']);
    // The package needs a library to be there. Its C declarations are in the tree, so the one of another commit will do.
    if (!existsSync('native/rust/artifacts/BakeNativeRust.xcframework'))
      run('sh', ['tools/build-rust-apple.sh'], { BAKE_RUST_SLICES: 'ios-sim' });
    const args = [
      'build-for-testing',
      '-scheme',
      'BakeNativeKitTests',
      '-destination',
      `platform=iOS Simulator,id=${device}`,
      ...more,
    ];
    const { stdout, status } = spawnSync('xcodebuild', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 1 << 29,
      timeout: 15 * 60_000,
    });
    const line = compileError(stdout ?? '');
    if (line) {
      broken[commit] = line;
      console.error(`::error::${commit} does not compile: ${line}`);
    } else {
      console.log(
        status === 0 ? `${commit} compiles` : `${commit}: no compile error, but xcodebuild ended with ${status}`,
      );
      if (status !== 0) console.log((stdout ?? '').slice(-3000));
    }
  }
  return broken;
}

/** The results that xcodebuild saved, read once. Nothing if there are none, as for a registry module. */
function resultFile(bundle: string): () => string | undefined {
  let text: string | undefined;
  let asked = false;
  return () => {
    if (asked) return text;
    asked = true;
    console.log('The log lost the result of a test. The result file is asked.');
    if (!existsSync(bundle)) return undefined;
    const { stdout, status } = spawnSync(
      'xcrun',
      ['xcresulttool', 'get', 'test-results', 'tests', '--path', bundle, '--compact'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
        maxBuffer: 1 << 29,
        timeout: 120_000,
      },
    );
    if (status === 0) text = stdout;
    return text;
  };
}

function run(command: string, args: readonly string[], env = {}): void {
  console.log(`$ ${command} ${args.join(' ')}`);
  const { status } = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (status !== 0) {
    console.error(`::error::setup failed, no test ran: ${command} ended with ${status}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [plan, name] = process.argv.slice(2);
  const steps = JSON.parse(readFileSync(plan!, 'utf8')) as Record<string, Step>;
  const { RUNNER_TEMP, DEVICE_UDID } = process.env;
  const list = join(RUNNER_TEMP!, 'does-not-compile.json');
  if (name === '--compile') {
    const broken = check(steps, DEVICE_UDID!);
    writeFileSync(list, JSON.stringify(broken));
    process.exit(Object.keys(broken).length ? 1 : 0);
  }
  const step = steps[name!];
  if (!step) throw new Error(`no step ${name}`);
  const broken = existsSync(list)
    ? (JSON.parse(readFileSync(list, 'utf8')) as Record<string, string>)[step.commit]
    : undefined;
  if (broken) {
    console.error(`::error::${name}: ${step.commit} does not compile, no test ran: ${broken}`);
    process.exit(1);
  }
  run('git', ['fetch', '--no-tags', '--depth=1', 'origin', step.commit, ...Object.values(step.files ?? {})]);
  // The step before may have left files of other commits.
  run('git', ['checkout', '--force', '--detach', step.commit]);
  run('git', ['clean', '-fdq', 'native', 'tools']);
  for (const [file, commit] of Object.entries(step.files ?? {})) run('git', ['checkout', commit, '--', file]);
  run('git', ['status', '--short']);
  if (step.rust) run('sh', ['tools/build-rust-apple.sh'], { BAKE_RUST_SLICES: 'ios-sim' });
  const bundle = join(RUNNER_TEMP!, `${name}.xcresult`);
  const args = ['tools/apple-host-tests.ts', DEVICE_UDID!, bundle];
  for (const only of step.only) args.push(`-only-testing:BakeNativeKitTests/${only}`);
  args.push(...(step.args ?? []));
  if (step.module) {
    // The module tool loads the built compiler. The one that is there belongs to the commit of the job, not to this tree.
    run('sh', ['-c', 'cd packages/compiler && node_modules/.bin/tsdown']);
    const tool = 'tools/registry-module-tests.ts';
    writeFileSync(tool, loud(readFileSync(tool, 'utf8')));
    args.splice(0, args.length, tool, '--target', 'ios', '--device', DEVICE_UDID!, '--module', step.module);
  }
  const { stdout, status } = spawnSync('node', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 1 << 29,
  });
  console.log(stdout);
  const none = noTest(stdout, status);
  if (none) {
    console.error(`::error::${name}: ${none}`);
    process.exit(1);
  }
  const saved = resultFile(bundle);
  const found = differences(stdout, step.expected, saved);
  for (const [line] of stdout.matchAll(/^Restarting after unexpected exit, crash, .*$/gm))
    console.log(`::notice::${name}: THE PROCESS STOPPED, the count of failures ends there: ${line}`);
  for (const [test, want] of Object.entries(step.expected))
    if (typeof want === 'object' && 'stops' in want && !stdout.includes(`${test.replace('/', ' ')}]' failed (`))
      console.log(`::notice::${name}: ${test} has no result line, so the process stopped in it or it did not fail`);
  const isOpen = (want: Expected) => typeof want === 'object' && 'open' in want;
  const red = Object.values(step.expected).filter((want) => want !== 'passed' && !isOpen(want)).length;
  const open = Object.keys(step.expected).filter((test) => isOpen(step.expected[test]!));
  for (const test of open) {
    const result =
      new RegExp(`${test.replace('/', ' ')}\\]' (\\w+) \\(`).exec(stdout)?.[1] ?? savedResult(saved(), test);
    console.log(`::notice::${name}: ${test}: ${result}. Nobody expected a result, so it is not counted`);
  }
  if (open.length ? red > 0 && status === 0 : (status !== 0) !== red > 0)
    found.push(`xcodebuild ended with ${status}, but ${red} tests are expected red`);
  for (const [line] of stdout.matchAll(/^(?:MIN-CONTENT|SECOND LOAD) .*$/gm)) console.log(`VERDICT ${name}: ${line}`);
  if (Object.keys(step.expected).length <= 20)
    for (const [, line, test, text] of stdout.matchAll(/:(\d+): error: -\[(?:\w+\.)?(\w+ \w+)\] : (.*)$/gm))
      console.log(`VERDICT ${name}: ${test} :${line}: ${text}`);
  // Each test of a short step by name; of a long one only the red ones.
  for (const test of Object.keys(step.expected)) {
    const result =
      new RegExp(`[.[]${test.replace('/', ' ')}\\]' (\\w+) \\(`).exec(stdout)?.[1] ?? savedResult(saved(), test);
    if (result === 'passed' && Object.keys(step.expected).length > 20) continue;
    console.log(`VERDICT ${name}: ${test}: ${result === 'passed' ? 'ok' : result === 'failed' ? 'FAILED' : result}`);
  }
  for (const line of found) console.error(`::error::${name}: ${line}`);
  if (found.length) process.exit(1);
  console.log(
    `${name}, at ${step.commit}: ${Object.keys(step.expected).length} tests ran, ${red} red as expected, ${open.length} not counted`,
  );
}
