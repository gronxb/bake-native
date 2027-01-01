import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, test } from 'vitest';
import { lines, problems, taskCounts } from './ci-gradle-tests.ts';

/** A report as Gradle writes it. */
const report = (name: string, { tests = 1, skipped = 0, red = [] as string[] } = {}) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="com.x.${name}" tests="${tests}" skipped="${skipped}" failures="${red.length}" errors="0" time="0.1">
  <properties/>
  <testcase name="green" classname="com.x.${name}" time="0.1"/>
${red
  .map(
    (t) => `  <testcase name="${t}" classname="com.x.${name}" time="0.1">
    <failure message="expected:&lt;1&gt;" type="java.lang.AssertionError">at com.x</failure>
  </testcase>`,
  )
  .join('\n')}
</testsuite>`;

const UNIT = ':lib:testDebugUnitTest';
const BYTES = ':lib:testDebugAllocation';

describe('the counts of a task', () => {
  test('add up its reports and name the red tests', () => {
    const counts = taskCounts(UNIT, [report('A', { tests: 3, skipped: 1 }), report('B', { tests: 2, red: ['b[28]'] })]);
    assert.deepEqual(counts, { task: UNIT, tests: 5, skipped: 1, red: 1, redTests: ['B.b[28]'] });
    assert.deepEqual(lines([counts]), [`${UNIT}: 5 tests, 1 red, 1 skipped`, '  red: B.b[28]']);
    assert.deepEqual(problems([UNIT], [counts]), [`${UNIT}: 1 red`]);
  });

  test('a broken report is an error', () => {
    assert.throws(() => taskCounts(UNIT, ['']), /a report without <testsuite>/);
  });
});

describe('the command', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  const run = (reports: Record<string, string[]>) => {
    const root = mkdtempSync(join(tmpdir(), 'bake-gradle-tests-'));
    roots.push(root);
    for (const [task, files] of Object.entries(reports)) {
      const dir = join(root, 'lib/build/test-results', task);
      mkdirSync(dir, { recursive: true });
      files.forEach((xml, i) => writeFileSync(join(dir, `TEST-${i}.xml`), xml));
    }
    const script = resolve(import.meta.dirname, 'ci-gradle-tests.ts');
    const r = spawnSync(process.execPath, [script, root, UNIT, BYTES], { encoding: 'utf8' });
    return { status: r.status, out: r.stdout.trim().split('\n'), err: r.stderr.trim().split('\n') };
  };

  test('prints every task, also one that nobody named, and is green', () => {
    const r = run({
      testDebugUnitTest: [report('A')],
      testDebugAllocation: [report('B')],
      testReleaseUnitTest: [report('C')],
    });
    assert.equal(r.status, 0);
    assert.deepEqual(r.out, [
      `${BYTES}: 1 tests, 0 red, 0 skipped`,
      `${UNIT}: 1 tests, 0 red, 0 skipped`,
      ':lib:testReleaseUnitTest: 1 tests, 0 red, 0 skipped',
    ]);
  });

  test('is red when a named task has no report, and still prints the others', () => {
    const noReport: Record<string, string[]>[] = [
      { testDebugUnitTest: [report('A')] },
      { testDebugUnitTest: [report('A')], testDebugAllocation: [] },
    ];
    for (const reports of noReport) {
      const r = run(reports);
      assert.equal(r.status, 1);
      assert.deepEqual(r.out, [`${UNIT}: 1 tests, 0 red, 0 skipped`]);
      assert.deepEqual(r.err, [`::error::${BYTES}: no report, so it did not run`]);
    }
  });

  test('is red when no test of a named task ran', () => {
    for (const counts of [{ tests: 0 }, { tests: 2, skipped: 2 }]) {
      const r = run({ testDebugUnitTest: [report('A')], testDebugAllocation: [report('B', counts)] });
      assert.equal(r.status, 1);
      assert.deepEqual(r.err, [`::error::${BYTES}: no test ran`]);
    }
  });

  test('is red for every named task when nothing was built', () => {
    const r = run({});
    assert.equal(r.status, 1);
    assert.equal(r.err.length, 2);
  });
});

test('the Android jobs count each test task, also after a red stage', () => {
  const yml = readFileSync(resolve(import.meta.dirname, '../.github/workflows/parity.yml'), 'utf8');
  assert.match(
    yml,
    /if: \$\{\{ !cancelled\(\) \}\}\n +run: node tools\/ci-gradle-tests\.ts native\/android :bakenative:testDebugUnitTest :bakenative:testDebugAllocation\n/,
  );
  assert.match(
    yml,
    /if: \$\{\{ !cancelled\(\) \}\}\n +run: node tools\/ci-gradle-tests\.ts native\/android :bakenative-demo:testDebugUnitTest :registry-modules:testDebugUnitTest\n/,
  );
  assert.match(
    yml,
    /if: \$\{\{ !cancelled\(\) \}\}\n +run: node tools\/ci-gradle-tests\.ts examples\/android-brownfield :app:testDebugUnitTest\n/,
  );
});
