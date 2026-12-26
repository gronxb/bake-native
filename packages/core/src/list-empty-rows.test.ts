import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { createEmptyRows } from './list-empty-rows.js';
import { createTimelineLayout } from './virtual-list-engine.js';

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

/** A list as the renderers have it: each row with an element is measured, until no render follows. */
function openList<Item>(estimate: number, limit: number, keyOf: (item: Item, row: number) => string) {
  const layout = createTimelineLayout({ estimatedHeight: estimate, dynamic: true });
  layout.setViewport(80);
  return {
    layout,
    show(data: Item[], height: (item: Item, row: number) => number) {
      layout.syncConfig({ data, keyExtractor: keyOf, estimatedHeight: estimate, dynamic: true });
      for (let turn = 0; turn < 20; turn++) {
        const rows: number[] = layout.slotRows(limit);
        const changed = rows.map((row) => layout.measureRow(row, keyOf(data[row], row), height(data[row], row)).changed);
        if (!changed.includes(true)) return layout.totalHeight();
      }
      return assert.fail('the list never rests');
    },
  };
}

// The key of a row can be its place. Then an item that moves has another key, and another height.
for (const limit of [1, 2])
  test(`an empty item that gets the key of another one is measured again, with ${limit} elements`, () => {
    const list = openList<string>(40, limit, (_, row) => String(row));
    const height = (item: string, row: number) => (row === 1 && item === 'a' ? 40 : 0);
    assert.equal(list.show(['a', 'b'], height), 0, 'SETUP: both are empty');
    assert.equal(list.show(['b', 'a'], height), 40);
  });

for (const [name, from, to] of [
  ['grows to half a pixel', 0, 0.5],
  ['with half a pixel gets empty', 0.5, 0],
  ['grows to a pixel', 0, 1],
] as const)
  test(`a row that ${name} changes the list`, () => {
    const layout = createTimelineLayout({ count: 3, estimatedHeight: 40, dynamic: true });
    layout.setViewport(80);
    layout.measureRow(1, 'b', from);
    assert.equal(layout.rowHeight(1), from, 'SETUP');
    assert.equal(layout.measureRow(1, 'b', to).changed, true);
    assert.equal(layout.rowHeight(1), to);
  });
