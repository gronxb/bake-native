import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  classFilter,
  DEVICE_TESTS,
  deviceRunProblems,
  isDeviceTest,
  listProblems,
  readRun,
  SHARED,
  SOURCES,
  testNames,
  type DeviceTests,
} from './list.ts';

const LIST: DeviceTests = { ATest: { always: 'all', old: [28, 29] } };
const FILE = `${SOURCES}/ATest.kt`;
const source = (...tests: string[]) => tests.map((t) => `    @Test\n    fun ${t}() {}`).join('\n');
const files = (text: string, file = FILE) => new Map([[file, text]]);

describe('the list and the sources', () => {
  test('are the same', () => {
    assert.deepEqual(listProblems(files(source('always', 'old')), LIST), []);
    assert.deepEqual(listProblems(files(`${source('always')}\n@Test fun old() {}`), LIST), []);
  });

  test('a test that the list does not name is an error', () => {
    assert.match(listProblems(files(source('always', 'old', 'fresh')), LIST).join(), /does not run fresh/);
    const other = new Map([...files(source('always', 'old')), ...files(source('x'), `${SOURCES}/BTest.kt`)]);
    assert.match(listProblems(other, LIST).join(), /BTest\.kt: .* does not run x/);
  });

  test('a name without a test is an error, also when the test is commented out', () => {
    assert.match(listProblems(files(source('always')), LIST).join(), /ATest\.old: .* no source has it/);
    const comment = `${source('always')}\n// @Test fun old() {}\n/* @Test fun old() {} */`;
    assert.match(listProblems(files(comment), LIST).join(), /ATest\.old: .* no source has it/);
  });

  test('a test that cannot be read is an error, a helper file is none', () => {
    const odd = `${source('always', 'old')}\n@Test @[Odd Kind] fun odd() {}`;
    assert.match(listProblems(files(odd), LIST).join(), /3 @Test, but only 2 could be read/);
    const helper = new Map([...files(source('always', 'old')), ...files('class Screen', `${SOURCES}/Screen.kt`)]);
    assert.deepEqual(listProblems(helper, LIST), []);
  });

  test('a class runs the tests it inherits, also when it has none of its own', () => {
    const base = files(`abstract class Cases {\n${source('always', 'old')}\n}`, `${SHARED}/Cases.kt`);
    const inherits = files('class ATest : Cases() {\n}');
    assert.deepEqual(listProblems(inherits, LIST, base), []);
    assert.match(listProblems(inherits, { ATest: { always: 'all' } }, base).join(), /ATest\.kt: .* does not run old/);
    assert.match(listProblems(inherits, {}, base).join(), /ATest\.kt: .* does not run always/);
    const more = { ATest: { ...LIST.ATest, own: 'all' } } as const;
    const withOwn = files(`class ATest(val n: Int = 1) : Cases() {\n${source('own')}\n}`);
    assert.deepEqual(listProblems(withOwn, more, base), []);
  });

  test('a base class beside the device tests is no class of its own to run', () => {
    const sources = new Map([
      ...files(`abstract class Cases : Root() {\n${source('always')}\n}`, `${SOURCES}/Cases.kt`),
      ...files(`abstract class Root {\n${source('old')}\n}`, `${SOURCES}/Root.kt`),
      ...files('internal class ATest : Cases()'),
    ]);
    assert.deepEqual(listProblems(sources, LIST), []);
  });

  test('a test class whose tests cannot be found is an error', () => {
    assert.match(listProblems(files('class ATest : Cases()'), {}).join(), /ATest\.kt: no @Test/);
  });

  test('an inherited test that cannot be read is an error', () => {
    const base = files(
      `abstract class Cases {\n${source('always', 'old')}\n@Test @[Odd Kind] fun odd() {}\n}`,
      `${SHARED}/Cases.kt`,
    );
    assert.match(
      listProblems(files('class ATest : Cases()'), LIST, base).join(),
      /Cases\.kt: 3 @Test, but only 2 could be read/,
    );
  });

  test('only the runtime library has device tests', () => {
    assert.ok(isDeviceTest(FILE));
    assert.ok(!isDeviceTest('examples/a/src/androidTest/kotlin/ATest.kt'));
    assert.ok(!isDeviceTest('native/android/bakenative/src/test/kotlin/com/bakenative/ATest.kt'));
  });

  test('am instrument gets every class once', () => {
    assert.equal(classFilter(LIST), 'com.bakenative.ATest');
    assert.equal(classFilter().split(',').length, Object.keys(DEVICE_TESTS).length);
    assert.equal(new Set(testNames()).size, testNames().length);
  });
});

describe('a run on a device', () => {
  /** What `am instrument -w -r` prints for one test. */
  const block = (name: string, code: number, stack = '') =>
    ['1', String(code)]
      .map((c) =>
        [
          'INSTRUMENTATION_STATUS: class=com.bakenative.ATest',
          'INSTRUMENTATION_STATUS: numtests=2',
          ...(stack && c !== '1'
            ? [`INSTRUMENTATION_STATUS: stack=${stack}`, '\tat org.junit.Assume.x(A.java:1)']
            : []),
          'INSTRUMENTATION_STATUS: stream=.',
          `INSTRUMENTATION_STATUS: test=${name}`,
          `INSTRUMENTATION_STATUS_CODE: ${c}`,
        ].join('\r\n'),
      )
      .join('\r\n');
  const end = (n: number) =>
    `INSTRUMENTATION_RESULT: stream=\r\n\r\nTime: 2\r\n\r\nOK (${n} tests)\r\n\r\nINSTRUMENTATION_CODE: -1`;
  const problems = (api: number, ...blocks: string[]) =>
    deviceRunProblems(readRun(blocks.join('\r\n')), api, LIST).join('\n');
  const SKIP = 'org.junit.AssumptionViolatedException: Android 9 and 10';

  test('passes when each test ran', () => {
    assert.equal(problems(28, block('always', 0), block('old', 0), end(2)), '');
  });

  test('passes when a test is skipped where the list says so, with its reason', () => {
    const output = [block('always', 0), block('old', -4, SKIP), end(2)];
    assert.equal(problems(34, ...output), '');
    assert.deepEqual(readRun(output.join('\r\n')).results[1], {
      test: 'ATest.old',
      status: 'skipped',
      message: 'Android 9 and 10',
    });
  });

  test('fails when a test is skipped where it has to run', () => {
    assert.match(problems(29, block('always', 0), block('old', -4, SKIP), end(2)), /old: skipped on API 29/);
    assert.match(problems(34, block('always', -4, SKIP), block('old', -4, SKIP), end(2)), /always: skipped on API 34/);
  });

  test('fails when a skipped test gives no reason', () => {
    const silent = 'org.junit.AssumptionViolatedException: got: <false>, expected: is <true>';
    assert.match(problems(34, block('always', 0), block('old', -4, silent), end(2)), /old: skipped without a reason/);
    assert.match(problems(34, block('always', 0), block('old', -3), end(2)), /old: skipped without a reason/);
  });

  test('fails when a test runs where the list says it is skipped', () => {
    assert.match(problems(34, block('always', 0), block('old', 0), end(2)), /old: ran on API 34/);
  });

  test('fails on a failure, with its first line', () => {
    const output = [
      block('always', -2, 'java.lang.AssertionError: 930'),
      block('old', 0),
      'Tests run: 2,  Failures: 1',
    ];
    assert.match(problems(28, ...output), /always: failed: java\.lang\.AssertionError: 930/);
    assert.match(problems(28, ...output), /the device said no OK, expected OK \(2\)/);
  });

  test('fails when a test did not run, ran twice or is not on the list', () => {
    assert.match(problems(28, block('always', 0), end(1)), /old: did not run[\s\S]*said OK \(1\), expected OK \(2\)/);
    assert.match(problems(28, block('always', 0), block('always', 0), block('old', 0), end(3)), /always: ran twice/);
    assert.match(problems(28, block('always', 0), block('old', 0), block('x', 0), end(3)), /ATest\.x: ran, but/);
  });

  test('fails when the process ended early or nothing came', () => {
    const crash = 'INSTRUMENTATION_RESULT: shortMsg=Process crashed.\r\nINSTRUMENTATION_CODE: 0';
    assert.match(problems(28, block('always', 0), crash), /old: did not run[\s\S]*said no OK/);
    assert.match(problems(28, ''), /always: did not run/);
  });
});
