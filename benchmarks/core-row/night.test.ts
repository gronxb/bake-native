import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { randomFrom } from '../text-mount/round-math.mjs';
import colrev from './column-reverse/row.mjs';
import { inRange, nightLines, pairSpread, PART, partOf, PARTS, planNight, roomFor, roundsNeeded, smallestLimit } from './night-math.mjs';
import { calibration, CALIBRATING, checkLimits, checkNight, LOOKS, partsOf } from './rows.mjs';

const pages = colrev.decides;

/** A machine on which each page takes `ms`, one step at a place costs `each` % of it, and a start is off by up to `noise` %. */
function machine(noise = 0.3, each = { 'frames-1000': [0.05, 0, 0], 'rtl-1000': [0.045, 0, 0], 'boxes-300': [0.012, 0.03, 0], scrolls: [0, 0, 0.08] }) {
  const random = randomFrom(3);
  const started: string[] = [];
  let clock = 0;
  return {
    started,
    run: (program: string, steps?: number[]) => {
      started.push(program);
      clock += 0.5;
      return Object.fromEntries(
        pages.map((page) => {
          const cost = steps ? each[page].reduce((sum, one, at) => sum + one * steps[at], 0.1) : 0;
          return [page, { items: 1, ms: (1 + cost / 100) * (1 + ((random() - 0.5) * 2 * noise) / 100) }];
        }),
      );
    },
    look: () => [],
    now: () => clock,
    end: 19 * 60,
  };
}

test('the calibration sets the loop to 2 to 3 % on each page, and starts main and main with the loop only', () => {
  const on = machine();
  const found = calibration(colrev, on);
  expect(found.set).toBe(true);
  for (const page of pages) expect(found.found[page]).toBeGreaterThanOrEqual(2);
  for (const page of pages) expect(found.found[page]).toBeLessThanOrEqual(3);
  expect(found.steps).toHaveLength(3);
  expect(new Set(on.started)).toEqual(new Set(['main', 'loop']));
  expect(found.seconds).toBeCloseTo(0.5);
  expect(found.pairs % CALIBRATING).toBe(0);
  expect(found.looks).toHaveLength(found.pairs);
  // Two starts of main, each off by up to 0.3 % and as often by any amount: 0.3 / sqrt(3) * sqrt(2).
  for (const page of pages) expect(found.spreads[page]).toBeCloseTo(0.245, 1);
});

test('a first length that is wrong is set again, and one that never fits is said', () => {
  // The cost grows faster than the steps, so the probes lead to a wrong length.
  const bent = machine(0.05);
  const straight = bent.run;
  const looks = (power: number) =>
    calibration(colrev, { ...bent, now: () => 0, run: (program, steps) => straight(program, steps?.map((n) => 40 * (n / 40) ** power)) });
  const again = looks(1.6);
  expect(again.set).toBe(true);
  expect(again.pairs).toBeGreaterThan(2 * CALIBRATING);
  // Here the loop costs about 1 % after the probes, whatever its length.
  const all = machine(0.05);
  let starts = 0;
  const never = calibration(colrev, { ...all, now: () => 0, run: (program, steps) => all.run(program, starts++ < CALIBRATING * 4 ? steps : steps && [20, 25, 10]) });
  expect(never.set).toBe(false);
  expect(never.pairs).toBe((1 + LOOKS) * CALIBRATING);
});

test('a loop that is not seen, and a time that is over, have no result', () => {
  expect(() => calibration(colrev, machine(0.05, { 'frames-1000': [0, 0, 0], 'rtl-1000': [0, 0, 0], 'boxes-300': [0, 0, 0], scrolls: [0, 0, 0] }))).toThrow(
    'the loop is not seen on frames-1000',
  );
  expect(() => calibration(colrev, { ...machine(), end: 60 })).toThrow('the time of the calibration is over');
});

const plan = { limit: 1, pairs: 96, runs: 4 };
test('the rounds for the limit come from the spread, and the widest page decides', () => {
  const night = planNight({ ...plan, seconds: 0.6, spreads: { a: 0.5, b: 1.74 } });
  const [a, b] = night.pages;
  expect(a.rounds).toBeLessThan(b.rounds!);
  expect(night.rounds).toBe(b.rounds);
  // The older rows on this machine: 1.74 % needed 120 rounds for a limit of 1 %.
  expect(b.rounds).toBeGreaterThanOrEqual(108);
  expect(b.rounds).toBeLessThanOrEqual(144);
  expect(nightLines(night, 1).at(-1)).toMatch(/^A NIGHT IS ENOUGH: \d+ rounds/);
  // Twice the spread needs four times the rounds, and as many for twice the limit as before.
  const four = roundsNeeded({ spread: 3.48, limit: 1, pairs: 96, most: 9999 })!;
  expect(four / b.rounds!).toBeGreaterThan(3.5);
  expect(four / b.rounds!).toBeLessThan(4.5);
  expect(roundsNeeded({ spread: 3.48, limit: 2, pairs: 96, most: 9999 })).toBe(b.rounds);
});

test('when a night is too short there is no row, only the smallest difference that it proves', () => {
  const night = planNight({ ...plan, seconds: 0.6, spreads: { a: 0.5, b: 8.53 } });
  expect(night.rounds).toBeUndefined();
  const [, b] = night.pages;
  expect(b.rounds).toBeUndefined();
  expect(b.smallest).toBeGreaterThan(1);
  expect(nightLines(night, 1).at(-1)).toBe(
    `NO TIMED ROW: a night of two hours holds ${night.room.night} rounds, and that is not enough for +1 %. The smallest difference it could prove on all pages: +${b.smallest!.toFixed(2)} %`,
  );
  // With that limit the same night is enough, and with a tenth less it is not.
  const same = { spread: 8.53, pairs: 96, most: night.room.night };
  expect(roundsNeeded({ ...same, limit: b.smallest! })).toBeLessThanOrEqual(night.room.night);
  expect(roundsNeeded({ ...same, limit: b.smallest! * 0.9 })).toBeUndefined();
  // So long a start that a night holds only a few rounds proves nothing.
  expect(smallestLimit({ spread: 0.5, pairs: 96, rounds: 84 })).toBeUndefined();
  expect(planNight({ ...plan, seconds: 60, spreads: { a: 0.1 } }).rounds).toBeUndefined();
});

test('the parts of a night hold each round once, and each part fits into 19 minutes', () => {
  for (const [rounds, seconds] of [[24, 0.6], [120, 0.6], [348, 0.6], [1344, 0.6], [96, 5]]) {
    const row = { rounds, seconds, runs: 4 };
    const parts = Array.from({ length: PARTS }, (_, i) => partOf(row, i + 1)).filter((one) => one !== undefined);
    expect(parts.flatMap(({ from, to }) => Array.from({ length: to - from }, (_, i) => from + i))).toEqual(Array.from({ length: rounds }, (_, i) => i));
    for (const { from, to } of parts) expect((to - from) * 4 * seconds * 1.25).toBeLessThan(PART);
    expect(partOf(row, parts.length + 1)).toBeUndefined();
  }
  expect(() => partOf({ rounds: roomFor({ seconds: 0.6, runs: 4 }).night + 12, seconds: 0.6, runs: 4 }, 1)).toThrow('are not a night');
  expect(() => partOf({ rounds: 100, seconds: 0.6, runs: 4 }, 1)).toThrow('are not a night');
});

test('nothing timed starts without a calibration, or with other rules than the frozen ones', () => {
  const rules = 'the rules';
  const calibrated = { steps: [50, 60, 30], rounds: 120, seconds: 0.6 };
  const rulesSha256 = createHash('sha256').update(rules).digest('hex');
  expect(() => checkNight({ ...colrev, calibrated: undefined }, rules)).toThrow('no calibration yet');
  expect(() => checkNight({ ...colrev, calibrated }, rules)).toThrow('rules.md is not the one');
  expect(() => checkNight({ ...colrev, calibrated, rulesSha256 }, `${rules} `)).toThrow('rules.md is not the one');
  expect(() => checkNight({ ...colrev, calibrated: { ...calibrated, rounds: 12_000 }, rulesSha256 }, rules)).toThrow('are not a night');
  expect(() => checkNight({ ...colrev, calibrated, rulesSha256 }, rules)).not.toThrow();
  expect(partsOf({ ...colrev, calibrated })).toBe(1);
});

test('the loop of the scroll boxes: the same main, no other side, and each page at one place', () => {
  const { sides, loop } = colrev;
  expect(() => checkLimits(colrev)).not.toThrow();
  expect(Object.keys(loop.sides)).toEqual(['main', 'loop']);
  expect(loop.sides.main).toBe(sides.main);
  expect(loop.sides.loop).toMatch(/^[0-9a-f]{40}$/);
  expect([sides.reversed, sides.planted]).not.toContain(loop.sides.loop);
  expect(loop.places.flat().toSorted()).toEqual(pages.toSorted());
  expect(loop.probes.map((steps) => steps.length)).toEqual([loop.places.length, loop.places.length]);
  expect(inRange({ a: 2, b: 3 })).toBe(true);
  expect(inRange({ a: 1.99, b: 2.5 })).toBe(false);
  expect(pairSpread([1, -1, 1, -1])).toBeCloseTo(1.155, 3);
});
