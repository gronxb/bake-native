import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createHeightIndex, createTimelineLayout, detectPrependDelta, listRowStyle } from './virtual-list-engine.js';

test('createHeightIndex maintains exact O(log N) prefix sums, updates, and offset lookups', () => {
  const idx = createHeightIndex(6, 50);
  assert.equal(idx.totalHeight(), 300);
  assert.equal(idx.prefixSum(3), 150);
  assert.equal(idx.rowAtOffset(0), 0);
  assert.equal(idx.rowAtOffset(149), 2);
  assert.equal(idx.rowAtOffset(150), 3);

  assert.equal(idx.setMeasured(1, 120), 70);
  assert.equal(idx.setMeasured(4, 30), -20);
  // Sub-half-pixel jitter is ignored.
  assert.equal(idx.setMeasured(1, 120.4), 0);

  assert.equal(idx.totalHeight(), 350);
  assert.equal(idx.prefixSum(1), 50);
  assert.equal(idx.prefixSum(2), 170);
  assert.equal(idx.prefixSum(5), 300);
  assert.equal(idx.rowAtOffset(169), 1);
  assert.equal(idx.rowAtOffset(170), 2);
  assert.equal(idx.rowAtOffset(299), 4);
  assert.equal(idx.rowAtOffset(350), 6);

  // Resizing in dynamic mode preserves measured rows.
  idx.resize(8, 50, true);
  assert.equal(idx.totalHeight(), 450);
  assert.equal(idx.rowHeight(1), 120);
  assert.equal(idx.rowHeight(4), 30);
  assert.equal(idx.rowHeight(7), 50);
});

test('dynamic row height change above viewport shifts scrollY to prevent scroll jump', () => {
  const data = Array.from({ length: 20 }, (_, i) => ({ id: `m${i}` }));
  const keyOf = (item: { id: string }) => item.id;
  const tl = createTimelineLayout({
    count: data.length,
    estimatedHeight: 50,
    dynamic: true,
    overscan: 0,
  });
  tl.setViewport(200);
  tl.syncConfig({
    data,
    keyExtractor: keyOf,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: false,
    alignToEnd: false,
    inverted: false,
    overscan: 0,
  });
  tl.onUserScroll(300); // Viewing row 6 at screen y = 0.
  assert.equal(tl.rowTop(6) - tl.scrollY, 0);

  // Row 2 (above viewport) grows from 50 -> 110 (+60): scrollY shifts +60 so row 6 stays at y = 0!
  const above = tl.measureRow(2, 'm2', 110);
  assert.equal(above.changed, true);
  assert.equal(above.delta, 60);
  assert.equal(tl.scrollY, 360);
  assert.equal(tl.rowTop(6) - tl.scrollY, 0);

  // Row 8 (below viewport top) grows from 50 -> 95 (+45): scrollY stays at 360!
  const below = tl.measureRow(8, 'm8', 95);
  assert.equal(below.changed, true);
  assert.equal(tl.scrollY, 360);
  assert.equal(tl.rowTop(6) - tl.scrollY, 0);
});

test('stickyToBottom follows streaming appends & live height growth and pauses when user scrolls up', () => {
  let data = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}` }));
  const keyOf = (item: { id: string }) => item.id;
  const tl = createTimelineLayout({
    count: data.length,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: true,
    alignToEnd: true,
    overscan: 0,
  });
  tl.setViewport(200);
  tl.syncConfig({
    data,
    keyExtractor: keyOf,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: true,
    alignToEnd: true,
    inverted: false,
    overscan: 0,
  });
  assert.equal(tl.scrollY, 300);
  assert.equal(tl.isPinnedToBottom, true);

  // Streaming append (10 -> 12): stays pinned at bottom (600 - 200 = 400).
  data = [...data, { id: 'm10' }, { id: 'm11' }];
  tl.syncConfig({
    data,
    keyExtractor: keyOf,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: true,
    alignToEnd: true,
    inverted: false,
    overscan: 0,
  });
  assert.equal(tl.scrollY, 400);
  assert.equal(tl.isPinnedToBottom, true);

  // Streaming token growth on latest row (50 -> 130): advances scrollY to 480 with zero jump away.
  tl.measureRow(11, 'm11', 130);
  assert.equal(tl.scrollY, 480);

  // User scrolls up to read older history -> pauses auto-follow.
  const ev = tl.onUserScroll(300);
  assert.equal(ev.isAtEnd, false);
  assert.equal(tl.isPinnedToBottom, false);

  // New message arrives while scrolled up -> scrollY stays locked at 300!
  data = [...data, { id: 'm12' }];
  tl.syncConfig({
    data,
    keyExtractor: keyOf,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: true,
    alignToEnd: true,
    inverted: false,
    overscan: 0,
  });
  assert.equal(tl.scrollY, 300);
  assert.equal(tl.isPinnedToBottom, false);

  // scrollToEnd() re-engages stickyToBottom.
  tl.scrollToEnd();
  assert.equal(tl.scrollY, tl.maxScroll());
  assert.equal(tl.isPinnedToBottom, true);
});

test('alignToEnd and inverted place short and dynamic timelines at the bottom and preserve keyed heights', () => {
  const data = [{ id: 'newest' }, { id: 'older' }];
  const keyOf = (item: { id: string }) => item.id;

  // Short normal list with alignToEnd: 2 x 50 in 300px viewport -> y = 200, 250.
  const aligned = createTimelineLayout({
    count: 2,
    estimatedHeight: 50,
    dynamic: false,
    alignToEnd: true,
  });
  aligned.setViewport(300);
  assert.equal(aligned.rowTop(0), 200);
  assert.equal(aligned.rowTop(1), 250);

  // Inverted list: row 0 (newest, 40px) sits at [260, 300], row 1 (older, 60px) at [200, 260].
  const inv = createTimelineLayout({
    count: 2,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: true,
    inverted: true,
  });
  inv.setViewport(300);
  inv.syncConfig({
    data,
    keyExtractor: keyOf,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: true,
    alignToEnd: false,
    inverted: true,
    overscan: 0,
  });
  inv.measureRow(0, 'newest', 40);
  inv.measureRow(1, 'older', 60);
  assert.equal(inv.rowTop(0), 260);
  assert.equal(inv.rowTop(1), 200);

  // Prepending a new message at index 0 preserves measured heights of 'newest' (now idx 1) & 'older' (idx 2)!
  const updated = [{ id: 'brand-new' }, ...data];
  inv.syncConfig({
    data: updated,
    keyExtractor: keyOf,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: true,
    alignToEnd: false,
    inverted: true,
    overscan: 0,
  });
  assert.equal(inv.rowHeight(0), 50);
  assert.equal(inv.rowHeight(1), 40);
  assert.equal(inv.rowHeight(2), 60);

  // detectPrependDelta & idempotent syncConfig (StrictMode double-call safety).
  assert.equal(detectPrependDelta(updated, 2, 'newest', keyOf), 1);
  assert.equal(detectPrependDelta([...data, { id: 'tail' }], 2, 'newest', keyOf), 0);
  const yBefore = inv.scrollY;
  inv.syncConfig({
    data: updated,
    keyExtractor: keyOf,
    estimatedHeight: 50,
    dynamic: true,
    stickyToBottom: true,
    alignToEnd: false,
    inverted: true,
    overscan: 0,
  });
  assert.equal(inv.scrollY, yBefore, 'duplicate syncConfig with same data reference is idempotent');
});

test('after any edit every measured height is still with the row of its key', () => {
  const keyExtractor = (item: { id: string }) => item.id;
  let seed = 5;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let fresh = 0;
  const item = () => ({ id: 'k' + fresh++ });
  for (let run = 0; run < 40; run++) {
    const layout = createTimelineLayout({ count: 0, estimatedHeight: 40, dynamic: true });
    const measured = new Map<string, number>();
    let data = Array.from({ length: random(20) }, item);
    const sync = () => layout.syncConfig({ data, keyExtractor, estimatedHeight: 40, dynamic: true, overscan: 1 });
    sync();
    layout.setViewport(200);
    for (let step = 0; step < 60; step++) {
      const at = random(data.length + 1);
      const what = random(5);
      if (what === 0) data = [...data.slice(0, at), item(), ...data.slice(at)];
      else if (what === 1) data = [item(), item(), ...data];
      else if (what === 2) data = data.filter((_, i) => i !== at);
      else if (what === 3) data = [...data].reverse();
      else if (at < data.length) {
        const height = 20 + random(100);
        if (Math.abs(height - (measured.get(data[at].id) ?? 40)) > 1) {
          layout.measureRow(at, data[at].id, height);
          measured.set(data[at].id, height);
        }
      }
      sync();
      let top = 0;
      data.forEach((row, i) => {
        assert.equal(layout.rowTop(i), top, `run ${run} step ${step} row ${i}`);
        top += measured.get(row.id) ?? 40;
      });
      assert.equal(layout.contentHeight(), top);
    }
  }
});

// The numbers are Chromium's for a 300 x 200 scroller with this padding and rows of 50 (issue 1170).
const insets = Object.freeze({ top: 20, right: 32, bottom: 40, left: 16 });
const padded = (count: number, options: Record<string, boolean> = {}) => {
  const layout = createTimelineLayout({ count, estimatedHeight: 50, overscan: 0, ...options });
  layout.setViewport(200, insets);
  return layout;
};

test('the padding of a List is part of its content', () => {
  const layout = padded(20);
  assert.equal(layout.rowTop(0), 20);
  assert.equal(layout.contentHeight(), 1060);
  assert.equal(layout.rowsHeight(), 1000, 'the browser adds the padding of the box itself');
  assert.equal(layout.scrollToEnd(), 860);
  assert.equal(layout.rowTop(19) - layout.scrollY, 110);
  assert.deepEqual(listRowStyle(layout.insets, layout.rowTop(0), 50), {
    position: 'absolute',
    left: '16px',
    right: '32px',
    top: '20px',
    height: '50px',
  });
});

test('scrollToIndex is scrollIntoView({ block: start }), also with a padding', () => {
  const layout = padded(20);
  for (const [index, y] of [[0, 20], [5, 270], [10, 520], [16, 820], [17, 860], [19, 860]]) { // prettier-ignore
    assert.equal(layout.scrollToIndex(index), y, `row ${index}`);
  }
});

test('a changed padding keeps the offset, within the end of the scroll', () => {
  const layout = padded(20);
  layout.scrollToOffset(270);
  assert.equal(layout.setViewport(200, { ...insets, top: 30 }), 270);
  assert.equal(layout.rowTop(5) - layout.scrollY, 10);
  layout.scrollToEnd();
  assert.equal(layout.setViewport(200, { top: 0, right: 0, bottom: 0, left: 0 }), 800);
});

test('a short List at the end stays above the padding, and a pinned one shows it', () => {
  assert.equal(padded(2, { alignToEnd: true }).rowTop(1), 110);
  assert.equal(padded(2, { inverted: true }).rowTop(0), 110);
  const pinned = createTimelineLayout({ count: 20, estimatedHeight: 50, stickyToBottom: true });
  pinned.setViewport(200, insets);
  assert.equal(pinned.scrollY, 860);
  assert.equal(pinned.setViewport(200, { ...insets, bottom: 60 }), 880);
});

test('every row that is in view with a padding is rendered', () => {
  for (const options of [{}, { alignToEnd: true }, { inverted: true }]) {
    for (const count of [1, 2, 3, 20]) {
      const layout = padded(count, options);
      for (let y = 0; y <= layout.maxScroll(); y += 7) {
        layout.scrollToOffset(y);
        const { start, end } = layout.visibleRange();
        for (let row = 0; row < count; row++) {
          const top = layout.rowTop(row) - layout.scrollY;
          if (top + 50 > 0 && top < 200) assert.ok(row >= start && row < end, `${count} rows at ${y}: row ${row}`);
        }
      }
    }
  }
});
