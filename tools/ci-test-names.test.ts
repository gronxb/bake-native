import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { countTests, readableLines } from './ci-test-names.ts';

const RUST = `   Compiling bake-core v0.2.0
     Running unittests src/lib.rs (target/debug/deps/bake_core-1)
test a ... ok
test b ... ignored, started by another test
test result: ok. 1 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s
test result: FAILED. 2 passed; 3 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`;
const XCTEST = `[12/40] Compiling BakeNativeKit A.swift
Test Case '-[KitTests.ATests testOne]' started.
Test Case '-[KitTests.ATests testOne]' passed (0.001 seconds).
Test Case '-[KitTests.ATests testTwo]' skipped (0.001 seconds).
	 Executed 2 tests, with 1 test skipped and 0 failures (0 unexpected) in 0.002 (0.003) seconds
	 Executed 2 tests, with 1 test skipped and 0 failures (0 unexpected) in 0.002 (0.004) seconds
`;
const SWIFT_TESTING = `◇ Test run started.
◇ Test "a line" started.
✔ Test "a line" passed after 0.001 seconds.
✘ Test wraps() failed after 0.002 seconds with 1 issue.
✔ Suite CacheTests passed after 0.002 seconds.
✘ Test run with 2 tests in 1 suite failed after 0.003 seconds with 1 issue.
`;

function run(files: Record<string, string>, args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-test-names-'));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const script = join(import.meta.dirname, 'ci-test-names.ts');
    return spawnSync(process.execPath, [script, ...args.map((a) => join(dir, a))], { encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('counts the tests of Rust, XCTest and Swift Testing', () => {
  assert.deepEqual(countTests(RUST), { programs: 2, passed: 3, failed: 3, ignored: 1 });
  assert.deepEqual(countTests(XCTEST), { programs: 1, passed: 1, failed: 0, ignored: 1 });
  assert.deepEqual(countTests(SWIFT_TESTING), { programs: 1, passed: 1, failed: 1, ignored: 0 });
});

test('leaves out the progress of the compilers and keeps the names', () => {
  assert.equal(readableLines(RUST)[0].trim().startsWith('Running'), true);
  assert.ok(readableLines(XCTEST)[0].includes('testOne'));
});

test('prints names and counts, and fails for a log that is missing or holds no test run', () => {
  const good = run({ 'rust.log': RUST }, ['rust.log']);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /test a \.\.\. ok/);
  assert.match(good.stdout, /rust: 2 test programs, 3 passed, 3 failed, 1 ignored/);

  const missing = run({ 'rust.log': RUST }, ['signal-engine.log', 'rust.log']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /signal-engine\.log is missing/);
  assert.match(missing.stdout, /test a \.\.\. ok/);

  const empty = run({ 'rust.log': '▸ run\n' }, ['rust.log']);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /holds no result of a test run/);
  assert.equal(run({}, []).status, 1);
});
