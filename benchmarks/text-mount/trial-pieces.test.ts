import { expect, test } from 'vitest';
import { runsOf } from './round-math.mjs';
import { answerOf, KERNING, needed, PAGES, PLANTED_PAGES, report, runAll, sizeOf } from './trial-pieces.mjs';
import { LEASE_SECONDS, STARTS } from './trial.mjs';

const said = ({ kind, page }: { kind: string; page: string }) =>
  kind === 'mount' ? `${page} views=1003 firstCommitMs=90` : `${page} updateMs=34 blocks=34 tookMs=9000`;

test('each of the twelve pages of the rules starts twelve times, and every second time from the other end', () => {
  expect(PAGES).toHaveLength(12);
  const notes: Record<string, unknown>[] = [];
  let clock = 0;
  const run = (plan: { kind: string; page: string }) => ((clock += 3000), said(plan));
  runAll({
    run,
    free: () => 40_000,
    now: () => clock,
    note: (line: Record<string, unknown>) => notes.push(line),
    beside: () => [],
  });
  expect(notes).toHaveLength(12 * STARTS + 1);
  expect(notes[0]).toEqual({ start: 0, page: 'text-wrapped-mount', ms: 90, seconds: 3, freeMib: 40_000, beside: [] });
  expect(notes[12]).toMatchObject({ start: 1, page: 'text-clamped-keep', ms: 34 });
  for (const { page } of PAGES) expect(notes.filter((note) => note.page === page)).toHaveLength(STARTS);
});

test('the four pages of the kerning are pages that android.mjs and rounds.mjs know', () => {
  expect(KERNING).toEqual([
    { kind: 'mount', page: 'text-kerned-mount' },
    { kind: 'mount', page: 'text-repeated-mount' },
    { kind: 'update', page: 'text-kerned-update' },
    { kind: 'update', page: 'text-repeated-update' },
  ]);
});

test('too little space stops the trial, before it and in it, and the reason is kept', () => {
  const notes: Record<string, unknown>[] = [];
  const note = (line: Record<string, unknown>) => notes.push(line);
  const some = { run: said, now: () => 0, note, beside: () => [] };
  expect(() => runAll({ ...some, free: () => 33_999 })).toThrow('the trial needs 34000');
  let looks = 0;
  expect(runAll({ ...some, free: () => (++looks < 5 ? 40_000 : 30_999) })).toBe(false);
  expect(notes.at(-1)).toMatchObject({ end: 'broke off', reason: '30999 MiB free, the limit is 31000' });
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

const starts = (page: string, ms: number, count = STARTS) =>
  Array.from({ length: count }, (_, i) => ({ page, ms: ms + (i % 2) / 100, seconds: 3 }));

test('the report names a page that is not complete', () => {
  const always = () => ({ control: 1, ok: 1 });
  const text = report([...starts('text-wrapped-mount', 140), ...starts('text-pieces-keep', 34, 11)], always);
  expect(text).toMatch(/text-wrapped-mount: 140\.0\d ms, .*, 12 rounds in 1/);
  expect(text).toContain('text-pieces-keep: 11 of 12 starts, NO ANSWER');
});

test('the planted work is measured on the three pages of `pieces`, and a wrong size is named', () => {
  expect(PLANTED_PAGES.map(({ page }) => page)).toEqual([
    'text-pieces-mount',
    'text-pieces-update',
    'text-pieces-keep',
  ]);
  const old = PLANTED_PAGES.flatMap(({ page }) => starts(page, 100));
  const planted = [
    ...starts('text-pieces-mount', 110),
    ...starts('text-pieces-update', 106),
    ...starts('text-pieces-keep', 110, 11),
  ];
  expect(sizeOf(old, planted).split('\n')).toEqual([
    'text-pieces-mount: 100.00 -> 110.00 ms, planted 10.0 %',
    'text-pieces-update: 100.00 -> 106.00 ms, planted 6.0 %, WRONG SIZE',
    'text-pieces-keep: 12 and 11 of 12 starts, NO ANSWER',
  ]);
});

test('the calculation itself: less spread needs fewer rounds, and too much spread gets no time', () => {
  const rounds = (spread: number) => needed({ spread, seconds: 20, starts: STARTS })?.rounds;
  expect(rounds(1)).toBe(12);
  expect(rounds(15)).toBeUndefined();
});

const AGENT = { process: 'an agent', agent: true, at: '14:23:09', worked: 1, listed: false, load: false };
/** The lines of a trial of these pages in the order of their starts. `odd`: the starts, from 0, beside which something ran. */
const trialOf = (pages: string[], slow: number[], odd: Record<number, object> = {}) => [
  { commit: 'c' },
  ...Array.from({ length: STARTS * pages.length }, (_, i) => ({
    page: pages[i % pages.length],
    ms: slow.includes(i) ? 200 : 100 + (i % 7) / 10,
    seconds: 3,
    beside: odd[i] ? [odd[i]] : [],
  })),
  { freeMib: 1 },
];
const byPage = PAGES.map(({ page }) => page);
/** Needs more rounds when the starts of a page lie apart. */
const chance = ({ spread, rounds }: { spread: number; rounds: number }) => ({
  control: 1,
  ok: rounds > spread ? 1 : 0,
});

test('a trial is judged with all starts and without the marked ones, and no number is there when the two differ', () => {
  const same = answerOf([trialOf(byPage, [], { 5: AGENT })], chance);
  expect(same.said).toBe('the same verdict without the 2 marked of 144 pairs');
  expect(same.all!.text).not.toContain('NO ANSWER');
  expect(same.without!.text).not.toContain('NO ANSWER');
  const apart = answerOf([trialOf(byPage, [5, 17, 29], { 5: AGENT, 17: AGENT, 29: AGENT })], chance);
  expect(apart.closed).toMatch(/^CANNOT ANSWER: with all pairs and without/);
  expect(answerOf([trialOf(byPage, [], { 5: { ...AGENT, load: true } })], chance).closed).toMatch(/^VOID/);
  const often = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i * 3, AGENT]));
  expect(answerOf([trialOf(byPage, [], often)], chance).closed).toContain('24 of 144 pairs are marked');
});

test('the size of the planted work is judged twice with the marks of both trials', () => {
  const pages = PLANTED_PAGES.map(({ page }) => page);
  const old = trialOf(pages, []);
  const planted = (odd: Record<number, object>) =>
    trialOf(pages, [], odd).map((line) => ('ms' in line ? { ...line, ms: line.ms * 1.1 } : line));
  expect(answerOf([old, planted({ 4: AGENT })])).toMatchObject({
    said: 'the same verdict without the 2 marked of 72 pairs',
    all: { answer: 'right,right,right' },
  });
  expect(answerOf([old, planted({ 4: { unknown: true } })]).closed).toContain('a look failed');
});
