// One render of a web List can bring rows, their height, padding and another box. Only all of them say where the content
// ends, so any mix of them has to leave the List where a reader would expect it from the state after it alone.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createTimelineLayout } from './virtual-list-engine.js';

type State = { count: number; row: number; above: number; below: number; box: number; sticky: boolean };

function chooser(seed: number) {
  let state = seed;
  return <T>(values: readonly T[]): T => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return values[(state >>> 16) % values.length]!;
  };
}

/** The element of a List, as far as the engine reads it. */
const page = { box: 0, above: 0, below: 0, reads: 0 };
const node: any = {
  get clientHeight() {
    return page.box;
  },
  ownerDocument: {
    defaultView: {
      getComputedStyle() {
        page.reads++;
        return { paddingTop: page.above + 'px', paddingBottom: page.below + 'px' };
      },
    },
  },
};

const endOf = (s: State) => Math.max(0, s.count * s.row + s.above + s.below - s.box);
const lists = new Map<number, number[]>();
const show = (layout: any, s: State) => {
  if (!lists.has(s.count))
    lists.set(
      s.count,
      Array.from({ length: s.count }, (_, i) => i),
    );
  layout.syncConfig({
    data: lists.get(s.count),
    estimatedHeight: s.row,
    stickyToBottom: s.sticky,
  });
  Object.assign(page, { box: s.box, above: s.above, below: s.below });
  layout.renderedBox(node, `p${s.above}-${s.below}-${s.box}`, null);
};

test('any mix of one render limits the offset by the state after it, once', () => {
  const pick = chooser(11);
  const wrong: string[] = [];
  let limited = 0;
  let between = 0;
  for (let i = 0; i < 4000; i++) {
    const next = (sticky: boolean): State => ({
      count: pick([8, 10, 11, 12, 30]),
      row: pick([40, 50, 50, 60]),
      above: pick([0, 0, 20, 100]),
      below: pick([0, 0, 40, 100, 300]),
      box: pick([80, 150, 150, 300]),
      sticky,
    });
    const before = next(pick([false, false, true]));
    const after = next(before.sticky && pick([true, true, false]));
    // With other rows and another height the row in view keeps its place, which the tests of the places of rows have.
    if (after.count !== before.count) after.row = before.row;
    const layout = createTimelineLayout({ estimatedHeight: before.row, stickyToBottom: before.sticky });
    show(layout, before);
    const follows = before.sticky && pick([true, false]);
    const from = follows ? endOf(before) : Math.floor(endOf(before) * pick([0, 0.3, 0.8, 0.95, 1]));
    layout.onUserScroll(from);
    // Within 24 px of its end such a list is at its end.
    const isAtEnd = before.sticky && endOf(before) - from <= 24;
    show(layout, after);
    const end = endOf(after);
    const want = after.sticky && isAtEnd ? end : Math.min(from, end);
    if (from > end) limited++;
    if (from <= end && from > Math.max(0, after.count * after.row + before.above + before.below - before.box))
      between++;
    if (layout.scrollY !== want)
      wrong.push(`${JSON.stringify([before, after])} from ${from}: ${layout.scrollY}, not ${want}`);
  }
  assert.ok(limited > 300 && between > 100, `SETUP: ${limited} limited, ${between} between two parts`);
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} of 4000`);
});

test('a place past the end is forgotten with the render that wanted it', () => {
  const layout = createTimelineLayout({ estimatedHeight: 50 });
  const start = { count: 12, row: 50, above: 0, below: 0, box: 150, sticky: false };
  show(layout, start);
  layout.onUserScroll(420);
  show(layout, { ...start, count: 10 });
  assert.equal(layout.scrollY, 350);
  show(layout, { ...start, count: 10, below: 100 });
  assert.equal(layout.scrollY, 350);
});

test('a render with the class and the style of before does not read the padding', () => {
  const layout = createTimelineLayout({ estimatedHeight: 50 });
  const start = { count: 12, row: 50, above: 0, below: 0, box: 150, sticky: false };
  show(layout, start);
  page.reads = 0;
  layout.onUserScroll(420);
  show(layout, { ...start, count: 10 });
  show(layout, { ...start, count: 14 });
  assert.equal(page.reads, 0);
});
