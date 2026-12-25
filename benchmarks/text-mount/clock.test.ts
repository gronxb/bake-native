import { expect, test } from 'vitest';
import { parts, readingsOf, sidesOf, table, updatesOf } from './clock.mjs';

/** 60 updates of 30 ms, with `seen` of the planted 0.9 ms in the first nine and 3.9 ms in the others. */
const line = (seen: number) => {
  let at = 100;
  const readings = [at];
  for (let i = 0; i < 60; i++) readings.push((at += 30 + seen * (i < 9 ? 0.9 : 3.9)));
  return `clock ${readings.map((ms) => Math.round(ms * 1e6)).join(',')}\n`;
};

test('the two ways have three starts of each side in the order that was asked for', () => {
  expect(sidesOf('1', 'main,planted').join(' ')).toBe('main main main planted planted planted');
  expect(sidesOf('2', 'planted,main').join(' ')).toBe('planted main planted main planted main');
  expect(() => sidesOf('3', 'main,planted')).toThrow('way 3');
  expect(() => sidesOf('1', 'main,main')).toThrow('order main,main');
});

test('the readings are read whole, or not at all', () => {
  const readings = readingsOf(`other\n${line(1)}`);
  expect(readings).toHaveLength(61);
  expect(updatesOf(readings)).toHaveLength(60);
  expect(() => readingsOf('')).toThrow('0 lines');
  expect(() => readingsOf(line(1) + line(1))).toThrow('2 lines');
  expect(() => readingsOf(line(1).replace(/,\d+\n$/, '\n'))).toThrow('not whole');
  expect(() => readingsOf(line(1).replace(/,\d+/, ',0'))).toThrow('do not rise');
});

test.each([1, 0.2, 0])('a plant of which %d is seen makes that share of the step', (seen) => {
  const { early, late, step } = parts(readingsOf(line(seen)));
  expect(early).toBeCloseTo(30 + 0.9 * seen, 4);
  expect(late).toBeCloseTo(30 + 3.9 * seen, 4);
  expect(step).toBeCloseTo(3 * seen, 4);
});

test('each way has the differences of its pairs, and a way without runs has no line', () => {
  const run = (side: string, updateMs: number, seen: number) => ({
    way: '2',
    side,
    updateMs,
    readings: readingsOf(line(seen)),
  });
  const said = table([run('main', 33.5, 0), run('planted', 34.1, 1)]);
  expect(said).toContain('way 2, planted - main: updateMs 0.60, median 0.60; mean of the readings 3.45, median 3.45;');
  expect(said).toContain('step 3.00, median 3.00 ms');
  expect(said).not.toContain('way 1');
});
