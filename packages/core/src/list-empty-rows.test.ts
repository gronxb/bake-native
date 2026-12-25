import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createEmptyRows } from './list-empty-rows.js';

const data = Array.from({ length: 40 }, (_, i) => 'r' + i);
const run = (from: number, to: number, distance = 0, fromEnd = false) => ({ from, to, distance, fromEnd });
const chosen = (rows: Set<number>) => [...rows].sort((a, b) => a - b);

function allMeasured() {
  const empty = createEmptyRows();
  for (const item of data) empty.measure(item);
  return empty;
}

test('the rows nearest to the viewport get the elements, no more than the limit', () => {
  const empty = allMeasured();
  const runs = () => [run(0, 10, 300, true), run(12, 15), run(20, 40, 100)];
  assert.deepEqual(chosen(empty.choose(runs(), data, 5)), [9, 12, 13, 14, 20]);
  assert.deepEqual(chosen(empty.choose([run(0, 10, 0, true)], data, 3)), [7, 8, 9]);
  assert.deepEqual(chosen(empty.choose([run(0, 10)], data, 24)), data.slice(0, 10).map((_, i) => i)); // prettier-ignore
  assert.equal(empty.guessesWait, false);
});

test('a guess comes before every measured row, and says when others wait', () => {
  const empty = allMeasured();
  for (const row of [30, 35, 39]) empty.forget(data[row]);
  assert.deepEqual(chosen(empty.choose([run(0, 40)], data, 4)), [0, 30, 35, 39]);
  assert.equal(empty.guessesWait, false);
  assert.deepEqual(chosen(empty.choose([run(0, 40)], data, 2)), [30, 35]);
  assert.equal(empty.guessesWait, true);
});

test('with new data only the same items are still measured', () => {
  const items = [{ id: 'a' }, { id: 'b' }];
  const empty = createEmptyRows();
  for (const item of items) empty.measure(item);
  empty.keepOnly([items[0], { id: 'b' }]);
  assert.deepEqual(items.map(empty.isGuess), [false, true]);
});

test('every run gets an element, also when there are more runs than the limit', () => {
  const empty = allMeasured();
  const runs = () => [run(0, 10, 300, true), run(12, 15), run(20, 40, 100)];
  assert.deepEqual(chosen(empty.choose(runs(), data, 2)), [9, 12, 20]);
  assert.deepEqual(chosen(empty.choose(runs(), data, 5)), [9, 12, 13, 14, 20]);
  // A guess speaks for its run, and only a guess without an element waits.
  for (const row of [2, 14, 30, 31]) empty.forget(data[row]);
  assert.deepEqual(chosen(empty.choose(runs(), data, 2)), [2, 14, 30]);
  assert.equal(empty.guessesWait, true);
  assert.deepEqual(chosen(empty.choose(runs(), data, 5)), [2, 12, 14, 30, 31]);
  assert.equal(empty.guessesWait, false);
});
