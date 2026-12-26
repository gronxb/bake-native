// The layout engine of the web List with padding, step by step as Chromium has it (docs/design/list-place/padding.json).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { offsetForRows } from './list-place.js';
import { createTimelineLayout } from './virtual-list-engine.js';

type Row = { id: string; height: number };
const { cases } = JSON.parse(
  readFileSync(new URL('../../../docs/design/list-place/padding.json', import.meta.url), 'utf8'),
);
// Resolved by the browser, and other axes: tests/style-order/list-padding.test.ts and the hosts have those. A list that
// is not at its end keeps its offset (the case with a column), where a `column-reverse` moves.
const own = cases.filter(
  (c: any) =>
    c.padding.every?.((side: unknown) => typeof side === 'number') &&
    !c.across &&
    c.sticky === undefined &&
    c.count > 0 &&
    c.name !== 'not at its end, more padding below',
);
const rowsFrom = (from: number, count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: 'r' + (from + i), height: 50 }));

/** The states of a layout that goes through the steps of a case, and what the page would show. */
function states(c: any) {
  const layout = createTimelineLayout({ dynamic: true });
  let data = rowsFrom(0, c.count);
  let [above, , below, left] = c.padding;
  let { viewport } = c.at;
  const show = () => {
    layout.syncConfig({
      data,
      keyExtractor: (row: Row) => row.id,
      estimatedHeight: 50,
      dynamic: true,
      stickyToBottom: c.start === 'end',
      inverted: c.start === 'inverted',
      alignToEnd: c.alignToEnd === true,
    });
    layout.setViewport(viewport, above, below);
    data.forEach((row, i) => layout.measureRow(i, row.id, row.height));
    return look();
  };
  const look = () => ({
    offset: layout.scrollY,
    // Chromium's `scrollHeight` is never less than the box.
    content: Math.max(layout.viewportHeight, layout.contentHeight()),
    fromEnd: layout.maxScroll() - layout.scrollY,
    // The padding of the page is above the place that the row gets inside it.
    tops: c.show.map((i: number) => c.border + above + layout.rowTopInside(i) - layout.scrollY),
    lefts: c.show.map(() => c.border + left),
  });
  const got = [show()];
  for (const step of c.steps) {
    if (step.to === 'end') layout.scrollToEnd();
    else if (step.to !== undefined) layout.onUserScroll(step.to);
    if (step.row !== undefined) layout.scrollToIndex(step.row);
    if (step.padding) [above, , below, left] = step.padding;
    if (step.height) viewport = step.height - 2 * c.border;
    if (step.heights) data = data.map((row, i) => ({ ...row, height: step.heights[i] ?? row.height }));
    if (step.add) data = [...data, ...rowsFrom(data.length, step.add)];
    got.push(show());
  }
  return got;
}

test('the cases are there', () => assert.equal(own.length, 23));

for (const c of own)
  test(`as Chromium: ${c.name}`, () => {
    const expected = [c.at, ...c.steps.map((step: any) => step.at)];
    assert.deepEqual(
      states(c),
      expected.map(({ offset, content, fromEnd, rows }: any) => ({
        offset,
        content,
        fromEnd,
        tops: rows.map((row: number[]) => row[1]),
        lefts: rows.map((row: number[]) => row[0]),
      })),
    );
  });

test('the end is 24 px near when the padding is still below', () => {
  const layout = createTimelineLayout({ count: 10, estimatedHeight: 50 });
  layout.setViewport(146, 10, 30);
  // The last row ends at the lower edge at 364.
  assert.deepEqual(
    [364, 369, 370, 394].map((y) => layout.onUserScroll(y).isAtEnd),
    [false, false, true, true],
  );
});

test('the rows in view are counted from below the padding', () => {
  const layout = createTimelineLayout({ count: 100, estimatedHeight: 50, overscan: 0 });
  layout.setViewport(100, 200, 0);
  assert.deepEqual(layout.visibleRange(), { start: 0, end: 0 });
  layout.scrollToOffset(700);
  assert.deepEqual(layout.visibleRange(), { start: 10, end: 13 });
});

test('a list of equally high rows keeps its place below its padding', () => {
  const old = rowsFrom(0, 10);
  const next = [...rowsFrom(100, 2), ...old];
  const to = (offset: number, rows = next) => offsetForRows(old, rows, (row: Row) => row.id, 50, offset, 146, 60, 30);
  // At 100 row 0 is in view with its last 10 px.
  assert.equal(to(100), 200);
  assert.equal(to(0), 0);
  // Rows 0 and 1 go. At 130 row 1 is the first one, so row 2 keeps its place.
  assert.equal(to(130, old.slice(2)), 30);
  // The end counts the padding on both sides: 60 + 2 * 50 + 30 - 146.
  assert.equal(to(300, old.slice(0, 2)), 44);
});
