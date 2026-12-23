import { expect, test } from 'vitest';
import { ROWS, compare, controlStatus, judge, parse } from './moved.mjs';

const LOG = `${ROWS.map((row, i) => `BENCH ${row} = ${i + 1}.5`).join('\n')}\nBENCH done\n`;
const times = (us: number) => Object.fromEntries(ROWS.map((row) => [row, us]));
/** 40 pairs whose difference is `percent`, spread evenly over `spread` points; `row` alone when named. */
const pairs = (percent: number, spread = 1, row?: string) =>
  Array.from({ length: 40 }, (_, i) => {
    const other = 1000 + 10 * (percent + spread * (i / 39 - 0.5));
    return [times(1000), row ? { ...times(1000), [row]: other } : times(other)];
  });

test('a log is read only when it is complete', () => {
  expect(parse(LOG)).toEqual({ bind: 1.5, measure: 2.5, draw: 3.5, frame: 4.5, 'main thread': 5.5 });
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
  expect(judge(pairs(0), pairs(4, 1, 'draw'))).toEqual({ answers: ['ok', 'ok', 'TOO SLOW', 'ok', 'ok'], status: 1 });
});

test('an unsteady control cannot answer where it decides, and is only printed for a single part', () => {
  expect(controlStatus(pairs(0, 20, 'main thread'))).toBe(2);
  expect(controlStatus(pairs(1.5, 1, 'frame'))).toBe(2);
  expect(judge(pairs(0, 20, 'frame'), pairs(9)).status).toBe(2);
  expect(judge(pairs(0, 20, 'measure'), pairs(9, 1, 'measure'))).toEqual({
    answers: ['ok', 'cannot answer', 'ok', 'ok', 'ok'],
    status: 0,
  });
});
