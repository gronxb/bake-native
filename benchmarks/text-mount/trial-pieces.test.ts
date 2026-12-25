import { expect, test } from 'vitest';
import { runsOf } from './round-math.mjs';
import { needed, PAGES, report, rowOf, runAll } from './trial-pieces.mjs';
import { LEASE_SECONDS, STARTS } from './trial.mjs';

const said = ({ kind, page }: { kind: string; page: string }) =>
  kind === 'mount' ? `${page} views=1003 firstCommitMs=90` : `${page} updateMs=34 blocks=34 tookMs=9000`;

test('each of the twelve pages of the rules starts twelve times, and every second time from the other end', () => {
  expect(PAGES).toHaveLength(12);
  const notes: Record<string, unknown>[] = [];
  let clock = 0;
  const run = (plan: { kind: string; page: string }) => ((clock += 3000), said(plan));
  runAll({ run, free: () => 40_000, now: () => clock, note: (line: Record<string, unknown>) => notes.push(line) });
  expect(notes).toHaveLength(12 * STARTS);
  expect(notes[0]).toEqual({ start: 0, page: 'text-wrapped-mount', ms: 90, seconds: 3, freeMib: 40_000 });
  expect(notes[12]).toMatchObject({ start: 1, page: 'text-clamped-keep', ms: 34 });
  for (const { page } of PAGES) expect(notes.filter((note) => note.page === page)).toHaveLength(STARTS);
});

test('too little space stops the trial, before it and in it', () => {
  const some = { run: said, now: () => 0, note: () => {} };
  expect(() => runAll({ ...some, free: () => 33_999 })).toThrow('the trial needs 34000');
  let looks = 0;
  expect(() => runAll({ ...some, free: () => (++looks < 5 ? 40_000 : 30_999) })).toThrow('the limit is 31000');
});

test('a row takes the fewest rounds that are enough, in one lease before two', () => {
  const from = (least: number) => (plan: { rounds: number }) => ({ control: 1, ok: plan.rounds >= least ? 0.9 : 0.89 });
  const page = { spread: 3, seconds: 20, starts: STARTS };
  expect(needed(page, from(18))).toMatchObject({ rounds: 18, leases: 1 });
  expect(needed(page, from(0))).toMatchObject({ rounds: 12, leases: 1 });
  // 24 rounds of 84 runs fit in one lease, and 30 do not.
  expect([runsOf(24) * 20 <= LEASE_SECONDS, runsOf(30) * 20 <= LEASE_SECONDS]).toEqual([true, false]);
  expect(needed(page, from(30))).toMatchObject({ rounds: 36, leases: 2, minutes: (runsOf(18) * 2 * 20) / 60 });
  expect(needed(page, from(49))).toBeUndefined();
});

test('the report says when the planted work has the wrong size, and when a page is not complete', () => {
  const starts = (page: string, ms: number, count = STARTS) =>
    Array.from({ length: count }, (_, i) => ({ page, ms: ms + (i % 2) / 100, seconds: 3 }));
  const always = () => ({ control: 1, ok: 1 });
  const mount = { kind: 'mount', page: 'text-styles-mount' };
  expect(rowOf(mount, starts(mount.page, 85), always).planted).toBeCloseTo(10, 1);
  const text = report(
    [...starts('text-styles-mount', 140), ...starts('text-wrapped-mount', 140), ...starts('text-pieces-keep', 34, 11)],
    always,
  );
  expect(text).toMatch(/text-styles-mount: .*planted \+6\.1 %, WRONG SIZE/);
  expect(text).toMatch(/text-wrapped-mount: .*no planted work, 12 rounds in 1/);
  expect(text).toContain('text-pieces-keep: 11 of 12 starts, NO ANSWER');
});

test('the calculation itself: less spread needs fewer rounds, and too much spread gets no time', () => {
  const rounds = (spread: number) => needed({ spread, seconds: 20, starts: STARTS })?.rounds;
  expect(rounds(1)).toBe(12);
  expect(rounds(15)).toBeUndefined();
});
