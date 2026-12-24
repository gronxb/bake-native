import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { GREEN, judge, RED, withoutFix } from './swift-ui-host-red.ts';

const red = Object.keys(RED)[0]!;
const right =
  'SwiftUIHostSizeTests.swift:293: XCTAssertLessThanOrEqual failed: ("81.0") is greater than ("20.8") - reported [(205.0, 81.0), (205.0, 20.3)]';
const failed = (message: string) => ({ result: 'Failed', children: [{ nodeType: 'Failure Message', name: message }] });

/** A made-up answer of `xcresulttool get test-results tests`. */
function answer(change: Record<string, object | null> = {}) {
  const cases = [red, ...GREEN, ...Object.keys(change).filter((n) => n !== red && !GREEN.includes(n))]
    .filter((name) => change[name] !== null)
    .map((name) => ({
      nodeType: 'Test Case',
      name: `${name}()`,
      nodeIdentifier: `SwiftUIHostSizeTests/${name}()`,
      ...(name === red ? failed(right) : { result: 'Passed' }),
      ...change[name],
    }));
  const suite = { nodeType: 'Test Suite', name: 'SwiftUIHostSizeTests', result: 'Failed', children: cases };
  return JSON.stringify({ testNodes: [{ nodeType: 'Test Plan', children: [suite] }] });
}

test('the right red passes, and every test is named', () => {
  const { seen, faults } = judge(answer());
  expect(faults).toEqual([]);
  expect(seen).toHaveLength(7);
  expect(seen[0]).toBe(`Failed: ${red}\n    ${right}`);
});

test('a build error is no red', () => {
  for (const json of ['', 'Error: no result bundle', '{}', '{"testNodes":[]}'])
    expect(judge(json).faults, json).toHaveLength(1);
});

test('one red too many is found', () => {
  const extra = judge(answer({ [GREEN[4]!]: failed('SwiftUIHostSizeTests.swift:240: XCTAssertEqual failed') }));
  expect(extra.faults).toEqual([
    `${GREEN[4]}: must pass, is Failed SwiftUIHostSizeTests.swift:240: XCTAssertEqual failed`,
  ]);
});

test('a red at another assertion, a pass, a missing test and an unknown test are found', () => {
  const faults = (change: Record<string, object | null>) => judge(answer(change)).faults;
  expect(faults({ [red]: failed('XCTAssertFalse failed') })).toEqual([
    `${red}: failed at another place: XCTAssertFalse failed`,
  ]);
  expect(faults({ [red]: { result: 'Failed', children: [] } })).toEqual([`${red}: failed without a message`]);
  expect(faults({ [red]: { result: 'Passed', children: [] } })).toEqual([`${red}: must fail, is Passed`]);
  expect(faults({ [red]: null })).toEqual([`${red}: must fail, is missing`]);
  expect(faults({ [GREEN[0]!]: null })).toEqual([`${GREEN[0]}: must pass, is missing`]);
  expect(faults({ [GREEN[0]!]: { result: 'Skipped' } })).toEqual([`${GREEN[0]}: must pass, is Skipped`]);
  expect(faults({ testNew: {} })).toEqual(['testNew: not expected']);
});

test('the names are those of the test file, and the assertion stands there once', () => {
  const source = readFileSync('native/uikit-tests/SwiftUIHostSizeTests.swift', 'utf8');
  expect([...source.matchAll(/func (test\w+)\(/g)].map((m) => m[1]).sort()).toEqual([red, ...GREEN].sort());
  expect(source.match(/XCTAssertLessThanOrEqual\(.*"reported \\\(reports\)"\)/g)).toHaveLength(1);
});

test('only the four lines of the fix go', () => {
  const source = readFileSync('native/uikit/Sources/SwiftUI/BakeSwiftUIHostView.swift', 'utf8');
  const old = withoutFix(source);
  const kept = new Set(old.split('\n'));
  expect(source.split('\n').filter((line) => !kept.has(line))).toHaveLength(4);
  expect(() => withoutFix(old)).toThrow('not the file');
});
