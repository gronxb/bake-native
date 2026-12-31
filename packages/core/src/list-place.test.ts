import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { offsetForRows, rowAfterEdits, rowThatStays } from './list-place.js';
import { listRowEdits } from './list-row-edits.js';
import { createTimelineLayout } from './virtual-list-engine.js';

type Case = {
  name: string;
  start: 'top' | 'inverted' | 'end';
  offset: number;
  edits: number[];
  rows: number[];
  added: number[];
  changed: Record<string, number>;
  expected: number;
};
const table = new URL('../../../docs/design/list-place/cases.json', import.meta.url);
const { viewport, cases }: { viewport: number; cases: Case[] } = JSON.parse(readFileSync(table, 'utf8'));
// The same for rows that are 0 high, or become so.
const zeroTable = new URL('../../../docs/design/list-place/zero.json', import.meta.url);
type ZeroScroll = { name: string; start: Case['start']; rows: number[]; index: number; expected: number };
const zero: { viewport: number; cases: Case[]; scrolls: ZeroScroll[] } = JSON.parse(readFileSync(zeroTable, 'utf8'));
type Row = { id: string; height: number };

/** The old and the new rows of a case. A row that stays is the same object, unless its height changes. */
function dataOf(c: Case) {
  const old: Row[] = c.rows.map((height, i) => ({ id: 'r' + i, height }));
  const fresh = c.added.map((height, i) => ({ id: 'n' + i, height }));
  const now = old.map((row, i) => (i in c.changed ? { ...row, height: c.changed[i] } : row));
  const next: Row[] = [];
  let from = 0;
  for (let e = 0; e < c.edits.length; e += 3) {
    const [at, removed, added] = c.edits.slice(e, e + 3);
    next.push(...now.slice(from, at), ...fresh.splice(0, added));
    from = at + removed;
  }
  next.push(...now.slice(from));
  return { old, next };
}

function offsetAfter(c: Case) {
  const { old, next } = dataOf(c);
  const layout = createTimelineLayout({ count: old.length, estimatedHeight: 50, dynamic: true });
  const show = (data: Row[]) => {
    layout.syncConfig({
      data,
      keyExtractor: (row: Row) => row.id,
      estimatedHeight: 50,
      dynamic: true,
      stickyToBottom: c.start === 'end',
      alignToEnd: false,
      inverted: c.start === 'inverted',
      overscan: 1,
    });
    data.forEach((row, i) => layout.measureRow(i, row.id, row.height));
  };
  layout.setViewport(viewport);
  show(old);
  layout.onUserScroll(c.offset);
  assert.equal(layout.scrollY, c.offset);
  show(next);
  return layout.scrollY;
}

for (const c of [...cases, ...zero.cases]) {
  test(`as Chromium: ${c.start}: ${c.name}`, () => {
    assert.equal(offsetAfter(c), c.expected);
  });
}

for (const c of zero.scrolls) {
  test(`as Chromium: ${c.start}: a scroll to ${c.name}`, () => {
    const data = c.rows.map((height, i) => ({ id: 'r' + i, height }));
    const layout = createTimelineLayout({ dynamic: true });
    layout.setViewport(zero.viewport);
    layout.syncConfig({
      data,
      keyExtractor: (row: Row) => row.id,
      estimatedHeight: 50,
      dynamic: true,
      inverted: c.start === 'inverted',
    });
    data.forEach((row, i) => layout.measureRow(i, row.id, row.height));
    layout.scrollToIndex(c.index);
    // Chromium rounds the edge of a row without a height to the next pixel.
    assert.ok(Math.abs(layout.scrollY - c.expected) <= 1, `${layout.scrollY}, Chromium ${c.expected}`);
  });
}

test('a list of equally high rows keeps the place as Chromium does', () => {
  const equal = cases.filter((c) => c.start === 'top' && [...c.rows, ...c.added].every((h) => h === 50));
  const fixed = equal.filter((c) => Object.keys(c.changed).length === 0);
  assert.ok(fixed.length >= 14, `${fixed.length} cases`);
  for (const c of fixed) {
    const { old, next } = dataOf(c);
    assert.equal(
      offsetForRows(old, next, (row: Row) => row.id, 50, c.offset, viewport),
      c.expected,
      c.name,
    );
  }
});

test('the table notices a list that keeps its offset, and one that keeps the first row in view', () => {
  assert.ok(cases.filter((c) => c.expected !== c.offset).length > 20);
  // Seen from the wrong end, the row above the new ones would stay.
  const between = cases.find((c) => c.start === 'end' && c.name === '2 rows between visible rows')!;
  assert.deepEqual(rowThatStays(between.edits, 17, 21, true), [21, 23]);
  assert.deepEqual(rowThatStays(between.edits, 17, 21), [17, 17]);
});

test('a row above an edit keeps its index, a removed row has none', () => {
  const edits = [1, 0, 2, 5, 2, 0];
  assert.deepEqual(
    [0, 1, 4, 5, 6, 7].map((row) => rowAfterEdits(edits, row)),
    [0, 3, 6, -1, -1, 7],
  );
  assert.equal(rowAfterEdits(null, 4), 4);
  assert.equal(rowThatStays([4, 5, 0], 4, 8), null);
});

test('the edits of a case are what the data says', () => {
  for (const c of cases) {
    const { old, next } = dataOf(c);
    const found = listRowEdits(old, next, (row: Row) => row.id);
    // Behind the last row that stays only the number of rows counts, so the places are compared.
    for (let row = 0; row < old.length; row++) {
      assert.equal(rowAfterEdits(found, row), rowAfterEdits(c.edits, row), `${c.start}: ${c.name}: row ${row}`);
    }
  }
});

type HoldCase = { name: string; edits: number[]; keep: [number, number]; holds: boolean; stays: [number, number] };
const holdTable = new URL('../../../docs/design/list-place/hold.json', import.meta.url);
const hold = JSON.parse(readFileSync(holdTable, 'utf8'));

for (const c of hold.cases as HoldCase[]) {
  test(`after a scroll of the app, ${c.name}: ${c.holds ? 'the hold goes on' : 'the hold ends'}`, () => {
    const old = Array.from({ length: hold.rows }, (_, i) => ({ id: 'r' + i }));
    const next: { id: string }[] = [];
    let from = 0;
    for (let e = 0; e < c.edits.length; e += 3) {
      next.push(...old.slice(from, c.edits[e]));
      for (let i = 0; i < c.edits[e + 2]; i++) next.push({ id: `n${e}-${i}` });
      from = c.edits[e] + c.edits[e + 1];
    }
    next.push(...old.slice(from));
    const layout = createTimelineLayout({ count: 0, estimatedHeight: hold.estimate, dynamic: true });
    const show = (data: { id: string }[]) =>
      layout.syncConfig({
        data,
        keyExtractor: (row: { id: string }) => row.id,
        estimatedHeight: hold.estimate,
        dynamic: true,
        stickyToBottom: true,
      });
    layout.setViewport(hold.viewport);
    show(old);
    layout.scrollToIndex(hold.upper);
    const top = (row: number) => layout.rowTop(row) - layout.scrollY;
    const measureVisible = (data: { id: string }[], height: number) => {
      const visible = data.map((_, i) => i).filter((i) => top(i) + hold.estimate > 0 && top(i) < hold.viewport);
      for (const row of visible) layout.measureRow(row, data[row].id, height);
    };
    measureVisible(old, hold.estimate);
    show(next);
    measureVisible(next, hold.height);
    assert.equal(top(c.stays[1]) + (c.holds ? 0 : hold.height), c.holds ? 0 : hold.viewport);
  });
}

// 40 rows of 50 with an estimate of 100 in a list of 500. A row of 28 comes behind the one that was tapped.
for (const [offset, tapped] of [
  [800, 18],
  [1500, 35],
]) {
  test(`a list that stops being stickyToBottom in the change that adds a row keeps its upper row, from ${offset}`, () => {
    const old = Array.from({ length: 40 }, (_, i) => 'r' + i);
    const layout = createTimelineLayout({ count: 40, estimatedHeight: 100, dynamic: true, stickyToBottom: true });
    const show = (data: string[], stickyToBottom: boolean) =>
      layout.syncConfig({
        data,
        keyExtractor: (row: string) => row,
        estimatedHeight: 100,
        dynamic: true,
        stickyToBottom,
      });
    const topOf = (row: number) => layout.rowTop(row) - layout.scrollY;
    layout.setViewport(500);
    show(old, true);
    old.forEach((key, i) => layout.measureRow(i, key, 50));
    layout.onUserScroll(offset);
    const before = topOf(tapped);

    show(old.toSpliced(tapped + 1, 0, 'new'), false);
    assert.equal(topOf(tapped), before, 'before the new row is measured');
    layout.measureRow(tapped + 1, 'new', 28);
    assert.equal(topOf(tapped), before);
    assert.equal(topOf(tapped + 2), before + 50 + 28);
  });
}
