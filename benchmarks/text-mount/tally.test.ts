import { expect, test } from 'vitest';
import { over, tallyOf, updatesOf } from './tally.mjs';

test('the last line of a kind is read', () => {
  const log =
    'tally end measure,layout: 0=1,2\ntally first measure,layout: 0=9,9\ntally end measure,layout: 0=3,4 1=5,6\n';
  expect(tallyOf(log, 'end')).toEqual({
    names: ['measure', 'layout'],
    hundreds: new Map([
      [0, [3, 4]],
      [1, [5, 6]],
    ]),
  });
  expect(tallyOf('', 'end')).toBeUndefined();
});

test('numbers that differ between the updates are shown as a range', () => {
  expect(
    over(
      ['a', 'b'],
      [
        [1, 2],
        [1, 5],
      ],
    ),
  ).toBe('a 1, b 2 to 5');
});

test('an update that was not counted is no result', () => {
  const hundreds = new Map(Array.from({ length: 60 }, (_, i) => [i + 1, [100, 200]]));
  expect(updatesOf({ names: ['a', 'b'], hundreds })).toBe(
    'one update of 100 texts: a 100, b 200; all 60: a 6000, b 12000',
  );
  hundreds.delete(7);
  expect(() => updatesOf({ names: ['a', 'b'], hundreds })).toThrow('not all updates');
});
