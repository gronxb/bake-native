// The table that the lists of all hosts are tested with, and what the web engine does with it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { createTimelineLayout } from './virtual-list-engine.js';

type Part = {
  box?: number;
  below?: number;
  count?: number;
  row?: number;
  measured?: number;
  follows?: true;
  to?: number;
};
type Commit = {
  name: string;
  atEnd?: true;
  set: Part;
  rows: number;
  below: number;
  box: number;
  end: number;
  offset: number;
};

type Measured = {
  name: string;
  estimate: number;
  heights: number[];
  at: number;
  set: Part;
  end: number;
  offset: number;
};

const table: { cases: Commit[]; heights: Measured[] } = JSON.parse(
  readFileSync(new URL('../../../docs/design/list-place/commits.json', import.meta.url), 'utf8'),
);
const cases = table.cases;

test('the table has every part of a commit alone and in pairs, and its numbers are right', () => {
  const parts = ['box', 'below', 'count', 'row', 'measured', 'follows', 'to'];
  const sizes = { box: 2, below: 2, count: 2, row: 2, measured: 2, follows: 1, to: 2 } as Record<string, number>;
  for (const atEnd of [undefined, true]) {
    const own = cases.filter((one) => one.atEnd === atEnd);
    const usable = parts.filter((part) => !(atEnd && part === 'follows'));
    usable.forEach((a, i) => {
      for (const b of usable.slice(i)) {
        // Another estimate has nothing to say about a row that was measured.
        if (a === 'row' && b === 'measured') continue;
        const names = [...new Set([a, b])].sort().join();
        const found = own.filter((one) => Object.keys(one.set).sort().join() === names);
        const want = a === b ? sizes[a] : sizes[a]! * sizes[b]!;
        assert.equal(new Set(found.map((one) => JSON.stringify(one.set))).size, want, `${names}, atEnd ${atEnd}`);
      }
    });
  }
  assert.equal(cases.length, 149);
  for (const { name, atEnd, set, rows, below, box, end, offset } of cases) {
    const heights = Array.from({ length: set.count ?? 10 }, (_, row) =>
      row === 8 && set.measured !== undefined ? set.measured : (set.row ?? 50),
    );
    const sum = heights.reduce((all, height) => all + height);
    assert.deepEqual([rows, below, box, end], [sum, set.below ?? 60, set.box ?? 150, rows + below - box], name);
    const holds = atEnd || set.follows ? end : Math.min(400, end);
    assert.equal(offset, set.to === undefined ? holds : Math.min(set.to, end), name);
  }
});

const page = { box: 0, below: 0 };
const node: any = {
  get clientHeight() {
    return page.box;
  },
  ownerDocument: { defaultView: { getComputedStyle: () => ({ paddingTop: '0px', paddingBottom: `${page.below}px` }) } },
};
const items = (count: number) => Array.from({ length: count }, (_, row) => row);
const keyExtractor = (row: number) => String(row);

/** One render as React and Octane do it: the config, then the rows that measure themselves, then the box. */
function run({ atEnd, set }: Commit) {
  const dynamic = set.measured !== undefined;
  const data = items(10);
  const layout = createTimelineLayout({ estimatedHeight: 50, dynamic, stickyToBottom: Boolean(atEnd) });
  const render = (rows: number[], row: number, sticky: boolean, box: number, below: number, measured?: number) => {
    layout.syncConfig({ data: rows, keyExtractor, estimatedHeight: row, dynamic, stickyToBottom: sticky });
    if (measured !== undefined) layout.measureRow(8, '8', measured);
    Object.assign(page, { box, below });
    layout.renderedBox(node, `${box} ${below}`, null);
  };
  render(data, 50, Boolean(atEnd), 150, 60);
  if (dynamic) for (const row of data) layout.measureRow(row, String(row), 50);
  layout.onUserScroll(atEnd ? 410 : 400);
  const rows = set.count === undefined ? data : items(set.count);
  const sticky = Boolean(atEnd ?? set.follows);
  render(rows, set.row ?? 50, sticky, set.box ?? 150, set.below ?? 60, set.measured);
  if (set.to !== undefined) layout.scrollToOffset(set.to);
  return { layout, end: layout.contentHeight() - layout.viewportHeight };
}

test('the web engine does every commit of the table', () => {
  // New data holds the row at the upper edge, so with another height of all rows the offset goes with that row.
  const holdsRow = ({ atEnd, set }: Commit) => !atEnd && set.count !== undefined && set.row !== undefined && !set.to;
  const all = cases.filter((one) => !holdsRow(one));
  assert.equal(cases.length - all.length, 4);
  const wrong = all.flatMap((one) => {
    const { layout, end } = run(one);
    if (layout.scrollY === one.offset && end === one.end) return [];
    return [`${one.name}: ${layout.scrollY} of ${end}, not ${one.offset} of ${one.end}`];
  });
  assert.deepEqual(wrong, []);
});

test('measured rows count with their own heights, whatever height the app says', () => {
  assert.equal(table.heights.length, 5);
  for (const { name, estimate, heights, at, set, end, offset } of table.heights) {
    const data = items(heights.length);
    const layout = createTimelineLayout({ estimatedHeight: estimate, dynamic: true });
    const render = (rows: number[], estimatedHeight: number, below: number) => {
      layout.syncConfig({ data: rows, keyExtractor, estimatedHeight, dynamic: true });
      Object.assign(page, { box: 150, below });
      layout.renderedBox(node, `${below}`, null);
    };
    render(data, estimate, 0);
    heights.forEach((height, row) => layout.measureRow(row, String(row), height));
    layout.onUserScroll(at);
    render(set.count === undefined ? data : items(set.count), set.row ?? estimate, set.below ?? 0);
    if (set.to !== undefined) layout.scrollToOffset(set.to);
    assert.deepEqual([layout.contentHeight() - layout.viewportHeight, layout.scrollY], [end, offset], name);
  }
});

test('a row that measures itself after the render limits the offset at once', () => {
  const { layout } = run({ set: { measured: 110 } } as Commit);
  assert.equal(layout.measureRow(8, '8', 20).scrollY, 380);
  page.below = 180;
  layout.renderedBox(node, 'more padding', null);
  assert.equal(layout.scrollY, 380);
});
