// Prints the logs of `pnpm check` stages with the name of every test, and counts the tests at the end.
//   node tools/ci-test-names.ts <stage log> [<stage log> …]
// Fails when a log is missing, or when it holds no result of a test run: a silent gap must not look green.
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TestCounts {
  /** Finished test programs: Rust test binaries, XCTest runs and Swift Testing runs. */
  readonly programs: number;
  readonly passed: number;
  readonly failed: number;
  readonly ignored: number;
}

const BUILD_LINE = /^ *(Compiling|Checking|Fresh|Downloading|Downloaded) |^\[\d+\/\d+\] /;
const RUST = /^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/;
const XCTEST_CASE = /^Test Case '.+' (passed|failed|skipped) \(/;
const XCTEST_END = /^\s*Executed \d+ tests?, with /;
const SWIFT_TESTING_CASE = /^\S+ +Test (?!run with |Case )(.+?) (passed|failed|skipped)( after .*)?\.?$/;
const SWIFT_TESTING_END = /^\S+ +Test run with \d+ tests?/;

/** The lines worth reading: everything but the compiler's progress. */
export function readableLines(log: string): string[] {
  return log.split(/\r?\n/).filter((line) => !BUILD_LINE.test(line));
}

export function countTests(log: string): TestCounts {
  const n = { programs: 0, passed: 0, failed: 0, ignored: 0 };
  let xctest = false;
  for (const line of log.split(/\r?\n/)) {
    const rust = RUST.exec(line);
    if (rust) {
      n.programs++;
      n.passed += Number(rust[1]);
      n.failed += Number(rust[2]);
      n.ignored += Number(rust[3]);
      continue;
    }
    if (SWIFT_TESTING_END.test(line)) n.programs++;
    if (XCTEST_END.test(line)) xctest = true; // One line for each suite, so it counts no program by itself.
    const result = XCTEST_CASE.exec(line)?.[1] ?? SWIFT_TESTING_CASE.exec(line)?.[2];
    if (result === 'passed') n.passed++;
    else if (result === 'failed') n.failed++;
    else if (result === 'skipped') n.ignored++;
  }
  if (xctest) n.programs++;
  return n;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  const errors = files.length ? [] : ['no stage log given'];
  const summary: string[] = [];
  for (const file of files) {
    if (!existsSync(file)) {
      errors.push(`${file} is missing: its tests have no names in this run`);
      continue;
    }
    const log = readFileSync(file, 'utf8');
    console.log(`#### ${basename(file, '.log')}\n${readableLines(log).join('\n')}`);
    const c = countTests(log);
    if (!c.programs) errors.push(`${file} holds no result of a test run`);
    summary.push(
      `${basename(file, '.log')}: ${c.programs} test programs, ${c.passed} passed, ${c.failed} failed, ${c.ignored} ignored`,
    );
  }
  for (const line of summary) console.log(line);
  for (const error of errors) console.error(`::error::${error}`);
  if (errors.length) process.exit(1);
}
