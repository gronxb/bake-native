// node --test tests/style-order/bench/judge.test.mjs : the judging with made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ABSOLUTE, changeOf, controlHolds, judge, rangeOf } from './judge.mjs';

/** 24 pairs. Each side is 100 times its factor; `noise` (in per cent) goes up and down with the pairs. */
const made = ({ next = 1, noise = 0.5, control = 1, controlNoise = 0.5, base = 100 }) =>
  Array.from({ length: 24 }, (_, i) => {
    const sign = i % 2 ? 1 : -1;
    return {
      old: { row: base },
      control: { row: base * control * (1 + (sign * controlNoise) / 100) },
      new: { row: base * next * (1 + (sign * noise) / 100) },
    };
  });
const verdict = (options, absolute) => judge(made(options), absolute).rows[0].verdict;

test('the range is the one of the t table', () => {
  // 24 values of 9 and 11: mean 10, standard deviation √(24/23), half range 2.069 · that / √24.
  const [low, high] = rangeOf(Array.from({ length: 24 }, (_, i) => (i % 2 ? 11 : 9)));
  assert.ok(Math.abs(low - (10 - 2.069 / Math.sqrt(23))) < 1e-9);
  assert.ok(Math.abs(high - (10 + 2.069 / Math.sqrt(23))) < 1e-9);
  assert.throws(() => rangeOf([1, 2, 3]), /no t value for 3 pairs/);
  assert.throws(() => rangeOf(Array(25).fill(1)), /no t value for 25 pairs/);
  const [from, to] = changeOf(Array(24).fill(100), Array(24).fill(103));
  assert.ok(Math.abs(from - 3) < 1e-9 && Math.abs(to - 3) < 1e-9);
});
test('pass: the whole range is at or below +3 %, also when new is faster', () => {
  assert.equal(verdict({ next: 1.0 }), 'pass');
  assert.equal(verdict({ next: 1.025 }), 'pass');
  assert.equal(verdict({ next: 0.7 }), 'pass');
});
test('fail: the whole range is above +3 %', () => assert.equal(verdict({ next: 1.04 }), 'fail'));
test('cannot answer: +3 % is inside the range, on either side of the middle', () => {
  assert.equal(verdict({ next: 1.029, noise: 2 }), 'cannot answer');
  assert.equal(verdict({ next: 1.031, noise: 2 }), 'cannot answer');
});
test('a bad control gives no result, whatever new is', () => {
  // Too far from 0; too wide though it is around 0; both.
  for (const bad of [{ control: 1.035 }, { control: 0.965 }, { controlNoise: 4 }, { control: 1.02, controlNoise: 3 }])
    for (const next of [0.9, 1, 1.1]) {
      const { result, bad: rows, rows: all } = judge(made({ next, ...bad }));
      assert.deepEqual([result, rows, all[0].verdict], ['no result', ['row'], 'no result']);
    }
});
test('the two limits of the control are separate', () => {
  assert.equal(controlHolds([-1.5, 1.5]), true);
  assert.equal(controlHolds([-1.6, 1.6]), false); // within ±3 %, but half of it is more than 1.5 points
  assert.equal(controlHolds([1, 3]), true);
  assert.equal(controlHolds([1, 3.1]), false); // narrow, but not within ±3 %
  assert.equal(controlHolds([-3.1, -1]), false);
});
test('flex: the difference counts, not the ratio', () => {
  // 1 µs before: +20 % is 0.2 µs, +40 % is 0.4 µs, +30 % has 0.3 µs inside the range.
  assert.equal(verdict({ base: 1, next: 1.2 }, ['row']), 'pass');
  assert.equal(verdict({ base: 1, next: 1.4 }, ['row']), 'fail');
  assert.equal(verdict({ base: 1, next: 1.3 }, ['row']), 'cannot answer');
  assert.equal(verdict({ base: 1, next: 1.2 }), 'fail');
  assert.equal(judge(made({ base: 1, next: 1.2, control: 1.035 }), ['row']).result, 'no result');
});
test('the limit in µs is for flex of React only: the same times pass there and fail in Octane', () => {
  // 1 µs before and 1.2 µs after: +0.2 µs, which is +20 %.
  const flex = made({ base: 1, next: 1.2 }).map((pair) =>
    Object.fromEntries(Object.entries(pair).map(([side, { row }]) => [side, { flex: row, number: row }])),
  );
  const verdicts = (name) => judge(flex, ABSOLUTE[name]).rows.map((row) => [row.row, row.verdict]);
  assert.deepEqual(verdicts('react'), [
    ['flex', 'pass'],
    ['number', 'fail'],
  ]);
  assert.deepEqual(verdicts('octane'), [
    ['flex', 'fail'],
    ['number', 'fail'],
  ]);
});
test('a run is as good as its worst row, and one bad control ends it', () => {
  const join = (...runs) =>
    runs[0].map((_, i) =>
      Object.fromEntries(
        ['old', 'control', 'new'].map((side) => [
          side,
          Object.fromEntries(runs.map((run, r) => [r, run[i][side].row])),
        ]),
      ),
    );
  const [good, unsure, slow] = [made({}), made({ next: 1.03, noise: 2 }), made({ next: 1.1 })];
  assert.equal(judge(join(good, good)).result, 'pass');
  assert.equal(judge(join(good, unsure)).result, 'cannot answer');
  assert.equal(judge(join(unsure, slow, good)).result, 'fail');
  const ended = judge(join(good, slow, made({ controlNoise: 4 })));
  assert.deepEqual([ended.result, ended.bad], ['no result', ['2']]);
});
