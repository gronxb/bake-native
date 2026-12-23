import assert from 'node:assert/strict';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { atRest } from './at-rest.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** An element that is at each of `tops` for one read, and then stays at the last one. */
function element(tops: (number | null)[]) {
  let reads = 0;
  const boundingBox = async () => {
    const y = tops[Math.min(reads++, tops.length - 1)];
    return y == null ? null : { x: 0, y, width: 10, height: 10 };
  };
  return { boundingBox, reads: () => reads };
}

async function run<T>(result: Promise<T>) {
  const settled = result.then(
    (value) => ({ value, error: '' }),
    (error: Error) => ({ value: undefined, error: error.message }),
  );
  await vi.runAllTimersAsync();
  return settled;
}

test('gives the box where the element stopped', async () => {
  const { value } = await run(atRest(element([53, 40, 12, 0])));
  assert.equal(value?.y, 0);
});

test('a pause before the movement counts as rest only for too few reads', async () => {
  const pause = [53, 53, 53, 20, 0];
  assert.equal((await run(atRest(element(pause)))).value?.y, 53);
  assert.equal((await run(atRest(element(pause), 8000, 5))).value?.y, 0);
});

test('equal reads count only in a row', async () => {
  const target = element([5, 5, 7, 5, 5, 5]);
  assert.equal((await run(atRest(target, 8000, 3))).value?.y, 5);
  assert.equal(target.reads(), 6);
});

test('fails while the element still moves at the limit', async () => {
  const { error } = await run(atRest(element(Array.from({ length: 100 }, (_, i) => i)), 2000));
  assert.match(error, /still moving after 2000 ms/);
  assert.match(error, /Last positions: 0,2 10x10, 0,3 10x10, .*, 0,9 10x10$/);
});

test('a page that keeps pausing for fewer reads than asked never counts as at rest', async () => {
  // Four equal reads, then 9 px further, for longer than the limit.
  const tops = Array.from({ length: 100 }, (_, i) => Math.floor(i / 4) * 9);
  assert.match((await run(atRest(element(tops), 8000, 5))).error, /still moving after 8000 ms/);
  const backAndForth = Array.from({ length: 100 }, (_, i) => (Math.floor(i / 4) % 2) * 9);
  assert.match((await run(atRest(element(backAndForth), 8000, 5))).error, /still moving after 8000 ms/);
});

test('fails when nothing is on the screen', async () => {
  assert.match((await run(atRest(element([null])))).error, /Expected the element on screen/);
});
