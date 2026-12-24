import { expect, test } from 'vitest';
import { exitOf, judge, LIMITS, needed, rangeOf, report } from './judge.mjs';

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

/** Twelve pairs of `flex` that take `old` µs for a view, and `more` µs more on the new side. */
const flex = (old: number, more: number, control = 1, spread = 0.01) =>
  noise.map((n, i) => ({
    old: { flex: old },
    old2: { flex: old * (1 + (noise[11 - i]! * control) / 100) },
    new: { flex: old + more + n * spread },
  }));
const answer = (renderer: 'react' | 'octane', of: ReturnType<typeof flex>) =>
  judge(of, ['flex'], 12, LIMITS[renderer]).flex.answer;

test('flex of React is judged in µs, and flex of Octane in per cent', () => {
  expect(answer('react', flex(4, 0.2))).toBe('ok'); // +5 %
  expect(answer('octane', flex(4, 0.2))).toBe('ABOVE 3 %');
  expect(answer('react', flex(4, 0.4))).toBe('ABOVE 0.3 µs');
  expect(answer('react', flex(40, 0.4))).toBe('ABOVE 0.3 µs'); // +1 %
  expect(answer('octane', flex(40, 0.4))).toBe('ok');
  expect(judge(flex(4, 0.2), ['flex'], 12).flex.answer).toBe('ABOVE 3 %');
});

test('a range across 0.3 µs, or a control that is not steady in per cent, cannot answer', () => {
  expect(answer('react', flex(4, 0.3))).toBe('CANNOT ANSWER (range crosses 0.3 µs)');
  for (const more of [0.2, 0.4]) expect(answer('react', flex(4, more, 20))).toBe('CANNOT ANSWER (control)');
});

test('the limit in µs is for that row only, and the end of a run follows all answers', () => {
  const both = flex(4, 0.2).map((pair) =>
    Object.fromEntries(Object.entries(pair).map(([side, row]) => [side, { ...row, number: row.flex }])),
  );
  const judged = judge(both, ['flex', 'number'], 12, LIMITS.react);
  expect([judged.flex.answer, judged.number.answer]).toEqual(['ok', 'ABOVE 3 %']);
  expect(exitOf(['ok', 'ok'])).toBe(0);
  expect(exitOf(['ok', 'CANNOT ANSWER (control)', 'ABOVE 0.3 µs'])).toBe(1);
  expect(exitOf(['ABOVE 3 %', 'ok'])).toBe(1);
  expect(exitOf(['ok', 'CANNOT ANSWER (range crosses 0.3 µs)'])).toBe(2);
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
