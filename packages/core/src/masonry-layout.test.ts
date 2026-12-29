import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMasonryLayout } from './masonry-layout.js';

const keyById = (item: { id: string }) => item.id;

test('places variable-height cards into the shortest column with gaps', () => {
  const data = [
    { id: 'a' },
    { id: 'b' },
    { id: 'c' },
    { id: 'd' },
  ];
  const layout = createMasonryLayout({
    count: data.length,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 12,
  });
  layout.setViewport(400, 408);
  layout.syncConfig({
    data,
    keyExtractor: keyById,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 12,
    overscan: 1,
  });

  // 408px viewport with 8px columnGap -> two 200px columns at x=0 and x=208.
  assert.equal(layout.columnWidth(), 200);
  assert.equal(layout.columnLeft(0), 0);
  assert.equal(layout.columnLeft(1), 208);

  // Measure card 0 as 200px tall and card 1 as 120px tall:
  // Legend List v4 rule: card 2 goes into the shorter column (column 1, top = 120 + 12 = 132).
  layout.measureRow(0, 'a', 200);
  layout.measureRow(1, 'b', 120);
  assert.equal(layout.itemColumn(0), 0);
  assert.equal(layout.rowTop(0), 0);
  assert.equal(layout.itemColumn(1), 1);
  assert.equal(layout.rowTop(1), 0);
  assert.equal(layout.itemColumn(2), 1);
  assert.equal(layout.rowTop(2), 132);
  assert.equal(layout.itemLeft(2), 208);

  // Card 2 measures 60px -> col 1 bottom is 192 < col 0 bottom 200 -> card 3 ALSO lands in col 1!
  layout.measureRow(2, 'c', 60);
  assert.equal(layout.itemColumn(3), 1);
  assert.equal(layout.rowTop(3), 204);
  assert.equal(layout.contentHeight(), 304);
});

test('later height changes keep already-measured cards in their locked columns', () => {
  const data = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const layout = createMasonryLayout({
    count: 4,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 10,
    rowGap: 10,
  });
  layout.setViewport(500, 410);
  layout.syncConfig({
    data,
    keyExtractor: keyById,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 10,
    rowGap: 10,
    overscan: 1,
  });

  // Measure all 4 cards so their columns are locked:
  // a: col 0 (0..100), b: col 1 (0..140), c: col 0 (110..210), d: col 1 (150..250).
  layout.measureRow(0, 'a', 100);
  layout.measureRow(1, 'b', 140);
  layout.measureRow(2, 'c', 100);
  layout.measureRow(3, 'd', 100);
  assert.equal(layout.itemColumn(2), 0);
  assert.equal(layout.rowTop(2), 110);
  assert.equal(layout.itemColumn(3), 1);
  assert.equal(layout.rowTop(3), 150);

  // Expanding card 0 from 100 -> 220 shifts card 2 in column 0 from 110 -> 230 without jumping card 2 to column 1.
  layout.measureRow(0, 'a', 220);
  assert.equal(layout.itemColumn(2), 0);
  assert.equal(layout.rowTop(2), 230);
  assert.equal(layout.itemColumn(3), 1);
  assert.equal(layout.rowTop(3), 150);
});

test('changing numColumns reflows all cards and preserves visible scroll anchor', () => {
  const data = Array.from({ length: 60 }, (_, i) => ({ id: `p-${i}` }));
  const layout = createMasonryLayout({
    count: data.length,
    estimatedHeight: 150,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
  });
  layout.setViewport(400, 408);
  layout.syncConfig({
    data,
    keyExtractor: keyById,
    estimatedHeight: 150,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 0,
  });

  // Scroll to item 20.
  layout.scrollToIndex(20);
  const topBefore = layout.rowTop(20) - layout.scrollY;
  assert.equal(topBefore, 0);

  // Switch from 2 columns to 3 columns without remounting.
  layout.syncConfig({
    data,
    keyExtractor: keyById,
    estimatedHeight: 150,
    dynamic: true,
    numColumns: 3,
    columnGap: 8,
    rowGap: 8,
    overscan: 0,
  });

  assert.equal(layout.numColumns, 3);
  const topAfter = layout.rowTop(20) - layout.scrollY;
  assert.ok(Math.abs(topAfter - topBefore) <= 1, `expected item 20 anchored near 0, got ${topAfter}`);
});

test('per-column binary search includes tall cards starting above viewport', () => {
  const data = Array.from({ length: 12 }, (_, i) => ({ id: `k-${i}` }));
  const layout = createMasonryLayout({
    count: data.length,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 0,
    overscan: 0,
  });
  layout.setViewport(200, 408);
  layout.syncConfig({
    data,
    keyExtractor: keyById,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 0,
    overscan: 0,
  });

  // Card 0 in col 0 is very tall (600px); cards 1..6 stack in col 1 (100px each).
  layout.measureRow(0, 'k-0', 600);
  for (let i = 1; i <= 6; i++) layout.measureRow(i, `k-${i}`, 100);

  // Scroll to y=350 (viewport 350..550): card 0 (0..600) MUST still be in the visible set!
  layout.onUserScroll(350);
  const visible = layout.slotRows(24);
  assert.ok(visible.includes(0), `expected tall card 0 to remain visible at y=350, got ${visible}`);
  assert.ok(visible.includes(4), `expected col-1 card 4 (300..400) visible at y=350, got ${visible}`);
  assert.ok(visible.includes(5), `expected col-1 card 5 (400..500) visible at y=350, got ${visible}`);
});

test('appending items preserves existing placements and scroll position', () => {
  const initial = Array.from({ length: 20 }, (_, i) => ({ id: `x-${i}` }));
  const layout = createMasonryLayout({
    count: initial.length,
    estimatedHeight: 120,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
  });
  layout.setViewport(300, 408);
  layout.syncConfig({
    data: initial,
    keyExtractor: keyById,
    estimatedHeight: 120,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 1,
  });
  layout.measureRow(0, 'x-0', 200);
  layout.measureRow(1, 'x-1', 90);
  layout.onUserScroll(240);

  const appended = [...initial, { id: 'x-20' }, { id: 'x-21' }];
  layout.syncConfig({
    data: appended,
    keyExtractor: keyById,
    estimatedHeight: 120,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 1,
  });

  assert.equal(layout.count, 22);
  assert.equal(layout.rowHeight(0), 200);
  assert.equal(layout.rowHeight(1), 90);
  assert.equal(layout.scrollY, 240);
});

test('prepending items keeps visible card anchored in place', () => {
  const initial = Array.from({ length: 30 }, (_, i) => ({ id: `m-${i}` }));
  const layout = createMasonryLayout({
    count: initial.length,
    estimatedHeight: 120,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 0,
  });
  layout.setViewport(300, 408);
  layout.syncConfig({
    data: initial,
    keyExtractor: keyById,
    estimatedHeight: 120,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 0,
  });
  layout.scrollToIndex(10);
  const offsetBefore = layout.rowTop(10) - layout.scrollY;

  const prepended = [{ id: 'new-1' }, { id: 'new-2' }, ...initial];
  layout.syncConfig({
    data: prepended,
    keyExtractor: keyById,
    estimatedHeight: 120,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 0,
  });

  // m-10 moved to index 12; its distance from viewport top must stay identical.
  assert.equal(layout.rowTop(12) - layout.scrollY, offsetBefore);
});

test('computed gaps survive column and data changes until explicitly reset', () => {
  const data = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const config = { data, keyExtractor: keyById, estimatedHeight: 100, dynamic: true, numColumns: 2 };
  const layout = createMasonryLayout();
  layout.setViewport(400, 320);
  layout.syncConfig(config);
  layout.setGaps(10, 12);
  layout.syncConfig({ ...config, numColumns: 3 });
  assert.equal(layout.columnWidth(), 100);
  assert.equal(layout.rowTop(3), 112);
  const appended = { ...config, numColumns: 3, data: [...data, { id: 'e' }] };
  layout.syncConfig(appended);
  assert.equal(layout.itemLeft(1), 110);
  assert.equal(layout.rowTop(4), 112);
  layout.syncConfig({ ...appended, rowGap: 0 });
  assert.equal(layout.rowTop(4), 100);
  assert.equal(layout.itemLeft(1), 110);
});

test('explicit zero overrides a computed gap even when the previous config also specified zero', () => {
  const layout = createMasonryLayout();
  const config = {
    data: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    keyExtractor: keyById,
    estimatedHeight: 100,
    dynamic: true,
    columnGap: 0,
    rowGap: 0,
  };
  layout.syncConfig(config);
  layout.setGaps(10, 10);
  layout.syncConfig(config);
  assert.equal(layout.columnGap, 0);
  assert.equal(layout.rowTop(2), 100);
});
