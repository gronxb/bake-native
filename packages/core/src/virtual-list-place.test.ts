import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createTimelineLayout } from './virtual-list-engine.js';

type Row = { id: string; height: number };
const VIEWPORT = 200;
const ESTIMATE = 50;
const sameHeight = () => ESTIMATE;
const mixedHeight = (i: number) => 30 + ((i * 37) % 90);
const makeRows = (prefix: string, count: number, height: (i: number) => number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: prefix + i, height: height(i) }));

/** A list that has measured every row. The model of a place is the plain sum of the heights above. */
function openList(data: Row[], scroll: number) {
  const layout = createTimelineLayout({ count: data.length, estimatedHeight: ESTIMATE, dynamic: true });
  let shown = data;
  const sync = () =>
    layout.syncConfig({
      data: shown,
      keyExtractor: (row: Row) => row.id,
      estimatedHeight: ESTIMATE,
      dynamic: true,
      stickyToBottom: false,
      alignToEnd: false,
      inverted: false,
      overscan: 0,
    });
  layout.setViewport(VIEWPORT);
  sync();
  data.forEach((row, i) => layout.measureRow(i, row.id, row.height));
  layout.onUserScroll(scroll);
  assert.equal(layout.scrollY, scroll);
  return {
    show(next: Row[]) {
      shown = next;
      sync();
    },
    measure(id: string) {
      const at = shown.findIndex((row) => row.id === id);
      layout.measureRow(at, id, shown[at].height);
    },
    /** The visible rows in order, each with the distance of its top from the top of the list. */
    visible() {
      return shown
        .map((row, i) => ({ id: row.id, top: layout.rowTop(i) - layout.scrollY, height: layout.rowHeight(i) }))
        .filter((row) => row.top + row.height > 0 && row.top < VIEWPORT)
        .map(({ id, top }) => ({ id, top }));
    },
  };
}

const older = makeRows('older-', 2, (i) => 40 + 25 * i);
const oldest = makeRows('oldest-', 3, (i) => 90 - 20 * i);

for (const [heights, height] of [
  ['the same height', sameHeight],
  ['different heights', mixedHeight],
] as const) {
  const [button, ...messages] = makeRows('row-', 30, height);

  test(`rows of ${heights}: older rows behind a fixed first row keep the place of the reader`, () => {
    const list = openList([button, ...messages], 425);
    const before = list.visible();
    list.show([button, ...older, ...messages]);
    assert.deepEqual(list.visible(), before);
  });

  test(`rows of ${heights}: two loads directly after each other keep the place`, () => {
    const list = openList([button, ...messages], 425);
    const before = list.visible();
    list.show([button, ...older, ...messages]);
    list.show([button, ...oldest, ...older, ...messages]);
    assert.deepEqual(list.visible(), before);
    // The new rows get their real heights later. They are above the reader.
    for (const row of [...oldest, ...older]) list.measure(row.id);
    assert.deepEqual(list.visible(), before);
  });

  test(`rows of ${heights}: a load together with a new last row keeps the place`, () => {
    const list = openList([button, ...messages], 425);
    const before = list.visible();
    list.show([button, ...older, ...messages, ...makeRows('newest-', 1, sameHeight)]);
    assert.deepEqual(list.visible(), before);
  });

  test(`rows of ${heights}: rows removed above keep the place`, () => {
    const list = openList([button, ...messages], 425);
    const before = list.visible();
    list.show([button, ...messages.slice(2)]);
    assert.deepEqual(list.visible(), before);
  });

  test(`rows of ${heights}: the first visible row that stays keeps its place when one is removed`, () => {
    const list = openList([button, ...messages], 425);
    const [gone, stays] = list.visible();
    list.show([button, ...messages].filter((row) => row.id !== gone.id));
    assert.deepEqual(
      list.visible().find((row) => row.id === stays.id),
      stays,
    );
  });

  test(`rows of ${heights}: a first row that is in view keeps its place, and the new rows push the others down`, () => {
    const list = openList([button, ...messages], 20);
    const [first] = list.visible();
    assert.equal(first.id, button.id);
    list.show([button, ...older, ...messages]);
    assert.deepEqual(list.visible()[0], first);
    assert.equal(list.visible()[1].id, 'older-0');
  });

  test(`rows of ${heights}: at the very top the new rows come into view`, () => {
    const list = openList([button, ...messages], 0);
    list.show([...older, button, ...messages]);
    assert.deepEqual(list.visible()[0], { id: 'older-0', top: 0 });
  });

  test(`rows of ${heights}: rows added below move nothing`, () => {
    const list = openList([button, ...messages], 425);
    const before = list.visible();
    list.show([button, ...messages.slice(0, 20), ...older, ...messages.slice(20)]);
    assert.deepEqual(list.visible(), before);
  });
}

for (const start of ['stickyToBottom', 'inverted'] as const) {
  for (const order of ['a new message before', 'a new message after'] as const) {
    test(`${start}: ${order} scrollToIndex leaves the row where it is while heights come`, () => {
      const inverted = start === 'inverted';
      const data = makeRows('row-', 30, () => 70);
      const message = { id: 'new', height: 70 };
      const layout = createTimelineLayout({ count: 0, estimatedHeight: ESTIMATE, dynamic: true, [start]: true });
      let shown = data;
      const show = (rows: Row[]) => {
        shown = rows;
        const keyExtractor = (row: Row) => row.id;
        layout.syncConfig({ data: rows, keyExtractor, estimatedHeight: ESTIMATE, dynamic: true, [start]: true });
      };
      const withMessage = inverted ? [message, ...data] : [...data, message];
      layout.setViewport(VIEWPORT);
      show(data);
      if (order === 'a new message before') show(withMessage);
      layout.scrollToIndex(shown.findIndex((row) => row.id === 'row-12'));
      if (order === 'a new message after') show(withMessage);
      for (let i = 10; i < 18; i++) {
        layout.measureRow(i, shown[i].id, 70);
        // The browser reports the offset that it was given, as whole device pixels.
        layout.onUserScroll(layout.scrollY + 0.4);
        layout.onUserScroll(layout.scrollY - 0.4);
      }
      // An `inverted` list holds the lower edge of the row at its own lower edge.
      const top = layout.rowTop(shown.findIndex((row) => row.id === 'row-12')) - layout.scrollY;
      assert.ok(Math.abs(top - (inverted ? VIEWPORT - 70 : 0)) < 0.01, `${top}`);
    });
  }
}

test('a row that is 0 high takes no place and asks for one render', () => {
  const layout = createTimelineLayout({ count: 30, estimatedHeight: ESTIMATE, dynamic: true });
  layout.setViewport(VIEWPORT);
  const changed = [1, 2, 3].map(() => layout.measureRow(3, 'row-3', 0).changed);
  assert.deepEqual(changed, [true, false, false]);
  assert.equal(layout.totalHeight(), 29 * ESTIMATE);
});

/** The rows change after `scrollToIndex` and before the first frame. Answers the row that is then at the top, or at
 * the bottom with `end`. */
function rowAfterScroll(index: number, change: (rows: Row[]) => Row[], end = false) {
  const data = makeRows('row-', 30, sameHeight);
  const layout = createTimelineLayout({ count: 0, estimatedHeight: ESTIMATE, dynamic: true });
  const show = (rows: Row[]) =>
    layout.syncConfig({ data: rows, keyExtractor: (row: Row) => row.id, estimatedHeight: ESTIMATE, dynamic: true });
  layout.setViewport(VIEWPORT);
  show(data);
  layout.scrollToIndex(index);
  const next = change(data);
  show(next);
  const edge = layout.scrollY + (end ? VIEWPORT - ESTIMATE : 0);
  return next.find((_, i) => layout.rowTop(i) === edge)?.id;
}

test('rows that come before the first frame of a scrollToIndex do not change its row', () => {
  assert.equal(
    rowAfterScroll(20, (rows) => [...older, ...rows]),
    'row-20',
  );
});

test('an index past the shown rows goes to the last of them, also when its row comes in the same event', () => {
  assert.equal(
    rowAfterScroll(30, (rows) => [...rows, ...older], true),
    'row-29',
  );
});

test('when the row of a scrollToIndex leaves in the same event, the rows after it keep their place', () => {
  assert.equal(
    rowAfterScroll(12, (rows) => rows.toSpliced(12, 1)),
    'row-11',
  );
  assert.equal(
    rowAfterScroll(12, (rows) => rows.toSpliced(12, 1, { id: 'other', height: ESTIMATE })),
    'other',
  );
});
