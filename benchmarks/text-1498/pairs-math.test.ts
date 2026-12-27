import { expect, test } from 'vitest';
import { changesOf, median, pairsFor, planned, range, seen, spread, t95, verdict } from './pairs-math.mjs';

const around = (middle: number, s: number, count = 10) =>
  Array.from({ length: count }, (_, i) => middle + (i % 2 ? s : -s) * Math.sqrt((count - 1) / count));

test('t for one side is the one of the tables', () => {
  for (const [freedom, t] of [
    [9, 1.833],
    [14, 1.761],
    [19, 1.729],
    [29, 1.699],
    [39, 1.685],
  ] as const)
    expect(t95(freedom)).toBeCloseTo(t, 2);
});

test('the number of pairs is that of the frozen rule', () => {
  expect(spread(around(0, 2))).toBeCloseTo(2, 9);
  expect(pairsFor(2, 1)).toBe(35); // (2.93 * 2 / 1)^2 = 34.3
  expect(pairsFor(2, 3)).toBe(10); // 3.8, and never below 10
  expect(pairsFor(4, 3)).toBe(16); // 15.3
});

test('a control plans the pairs, or closes the row', () => {
  expect(planned(around(0, 2), 1)).toEqual({ pairs: 35 });
  expect(planned(around(0, 3), 1).closed).toContain('needs 78 pairs');
  expect(planned(around(5, 1), 1).closed).toContain('differs from itself');
  expect(planned(around(-5, 1), 1).closed).toContain('differs from itself');
});

test('only a whole range at or below the limit is ok', () => {
  const { low, high } = range(around(1, 2));
  expect([low, high].map((n) => Number(n.toFixed(2)))).toEqual([-0.16, 2.16]);
  expect(verdict(around(1, 2), 3)).toBe('ok');
  expect(verdict(around(2, 2), 3)).toContain('CANNOT ANSWER');
  expect(verdict(around(9, 2), 3)).toBe('ABOVE 3 %');
});

test('a planted fault that is not above the limit with its whole range is not seen', () => {
  expect(seen(around(20, 2), 3)).toBe(true);
  expect(seen(around(4, 2), 3)).toBe(false);
});

test('a change is taken within a pair', () => {
  expect(
    changesOf(
      [
        { first: { a: 10 }, other: { a: 11 } },
        { first: { a: 20 }, other: { a: 19 } },
      ],
      'a',
    ).map(Math.round),
  ).toEqual([10, -5]);
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
});
