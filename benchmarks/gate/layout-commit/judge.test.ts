import { expect, test } from 'vitest';
import { answerOf, compare, pairsFor, parse, report } from './judge.mjs';

const noise = [-0.4, 0.3, 0.1, -0.2, 0.4, -0.1, 0.2, -0.3, 0, 0.1, -0.1, 0.2];
/** Twelve pairs of a commit of `ns` that takes `more` ns longer on the new side. `wide` times the noise, which is in %. */
const pairs = (ns: number, more: number, wide = 1, frames = 1) =>
  noise.map((n) => {
    const run = (time: number, asked: number) => ({
      none: { ns: time, frames: 0 },
      one: { ns: time, frames: asked },
      all: { ns: time, frames: asked },
    });
    return { old: run(ns, 0), new: run((ns + more) * (1 + (n * wide) / 100), frames) };
  });
const answers = (change: ReturnType<typeof pairs>, control = pairs(200_000, 0)) => {
  const [rows, before] = [compare(change), compare(control)];
  return ['none', 'one', 'all'].map((row) => answerOf(row, rows[row], before[row]));
};

test('reads the three rows, and refuses a run without all of them', () => {
  const line = (row: string, ns = 5) => `test layout_commit ... LAYOUT_COMMIT ${row} ns=${ns} frames=0\n`;
  expect(parse(line('none') + line('one') + line('all')).all).toEqual({ ns: 5, frames: 0 });
  expect(() => parse(line('none') + line('one'))).toThrow('without all rows');
  expect(() => parse(line('none') + line('one') + line('all', 0))).toThrow('without all rows');
});

test('a commit that changes no observed box has 3 %, the others 100 µs', () => {
  expect(answers(pairs(200_000, 0))).toEqual(['ok', 'ok', 'ok']);
  expect(answers(pairs(200_000, 50_000))).toEqual(['ABOVE 3 %', 'ok', 'ok']);
  expect(answers(pairs(200_000, 150_000))).toEqual(['ABOVE 3 %', 'ABOVE 100 µs', 'ABOVE 100 µs']);
  // 1.5 % of a long commit is far more than 100 µs.
  expect(answers(pairs(10_000_000, 150_000))).toEqual(['ok', 'ABOVE 100 µs', 'ABOVE 100 µs']);
});

test('the whole range decides, and a control that is not steady answers nothing', () => {
  expect(answers(pairs(200_000, 100_000))[1]).toBe('CANNOT ANSWER (range crosses 100 µs)');
  expect(answers(pairs(200_000, 0), pairs(200_000, 0, 20))).toEqual(Array(3).fill('CANNOT ANSWER (control)'));
});

test('a control says which rows can answer and how many pairs they need', () => {
  const [quiet, loud] = [compare(pairs(200_000, 0, 1, 0)), compare(pairs(200_000, 0, 20, 0))];
  expect(pairsFor(quiet, 12)).toBe(12);
  expect(pairsFor(loud, 12)).toBeGreaterThan(12);
  expect(report(quiet, 12).at(-1)).toBe('pairs: 12 are enough for all rows');
  expect(report(quiet, 12)[0]).toMatch(/: can answer$/);
  expect(report(loud, 12)[0]).toMatch(/: CANNOT ANSWER \(control\)$/);
});

test('the frames of both sides are in the report, and a side has one number for all runs', () => {
  expect(report(compare(pairs(200_000, 0)), 12, compare(pairs(200_000, 0)))[1]).toContain('frames asked 0 -> 1: ok');
  const mixed = pairs(200_000, 0);
  mixed[3]!.new.one.frames = 0;
  expect(() => compare(mixed)).toThrow('a frame in some runs');
});
