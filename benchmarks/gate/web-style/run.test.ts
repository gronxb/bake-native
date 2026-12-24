import { expect, test } from 'vitest';
import { judge } from './judge.mjs';
import { pairsOf, withPairs } from './run.mjs';

const ROWS = [
  'number',
  'text',
  'flex',
  'other',
  'number, side after',
  'side, number after',
  'text, side after',
  'other, side after',
];
const times = (ms: number) => Object.fromEntries(ROWS.map((row) => [row, ms]));
const run = (react: number, octane = react) => {
  const pairs = (count: number) =>
    Array.from({ length: count }, () => ({ control: times(2), old: times(2), new: times(3) }));
  return { data: { react: pairs(react), octane: pairs(octane) } };
};

test('only the number of pairs changes in the files of the bench', () => {
  const source = "import os from 'node:os';\nexport const PAIRS = 24;\nexport const x = PAIRS;\n";
  expect(withPairs(source, 12)).toBe(source.replace('24', '12'));
  expect(() => withPairs('const PAIRS = 24;\n', 12)).toThrow('no single place');
  expect(() => withPairs(source + source, 12)).toThrow('no single place');
});

test('the control of the bench is the second old run of the judge', () => {
  const { names, pairs } = pairsOf(run(12), 'octane', 12);
  expect(names).toEqual(ROWS);
  const judged = judge(pairs, names, 12);
  expect(judged.flex.control.change).toBe(0);
  expect(judged.flex.percent.change).toBeCloseTo(50);
});

test('a run that ended early, or with other rows, does not count', () => {
  expect(() => pairsOf(run(12, 11), 'octane', 12)).toThrow('octane: 11 pairs, planned 12: the run does not count');
  expect(() => pairsOf({ about: {} }, 'react', 12)).toThrow('react: 0 pairs');
  const short = run(12);
  for (const pair of short.data.react) delete (pair.old as Record<string, number>).flex;
  expect(() => pairsOf(short, 'react', 12)).toThrow('7 rows, planned 8');
});
