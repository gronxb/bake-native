import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { createEmptyRows } from './list-empty-rows.js';

type Case = {
  name: string;
  limit: number;
  /** The first row, the one behind the last, how far from the viewport, and which end is the nearest. */
  runs: [number, number, number, 'start' | 'end'][];
  marked: number[];
  chosen: number[];
  waits: boolean;
  /** Only for a list with a fixed number of slots. */
  native?: object;
};
const table = new URL('../../../docs/design/list-place/empty-rows.json', import.meta.url);
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(table, 'utf8'));
const data = Array.from({ length: 40 }, (_, i) => 'r' + i);

for (const c of cases.filter((c) => !c.native))
  test(`the rows with an element: ${c.name}`, () => {
    const empty = createEmptyRows();
    data.forEach((item, row) => c.marked.includes(row) || empty.measure(item));
    const runs = c.runs.map(([from, to, distance, end]) => ({ from, to, distance, fromEnd: end === 'end' }));
    const rows: Set<number> = empty.choose(runs, data, c.limit);
    assert.deepEqual([...rows].sort((a, b) => a - b), c.chosen); // prettier-ignore
    assert.equal(empty.guessesWait, c.waits);
  });

test('with new data only the same items are still measured', () => {
  const items = [{ id: 'a' }, { id: 'b' }];
  const empty = createEmptyRows();
  for (const item of items) empty.measure(item);
  empty.keepOnly([items[0], { id: 'b' }]);
  assert.deepEqual(items.map(empty.isGuess), [false, true]);
});
