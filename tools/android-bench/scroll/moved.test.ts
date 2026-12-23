import { expect, test } from 'vitest';
import { NoAnswer, ROWS, ShortLaunch, campaign, compare, controlStatus, judge, moreShort, parse } from './moved.mjs';

const LOG = `${ROWS.map((row, i) => `BENCH ${row} = ${i + 1}.5\nRAN ${row} = ${i}.0`).join('\n')}\nBENCH done\n`;
const each = (value: number) => Object.fromEntries(ROWS.map((row) => [row, value]));
const times = (us: number) => ({ ...each(us), ran: each(12) });
/** `row` never runs the changed code on `sides`. */
const never = (all: ReturnType<typeof pairs>, row: string, sides = [0, 1]) =>
  all.map((pair) =>
    pair.map((time, side) => (sides.includes(side) ? { ...time, ran: { ...time.ran, [row]: 0 } } : time)),
  );
/** 40 pairs whose difference is `percent`, spread evenly over `spread` points; `row` alone when named. */
const pairs = (percent: number, spread = 1, row?: string) =>
  Array.from({ length: 40 }, (_, i) => {
    const other = 1000 + 10 * (percent + spread * (i / 39 - 0.5));
    return [times(1000), row ? { ...times(1000), [row]: other } : times(other)];
  });

test('a log is read only when it is complete', () => {
  expect(parse(LOG)).toMatchObject({
    bind: 1.5,
    'main thread': 5.5,
    'sticky ordinary': 7.5,
    ran: { bind: 0, 'sticky slanted': 5 },
  });
  expect(() => parse(LOG.replace('RAN draw = 2.0\n', ''))).toThrow('no count for "draw"');
  expect(parse('BENCH bind = 1.5\n')).toBeUndefined();
  expect(() => parse('FAILED the list moved 0 px instead of 9600')).toThrow('moved 0 px');
  expect(() => parse('FATAL EXCEPTION: main')).toThrow('FATAL');
  expect(() => parse(LOG.replace('BENCH draw = 3.5\n', ''))).toThrow('no time for "draw"');
  expect(() => parse(LOG.replace('3.5', '0.0'))).toThrow('no time for "draw"');
});

test('the difference is in percent of the base', () => {
  const c = compare(pairs(2, 0), 'frame');
  expect(c.median).toBeCloseTo(2);
  expect(() => compare(pairs(2).slice(1), 'frame')).toThrow('39 pairs');
});

test('3 % more is within the limit, 4 % is too slow', () => {
  expect(judge(pairs(0), pairs(2.9)).status).toBe(0);
  expect(judge(pairs(0), pairs(4)).status).toBe(1);
  expect(judge(pairs(0), pairs(-9)).status).toBe(0);
});

test('one part alone can be too slow', () => {
  expect(judge(pairs(0), pairs(4, 1, 'draw'))).toEqual({
    answers: ['ok', 'ok', 'TOO SLOW', 'ok', 'ok', 'ok', 'ok'],
    status: 1,
  });
});

test('an unsteady control cannot answer where it decides, and is only printed for a single part', () => {
  expect(controlStatus(pairs(0, 20, 'main thread'))).toBe(2);
  expect(controlStatus(pairs(1.5, 1, 'frame'))).toBe(2);
  expect(judge(pairs(0, 20, 'frame'), pairs(9)).status).toBe(2);
  expect(judge(pairs(0, 20, 'measure'), pairs(9, 1, 'measure'))).toEqual({
    answers: ['ok', 'cannot answer', 'ok', 'ok', 'ok', 'ok', 'ok'],
    status: 0,
  });
});

test('a row in which the changed code never ran gives no verdict, however slow it is', () => {
  const row = 'sticky ordinary';
  const slow = never(pairs(9, 1, row), row);
  expect(judge(never(pairs(0), row), slow)).toMatchObject({ status: 0 });
  expect(judge(never(pairs(0), row), slow).answers.at(-1)).toBe('not covered');
  // One side is enough: then the two builds did not do the same.
  expect(judge(pairs(0), never(pairs(0), 'draw', [1])).answers[2]).toBe('not covered');
});

test('without the changed code in a row that decides there is no answer, and the control already says so', () => {
  expect(controlStatus(never(pairs(0), 'frame'))).toBe(2);
  expect(judge(pairs(0), never(pairs(9), 'main thread', [1])).status).toBe(2);
});

const SHORT = '--------- beginning of main\nFAILED 296 frames instead of 300, 0 lost\n';
/** Launches whose log is `SHORT` where `short` says so, read by the real reader. */
const launches = (short: (n: number, side: string) => boolean) => {
  const order: string[] = [];
  const measure = async (side: string) => {
    order.push(side);
    return parse(short(order.length, side) ? SHORT : LOG)!;
  };
  return { order, measure };
};

test('only a launch with too few frames is a short one', () => {
  expect(() => parse(SHORT)).toThrow(ShortLaunch);
  expect(() => parse('FAILED 300 frames instead of 300, 2 lost')).toThrow(ShortLaunch);
  for (const log of ['FAILED the list moved 0 px instead of 9600', 'FAILED 309 frames instead of 300, 0 lost', `FATAL EXCEPTION: main\n${SHORT}`]) {
    expect(() => parse(log)).toThrow(Error);
    expect(() => parse(log)).not.toThrow(ShortLaunch);
  }
});

test('a short launch is measured again in its place, counted for its side, and not in the pairs', async () => {
  const redone = {};
  const { order, measure } = launches((n) => n === 4 || n === 5);
  const taken = await campaign('head', measure, redone);
  expect(taken).toHaveLength(40);
  expect(taken.flat().every((time) => time.bind === 1.5)).toBe(true);
  // The second pair begins with the head. Its base was short twice.
  expect(order.slice(0, 8)).toEqual(['base', 'head', 'head', 'base', 'base', 'base', 'base', 'head']);
  expect(order).toHaveLength(82);
  expect(redone).toEqual({ head: { base: 2, head: 0 } });
});

test('8 short launches in the whole run are measured again, the 9th ends it', async () => {
  const redone = {};
  await campaign('control', launches((n) => n <= 5).measure, redone);
  await campaign('head', launches((n) => n <= 3).measure, redone);
  expect(redone).toEqual({ control: { base: 5, control: 0 }, head: { base: 3, head: 0 } });
  await expect(campaign('head', launches((n) => n <= 4).measure, { control: { base: 5, control: 0 } })).rejects.toThrow(NoAnswer);
});

test('another failure is not measured again', async () => {
  const redone = {};
  const broken = async () => parse('FATAL EXCEPTION: main')!;
  await expect(campaign('head', broken, redone)).rejects.toThrow('FATAL');
  expect(redone).toEqual({ head: { base: 0, head: 0 } });
});

test('clearly more short launches of the head give no answer', () => {
  const control = { base: 0, control: 3 };
  expect(moreShort({ control, head: { base: 1, head: 4 } })).toBe(false);
  expect(moreShort({ control, head: { base: 1, head: 5 } })).toBe(true);
  expect(moreShort({ control, head: { base: 4, head: 0 } })).toBe(false);
});
