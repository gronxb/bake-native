import { expect, test } from 'vitest';
import { judge, needed, rangeOf, report } from './judge.mjs';

const noise = [-0.4, 0.3, 0.1, -0.2, 0.4, -0.1, 0.2, -0.3, 0, 0.1, -0.1, 0.2];
/** Twelve pairs of one row whose new side is `change` % slower, with a control that moves `wide` times the noise. */
const pairs = (change: number, wide = 1) =>
  noise.map((n, i) => ({
    old: { a: 2 },
    old2: { a: 2 * (1 + (noise[11 - i] * wide) / 100) },
    new: { a: 2 * (1 + (change + n) / 100) },
  }));

test('the whole range of the pairs decides', () => {
  expect(judge(pairs(0), ['a'], 12).a.answer).toBe('ok');
  expect(judge(pairs(-20), ['a'], 12).a.answer).toBe('ok');
  expect(judge(pairs(5), ['a'], 12).a.answer).toBe('ABOVE 3 %');
  expect(judge(pairs(3), ['a'], 12).a.answer).toBe('CANNOT ANSWER (range crosses 3 %)');
});

test('a control that is not steady answers nothing', () => {
  for (const change of [0, 20]) expect(judge(pairs(change, 20), ['a'], 12).a.answer).toBe('CANNOT ANSWER (control)');
});

test('each pair is compared with its own old run', () => {
  const drift = pairs(1).map((p, i) => ({
    old: { a: p.old.a * (1 + i) },
    old2: { a: p.old2.a * (1 + i) },
    new: { a: p.new.a * (1 + i) },
  }));
  const [slow, still] = [judge(drift, ['a'], 12).a.percent, judge(pairs(1), ['a'], 12).a.percent];
  for (const key of ['change', 'low', 'high'] as const) expect(slow[key]).toBeCloseTo(still[key], 9);
});

test('a missing pair or time is refused', () => {
  expect(() => judge(pairs(0).slice(1), ['a'], 12)).toThrow('11 pairs, planned 12');
  expect(() => judge(pairs(0), ['a', 'b'], 12)).toThrow('b: a run without a time');
});

test('the difference is also given in µs for one view', () => {
  const { micros } = judge(pairs(10), ['a'], 12).a;
  expect(micros.change).toBeCloseTo(0.2, 2); // 10 % of 2 ms for 1,000 views
});

test('the first run gives the number of pairs, by the wider of its two ranges', () => {
  const range = (width: number) => ({ change: 0, low: -width / 2, high: width / 2 });
  const row = { old: 1, new: 1, micros: range(0), answer: '' };
  expect(needed({ a: { ...row, control: range(1), percent: range(3) } }, 12)).toBe(12);
  expect(needed({ a: { ...row, control: range(1), percent: range(6) } }, 12)).toBe(48);
  expect(needed({ a: { ...row, control: range(4), percent: range(1) } }, 12)).toBe(22);
  expect(report(judge(pairs(0, 20), ['a'], 12), 12, true).join()).toContain('CANNOT ANSWER (control)');
});

test('the range is the same each time and holds the median', () => {
  const range = rangeOf(noise);
  expect(rangeOf(noise)).toEqual(range);
  expect(range.low).toBeLessThanOrEqual(range.change);
  expect(range.high).toBeGreaterThanOrEqual(range.change);
});
