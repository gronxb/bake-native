import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { createTimelineLayout, moveSmoothScroll } from './virtual-list-engine.js';

type Row = { id: string; height: number };
const VIEWPORT = 120;
const ESTIMATE = 40;
const makeRows = (count: number, height: (i: number) => number, prefix = 'n'): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: prefix + i, height: height(i) }));

/** A list as the renderers have it: each rendered row is measured, and a new height renders again. */
function openList(
  rows: Row[],
  flags: { inverted?: boolean; stickyToBottom?: boolean } = {},
  beforeSize?: (layout: ReturnType<typeof createTimelineLayout>) => void,
) {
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
  beforeSize?.(layout);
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

// A chat that opens at its last message: the scroll comes with the first render, before the list has a size.
for (const inverted of [false, true])
  test(`a scroll before the list has a size ends at its row, inverted ${inverted}`, () => {
    for (const index of [20, 39, 40]) {
      const list = openList(notes, { inverted }, (layout) => layout.scrollToIndex(index));
      const below = (notes.length - index) * 50;
      const top = inverted ? Math.min(VIEWPORT, below) - 50 : Math.max(0, VIEWPORT - below);
      assert.equal(list.top('n' + index), top, `row ${index}`);
    }
  });

type GoalCase = {
  name: string;
  inverted: boolean;
  goal: number;
  edits: number[];
  count: number;
  after: number | null;
  row: number;
  top: number;
};
const goals = JSON.parse(readFileSync(new URL('../../../docs/design/list-place/goals.json', import.meta.url), 'utf8'));
assert.deepEqual([goals.viewport, goals.estimate, goals.height, goals.rows], [VIEWPORT, ESTIMATE, 50, notes.length]);

for (const c of goals.cases as GoalCase[])
  test(`a scroll before the heights are known, ${c.name}`, () => {
    const list = openList(notes, { inverted: c.inverted });
    if (c.goal < 0) list.layout.scrollToEnd();
    else list.layout.scrollToIndex(c.goal);
    const next = [...notes];
    const [at, removed, added] = c.edits;
    if (c.edits.length > 0) next.splice(at, removed, ...makeRows(added, () => 50, 'new'));
    next.push(...makeRows(Math.max(0, c.count - next.length), () => 50, 'later'));
    next.length = c.count;
    if (c.edits.length > 0 || c.count !== notes.length) list.show(next);
    list.settle();
    assert.equal(list.top(next[c.row].id), c.top);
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

test('a scrollToIndex is over when a row in view is measured and 0 high', () => {
  const list = openList(makeRows(41, (i) => (i === 21 ? 0 : 50)));
  list.layout.scrollToIndex(20);
  list.settle();
  assert.equal(list.top('n20'), 0);
  assert.equal(list.top('n22'), 50, 'SETUP: row 21 is 0 high');
  list.grow('n19', 90);
  assert.equal(list.top('n20'), 0, 'rows above push');
  list.layout.onUserScroll(list.layout.scrollY + 1);
  list.grow('n22', 90);
  assert.equal(list.top('n20'), -1, 'no goal pulls the list back');
});

for (const inverted of [false, true]) {
  test(`a scrollToIndex to an empty row with a new item waits for its height${inverted ? ', inverted' : ''}`, () => {
    const rows = makeRows(41, (i) => (i === 20 ? 0 : 40));
    const list = openList(rows, { inverted });
    list.layout.scrollToIndex(20);
    list.settle();
    list.layout.scrollToIndex(inverted ? 40 : 0);
    list.settle();
    list.show(rows.map((row, i) => (i === 20 ? { ...row } : row)));
    list.layout.scrollToIndex(20);
    list.grow('n20', 40);
    assert.equal(list.top('n20'), inverted ? VIEWPORT - 40 : 0);
    list.grow('n19', 70);
    list.layout.onUserScroll(list.layout.scrollY + 2);
    const before = list.layout.scrollY;
    list.grow(inverted ? 'n21' : 'n22', 70);
    assert.equal(list.layout.scrollY - before, inverted ? 30 : 0, 'the goal is over');
  });
}

test('a scrollToOffset has no row to go to', () => {
  const list = openList(notes);
  list.layout.scrollToIndex(40);
  list.layout.scrollToOffset(0);
  list.settle();
  assert.equal(list.top('n0'), 0);
});

/** The browser under a list, as the renderers use it. It cuts a goal off where its content ends when it hears it. */
function openPage(rows: Row[]) {
  const { layout } = openList(rows);
  let shown = rows;
  let goal: number | null = null;
  const measured = new Set<string>();
  const node = {
    scrollTop: 0,
    clientHeight: VIEWPORT,
    scrollHeight: layout.contentHeight(),
    way: 0,
    scrollTo({ top }: { top: number }) {
      this.way = Math.max(0, Math.min(this.scrollHeight - this.clientHeight, top));
    },
  };
  const sync = () => {
    if (goal !== null) goal = moveSmoothScroll(node, goal, layout.scrollY);
    else node.scrollTop = node.way = Math.min(node.scrollHeight - VIEWPORT, layout.scrollY);
  };
  /** The rows in the DOM and the height of its content are those of before the render that they start. */
  const render = () => {
    for (let changed = true; changed;) {
      changed = false;
      node.scrollHeight = Math.max(VIEWPORT, layout.contentHeight());
      node.scrollTop = Math.min(node.scrollTop, node.scrollHeight - VIEWPORT);
      node.way = Math.min(node.way, node.scrollHeight - VIEWPORT);
      const { start, end } = layout.visibleRange();
      for (let i = start; i < end; i++) {
        const row = shown[i];
        if (measured.has(row.id) || !layout.measureRow(i, row.id, row.height).changed) continue;
        measured.add(row.id);
        changed = true;
        sync();
      }
      sync();
    }
  };
  render();
  return {
    layout,
    glideTo(index: number) {
      goal = layout.scrollToIndex(index);
      node.scrollTo({ top: goal! });
      render();
    },
    show(next: Row[]) {
      shown = next;
      layout.syncConfig({
        data: next,
        keyExtractor: (row: Row) => row.id,
        estimatedHeight: ESTIMATE,
        dynamic: true,
        overscan: 1,
      });
      render();
    },
    /** Frames until the browser is where it goes. The list hears each one. */
    rest() {
      for (let frame = 0; frame < 20; frame++) {
        node.scrollTop += (node.way - node.scrollTop) / (frame < 10 ? 2 : 1);
        if (goal !== null && Math.abs(node.scrollTop - goal) <= 2) goal = null;
        render();
      }
      return { top: node.scrollTop, waits: goal !== null };
    },
  };
}

for (const [name, height] of [
  ['higher than their estimate', () => 50],
  ['lower than their estimate', () => 15],
] as const)
  test(`a smooth scroll to the last row ends there when the rows are ${name}`, () => {
    const page = openPage(makeRows(41, height));
    page.glideTo(40);
    const { top, waits } = page.rest();
    assert.equal(top, page.layout.maxScroll());
    assert.equal(waits, false);
    assert.ok(Math.abs(page.layout.rowTop(40) + height() - top - VIEWPORT) < 0.5);
  });

test('a smooth scroll does not wait for content that never comes', () => {
  // The last rows are high when they are measured, and leave before the browser is there.
  for (const left of [38, 20, 2, 0]) {
    const page = openPage(notes);
    page.glideTo(40);
    page.show(notes.slice(0, left));
    const { top, waits } = page.rest();
    assert.equal(waits, false, `${left} rows are left`);
    assert.ok(Math.abs(top - page.layout.scrollY) <= 2, `${left} rows are left: ${top} and ${page.layout.scrollY}`);
  }
});

test('a goal that the content cannot reach waits, and half a pixel is no new goal', () => {
  const calls: number[] = [];
  const node = {
    scrollTop: 0,
    clientHeight: 120,
    scrollHeight: 1700,
    scrollTo: (to: { top: number }) => calls.push(to.top),
  };
  assert.equal(moveSmoothScroll(node, 1580, 1630), 1580);
  assert.equal(moveSmoothScroll(node, 1580, 1580.4), 1580);
  assert.deepEqual(calls, []);
  node.scrollHeight = 1750;
  assert.equal(moveSmoothScroll(node, 1580, 1630), 1630);
  assert.deepEqual(calls, [1630]);
  node.scrollTop = 400;
  assert.equal(moveSmoothScroll(node, 1630, 400), null, 'the list is there already');
});
