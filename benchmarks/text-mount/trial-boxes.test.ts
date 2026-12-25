import { expect, test } from 'vitest';
import { checkedPlan } from './rounds.mjs';
import { fitting, PAGES, PLANNED, report, roundsFor } from './trial-boxes.mjs';
import { answerOf, starts, STARTS } from './trial.mjs';

const [MOUNT, UPDATE] = PAGES as [string, string];
const SIDES = { main: 'm', new: 'n', planted: 'p' };

test('what was planned stays when it is enough, and it is a plan that rounds.mjs takes', () => {
  expect(roundsFor(MOUNT, 3, () => 1)).toEqual({ leases: 1, rounds: 150, ok: 1 });
  expect(roundsFor(UPDATE, 20, () => 1)).toEqual({ leases: 2, rounds: 48, ok: 1 });
  for (const [page, { rounds, leases }] of Object.entries(PLANNED))
    expect(checkedPlan({ kind: page.split('-')[2], page, rounds, leases, sides: SIDES }).rounds).toBe(rounds);
});

test('it takes the fewest leases, and in them the fewest rounds with a chance of 90 %', () => {
  const from = (enough: number) => (rounds: number) => (rounds >= enough ? 0.9 : 0.89);
  // 30 rounds are 105 runs. At 16 s they take 28 minutes, and two leases hold the 50 rounds.
  expect(fitting(16)).toBe(30);
  expect(roundsFor(UPDATE, 16, from(50))).toEqual({ leases: 2, rounds: 60, ok: 0.9 });
  // At 20 s only 24 rounds fit, 28 minutes. Two leases have 48, too few, so it takes a third one.
  expect(fitting(20)).toBe(24);
  expect(roundsFor(UPDATE, 20, from(50))).toEqual({ leases: 3, rounds: 54, ok: 0.9 });
  // At 24 s 18 rounds fit: 54 in three leases, and no more.
  expect(roundsFor(UPDATE, 24, from(54))).toEqual({ leases: 3, rounds: 54, ok: 0.9 });
  expect(roundsFor(UPDATE, 24, from(55))).toBeUndefined();
});

test('a run that is too slow needs more leases, and more than three go back', () => {
  // 150 rounds are 525 runs: at 3.6 s they fit in 32 minutes, at 4 s they do not.
  expect(roundsFor(MOUNT, 3.6, () => 1)?.leases).toBe(1);
  expect(roundsFor(MOUNT, 4, () => 1)).toMatchObject({ leases: 2, rounds: 156 });
  expect(roundsFor(MOUNT, 20, () => 1)).toBeUndefined();
  expect(roundsFor(MOUNT, 3, () => 0.89)).toBeUndefined();
});

const wave = (spread: number, seconds: number, beside: Record<number, object[]> = {}) =>
  Array.from({ length: 2 * STARTS }, (_, n) => ({
    page: PAGES[n % 2]!,
    ms: 10 * (1 + spread * Math.sin(n * 2.1)),
    seconds: n % 2 ? 5 * seconds : seconds,
    beside: beside[n] ?? [],
  }));

test('the report says a time for a quiet page, and sends a wild one back', () => {
  const quiet = report(wave(0.005, 3));
  expect(quiet).toContain('rounds 150 in 1 leases');
  expect(quiet).toContain('rounds 48 in 2 leases');
  expect(quiet).toContain(`${MOUNT}: a time`);
  expect(quiet).toMatch(/median (99|100)\d{5,6} ns, for the planted side/);
  expect(report(wave(0.2, 3))).toContain(`${UPDATE}: more than 3 leases, back to the audit`);
  expect(report(wave(0.005, 3).slice(1))).toContain(`${MOUNT}: 11 of 12 starts, NO ANSWER`);
}, 60_000);

test('a marked start is left out of the second answer, and a build voids the trial', () => {
  const woke = [{ lane: 'lane-a', at: '14:23:10' }];
  const { said, without } = answerOf(wave(0.005, 3, { 4: woke }), report);
  expect(said).toBe('the same verdict without the 1 marked of 24 pairs');
  expect(without?.text).toContain(`${MOUNT}: a time`);
  const build = [{ process: 'java', at: '14:23:10', listed: false, load: true }];
  expect(answerOf(wave(0.005, 3, { 4: build }), report).closed).toMatch(/^VOID/);
}, 60_000);

test('its pages run in turn, 12 times each', () => {
  const ran: string[] = [];
  const run = (page: string) => {
    ran.push(page);
    return { page };
  };
  starts({ run, beside: () => [], note: () => {}, rest: () => ({}), pages: PAGES });
  expect(ran.slice(0, 4)).toEqual([MOUNT, UPDATE, UPDATE, MOUNT]);
  expect(ran.filter((page) => page === UPDATE)).toHaveLength(12);
});
