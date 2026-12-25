import { expect, test } from 'vitest';
import { mountOf, tallyOf, updatesOf } from './tally.mjs';

const line = (marks: [string, number, number, number][]) =>
  `tally measure,draw,other: ${marks.map(([name, ...counts]) => `${name}=${counts.join(',')}`).join(' ')}\n`;
const read = (marks: [string, number, number, number][]) => tallyOf(line(marks))!;

test('the last line is read', () => {
  expect(tallyOf('')).toBeUndefined();
  const log = `${line([['rest', 1, 1, 0]])}${line([['rest', 2, 3, 0]])}`;
  expect(tallyOf(log)).toEqual({ names: ['measure', 'draw', 'other'], marks: [{ name: 'rest', counts: [2, 3, 0] }] });
});

test('a mount has its counts between the marks', () => {
  const marks: [string, number, number, number][] = [
    ['stamp1', 5, 0, 0],
    ['h1', 300, 0, 0],
    ['stamp2', 2005, 0, 0],
    ['drawn1000', 2006, 1000, 0],
    ['rest', 2006, 1001, 0],
  ];
  expect(mountOf(read(marks))).toEqual([
    'before the first stamp of firstCommitMs: measure 5, draw 0, other 0',
    'between its two stamps: measure 2000, draw 0, other 0',
    'from the first stamp to the end of the first drawing of all texts: measure 2001, draw 1000, other 0',
    'after that until the page rested: measure 0, draw 1, other 0',
  ]);
  expect(() => mountOf(read(marks.filter(([name]) => name !== 'drawn1000')))).toThrow('0 marks drawn1000');
});

const updates = (other = 0) => {
  const marks = Array.from({ length: 60 }, (_, i): [string, number, number, number] => [
    `h${i + 1}`,
    i * 100,
    i * 100,
    0,
  ]);
  return [...marks, ['rest', 6000, 6001, other] as [string, number, number, number]];
};

test('updates with the same counts are one line', () => {
  const said = updatesOf(read(updates()));
  expect(said).toHaveLength(2);
  expect(said[0]).toMatch(/^59 of 60 updates \(1 2 .* 59\): measure 100, draw 100, other 0$/);
  expect(said[1]).toBe('1 of 60 updates (60): measure 100, draw 101, other 0');
  expect(() => updatesOf(read(updates().slice(1)))).toThrow('0 marks h1');
});

test('a hit from another thread is no result', () => {
  expect(() => updatesOf(read(updates(3)))).toThrow('3 hits from another thread');
});
