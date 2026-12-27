import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { turns } from './hold.mjs';
import { timeFor, withTurns } from './pairs-math.mjs';
import { campaign, iosStarts, judge, mounted, orderOf, problem, SIDES } from './pairs.mjs';
import { fault } from './screen.mjs';
import { calm, looksOf, wordsOf } from './words.mjs';

/** A device whose runs differ by up to `noise` %, always the same ones, and whose sides cost what `cost` says. */
function device(cost: Record<string, number>, noise = 1) {
  let n = 0;
  const seen: string[] = [];
  const observation = async (side: string, rows: string[]) => {
    seen.push(side);
    n++;
    return Object.fromEntries(
      rows.map((row) => [row, 100 * (cost[side] ?? 1) * (1 + (noise * Math.sin(n * 2.4)) / 100)]),
    );
  };
  return { observation, seen };
}
async function answer(cost: Record<string, number>, noise?: number) {
  const { observation, seen } = device(cost, noise);
  const kept: string[] = [];
  const said: string[] = [];
  const found = await campaign(
    ['korean'],
    observation,
    (name: string) => kept.push(name),
    (line: string) => said.push(line),
  );
  const { answers, lines } = judge(found);
  return { answer: answers.korean, kept, seen, said, found, lines };
}

test('a side without a change is ok, one above the limit is not', async () => {
  expect((await answer({ planted: 1.2 })).answer).toBe('ok');
  expect((await answer({ planted: 1.2, new: 1.1 })).answer).toBe('ABOVE 3 %');
});

test('the plan is written before the planted side and the new side run', async () => {
  const { kept, seen } = await answer({ planted: 1.2 });
  expect(kept[10]).toBe('plan');
  expect(kept.slice(0, 10).every((name) => name.startsWith('control-'))).toBe(true);
  expect(seen.slice(0, 20)).toEqual(Array(20).fill('old'));
  expect(seen.slice(20, 24)).toEqual(['old', 'planted', 'planted', 'old']);
  expect(seen.slice(40, 44)).toEqual(['old', 'new', 'new', 'old']);
});

test('a planted fault that nobody sees closes the row, and the new side never runs', async () => {
  const { answer: said, seen } = await answer({ planted: 1 });
  expect(said).toContain('planted fault is not seen');
  expect(seen).not.toContain('new');
});

test('a device that is too restless closes the row after the control', async () => {
  const { answer: said, seen } = await answer({ planted: 1.2 }, 20);
  expect(said).toContain('CANNOT ANSWER (needs');
  expect(seen).toHaveLength(20);
});

test('the order turns round with each pair', () => {
  expect([orderOf(0, 'new'), orderOf(1, 'new')]).toEqual([
    ['old', 'new'],
    ['new', 'old'],
  ]);
});

test('only the three commits with the same pages may run', () => {
  const files = (side: string, file: string) =>
    file.endsWith('commit') ? `${SIDES[side as keyof typeof SIDES]}\n` : 'pages';
  expect(problem('android', ['price', 'coins'], files)).toBeUndefined();
  expect(problem('ios', ['coins'], files)).toContain('rows for ios');
  expect(problem('ios', [], files)).toContain('rows for ios');
  expect(
    problem('ios', ['arabic'], (side: string, file: string) => (side === 'new' ? undefined : files(side, file))),
  ).toContain('new is not built');
  expect(
    problem('ios', ['arabic'], (side: string, file: string) =>
      side === 'new' && !file.endsWith('commit') ? 'x' : files(side, file),
    ),
  ).toContain('other pages');
  for (const commit of Object.values(SIDES)) expect(commit).toMatch(/^[0-9a-f]{40}$/);
});

test('a start counts only with its whole first screen, and with the views of the starts before', () => {
  const line = (more = '') =>
    `text-arabic BAKE_IOS_HYDRATED baked=true viewsBeforeHermes=81 viewsCreatedOnAdopt=0 firstCommitMs=12.5${more}`;
  const starts = iosStarts([line(), 'text-korean x', line(), line()].join('\n'), 'arabic');
  expect(mounted('arabic', starts, {})).toBe(12.5);
  expect(() => mounted('arabic', starts.slice(1), {})).toThrow('2 starts');
  expect(() => mounted('arabic', starts, { arabic: 80 })).toThrow('80 before');
  expect(() =>
    mounted(
      'korean',
      starts.map((one) => ({ ...one, views: 12 })),
      {},
    ),
  ).toThrow('12 views');
  expect(() => iosStarts(line().replace('baked=true', 'baked=false'), 'arabic')).toThrow('not taken over');
});

test('a page whose texts miss their rule, or some of its texts, stops the build', () => {
  const css = '.row.a { padding: 4px; }\n.text.a { color: red; }';
  const page = (count: number, text = ['a', 'text']) => ({
    css,
    nodes: Array.from({ length: count }, (_, i) => [
      { tag: 'View', text: null, parent: null, classList: ['a', 'row'] },
      { tag: 'Text', text: 'x', parent: i * 2, classList: text },
    ]).flat(),
  });
  expect(fault('text-korean', page(40))).toBeUndefined();
  expect(fault('text-korean', page(39))).toContain('39 texts');
  expect(fault('text-korean', page(40, ['text']))).toContain('rule of .text');
});

test('a run says no number, and the answer does', async () => {
  const { said, lines } = await answer({ planted: 1.2 });
  expect(said).toEqual(['control: 10 pairs', 'planted: 10 pairs', 'compare: 10 pairs']);
  expect(lines[0]).toBe('nothing of ours was seen beside it');
  expect(lines.join('\n')).toMatch(/korean, old to new: .* ms, .* 10 pairs\n== korean \(limit 3 %\): ok$/);
});

const LOAD = [{ lane: 'load', at: '00:05:00' }];
/** The looks of 30 pairs, with load beside the pairs of `marked`. */
const beside =
  (...marked: number[]) =>
  (pairs: unknown[]) =>
    pairs.map((_, i) => (marked.includes(i + 1) ? LOAD : []));

test('load beside a pair marks it, and a verdict has to hold without the marked pairs', async () => {
  const { found } = await answer({ planted: 1.2 });
  expect(judge(found, beside(30)).answers.korean).toBe('ok');
  // 2 of 10 pairs are more than 15 %, in each step.
  for (const two of [
    [1, 10],
    [11, 20],
    [21, 30],
  ])
    expect(judge(found, beside(...two)).answers.korean).toContain('2 of 10 pairs are marked');
  expect(judge(found, beside(10, 11, 21)).answers.korean).toBe('ok');
  // One slow pair alone takes the row over its limit: only that pair is marked.
  const slow = structuredClone(found);
  slow.compare[9]!.other = { korean: 200 };
  const { answers, lines } = judge(slow, beside(30));
  expect(answers.korean).toContain('the verdict is not the same');
  expect(lines.join('\n')).not.toContain(' ms');
});

test('a pair that nobody has a word for closes the row', async () => {
  const { found } = await answer({ planted: 1.2 });
  const unknown = (pairs: unknown[]) => pairs.map((_, i) => (i === 22 ? [{ unknown: true }] : []));
  expect(judge(found, unknown).answers.korean).toContain('a look failed');
});

/** A run whose observations take `seconds` each, and which has to end after `limit` minutes. Before pair 6 and pair 16 the queue has a turn of `turn` minutes. */
async function timed(seconds: number, limit: number, turn = 0) {
  let [now, pair] = [0, 0];
  const { observation, seen } = device({ planted: 1.2 });
  const run = campaign(
    ['korean'],
    async (side: string, rows: string[]) => ((now += seconds * 1000), observation(side, rows)),
    () => {},
    () => {},
    { now: () => now, until: limit * 60_000, rest: async () => void (++pair % 10 === 6 && pair < 20 && (now += turn * 60_000)) },
  );
  const found = await run.catch((error: Error) => error.message);
  return { seen, found, end: typeof found === 'string' ? found : judge(found) };
}

test('a run that does not fit any more ends after the control, and none begins a pair too late', async () => {
  expect(await timed(30, 30)).toMatchObject({ end: { answers: { korean: 'ok' } } });
  const { seen, end } = await timed(30, 29);
  expect(end).toMatchObject({
    answers: { korean: 'CANNOT ANSWER (20 more pairs need 20 minutes, 19 are left)' },
  });
  expect(seen).toHaveLength(20);
  expect(await timed(30, 5)).toMatchObject({ end: 'the time is over after 5 of 10 pairs of control' });
  // The turns of the merge queue take nothing from the time of the pairs, and give them none.
  expect(await timed(30, 30, 10)).toMatchObject({ end: { answers: { korean: 'ok' } } });
  expect((await timed(30, 29, 10)).end).toEqual(end);
});

test('the trial gives the time of a run', () => {
  // 30 and 60 pairs of 2 x 30 s, and a quarter more.
  expect(timeFor(30)).toMatchObject({ ok: true, limit: 75 });
  expect(timeFor(60)).toMatchObject({ ok: true, limit: 90 });
  expect(timeFor(73).ok).toBe(false);
  // 10 minutes for the queue after each 20.
  expect([15, 20, 75, 90].map(withTurns)).toEqual([15, 30, 105, 130]);
  expect(() => timeFor(Number.NaN)).toThrow('no time');
});

test('only a new "quiet" lets a run start, and a wrong line is not repeated', () => {
  const at = Date.parse('2026-12-28T09:00:00Z');
  const words = wordsOf('2026-12-28T08:00:00Z not quiet\n2026-12-28T08:58:00Z quiet\n');
  expect(calm(words, at)).toBe(true);
  expect(calm(words, at + 5 * 60_000)).toBe(false);
  expect(calm(wordsOf('2026-12-28T08:58:00Z quiet\n2026-12-28T08:59:00Z not quiet'), at)).toBe(false);
  expect(calm([], at)).toBe(false);
  expect(() => wordsOf('2026-12-28T08:58:00Z quiet\nsome program 40 %')).toThrow(/^line 2 is not/);
  try {
    wordsOf('some program 40 %');
  } catch (error) {
    expect(String(error)).not.toContain('program');
  }
});

test('each pair needs a word from its own time, and a word is about the time since the one before', () => {
  const pairs = [
    { began: 0, ended: 50_000 },
    { began: 200_000, ended: 250_000 },
    { began: 400_000, ended: 450_000 },
  ];
  const quiet = [0, 40_000, 210_000].map((at) => ({ at, word: 'quiet' }));
  const unknown = [{ unknown: true }];
  expect(looksOf(pairs, [...quiet, { at: 300_000, word: 'not quiet' }])).toEqual([[], LOAD, unknown]);
  // From 210 s to 360 s: too late for a word of the second pair, but its time reaches back into it.
  const late = [{ lane: 'load', at: '00:06:00' }];
  expect(looksOf(pairs, [...quiet, { at: 360_000, word: 'not quiet' }])).toEqual([[], late, unknown]);
  // No word before the first pair, and none after the end of the last one.
  expect(looksOf(pairs.slice(0, 1), quiet.slice(1))).toEqual([unknown]);
  expect(looksOf(pairs.slice(0, 1), quiet.slice(0, 2))).toEqual([unknown]);
});

test('the words decide whether a whole run has an answer', async () => {
  // 30 pairs of 60 s, and a word every 30 s.
  const { found } = await timed(30, 30);
  const words = Array.from({ length: 63 }, (_, n) => ({ at: n * 30_000, word: 'quiet' }));
  const judged = (more: { at: number; word: string }[], from = words) =>
    judge(found, (pairs: { began: number; ended: number }[]) => looksOf(pairs, [...from, ...more]));
  expect(judged([]).answers.korean).toBe('ok');
  // Ours: void inside a pair of any step, and nothing before the first one.
  expect(judged([{ at: -30_000, word: 'ours' }]).answers.korean).toBe('ok');
  for (const at of [285_000, 885_000, 1_485_000]) {
    const { answers, lines } = judged([{ at, word: 'ours' }]);
    expect(answers.korean).toContain('VOID');
    expect(lines.join('\n')).not.toContain(' ms');
  }
  // Nobody has a word for pair 23.
  const holed = words.filter(({ at }) => at < 1_320_000 || at > 1_440_000);
  const { answers, lines } = judged([], holed);
  expect(answers.korean).toContain('a look failed');
  expect(lines.join('\n')).not.toContain(' ms');
});

test('the merge queue gets a turn after 20 minutes, and only our own file goes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'hold-'));
  try {
    const [hold, looked] = [join(folder, 'quiet'), join(folder, 'looked')];
    let now = 0;
    let during: boolean | undefined;
    const sleep = async (ms: number) => {
      during = existsSync(hold);
      if ((now += ms) >= 25 * 60_000) writeFileSync(looked, '');
    };
    writeFileSync(hold, '#1498 (bench-mini 7)\n');
    const rest = turns({ hold, looked, mine: '(bench-mini 7)', now: () => now, sleep });
    now = 19 * 60_000;
    expect(await rest()).toBe(false);
    now = 21 * 60_000;
    expect(await rest()).toBe(true);
    expect([during, now]).toEqual([false, 25 * 60_000]);
    expect(readFileSync(hold, 'utf8')).toBe('#1498 (bench-mini 7)\n');
    // 10 minutes at most, without a look of the queue.
    const other = turns({ hold, looked: join(folder, 'none'), mine: '(bench-mini 7)', now: () => now, sleep });
    now += 20 * 60_000;
    const before = now;
    expect(await other()).toBe(true);
    expect(now).toBe(before + 10 * 60_000);
    now += 21 * 60_000;
    writeFileSync(hold, 'another bench');
    await expect(rest()).rejects.toThrow('not ours');
    expect(readFileSync(hold, 'utf8')).toBe('another bench');
  } finally {
    rmSync(folder, { recursive: true });
  }
});
