import { expect, test } from 'vitest';
import { createTimelineLayout, createMasonryLayout } from './host.js';

function feed(masonry = false, dynamic = true, inverted = false, rowGap = 0) {
  const config = {
    data: Array.from({ length: 20 }, (_, i) => String(i)),
    keyExtractor: (key: string) => key,
    estimatedHeight: 60, dynamic, inverted, rowGap, columnGap: 0, numColumns: 2, overscan: 1,
  };
  const layout = masonry ? createMasonryLayout(config) : createTimelineLayout(config);
  const changes: number[][] = [];
  const update = (y = layout.scrollY) => layout.reportVisibility(({ indices }: { indices: number[] }) => changes.push(indices), y);
  layout.syncConfig(config);
  return { layout, config, changes, update };
}

test.each([false, true])('fixed or estimated rows exclude overscan and only report set changes (dynamic %s)', dynamic => {
  const { layout, config, changes, update } = feed(false, dynamic);
  update();
  expect(changes).toEqual([]);
  layout.setViewport(120, 300);
  update();
  update();
  expect(layout.slotRows(10).length).toBeGreaterThan(2);
  expect(changes).toEqual([[0, 1]]);
  layout.onUserScroll(0.5);
  update();
  layout.onUserScroll(20);
  update();
  layout.onUserScroll(60);
  update();
  expect(changes).toEqual([[0, 1], [0, 1, 2], [1, 2]]);
  layout.syncConfig({ ...config, data: config.data.slice(0, 1) });
  update();
  layout.syncConfig({ ...config, data: [] });
  update();
  update();
  expect(changes.slice(3)).toEqual([[0], []]);
});

test('a measured row can hide its neighbor without scrolling', () => {
  const { layout, changes, update } = feed();
  layout.setViewport(120, 300);
  update();
  layout.measureRow(0, '0', 150);
  update();
  expect(changes).toEqual([[0, 1], [0]]);
});

test('locked masonry columns report each intersecting card, including noncontiguous rows', () => {
  const { layout, changes, update } = feed(true);
  layout.setViewport(120, 300);
  for (let i = 0; i < 8; i++) layout.measureRow(i, String(i), 60);
  update();
  layout.measureRow(0, '0', 150);
  update();
  expect(changes).toEqual([[0, 1, 2, 3], [0, 1, 3]]);
});

test('a viewport inside a masonry gap has no visible cards', () => {
  const { layout, changes, update } = feed(true, true, false, 30);
  layout.setViewport(30, 300);
  layout.onUserScroll(60);
  update();
  expect(changes).toEqual([[]]);
});

test('inverted rows use actual frame positions and ignore collapsed rows', () => {
  const { layout, changes, update } = feed(false, true, true);
  layout.setViewport(120, 300);
  layout.scrollToEnd();
  update();
  layout.measureRow(1, '1', 0);
  layout.scrollToEnd();
  update();
  expect(changes).toEqual([[0, 1], [0, 2]]);
});

test('mutating an event cannot corrupt the next comparison, even during reentry', () => {
  const { layout } = feed();
  layout.setViewport(120, 300);
  let events = 0;
  layout.reportVisibility(({ indices }: { indices: number[] }) => {
    events++;
    indices.length = 0;
    layout.reportVisibility(() => events++);
  });
  expect(events).toBe(1);
});

test.each([false, true])('smooth scrolling uses the actual offset without moving the goal (masonry %s)', masonry => {
  const { layout, changes, update } = feed(masonry);
  layout.setViewport(120, 300);
  layout.scrollToEnd();
  const goal = layout.scrollY;
  expect(layout.slotRows(10)).not.toContain(0);
  update(0);
  update(60);
  expect(changes).toEqual(masonry ? [[0, 1, 2, 3], [2, 3, 4, 5]] : [[0, 1], [1, 2]]);
  expect(layout.scrollY).toBe(goal);
});

test.each(['timeline', 'inverted', 'masonry'])('%s matches the intersection of every frame after edits', kind => {
  const { layout, config, changes, update } = feed(kind === 'masonry', true, kind === 'inverted', 8);
  layout.setViewport(120, 300);
  update();
  const first = changes.length;
  const data = [...config.data, 'new'];
  layout.syncConfig({ ...config, data });
  expect(layout.count).toBe(data.length);
  update();
  expect(changes).toHaveLength(first);
  for (let i = 0; i < layout.count; i++) layout.measureRow(i, data[i], [0, 45.5, 120, 27, 80][i % 5]);
  for (const height of [1, 60, 120, 2000]) {
    layout.setViewport(height, 300);
    for (let y = -2; y <= layout.contentHeight() + 2; y += 2.5) {
      const expected = [];
      for (let i = 0; i < layout.count; i++) {
        const top = layout.rowTop(i);
        const overlap = Math.min(y + height, top + layout.rowHeight(i)) - Math.max(y, top);
        if (overlap > 0) expected.push(i);
      }
      expect(layout.viewportIndices(y)).toEqual(expected);
    }
  }
});

test.each([false, true])('waits for a nonzero scrollport width (masonry %s)', masonry => {
  const { layout, update, changes } = feed(masonry, false);
  layout.setViewport(120, 0);
  update();
  expect(changes).toEqual([]);
  layout.setViewport(120, 240);
  update();
  expect(changes).toEqual([masonry ? [0, 1, 2, 3] : [0, 1]]);
});
