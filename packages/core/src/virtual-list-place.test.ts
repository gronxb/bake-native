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
  test(`${start}: rows that get their height after scrollToIndex leave that row where it is`, () => {
    const data = makeRows('row-', 30, () => 70);
    const layout = createTimelineLayout({ count: 30, estimatedHeight: ESTIMATE, dynamic: true, [start]: true });
    layout.setViewport(VIEWPORT);
    layout.scrollToIndex(12);
    for (let i = 10; i < 16; i++) {
      layout.measureRow(i, data[i].id, 70);
      // The browser reports the offset that it was given, as whole device pixels.
      layout.onUserScroll(layout.scrollY + 0.4);
      layout.onUserScroll(layout.scrollY - 0.4);
    }
    // An `inverted` list puts the row at its lower edge.
    assert.ok(Math.abs(layout.rowTop(12) - layout.scrollY - (start === 'inverted' ? VIEWPORT - 70 : 0)) < 0.01);
  });
}
