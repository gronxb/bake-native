import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createListSlotPool } from '@bake-native/core/host';

// A List in a scrolling page. The laws come from the web: an element that stays in the document
// keeps its state, and focus and screen readers follow the document's order.
//   1. For every change, a key that is in the window before and after keeps its slot.
//   2. For every state, the slots in order show the rows of one window, turned at most once,
//      and not turned at all while the window starts at the first row.

const ROW = 40;

function list(data, capacity = 6) {
  const pool = createListSlotPool(capacity);
  const keyOf = (item) => item.id;
  const state = { data, y: 0, height: 80, view: pool.update(data, pool.capacity, keyOf) };
  const seen = new Map();
  const draw = () => {
    state.view = pool.prepare(state.data, pool.capacity, keyOf);
    for (const slot of state.view.slots) seen.set(slot, state.view.row(slot));
    pool.commit(state.view);
    for (const slot of state.view.slots) slot.subscribe((row) => seen.set(slot, row), seen.get(slot), state.view);
  };
  draw();
  if (pool.scroll(0, 0, state.height, ROW, 1)) draw();
  return {
    pool,
    state,
    draw,
    scroll(y, height = state.height) {
      Object.assign(state, { y, height });
      if (pool.scroll(y, 0, height, ROW, 1)) draw();
    },
    set(next) {
      state.data = next;
      draw();
      pool.scroll(state.y, 0, state.height, ROW, 1) && draw();
    },
    /** The rows as the listeners show them, in the order of the document. */
    rows: () => state.view.slots.map((slot) => seen.get(slot)),
    /** The slot of every row whose key no other item has. */
    slots() {
      const count = new Map();
      for (const { id } of state.data) count.set(id, (count.get(id) ?? 0) + 1);
      const own = state.view.slots.map((slot) => [keyOf(state.data[seen.get(slot)]), slot]);
      return new Map(own.filter(([key]) => count.get(key) === 1));
    },
  };
}

const breaks = (rows) => rows.filter((row, i) => i > 0 && row !== rows[i - 1] + 1).length;

function check(l, before, label) {
  const rows = l.rows();
  const sorted = [...rows].sort((a, b) => a - b);
  const { data, y, height } = l.state;
  assert.equal(rows.length, Math.min(data.length, l.pool.capacity), label + ': every slot shows a row');
  sorted.forEach((row, i) => assert.equal(row, sorted[0] + i, label + ': one window ' + rows));
  assert.ok(sorted.length === 0 || sorted[0] <= Math.floor(y / ROW) || sorted[0] === 0, label + ': starts above');
  const last = Math.min(data.length, Math.ceil((y + height) / ROW)) - 1;
  assert.ok(data.length === 0 || sorted.at(-1) >= last, label + ': reaches the last row on the screen');
  assert.ok(breaks(rows) <= 1, label + ': turned at most once ' + rows);
  if (sorted[0] === 0) assert.equal(breaks(rows), 0, label + ': in order at the top ' + rows);
  const ids = l.state.view.slots.map((slot) => slot.id);
  assert.equal(new Set(ids).size, ids.length, label + ': slot ids are unique');
  const after = l.slots();
  for (const [key, slot] of before)
    if (after.has(key)) assert.equal(after.get(key), slot, label + ': ' + key + ' keeps its slot');
}

const items = (...ids) => ids.map((id) => ({ id }));
const many = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: 'r' + (from + i) }));

test('an insert, a removal and a move keep the slot of every row that stays', () => {
  for (const y of [0, 400]) {
    const data = many(40);
    for (const [name, next] of [
      ['insert at the top', [{ id: 'new' }, ...data]],
      ['insert in the middle', [...data.slice(0, 9), { id: 'new' }, ...data.slice(9)]],
      ['remove the first', data.slice(1)],
      ['move a row up', [...data.slice(0, 9), data[11], ...data.slice(9, 11), ...data.slice(12)]],
      ['turn the list around', [...data].reverse()],
    ]) {
      const l = list(data);
      l.scroll(y);
      const before = l.slots();
      l.set(next);
      check(l, before, name + ' at ' + y);
    }
  }
});

test('a list that was scrolled and got rows above is in order again at the top', () => {
  const l = list(many(40));
  l.scroll(400);
  l.set([{ id: 'new' }, ...l.state.data]);
  const before = l.slots();
  l.scroll(360);
  check(l, before, 'one row up');
  l.scroll(0);
  check(l, new Map(), 'top');
});

test('a view that is thrown away changes nothing', () => {
  const l = list(many(40));
  l.scroll(400);
  const rows = l.rows();
  const slots = l.state.view.slots;
  l.pool.prepare([{ id: 'new' }, ...l.state.data], l.pool.capacity, (item) => item.id);
  assert.equal(l.state.view.slots, slots);
  l.draw();
  assert.deepEqual(l.rows(), rows);
  assert.equal(l.state.view.slots, slots);
});

test('a scroll between preparing and committing wins and keeps the rows that stay', () => {
  const l = list(many(40));
  l.scroll(400);
  const next = l.pool.prepare([{ id: 'new' }, ...l.state.data], l.pool.capacity, (item) => item.id);
  const byKey = new Map(next.slots.map((slot) => [next.key(next.row(slot)), slot]));
  l.pool.scroll(440, 0, 80, ROW, 1);
  l.pool.commit(next);
  const rows = next.slots.map((slot) => next.row(slot));
  assert.deepEqual(
    [...rows].sort((a, b) => a - b),
    [9, 10, 11, 12, 13, 14, 15, 16].slice(0, rows.length),
  );
  let kept = 0;
  for (const slot of next.slots) {
    const was = byKey.get(next.key(next.row(slot)));
    if (was) (kept++, assert.equal(was, slot));
  }
  assert.equal(kept, rows.length - 1);
});

test('equal keys: every row is shown once and unchanged data keeps every slot', () => {
  const l = list(items('a', 'a', 'b', 'a'));
  const { slots } = l.state.view;
  l.set(items('a', 'a', 'b', 'a'));
  assert.deepEqual(l.state.view.slots, slots);
  l.set(items('n', 'a', 'a', 'b', 'a'));
  assert.deepEqual(l.state.view.slots.slice(1), slots);
  assert.deepEqual(l.rows(), [0, 1, 2, 3, 4]);
});

test('any mix of edits, scrolls and sizes', () => {
  let seed = 11;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  let fresh = 0;
  for (let run = 0; run < 300; run++) {
    const twins = run % 5 === 0;
    const l = list(many(random(30)), 1 + random(8));
    const item = () => ({ id: twins && random(4) === 0 ? 'twin' : 'n' + fresh++ });
    for (let step = 0; step < 60; step++) {
      const before = l.slots();
      const { data, height } = l.state;
      const next = [...data];
      const at = random(data.length + 1);
      const what = random(8);
      let label = `run ${run} step ${step} what ${what}`;
      if (what === 0) next.splice(at, 0, item());
      else if (what === 1) next.splice(0, 0, item());
      else if (what === 2) next.splice(at, 1 + random(3));
      else if (what === 3 && data.length) next.splice(random(data.length), 0, ...next.splice(random(data.length), 1));
      else if (what === 4) next.push(item(), item());
      const max = (n, h) => Math.max(0, n * ROW - h);
      if (what < 5) {
        l.state.y = Math.min(l.state.y, max(next.length, height));
        l.set(next);
      } else if (what === 5) l.scroll(random(max(data.length, height) + 1));
      else if (what === 6) l.scroll(Math.max(0, Math.min(max(data.length, height), l.state.y + ROW * (random(5) - 2))));
      else {
        const h = ROW * (1 + random(5));
        l.scroll(Math.min(l.state.y, max(data.length, h)), h);
      }
      check(l, before, label);
    }
  }
});

test('with recycleItems a slot keeps its place, whatever row it shows', () => {
  const pool = createListSlotPool(4);
  const update = (data) => pool.update(data, pool.capacity, (item) => item.id, true);
  const data = many(40);
  update(data);
  pool.scroll(400, 0, 80, ROW, 1);
  const { slots } = update(data);
  const rows = slots.map((slot) => slot.index);
  const next = update([{ id: 'new' }, ...data]);
  assert.equal(next.slots, slots);
  assert.deepEqual(
    slots.map((slot) => slot.index),
    rows,
  );
});
