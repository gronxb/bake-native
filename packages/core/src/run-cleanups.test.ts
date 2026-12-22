import { expect, test } from 'vitest';
import { runCleanups } from './run-cleanups.js';

test('cleanup drains queued tasks and reports the first thrown value', () => {
  const calls: number[] = [];
  const tasks: Array<() => void> = [
    () => {
      calls.push(1);
      tasks.push(() => {
        calls.push(3);
      });
      throw Error('first');
    },
    () => {
      calls.push(2);
      throw Error('second');
    },
  ];
  expect(() => runCleanups(tasks)).toThrow('first');
  expect(calls).toEqual([1, 2, 3]);
});
