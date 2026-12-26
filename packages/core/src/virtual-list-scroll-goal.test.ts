import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createTimelineLayout } from './virtual-list-engine.js';

type Row = { id: string; height: number };
const VIEWPORT = 120;
const ESTIMATE = 40;
const makeRows = (count: number, height: (i: number) => number, prefix = 'n'): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: prefix + i, height: height(i) }));

/** A list as the renderers have it: each rendered row is measured, and a new height renders again. */
function openList(rows: Row[], flags: { inverted?: boolean; stickyToBottom?: boolean } = {}) {
  const layout = createTimelineLayout({ count: rows.length, estimatedHeight: ESTIMATE, dynamic: true, ...flags });
  let shown = rows;
  const sync = () =>
    layout.syncConfig({
      data: shown,
      keyExtractor: (row: Row) => row.id,
      estimatedHeight: ESTIMATE,
      dynamic: true,
      stickyToBottom: false,
      alignToEnd: false,
      inverted: false,
      overscan: 1,
      ...flags,
    });
  const settle = () => {
    for (let turn = 0; turn < 100; turn++) {
      const { start, end } = layout.visibleRange();
      let changed = false;
      for (let i = start; i < end; i++) changed = layout.measureRow(i, shown[i].id, shown[i].height).changed || changed;
      if (!changed) return;
    }
    assert.fail('the list never rests');
  };
  sync();
  layout.setViewport(VIEWPORT);
  settle();
  return {
    layout,
    settle,
    show(next: Row[]) {
      shown = next;
      sync();
    },
    grow(id: string, height: number) {
      shown = shown.map((row) => (row.id === id ? { ...row, height } : row));
      layout.measureRow(
        shown.findIndex((row) => row.id === id),
        id,
        height,
      );
    },
    top: (id: string) => layout.rowTop(shown.findIndex((row) => row.id === id)) - layout.scrollY,
  };
}

const sum = (rows: Row[]) => rows.reduce((total, row) => total + row.height, 0);

// A browser puts the row at the top, or as near as the end of the content lets it.
for (const [name, height] of [
  ['higher than their estimate', () => 50],
  ['lower than their estimate', () => 15],
  ['of many heights', (i: number) => 12 + ((i * 37) % 90)],
] as const) {
  const rows = makeRows(41, height);

  test(`scrollToIndex ends at its row when the rows are ${name}`, () => {
    for (const from of [0, 20, 40])
      for (let index = 0; index < rows.length; index++) {
        const list = openList(rows);
        list.layout.scrollToIndex(from);
        list.settle();
        list.layout.scrollToIndex(index);
        list.settle();
        assert.equal(
          list.top('n' + index),
          Math.max(0, VIEWPORT - sum(rows.slice(index))),
          `row ${index} from ${from}`,
        );
      }
  });

  test(`scrollToIndex of an inverted list ends at its row when the rows are ${name}`, () => {
    for (let index = 0; index < rows.length; index++) {
      const list = openList(rows, { inverted: true });
      list.layout.scrollToIndex(index);
      list.settle();
      const bottom = list.top('n' + index) + rows[index].height;
      assert.equal(bottom, Math.min(VIEWPORT, sum(rows.slice(index))), `row ${index}`);
    }
  });

  test(`scrollToIndex of a stickyToBottom list ends at its row when the rows are ${name}`, () => {
    for (let index = 0; index < rows.length; index++) {
      const list = openList(rows, { stickyToBottom: true });
      list.layout.scrollToIndex(index);
      list.settle();
      // Up to 24 px from its end such a list follows the end, so a row that is measured later moves it there.
      const below = sum(rows.slice(index)) - VIEWPORT;
      const follows = below > 0 && below <= 24 && list.top('n' + index) !== 0;
      assert.equal(list.top('n' + index), follows ? -below : Math.max(0, -below), `row ${index}`);
    }
  });

  test(`scrollToEnd ends at the end when the rows are ${name}`, () => {
    const list = openList(rows);
    list.layout.scrollToEnd();
    list.settle();
    assert.equal(list.top('n40') + rows[40].height, VIEWPORT);
  });
}

const notes = makeRows(41, () => 50);

test('rows that come on the way of a scrollToIndex do not change its row', () => {
  for (const index of [20, 40]) {
    const list = openList(notes);
    list.layout.scrollToIndex(index);
    list.show([...makeRows(3, () => 50, 'new'), ...notes]);
    list.settle();
    assert.equal(list.top('n' + index), index === 40 ? 70 : 0, `row ${index}`);
  }
});

test('a scroll of the reader ends the one of the app', () => {
  const list = openList(notes);
  list.layout.scrollToIndex(40);
  list.layout.onUserScroll(600);
  const first = notes.findIndex((row) => list.top(row.id) + ESTIMATE > 0);
  const place = list.top('n' + first);
  list.settle();
  assert.ok(Math.abs(list.top('n' + first) - place) <= 10, `${place} -> ${list.top('n' + first)}`);
});

test('a scrollToIndex that is there is over: later rows and heights keep the place of the reader', () => {
  const list = openList(notes);
  list.layout.scrollToIndex(40);
  list.settle();
  assert.equal(list.top('n40'), 70);
  list.show([...notes, ...makeRows(5, () => 50, 'later')]);
  list.settle();
  assert.equal(list.top('n40'), 70, 'new rows below');
  list.grow('n40', 90);
  list.settle();
  assert.equal(list.top('n40'), 70, 'the row grows');
});

test('a scrollToOffset has no row to go to', () => {
  const list = openList(notes);
  list.layout.scrollToIndex(40);
  list.layout.scrollToOffset(0);
  list.settle();
  assert.equal(list.top('n0'), 0);
});
