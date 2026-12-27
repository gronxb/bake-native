import { expect, test } from 'vitest';
import { compileError, differences, loud, noTest, savedResult } from './hosted-extra.ts';

const line = (name: string, result: string) =>
  `Test Case '-[BakeNativeKitTests.${name.replace('/', ' ')}]' ${result} (0.012 seconds).`;
const error = (name: string, text: string) =>
  `/x/A.swift:92: error: -[BakeNativeKitTests.${name.replace('/', ' ')}] : ${text}`;
const expected = {
  'A/testGreen': 'passed',
  'A/testRed': ['92: pixel 14, 12', '92: pixel 4, 12'],
} as const;
const red = [
  error('A/testRed', 'XCTAssertEqual failed: ("a") - pixel 14, 12'),
  error('A/testRed', 'XCTAssertEqual failed: ("a") - pixel 4, 12'),
];
const good = [line('A/testGreen', 'passed'), ...red, line('A/testRed', 'failed')];

test('the expected result is counted, in any order of the failures', () => {
  expect(differences(good.join('\n'), expected)).toEqual([]);
  expect(differences([red[1], red[0], good[3], good[0]].join('\n'), expected)).toEqual([]);
});

test.each([
  ['a compile error', ['A.swift:1:1: error: cannot find x in scope']],
  ['a lost test', good.slice(1)],
  ['a red that is green', [good[0], line('A/testRed', 'passed')]],
  ['a green that is red', [line('A/testGreen', 'failed'), ...good.slice(1)]],
  ['a skipped test', [line('A/testGreen', 'skipped'), ...good.slice(1)]],
  ['one failure less', [good[0], red[0], good[3]]],
  ['one failure more', [...good, error('A/testRed', 'XCTAssertEqual failed: ("a") - pixel 50, 5')]],
  ['the same failure twice', [good[0], red[0], red[0], good[3]]],
  ['another failure', [good[0], red[0], error('A/testRed', 'XCTUnwrap failed: expected non-nil value'), good[3]]],
  ['the failure in another line', [good[0]!, red[0]!, red[1]!.replace(':92:', ':93:'), good[3]!]],
  ['a failure in a green test', [error('A/testGreen', 'XCTAssertTrue failed'), ...good]],
  ['a test that nobody named', [...good, line('A/testNew', 'passed')]],
  ['a second round', [...good, line('A/testGreen', 'passed')]],
])('%s is told', (_, lines) => {
  expect(differences(lines.join('\n'), expected)).not.toEqual([]);
});

test('a failure without named lines still needs a line that says why', () => {
  const any = { 'A/testGreen': 'passed', 'A/testRed': 'failed' } as const;
  expect(differences(good.join('\n'), any)).toEqual([]);
  expect(differences([good[0], good[3]].join('\n'), any)).toHaveLength(1);
  expect(differences(good[0]!, any)).not.toEqual([]);
  expect(differences([good[0], line('A/testRed', 'passed')].join('\n'), any)).not.toEqual([]);
});

test('a failure counts only at its lines', () => {
  const at = { 'A/testGreen': 'passed', 'A/testRed': { failed: [91, 92] } } as const;
  expect(differences(good.join('\n'), at)).toEqual([]);
  expect(differences([...good, red[0]!.replace(':92:', ':44:')].join('\n'), at)).toHaveLength(1);
  expect(differences([good[0], good[3]].join('\n'), at)).toHaveLength(1);
  expect(differences([good[0], line('A/testRed', 'passed')].join('\n'), at)).toHaveLength(1);
});

test('an open result may be red or green, but the test has to run, and its setup has to hold', () => {
  const open = { 'A/testGreen': 'passed', 'A/testRed': { open: [92] } } as const;
  expect(differences(good.join('\n'), open)).toEqual([]);
  expect(differences([good[0], line('A/testRed', 'passed')].join('\n'), open)).toEqual([]);
  expect(differences(good[0]!, open)).toHaveLength(1);
  expect(differences([...good, red[0]!.replace(':92:', ':44:')].join('\n'), open)).toHaveLength(1);
});

test('the registry tests say which tests ran', () => {
  expect(loud("run(\n      'test',\n      '-quiet',\n      '-scheme',\n")).toBe(
    "run(\n      'test',\n      '-scheme',\n",
  );
  expect(() => loud("run('test')")).toThrow('0 times');
  const own = "Test Case '-[RegistryModuleTests.SqliteTests testOne]' passed (0.012 seconds).";
  expect(differences(own, { 'SqliteTests/testOne': 'passed' })).toEqual([]);
});

test('each named line has to fail as often as it is named, and only the allowed lines may come with them', () => {
  const must = { 'A/testGreen': 'passed', 'A/testRed': { must: [92, 92], may: [44] } } as const;
  const at = (line: number) => red[0]!.replace(':92:', `:${line}:`);
  expect(differences(good.join('\n'), must)).toEqual([]);
  expect(differences([...good, at(44), at(44)].join('\n'), must)).toEqual([]);
  expect(differences([...good, at(45)].join('\n'), must)).toHaveLength(1);
  expect(differences([...good, at(92)].join('\n'), must)).toHaveLength(1);
  expect(differences([good[0], red[0], good[3]].join('\n'), must)).toHaveLength(1);
  const more = { ...must, 'A/testRed': { must: [92], may: [92] } } as const;
  expect(differences(good.join('\n'), more)).toEqual([]);
  expect(differences([good[0], good[3]].join('\n'), more)).toHaveLength(1);
  expect(differences([good[0], at(44), good[3]].join('\n'), must)).toHaveLength(1);
  expect(differences([good[0], line('A/testRed', 'passed')].join('\n'), must)).toHaveLength(2);
});

test('a fault before the tests is told once, and not as red tests', () => {
  expect(noTest(good.join('\n'), 65)).toBeUndefined();
  expect(noTest('registry modules with ios tests (1)', 1)).toBe('setup failed, no test ran (the tool ended with 1)');
  expect(noTest("$ xcodebuild test\n/x/A.swift:9:3: error: cannot find 'a' in scope\n** TEST FAILED **", 65)).toBe(
    "the build failed, no test ran: /x/A.swift:9:3: error: cannot find 'a' in scope",
  );
});

test('a compile error is found, a failed test or a linker error is none', () => {
  const swift =
    "/x/native/uikit-tests/A.swift:92:42: error: escaping closure captures non-escaping parameter 'matches'";
  expect(compileError(`a\n${swift}\nb`)).toBe(swift.slice(swift.indexOf('A.swift')));
  expect(compileError(good.join('\n'))).toBeUndefined();
  expect(compileError('ld: error: undefined symbol: _bake_native\nerror: linker command failed')).toBeUndefined();
});

/** As in the hosted run 51914470816: a message of the system stands inside the line that says how the test ended. */
const broken = line('A/testGreen', 'passed').replace("]'", "]2026-12-26 08:02:14.666 xctest[1:2] no asset\n'");
const file = (...cases: readonly (readonly [string, string])[]) =>
  JSON.stringify({
    testNodes: [
      {
        nodeType: 'Test Plan',
        name: 'BakeNativeKitTests',
        children: [
          {
            nodeType: 'Test Suite',
            name: 'A',
            result: 'Passed',
            children: cases.map(([test, result]) => ({
              nodeType: 'Test Case',
              name: test,
              nodeIdentifier: `${test}()`,
              result,
            })),
          },
        ],
      },
    ],
  });

test('a result that the log lost is read from the result file', () => {
  const log = [broken, ...good.slice(1)].join('\n');
  expect(differences(log, expected)).toEqual(['A/testGreen: did not run, expected passed']);
  expect(differences(log, expected, () => file(['A/testGreen', 'Passed']))).toEqual([]);
});

test.each([
  ['the test is not there', file(['A/testRed', 'Failed'], ['B/testGreen', 'Passed'], ['A/testGreen2', 'Passed'])],
  ['the test failed', file(['A/testGreen', 'Failed'])],
  ['the test was skipped', file(['A/testGreen', 'Skipped'])],
  ['nobody knows', file(['A/testGreen', 'unknown'])],
  ['the test is there twice', file(['A/testGreen', 'Passed'], ['A/testGreen', 'Passed'])],
  ['there is no file', undefined],
  ['the file is broken', '{"testNodes":'],
])('a lost result stays red: %s', (_, saved) => {
  expect(differences([broken, ...good.slice(1)].join('\n'), expected, () => saved)).toHaveLength(1);
});

test('a lost red still needs its lines, and a full log does not ask the file', () => {
  const lost = [good[0], ...red].join('\n');
  expect(differences(lost, expected, () => file(['A/testRed', 'Failed']))).toEqual([]);
  expect(differences(lost, expected, () => file(['A/testRed', 'Passed']))).toHaveLength(1);
  expect(differences([good[0], red[0]].join('\n'), expected, () => file(['A/testRed', 'Failed']))).toHaveLength(1);
  expect(
    differences(good.join('\n'), expected, () => {
      throw new Error('asked');
    }),
  ).toEqual([]);
  expect(savedResult(file(['A/testRed', 'Expected Failure']), 'A/testRed')).toBe('did not run');
});

test('a test that may stop the process is red at its lines or by the stop, and green is not enough', () => {
  const want = { 'A/testStop': { stops: [5, 5], may: [7] } } as const;
  const stop = 'Restarting after unexpected exit, crash, or test timeout in A.testStop(); summary will include totals';
  const at = (line: number) => `/x/A.swift:${line}: error: -[M.A testStop] : no`;
  const end = (how: string) => `Test Case '-[M.A testStop]' ${how} (0.1 seconds).`;
  const count = (...lines: string[]) => differences(lines.join('\n'), want).length;
  expect(count(stop)).toBe(0);
  expect(count(at(5), stop)).toBe(0);
  expect(differences(at(5), want, () => file(['A/testStop', 'Failed']))).toEqual([]);
  expect(differences(at(5), want, () => file(['A/testStop', 'Passed']))).not.toEqual([]);
  expect(count(at(5), at(7), at(5), end('failed'))).toBe(0);
  expect(count(at(5), end('failed'))).toBe(1);
  expect(count(at(5), at(5), at(6), end('failed'))).toBe(1);
  expect(count(at(6), stop)).toBe(1);
  expect(count(at(5), at(5), at(5), stop)).toBe(1);
  expect(count(end('failed'))).toBeGreaterThan(0);
  expect(count(end('passed'))).toBeGreaterThan(0);
  expect(count(stop.replace('testStop', 'testOther'))).toBeGreaterThan(0);
});

test('each failure has to end as named, at the named line', () => {
  const each = { 'A/testGreen': 'passed', 'A/testRed': { each: '92: size: true): the rows' } } as const;
  const bad = (text: string) => error('A/testRed', `XCTAssertEqual failed: ("a") - ${text}`);
  const log = (...all: string[]) => [good[0], ...all, line('A/testRed', 'failed')].join('\n');
  const right = bad('Look(size: true): the rows');
  expect(differences(log(right), each)).toEqual([]);
  expect(differences(log(right, right), each)).toEqual([]);
  expect(differences(log(right, bad('Look(size: false): the rows')), each)).toHaveLength(1);
  expect(differences(log(right, bad('SETUP: Look(size: true)')), each)).toHaveLength(1);
  expect(differences(log(right.replace(':92:', ':93:')), each)).toHaveLength(1);
  expect(differences(log(), each)).toHaveLength(1);
  expect(differences([good[0], line('A/testRed', 'passed')].join('\n'), each)).not.toEqual([]);
});
