import { expect, test } from 'vitest';
import { control, judge, missedOf, needed, PAIRS } from './judge.mjs';

/** The part of the kit's summary that counts: the 3rd and the 10th of 12 differences are its 95 % range. */
const summary = (pairs: [number, number][]) => {
  const d = pairs.map(([a, b]) => (b / a - 1) * 100).toSorted((a, b) => a - b);
  return { change: (d[5]! + d[6]!) / 2, low: d[2]!, high: d[9]!, base: 0, head: 0 };
};
const twelve = (of: (i: number) => [number, number]) => Array.from({ length: PAIRS }, (_, i) => of(i));
type Rows = Record<string, [number, number][]>;
const even = (change: Rows = {}): Rows => ({
  ...Object.fromEntries(
    ['mainMedian', 'renderMedian', 'main90', 'render90', 'longestGap'].map((row) => [row, twelve(() => [100, 100])]),
  ),
  missed: twelve(() => [1, 1]),
  expected: twelve(() => [240, 240]),
  unusual: twelve(() => [0, 0]),
  ...change,
});
const slower = (percent: number) => twelve(() => [100, 100 + percent]);
/** A control as wide as `points`, with the median at 0. */
const wide = (points: number) => twelve((i) => [100, 100 + (i < 6 ? -points / 2 : points / 2)]);
const status = (rows: Rows, base: Rows = even()) => judge(control(base, summary), rows, summary);

test('equal builds are within the limits', () => {
  expect(status(even())).toEqual({
    answers: { mainMedian: 'ok', renderMedian: 'ok', main90: 'ok', render90: 'ok', missed: 'ok' },
    status: 0,
  });
});

test('a whole range above 3 % is too slow, a faster build is not', () => {
  for (const row of ['mainMedian', 'renderMedian', 'main90', 'render90']) {
    expect(status(even({ [row]: slower(2.9) })).status).toBe(0);
    expect(status(even({ [row]: slower(3.1) }))).toMatchObject({ status: 1, answers: { [row]: 'ABOVE 3 %' } });
    expect(status(even({ [row]: slower(-20) })).status).toBe(0);
  }
});

test('a range that crosses 3 % cannot answer, whatever its middle is', () => {
  const crossing = 'CANNOT ANSWER (range crosses 3 %)';
  for (const middle of [-1, 2.9, 5]) {
    const rows = twelve((i): [number, number] => [100, 100 + middle + (i < 6 ? -5 : 5)]);
    expect(status(even({ renderMedian: rows }))).toMatchObject({ status: 2, answers: { renderMedian: crossing } });
    // The 90th percentile is then only reported, and a row above the limit still fails the run.
    expect(status(even({ render90: rows }))).toMatchObject({ status: 0, answers: { render90: crossing } });
    expect(status(even({ renderMedian: rows, mainMedian: slower(9) })).status).toBe(1);
  }
});

test('a control wider than 3 points, or away from 0 in either direction, cannot answer', () => {
  for (const base of [wide(3.2), slower(3.1), slower(-3.1)]) {
    expect(status(even({ mainMedian: slower(9) }), even({ mainMedian: base }))).toMatchObject({
      status: 2,
      answers: { mainMedian: 'CANNOT ANSWER (control)', renderMedian: 'ok' },
    });
    // The 90th percentile is then only reported.
    expect(status(even({ main90: slower(9) }), even({ main90: base }))).toMatchObject({
      status: 0,
      answers: { main90: 'CANNOT ANSWER (control)' },
    });
  }
  expect(status(even(), even({ mainMedian: wide(3) })).status).toBe(0);
});

test('at most 10 more missed frames in total, and a longer longest gap in at most 8 pairs', () => {
  const missed = (more: number) => even({ missed: twelve((i) => [1, i === 0 ? 1 + more : 1]) });
  const longer = (n: number) => even({ longestGap: twelve((i) => [20, i < n ? 30 : 20]) });
  expect([status(missed(10)).status, status(missed(11)).status]).toEqual([0, 1]);
  expect([status(longer(8)).status, status(longer(9)).status]).toEqual([0, 1]);
  expect(status(even(), missed(11))).toMatchObject({ status: 2, answers: { missed: 'CANNOT ANSWER (control)' } });
  const fewer = even({ missed: twelve((i) => [i === 0 ? 12 : 1, 1]) });
  expect(control(fewer, summary).missed).toBe(false);
  expect(missedOf(longer(3) as never)).toEqual({ base: 12, head: 12, longer: 3, shorter: 0 });
});

test('the width of the control gives the number of pairs', () => {
  const pairs = (low: number, high: number) => needed({ low, high });
  expect([pairs(-1.5, 1.5), pairs(0, 0), pairs(-1.6, 1.6), pairs(-3, 3)]).toEqual([12, 12, 14, 48]);
});

test('a device without work times is judged by its missed frames only', () => {
  const { missed, expected, longestGap } = even();
  expect(status({ missed, expected, longestGap } as Rows, { missed, expected, longestGap } as Rows)).toEqual({
    answers: { missed: 'ok' },
    status: 0,
  });
});
