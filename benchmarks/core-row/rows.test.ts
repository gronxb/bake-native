import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parentsOf } from '../text-mount/beside.mjs';
import { limitsFrom } from './980/row.mjs';
import { checkLimits, countAnswer, countLines, countsOf, exitOf, foreign, lanesNow, listsUsed, notOurs, orderOf, patched, planFor, result, STEP, timesOf, verdict } from './rows.mjs';

test.each([[['a']], [['a', 'b']]])('each run has each place, and follows each other run, equally often: %s', (sides) => {
  const orders = Array.from({ length: STEP }, (_, round) => orderOf(round, sides));
  const runs = ['main1', 'main2', ...sides];
  for (const order of orders) expect(order.toSorted()).toEqual(runs.toSorted());
  for (const run of runs)
    for (let place = 0; place < runs.length; place++)
      expect(orders.filter((order) => order[place] === run).length).toBe(STEP / runs.length);
  const after = Object.groupBy(
    orders.flatMap((order) => order.slice(1).map((run, i) => `${order[i]} ${run}`)),
    (pair) => pair,
  );
  expect(Object.keys(after).length).toBe(runs.length * (runs.length - 1));
  expect(new Set(Object.values(after).map((all) => all?.length)).size).toBe(1);
});

test('the times of a start', () => {
  const said = '\nrunning 1 test\ntest probe ... \nTIME big 1000 3.250000\nTIME small 100 0.1\nok\n';
  expect(timesOf(said, ['big'])).toEqual({ big: { items: 1000, ms: 3.25 }, small: { items: 100, ms: 0.1 } });
  expect(() => timesOf('TIME small 100 0.1\n', ['big'])).toThrow('not the times of big');
});

const start = (ms: number, small = 1) => ({ big: { items: 1000, ms }, small: { items: 100, ms: small } });
/** 24 rounds in which the sides take so many ms, `main` 100. */
const rounds = (a: number, b: number, wave = 0.2, small = 1) =>
  Array.from({ length: 24 }, (_, n) => ({
    main1: start(100),
    main2: start(100 + ((n % 5) - 2) * wave),
    a: start(a, small),
    b: start(b),
  }));
const plan = { sides: ['a', 'b'], decides: ['big'] };

test('the answer for each side', () => {
  expect(verdict(rounds(100, 101), plan).answer).toBe('a big: ok, b big: ok');
  expect(verdict(rounds(106, 100), plan).answer).toBe('a big: ABOVE 3 %, b big: ok');
  expect(verdict(rounds(100, 100, 4), plan).answer).toContain('CANNOT ANSWER (control)');
  // The small page takes twice as long and decides nothing, until it is on the list.
  expect(verdict(rounds(100, 100, 0.2, 2), plan).answer).toBe('a big: ok, b big: ok');
  expect(verdict(rounds(100, 100, 0.2, 2), { ...plan, decides: ['big', 'small'] }).answer).toContain('a small: ABOVE');
  // 6 ms for 1,000 items are 6 us for one.
  expect(verdict(rounds(106, 100), plan).pages[0].each[0].us.change).toBeCloseTo(6, 1);
});

test('a limit in us for one item takes the place of the 3 %', () => {
  // 6 ms for 1,000 items are 6 us for one.
  const withLimit = (us: number) => verdict(rounds(106, 100), { ...plan, limitUs: { big: us } }).answer;
  expect(withLimit(7)).toBe('a big: ok, b big: ok');
  expect(withLimit(5)).toBe('a big: ABOVE 5 us, b big: ok');
  expect(exitOf(withLimit(5))).toBe(1);
  expect(verdict(rounds(100, 100, 4), { ...plan, limitUs: { big: 7 } }).answer).toContain('CANNOT ANSWER (control)');
  expect(() => checkLimits({ decides: ['big'], limitUs: { big: undefined } })).toThrow('no number yet');
  expect(() => checkLimits({ decides: ['big'], limitUs: { small: 1 } })).toThrow('does not decide');
  expect(() => checkLimits({ decides: ['big'] })).not.toThrow();
});

test('a page that alone needs too many rounds decides no more by its time, when the row says so', () => {
  const row = { decides: ['big', 'small'], elseCounted: ['small'] };
  // The spreads of the first try, 25 December.
  const first = planFor({ big: 1.74, small: 8.06 }, row);
  expect(first.decides).toEqual(['big']);
  expect(first.plan?.rounds).toBe(24);
  // Narrow enough: both decide, and the wider one sets the rounds.
  const narrow = planFor({ big: 1.74, small: 3.6 }, row);
  expect(narrow.decides).toEqual(['big', 'small']);
  expect(narrow.plan?.rounds).toBe(72);
  // The other page is too wide as well, or the row does not say so: no round starts.
  for (const [spreads, given] of [
    [{ big: 8.06, small: 8.06 }, row],
    [{ big: 8.06, small: 1 }, row],
    [{ big: 1.74, small: 8.06 }, { decides: row.decides }],
    [{ small: 8.06 }, { decides: ['small'], elseCounted: ['small'] }],
  ] as const)
    expect(planFor(spreads, given)).toEqual({ decides: given.decides, plan: undefined });
  expect(() => checkLimits({ decides: ['big'], elseCounted: ['small'] })).toThrow('does not decide');
  expect(() => checkLimits(row)).toThrow('needs a countPatch');
});

test('then its count decides: no side takes more steps than main', () => {
  const counts = {
    main: { small: { steps: 10, least: 10 } },
    a: { small: { steps: 10, least: 9 } },
    b: { small: { steps: 11, least: 11 } },
  };
  const said = countAnswer(counts, ['small'], ['a', 'b']);
  expect(said).toBe('a small: ok by the count (10 steps, main 10), b small: ABOVE main by the count (11 steps, main 10)');
  const quiet = Array.from({ length: 24 }, () => []);
  const all = rounds(100, 100, 0.2, 2);
  expect(result(all, quiet, { sides: { main: '', a: '', b: '' }, decides: ['big'] }, said)).toMatchObject({ exit: 1 });
  const fine = result(all, quiet, { sides: { main: '', a: '' }, decides: ['big'] }, countAnswer(counts, ['small'], ['a']));
  expect(fine.exit).toBe(0);
  expect(fine.lines.at(-1)).toBe('ANSWER: a big: ok, a small: ok by the count (10 steps, main 10)');
  // Both decide by their times: the count says nothing.
  expect(countAnswer(counts, [], ['a', 'b'])).toBe('');
  expect(countAnswer(counts, ['small'], ['a'], 'without x')).toBe('a small: ok by the count (10 steps, main 10; without x)');
  expect(countLines(counts, { small: 10 })).toEqual([
    'count, no time: main small 10 steps, the same in each change',
    'count, no time: a small 10 steps, NOT THE SAME in each change, the fewest 9',
    'count, no time: b small 11 steps, the same in each change',
  ]);
  expect(countLines(counts, { small: 12 }).at(-1)).toBe('NOT AS EXPECTED: main small has 10 steps, by the code 12. The row goes on');
  expect(countsOf('\nCOUNT small 12 11\nok\n', ['small'])).toEqual({ small: { steps: 12, least: 11 } });
  for (const wrong of ['COUNT small 0 0\n', 'COUNT small 3 0\n', 'COUNT small 3\n', 'COUNT big 3 3\n', '']) expect(() => countsOf(wrong, ['small'])).toThrow('no counts of small');
});

test('the counter goes to every place or nowhere, and the pages of #1176 have theirs', async () => {
  expect(patched('a b a', [['a', 'c', 2], ['b', 'd']])).toBe('c d c');
  for (const text of ['a', 'a a a', '']) expect(() => patched(text, [['a', 'c', 2]])).toThrow('in place of 2');
  const row = (await import('./1176/row.mjs')).default;
  expect(() => checkLimits(row)).not.toThrow();
  const pages = readFileSync(new URL('1176/pages.rs', import.meta.url), 'utf8');
  const [, changes] = Object.entries(row.countPatch).find(([file]) => file.endsWith('pages.rs')) ?? [];
  expect(patched(pages, changes)).toContain('NodeCssHandle::steps;');
});

test('without a list of the lanes nothing starts', () => {
  expect(() => lanesNow('')).toThrow('LANES is not');
  expect(() => lanesNow('lanes.txt')).toThrow('LANES is not');
  expect(() => lanesNow(import.meta.filename)).toThrow('a line of the lanes');
});

test('a report names the local lists by their hash only', () => {
  const file = import.meta.filename;
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  expect(listsUsed({ one: file, two: `${file}.missing`, three: undefined })).toEqual([
    `local list, one: SHA-256 ${hash}`,
    'local list, two: none',
    'local list, three: none',
  ]);
});

test('the exit status: above goes before cannot answer', () => {
  expect(exitOf('a big: ok, b big: ok')).toBe(0);
  expect(exitOf('a big: CANNOT ANSWER (control), b big: ABOVE 3 %')).toBe(1);
  expect(exitOf('a big: ok, b big: CANNOT ANSWER (range crosses 3 %)')).toBe(2);
});

test('load beside a round closes the row without a number, until the audit decides that it was not ours', () => {
  const row = { title: '', sides: { main: '', a: '', b: '' }, decides: ['big'] };
  const looks = rounds(100, 100).map((_, i) =>
    i === 3 ? [{ process: 'cargo', listed: false, load: true, at: '10:00:00' }] : [],
  );
  const closed = result(rounds(100, 100), looks, row);
  expect(closed.exit).toBe(3);
  expect(closed.lines).toEqual([expect.stringMatching(/^ANSWER: VOID/)]);
  const open = result(rounds(100, 100), notOurs(looks), row);
  expect(open.exit).toBe(0);
  expect(open.lines[0]).toBe('the same verdict without the 2 marked of 24 pairs');
});

test('what own.py does not know: a build is load, another program is not, a failed look is unknown', () => {
  const stdout =
    'not on the list: 7, parent 1, 0 min old: /opt/bin/cargo build --token=1\nnot on the list: 8, parent 30, 3 min old: gh pr list\nOWN PROCESSES: 2 not on the list, NOT STARTED\n';
  const ps = () => '    1     0 /sbin/launchd\n   20     1 /Applications/Some App.app/Contents/MacOS/Some App\n   30    20 -zsh\n';
  expect(foreign({ status: 6, stdout }, ps)).toEqual([
    { pid: '7', process: 'cargo', listed: false, load: true, parents: ['launchd'] },
    { pid: '8', process: 'gh', listed: false, load: false, parents: ['-zsh', 'Some App', 'launchd'] },
  ]);
  expect(parentsOf('40', ps())).toEqual(['gone (40)']);
  expect(foreign({ status: 6, stdout }, () => '').map(({ parents }) => parents)).toEqual([['gone (1)'], ['gone (30)']]);
  const never = () => { throw new Error('ps is not needed'); };
  expect(foreign({ status: 0, stdout: 'OWN PROCESSES: ok, 300 seen\n' }, never)).toEqual([]);
  expect(foreign({ status: 1, stdout: '' }, never)).toEqual([{ unknown: true }]);
});

test('the limit of #980: 1 % of the shortest start of main that counts, for 1,000 texts', () => {
  const files = (more = {}, said = {}) => ({
    'ios-mount-starts.json': JSON.stringify({ closed: null, used: [2, 3, 4, 5], ...said }),
    // Start 1 is the shortest, but it is marked.
    'ios-mount-control.jsonl': [40, 90, 80, 85, 95].map((ms) => JSON.stringify({ exit: 0, rows: {
      'text-fits-mount firstCommitMs': ms * 1e6, 'text-wrapped-mount firstCommitMs': ms * 2e6, ...more } })).join('\n'),
  });
  const of = (all: Record<string, string>) => limitsFrom('/main', (file) => all[file.split(/[\\/]/).at(-1)!]);
  expect(of(files())).toEqual({ fits: 0.8, wrapped: 1.6 });
  expect(() => of(files({}, { closed: 'CANNOT ANSWER: x' }))).toThrow('CANNOT ANSWER');
  expect(() => of(files({}, { used: [1, 6] }))).toThrow('not those');
  expect(() => of(files({}, { used: [1, 2, 3] }))).toThrow('3 starts');
  expect(() => of(files({ 'text-fits-mount firstCommitMs': undefined }))).toThrow('fits');
  // Without the starts it has no limit, and nothing is timed.
  expect(limitsFrom(undefined)).toEqual({ fits: undefined, wrapped: undefined });
  expect(() => checkLimits({ decides: ['fits'], limitUs: { fits: undefined } })).toThrow('no number yet');
});

test('#980: full commits, and each page that decides is a page', async () => {
  const row = (await import('./980/row.mjs')).default;
  const pages = readFileSync(new URL('980/pages.rs', import.meta.url), 'utf8');
  for (const sha of Object.values(row.sides)) expect(sha).toMatch(/^[0-9a-f]{40}$/);
  for (const page of row.decides) expect(pages).toContain(`Page { name: "${page}"`);
  // Both kits time the same commits.
  const ios = readFileSync(new URL('../text-mount/run-980-ios.sh', import.meta.url), 'utf8');
  expect(ios).toContain(`BASE=${row.sides.main}\n`);
  expect(ios).toContain(`HEAD_980=${row.sides.pr980}\n`);
});

test.each(['1176', '1276'])('the row %s: full commits, limits, and each page that decides is a page', async (name) => {
  const row = (await import(`./${name}/row.mjs`)).default;
  const pages = readFileSync(new URL(`${name}/pages.rs`, import.meta.url), 'utf8');
  expect(() => checkLimits(row)).not.toThrow();
  expect(new Set(Object.values(row.sides)).size).toBe(Object.keys(row.sides).length);
  for (const sha of Object.values(row.sides)) expect(sha).toMatch(/^[0-9a-f]{40}$/);
  for (const page of row.decides) expect(pages).toContain(`Page { name: "${page}"`);
});
