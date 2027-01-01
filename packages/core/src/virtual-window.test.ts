// The window of a List against its definition: which rows touch the viewport and its overscan, found by looking
// at every row instead of by a division.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { virtualFirst, virtualLast, virtualPool, virtualSlotRow } from './virtual-window.js';

const LISTS = [
  { itemHeight: 64, count: 5000, overscan: 1, top: 312.5, height: 844 },
  { itemHeight: 64, count: 30, overscan: 1, top: 0, height: 844 },
  { itemHeight: 44.5, count: 1000, overscan: 0.5, top: 1000, height: 300 },
  { itemHeight: 64, count: 200, overscan: 0, top: 128, height: 640 },
  // A list that is not measured yet counts as 800 px high.
  { itemHeight: 100, count: 200, overscan: 1, top: 50, height: 0 },
  { itemHeight: 64, count: 0, overscan: 1, top: 0, height: 844 },
];
const OFFSETS = [0, 1, 100, 128, 311.5, 312.5, 1155.5, 1156.5, 2000, 5000.25, 12345.75, 24000, 99999, 318500, 320000];

test('the window holds the rows that touch the viewport and its overscan, and no row before them', () => {
  for (const { itemHeight, count, overscan, top, height } of LISTS) {
    const seen = height || 800;
    const pool = virtualPool(height, itemHeight, overscan, 0);
    for (const y of OFFSETS) {
      const from = y - seen * overscan;
      const to = y + seen + seen * overscan;
      const rows = Array.from({ length: count }, (_, row) => row);
      const firstTouched = rows.find((row) => top + (row + 1) * itemHeight > from) ?? count;
      const end = rows.filter((row) => top + row * itemHeight < to).length;
      const where = `${JSON.stringify({ itemHeight, count, overscan, top, height })} at ${y}`;

      const first = virtualFirst(y, top, height, itemHeight, overscan, count, pool);
      // At the end of the list the window stays full, so that every slot keeps a row.
      assert.equal(first, Math.max(0, Math.min(firstTouched, count - pool)), `first row, ${where}`);
      assert.equal(virtualLast(y, top, height, itemHeight, overscan, count), end, `end, ${where}`);
      assert.ok(end <= first + pool, `the pool holds every row that is touched, ${where}`);
      const shown = Array.from({ length: pool }, (_, slot) => virtualSlotRow(first, slot, pool));
      assert.deepEqual(
        shown.sort((a, b) => a - b),
        Array.from({ length: pool }, (_, i) => first + i),
        `each row of the window in one slot, ${where}`,
      );
    }
  }
});

test('the pool is the rows of the window plus two, and only grows', () => {
  const needed = virtualPool(844, 64, 1, 0);
  // 3 * 844 px of 64 px rows: 39.6.
  assert.equal(needed, 40 + 2);
  assert.equal(virtualPool(844, 64, 1, needed - 1), needed);
  assert.equal(virtualPool(844, 64, 1, needed + 5), needed + 5);
});

test('a slot keeps its row while the row stays in the window', () => {
  for (let first = 0; first < 200; first++) {
    for (let s = 0; s < 17; s++) {
      const i = virtualSlotRow(first, s, 17);
      assert.ok(i >= first && i < first + 17);
      assert.equal(i % 17, s);
    }
  }
});
