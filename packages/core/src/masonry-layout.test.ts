import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMasonryLayout } from './masonry-layout.js';

const keyById = (item: { id: string }) => item.id;

test('places variable-height cards into the shortest column with gaps', () => {
  const data = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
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

test('full-width spanning rows match the issue #351 F1 geometry table', () => {
  type Row = { id: string; full: boolean };
  const data: Row[] = [
    { id: 'header', full: true },
    { id: 'c0', full: false },
    { id: 'c1', full: false },
    { id: 'sec0', full: true },
    { id: 'c2', full: false },
  ];
  const isFullWidth = (item: Row) => item.full;
  const layout = createMasonryLayout({
    count: data.length,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 0,
  });
  layout.setViewport(500, 408);
  layout.syncConfig({
    data,
    keyExtractor: keyById,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 0,
    isFullWidth,
  });
  const heights = [90, 100, 150, 70, 100];
  heights.forEach((h, i) => layout.measureRow(i, data[i].id, h));

  assert.deepEqual(
    data.map((_, i) => layout.rowTop(i)),
    [0, 98, 98, 256, 334],
  );
  assert.deepEqual(
    data.map((_, i) => layout.isFullWidthRow(i)),
    [true, false, false, true, false],
  );
  assert.deepEqual(
    data.map((_, i) => layout.itemLeft(i)),
    [0, 0, 208, 0, 0],
  );
  assert.deepEqual(
    data.map((_, i) => layout.itemWidth(i)),
    [408, 200, 200, 408, 200],
  );
  assert.equal(layout.itemColumn(1), 0);
  assert.equal(layout.itemColumn(2), 1);
  assert.equal(layout.itemColumn(4), 0);
  assert.equal(layout.contentHeight(), 434);
  // Every spanning row appears exactly once in visibleItems()
  assert.deepEqual(layout.visibleItems(), [0, 1, 2, 3, 4]);
});

test('full-width edge cases: first, last, consecutive, all-spanning, unequal ends, and zero-height sections', () => {
  type Row = { id: string; full: boolean };
  const runCase = (rows: Array<{ h: number; full: boolean }>, numColumns: number, rowGap: number, viewportW = 400) => {
    const data: Row[] = rows.map((r, i) => ({ id: `r-${i}`, full: r.full }));
    const layout = createMasonryLayout({
      count: data.length,
      estimatedHeight: 50,
      dynamic: true,
      numColumns,
      columnGap: 10,
      rowGap,
      overscan: 0,
    });
    layout.setViewport(1000, viewportW);
    layout.syncConfig({
      data,
      keyExtractor: keyById,
      estimatedHeight: 50,
      dynamic: true,
      numColumns,
      columnGap: 10,
      rowGap,
      overscan: 0,
      isFullWidth: (item: Row) => item.full,
    });
    rows.forEach((r, i) => layout.measureRow(i, data[i].id, r.h));
    return layout;
  };

  // Consecutive & all-spanning rows
  const allFull = runCase(
    [
      { h: 60, full: true },
      { h: 40, full: true },
      { h: 80, full: true },
    ],
    3,
    8,
  );
  assert.deepEqual([allFull.rowTop(0), allFull.rowTop(1), allFull.rowTop(2)], [0, 68, 116]);
  assert.equal(allFull.contentHeight(), 196);
  assert.deepEqual(allFull.visibleItems(), [0, 1, 2]);

  // Unequal 3 columns followed by a footer
  const footer = runCase(
    [
      { h: 80, full: false },
      { h: 200, full: false },
      { h: 120, full: false },
      { h: 50, full: true },
    ],
    3,
    10,
  );
  assert.equal(footer.rowTop(3), 210);
  assert.equal(footer.itemLeft(3), 0);
  assert.equal(footer.itemWidth(3), 400);
  assert.equal(footer.contentHeight(), 260);

  // Zero-height full-width row after unequal columns keeps shorter-column items queryable
  const zeroFull = runCase(
    [
      { h: 100, full: false },
      { h: 240, full: false },
      { h: 0, full: true },
      { h: 80, full: false },
    ],
    2,
    8,
  );
  // Item 2 (0-height full-width) sits at max(colEnd) = 240 without adding a gap; item 3 lands in col 0 at 108.
  assert.equal(zeroFull.rowTop(2), 240);
  assert.equal(zeroFull.itemColumn(3), 0);
  assert.equal(zeroFull.rowTop(3), 108);
  zeroFull.setViewport(60, 400);
  zeroFull.onUserScroll(110);
  // Viewport [110, 170] MUST include item 1 (0..240) and item 3 (108..188), and NOT miss item 3 due to item 2 at 240.
  assert.deepEqual(zeroFull.visibleItems(), [1, 3]);
});

test('full-width masonry matches brute-force oracle across 3,000 random lists (1-4 columns)', () => {
  let seed = 0x51a7c3d9;
  const nextRand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const randInt = (min: number, max: number) => min + Math.floor(nextRand() * (max - min + 1));

  const rowGaps = [0, 4, 8, 12];
  const colGaps = [0, 6, 10];
  const fwProbs = [0, 0.2, 0.5, 1];

  for (let trial = 0; trial < 3000; trial++) {
    const cols = randInt(1, 4);
    const rowGap = rowGaps[randInt(0, rowGaps.length - 1)];
    const colGap = colGaps[randInt(0, colGaps.length - 1)];
    const fwProb = fwProbs[trial % fwProbs.length];
    const len = randInt(0, 32);
    const vw = randInt(200, 640);
    const items = Array.from({ length: len }, (_, i) => ({
      id: `i-${i}`,
      full: nextRand() < fwProb,
      h: nextRand() < 0.08 ? 0 : randInt(20, 220),
    }));

    // Brute-force reference model
    const refColEnd = new Float64Array(cols);
    const refColNext = new Float64Array(cols);
    const refTop = new Float64Array(len);
    const refLeft = new Float64Array(len);
    const refWidth = new Float64Array(len);
    const refColW = cols <= 1 ? vw : Math.max(0, (vw - (cols - 1) * colGap) / cols);
    let refTotal = 0;
    for (let i = 0; i < len; i++) {
      const { full, h } = items[i];
      if (full) {
        const ends = h > 0 ? refColNext : refColEnd;
        let top = 0;
        for (let c = 0; c < cols; c++) if (ends[c] > top) top = ends[c];
        refTop[i] = top;
        refLeft[i] = 0;
        refWidth[i] = vw;
        if (h > 0) {
          const bottom = top + h;
          for (let c = 0; c < cols; c++) {
            refColEnd[c] = bottom;
            refColNext[c] = bottom + rowGap;
          }
          if (bottom > refTotal) refTotal = bottom;
        }
      } else {
        let best = 0;
        let bestY = refColEnd[0];
        for (let c = 1; c < cols; c++) {
          if (refColEnd[c] < bestY - 1e-4) {
            bestY = refColEnd[c];
            best = c;
          }
        }
        const top = h > 0 ? refColNext[best] : refColEnd[best];
        refTop[i] = top;
        refLeft[i] = cols <= 1 || best === 0 ? 0 : best * (refColW + colGap);
        refWidth[i] = refColW;
        if (h > 0) {
          const bottom = top + h;
          refColEnd[best] = bottom;
          refColNext[best] = bottom + rowGap;
          if (bottom > refTotal) refTotal = bottom;
        }
      }
    }

    const layout = createMasonryLayout({
      count: len,
      estimatedHeight: 100,
      dynamic: true,
      numColumns: cols,
      columnGap: colGap,
      rowGap,
      overscan: 0,
    });
    layout.setViewport(300, vw);
    layout.syncConfig({
      data: items,
      keyExtractor: keyById,
      estimatedHeight: 100,
      dynamic: true,
      numColumns: cols,
      columnGap: colGap,
      rowGap,
      overscan: 0,
      isFullWidth: (item: (typeof items)[number]) => item.full,
    });
    for (let i = 0; i < len; i++) layout.measureRow(i, items[i].id, items[i].h);

    assert.ok(Math.abs(layout.contentHeight() - refTotal) <= 1e-6, `trial ${trial}: totalHeight`);
    for (let i = 0; i < len; i++) {
      assert.ok(Math.abs(layout.rowTop(i) - refTop[i]) <= 1e-6, `trial ${trial} item ${i}: top`);
      assert.ok(Math.abs(layout.itemLeft(i) - refLeft[i]) <= 1e-6, `trial ${trial} item ${i}: left`);
      assert.ok(Math.abs(layout.itemWidth(i) - refWidth[i]) <= 1e-6, `trial ${trial} item ${i}: width`);
      assert.equal(layout.isFullWidthRow(i), items[i].full, `trial ${trial} item ${i}: fullWidth`);
    }

    // Check 3 random viewport bands against brute force (exact sorted unique set)
    for (let q = 0; q < 3; q++) {
      const vh = randInt(50, 400);
      const maxS = Math.max(0, refTotal - vh);
      const sy = maxS > 0 ? Math.floor(nextRand() * maxS) : 0;
      layout.setViewport(vh, vw);
      layout.onUserScroll(sy);
      const minY = sy;
      const maxY = sy + vh;
      const expected: number[] = [];
      for (let i = 0; i < len; i++) {
        const top = refTop[i];
        const h = items[i].h;
        if (top + h <= minY) continue;
        if (top >= maxY && h > 0) continue;
        if (top > maxY) continue;
        expected.push(i);
      }
      assert.deepEqual(layout.visibleItems(), expected, `trial ${trial} band [${minY}, ${maxY}]`);
    }
  }
});

test('full-width rows handle insertions, removals, column changes down to 1, resizing, and scrollToIndex', () => {
  type Row = { id: string; full: boolean };
  const make = (specs: Array<[string, boolean]>): Row[] => specs.map(([id, full]) => ({ id, full }));
  const isFullWidth = (item: Row) => item.full;

  const initial = make([
    ['h0', true],
    ['c0', false],
    ['c1', false],
    ['c2', false],
    ['c3', false],
    ['s0', true],
    ['c4', false],
    ['c5', false],
    ['c6', false],
    ['c7', false],
    ['s1', true],
    ['c8', false],
    ['c9', false],
    ['f0', true],
  ]);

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
  const sync = (data: Row[], numColumns = 2, fw: ((item: Row) => boolean) | undefined = isFullWidth) =>
    layout.syncConfig({
      data,
      keyExtractor: keyById,
      estimatedHeight: 120,
      dynamic: true,
      numColumns,
      columnGap: 8,
      rowGap: 8,
      overscan: 0,
      isFullWidth: fw,
    });
  sync(initial);
  initial.forEach((r, i) => layout.measureRow(i, r.id, r.full ? 60 : 140));

  // scrollToIndex on interior section s0 and footer f0
  layout.scrollToIndex(5);
  assert.equal(layout.scrollY, layout.rowTop(5));
  layout.scrollToIndex(13);
  assert.equal(layout.scrollY, Math.min(layout.maxScroll(), layout.rowTop(13)));

  // Scroll to s0 so s0 is the anchor at viewport top
  layout.scrollToIndex(5);
  const s0TopBefore = layout.rowTop(5);
  const s0ScreenOffset = s0TopBefore - layout.scrollY;
  assert.equal(s0ScreenOffset, 0);

  // 1. Resize a measured card ABOVE s0 (c1 grows 140 -> 240): s0 and later rows move down +100, anchor preserved!
  layout.measureRow(2, 'c1', 240);
  assert.equal(layout.rowTop(5), s0TopBefore + 100);
  assert.equal(layout.rowTop(5) - layout.scrollY, s0ScreenOffset);

  // 2. Resize a section ABOVE the viewport (h0 grows 60 -> 110): s0 moves down +50, anchor preserved!
  const s0TopBeforeH0 = layout.rowTop(5);
  layout.measureRow(0, 'h0', 110);
  assert.equal(layout.rowTop(5), s0TopBeforeH0 + 50);
  assert.equal(layout.rowTop(5) - layout.scrollY, s0ScreenOffset);

  // 3. Resize a section INSIDE the viewport (s0 is anchor: grows 60 -> 130): scrollY stays put, rows below shift +70!
  const scrollBeforeInside = layout.scrollY;
  const c4TopBefore = layout.rowTop(6);
  layout.measureRow(5, 's0', 130);
  assert.equal(layout.scrollY, scrollBeforeInside);
  assert.equal(layout.rowTop(6), c4TopBefore + 70);

  // 4. Resize a section BELOW the viewport (s1 grows 60 -> 180): scrollY and s0 stay put!
  const scrollBeforeBelow = layout.scrollY;
  layout.measureRow(10, 's1', 180);
  assert.equal(layout.scrollY, scrollBeforeBelow);

  // 5. Insert rows BEFORE s0 -> s0 moves to index 7, anchor preserved!
  const withInsertBefore = [
    ...make([
      ['pre0', false],
      ['pre1', false],
    ]),
    ...initial,
  ];
  sync(withInsertBefore);
  assert.equal(layout.rowTop(7) - layout.scrollY, s0ScreenOffset);

  // 6. Remove rows AFTER s0 -> anchor stays pinned!
  const withRemoveAfter = withInsertBefore.slice(0, 12);
  sync(withRemoveAfter);
  assert.equal(layout.rowTop(7) - layout.scrollY, s0ScreenOffset);

  // 7. Column count changes 2 -> 1 -> 3 preserve full-width span and anchor!
  sync(withRemoveAfter, 1);
  assert.equal(layout.numColumns, 1);
  assert.equal(layout.itemWidth(7), 408);
  assert.equal(layout.itemLeft(7), 0);
  assert.ok(Math.abs(layout.rowTop(7) - layout.scrollY - s0ScreenOffset) <= 1);

  sync(withRemoveAfter, 3);
  assert.equal(layout.numColumns, 3);
  assert.equal(layout.itemWidth(7), 408);
  assert.equal(layout.itemLeft(7), 0);
  assert.ok(Math.abs(layout.rowTop(7) - layout.scrollY - s0ScreenOffset) <= 1);
});

test('stable key width change (card -> section -> card) invalidates cached height for remeasurement', () => {
  type Row = { id: string; full: boolean };
  const initial: Row[] = [
    { id: 'r0', full: false },
    { id: 'r1', full: false },
    { id: 'r2', full: false },
  ];
  const layout = createMasonryLayout({
    count: initial.length,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
  });
  layout.setViewport(400, 408);
  const sync = (data: Row[], fn: (item: Row) => boolean = (r) => r.full) =>
    layout.syncConfig({
      data,
      keyExtractor: keyById,
      estimatedHeight: 100,
      dynamic: true,
      numColumns: 2,
      columnGap: 8,
      rowGap: 8,
      overscan: 0,
      isFullWidth: fn,
    });

  sync(initial);
  layout.measureRow(0, 'r0', 220);
  layout.measureRow(1, 'r1', 160);
  assert.equal(layout.rowHeight(1), 160);
  assert.equal(layout.itemWidth(1), 200);

  // Flip r1 from card -> full-width section (new data array, same stable key 'r1')
  const promoted = [initial[0], { id: 'r1', full: true }, initial[2]];
  sync(promoted);
  // Cached card height (160) must NOT carry over to the full-width row; reset to estimate (100) for remeasure.
  assert.equal(layout.isFullWidthRow(1), true);
  assert.equal(layout.itemWidth(1), 408);
  assert.equal(layout.rowHeight(1), 100);
  // Remeasure at full width
  layout.measureRow(1, 'r1', 64);
  assert.equal(layout.rowHeight(1), 64);

  // Flip r1 back from section -> card via toggled predicate on the SAME data array
  sync(promoted, () => false);
  assert.equal(layout.isFullWidthRow(1), false);
  assert.equal(layout.itemWidth(1), 200);
  assert.equal(layout.rowHeight(1), 100);
});

test('swapping or replacing interior keys resets width-mismatched heights instead of treating as pure append', () => {
  const byId = (id: string) => id;
  const isFullWidth = (_item: string, index: number) => index === 0 || index === 3;
  const layout = createMasonryLayout({
    count: 5,
    estimatedHeight: 100,
    dynamic: true,
    numColumns: 2,
    columnGap: 8,
    rowGap: 8,
    overscan: 0,
  });
  // Viewport height <= 100 so scrollToIndex(5) is not clamped below rowTop(5) = 364.
  layout.setViewport(100, 408);
  const sync = (data: string[], keyExtractor: (item: string, index: number) => string = byId) =>
    layout.syncConfig({
      data,
      keyExtractor,
      estimatedHeight: 100,
      dynamic: true,
      numColumns: 2,
      columnGap: 8,
      rowGap: 8,
      overscan: 0,
      isFullWidth,
    });

  // 1. Measure abcde as [90, 100, 150, 70, 100] with full-width indices [0, 3].
  sync(['a', 'b', 'c', 'd', 'e']);
  [90, 100, 150, 70, 100].forEach((h, i) => layout.measureRow(i, ['a', 'b', 'c', 'd', 'e'][i], h));
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((i) => layout.rowTop(i)),
    [0, 98, 98, 256, 334],
  );

  // 2. Pure append to abcdef -> f lands at top 334 in col 1.
  sync(['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(layout.rowTop(5), 334);

  // 3. Swap interior indices 3 & 4 (abcdef -> abcedf) while first 3 and last 1 keys stay identical:
  // 'e' moved from card (width 200, h=100) to full-width index 3 -> must reset to estimate 100 (NOT keep 'd''s 70).
  // 'd' moved from full-width (width 408, h=70) to card index 4 -> must reset to estimate 100.
  sync(['a', 'b', 'c', 'e', 'd', 'f']);
  assert.equal(layout.rowHeight(3), 100);
  assert.equal(layout.rowHeight(4), 100);
  assert.equal(layout.rowTop(3), 256);
  assert.equal(layout.rowTop(4), 364);
  assert.equal(layout.rowTop(5), 364);
  assert.equal(layout.scrollToIndex(5), 364);

  // 4. Replacing an interior key with a brand-new key (and simultaneous append) also invalidates stale height.
  layout.measureRow(3, 'e', 60);
  assert.equal(layout.rowTop(5), 324);
  sync(['a', 'b', 'c', 'z', 'd', 'f', 'g']);
  assert.equal(layout.rowHeight(3), 100);
  assert.equal(layout.rowTop(5), 364);
  assert.equal(layout.scrollToIndex(5), 364);
});

for (const path of ['syncConfig', 'setGaps']) {
  test(`${path} forgets only width-dependent card measurements and preserves the section anchor`, () => {
    const data = ['a', 'section', 'b', 'c'];
    const config = {
      data,
      keyExtractor: (id: string) => id,
      estimatedHeight: 100,
      dynamic: true,
      numColumns: 2,
      columnGap: 8,
      rowGap: 8,
      overscan: 0,
      isFullWidth: (id: string) => id === 'section',
    };
    const layout = createMasonryLayout({ ...config, count: data.length });
    layout.syncConfig(config);
    layout.setViewport(100, 408);
    layout.measureRow(0, 'a', 160);
    layout.measureRow(1, 'section', 40);
    layout.onUserScroll(175);
    if (path === 'syncConfig') layout.syncConfig({ ...config, columnGap: 16 });
    else layout.setGaps(16, 8);
    assert.equal(layout.itemWidth(0), 196);
    assert.equal(layout.rowHeight(0), 100);
    assert.equal(layout.rowHeight(1), 40);
    assert.equal(layout.rowTop(1), 108);
    assert.equal(layout.scrollY, 115);
    layout.syncConfig({ ...config, data: ['b', 'section', 'a', 'c'], columnGap: 16 });
    assert.equal(layout.rowHeight(2), 100);
    assert.equal(layout.rowHeight(1), 40);
    layout.syncConfig({ ...config, numColumns: 1 });
    layout.measureRow(0, 'a', 36);
    if (path === 'syncConfig') layout.syncConfig({ ...config, numColumns: 1, columnGap: 24 });
    else layout.setGaps(24, 8);
    assert.equal(layout.rowHeight(0), 36);
  });
}
