import { expect, test } from 'vitest';
import { answers, marksOf } from './marks.mjs';

const PLAN = { kind: 'remount', page: 'text-first-remount', rounds: 24, leases: 2, sides: { main: 'm', new: 'n', planted: 'p' } };
const OURS = [{ lane: 'a', at: '10:00:00' }];
type Line = { load?: number; beside?: unknown[]; new?: number };
/** A lease of 12 rounds without noise. `odd` changes single rounds. */
const lease = (odd: Record<number, Line> = {}, slower = 0) =>
  [
    ...Array.from({ length: 12 }, (_, round) => {
      const { load = 2, beside, new: time = 100 + slower } = odd[round] ?? {};
      const times = { main1: 100, main2: 100, new: time, ...(round % 2 === 1 && { planted: 110 }) };
      return { round, load, times, ...(beside && { beside }) };
    }),
    { end: 'whole', finished: 12 },
  ]
    .map((line) => JSON.stringify(line))
    .join('\n');

test('ours without load and load without ours mark a round, ours with load voids it, a known program does nothing', () => {
  expect(marksOf(lease({ 3: { beside: OURS } }), 5)[3]).toBe('marked');
  expect(marksOf(lease({ 3: { beside: OURS, load: 9 } }), 5)[3]).toBe('void');
  expect(marksOf(lease({ 3: { beside: [{ process: 'adb', at: '', listed: true }] } }), 5)[3]).toBeUndefined();
  // The load before round 3 is also the load at the end of round 2.
  expect(marksOf(lease({ 3: { load: 9 } }), 5).map(Boolean)).toEqual(Array.from({ length: 12 }, (_, i) => i === 2 || i === 3));
});

test('a clean row has one answer, and one side that is slower is seen', () => {
  expect(answers(PLAN, [lease(), lease()], 5)).toMatchObject({ marked: 0, answer: 'ok' });
  expect(answers(PLAN, [lease({}, 5), lease({}, 5)], 5)).toMatchObject({ answer: 'ABOVE 3 %' });
});

test('a marked round leaves both answers, too many leave none, and a void row has no numbers', () => {
  const marked = answers(PLAN, [lease({ 0: { beside: OURS, new: 200 } }), lease()], 5);
  expect(marked).toMatchObject({ marked: 1, answer: 'ok' });
  const many = Object.fromEntries([0, 1, 2].map((round) => [round, { beside: OURS }]));
  expect(answers(PLAN, [lease(many), lease()], 5).answer).toContain('the two differ');
  const voided = answers(PLAN, [lease({ 0: { beside: OURS, load: 9 } }), lease()], 5);
  expect(voided).toEqual({ marked: 1, answer: 'VOID (something of ours ran with load)' });
});

test('no answer before the last lease', () => {
  expect(() => answers(PLAN, [lease(), undefined], 5)).toThrow('has not ended');
});
