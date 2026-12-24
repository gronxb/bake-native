import { expect, test } from 'vitest';
import { settled } from './settled.ts';

const from = (values: number[][]) => {
  let reads = 0;
  return { read: async () => values[Math.min(reads++, values.length - 1)], count: () => reads };
};
const pause = async () => {};

test('a view that slides in is read after it came to rest', async () => {
  const view = from([
    [442, 659],
    [390, 659],
    [362, 659],
    [362, 659],
    [0, 0],
  ]);
  expect(await settled(view.read, pause)).toEqual([362, 659]);
  expect(view.count()).toBe(4);
});

test('a view that never rests is an error, not its last place', async () => {
  let x = 0;
  await expect(settled(async () => [x++], pause, 5)).rejects.toThrow(
    'still moving after 5 readings, the last one was [4]',
  );
});
