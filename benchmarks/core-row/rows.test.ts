import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkLimits, exitOf, foreign, lanesNow, listsUsed, notOurs, orderOf, result, STEP, timesOf, verdict } from './rows.mjs';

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
    'not on the list: 7, parent 1, 0 min old: /opt/bin/cargo build --token=1\nnot on the list: 8, parent 1, 3 min old: gh pr list\nOWN PROCESSES: 2 not on the list, NOT STARTED\n';
  expect(foreign({ status: 6, stdout })).toEqual([
    { pid: '7', process: 'cargo', listed: false, load: true },
    { pid: '8', process: 'gh', listed: false, load: false },
  ]);
  expect(foreign({ status: 0, stdout: 'OWN PROCESSES: ok, 300 seen\n' })).toEqual([]);
  expect(foreign({ status: 1, stdout: '' })).toEqual([{ unknown: true }]);
});
