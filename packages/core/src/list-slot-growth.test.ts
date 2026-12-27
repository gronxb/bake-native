import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createListSlotPool } from './list-slot-pool.js';
import { LIST_ASKS_FOR_ITEMS } from './signal/schema.js';

// A native host that has a row in view and no slot for it binds the row to a slot above the last one:
// the last of the slots that it needs.
const rows = Array.from({ length: 200 }, (_, id) => ({ id }));
const slotsOf = (pool, data = rows) => pool.prepare(data, 3).slots.length;

function shownPool(capacity = 3, data = rows) {
  const pool = createListSlotPool(capacity, true);
  pool.update(data, capacity);
  return pool;
}

test('a native list that needs 40 slots gets them, and a quarter more, in one render', () => {
  const pool = shownPool();
  assert.equal(pool.bind(39, 39), true);
  assert.equal(slotsOf(pool), 50);
  const { slots } = pool.update(rows, 3);
  assert.deepEqual(
    slots.map((slot) => slot.id),
    Array.from({ length: 50 }, (_, id) => id),
  );
});

test('a slow render is asked for once, and a larger window asks again', () => {
  const pool = shownPool();
  const asks = [39, 39, 41, 49].map((slot) => pool.bind(slot, slot));
  assert.deepEqual(asks, [true, false, false, false]);
  assert.equal(pool.bind(59, 59), true);
  assert.equal(slotsOf(pool), 75);
});

test('the slots that were there keep their rows and their identity', () => {
  const pool = shownPool();
  pool.bind(0, 120);
  const before = pool.prepare(rows, 3).slots.slice();
  pool.bind(9, 121);
  const { slots } = pool.update(rows, 3);
  assert.deepEqual(slots.slice(0, 3), before);
  assert.equal(slots[0].index, 120);
  assert.equal(slots[9].index, 121);
});

test('a new slot starts with the row that the host named for it, if the data has that row', () => {
  const pool = shownPool();
  pool.bind(9, 121);
  pool.bind(8, 120);
  pool.bind(7, 199);
  const { slots } = pool.update(rows.slice(0, 150), 3);
  assert.deepEqual(
    slots.slice(6, 11).map((slot) => slot.index),
    [6, 7, 120, 121, 10],
  );
});

test('a bind asks for as many keys after the pool has grown as before', () => {
  const pool = createListSlotPool(3, true);
  let keys = 0;
  const key = (item) => {
    keys++;
    return String(item.id);
  };
  pool.update(rows, 3, key);
  const keysOf = (slot, row) => {
    keys = 0;
    pool.bind(slot.id, row);
    const view = pool.prepare(rows, 3, key).forSlots;
    view.row(slot);
    view.rowChange(slot);
    return keys;
  };
  const before = keysOf(pool.prepare(rows, 3, key).slots[1], 60);
  pool.bind(39, 39);
  const { slots } = pool.update(rows, 3, key);
  assert.equal(slots.length, 50);
  assert.equal(keysOf(slots[1], 61), before);
});

test('a slot gets another window for new rows, and not for more slots', () => {
  const pool = shownPool();
  const first = pool.prepare(rows, 3);
  pool.bind(39, 39);
  const more = pool.update(rows, 3);
  assert.notEqual(more, first);
  assert.equal(more.forSlots, first.forSlots);
  assert.equal(more.forSlots.row(more.slots[40]), 40);
  pool.bind(99, 99);
  assert.equal(pool.update(rows, 3).forSlots, first.forSlots);
  const other = pool.update(rows.slice(), 3);
  assert.equal(other.forSlots, other);
});

test('the pool never shrinks, and has no more slots than the data has rows', () => {
  const pool = shownPool();
  pool.bind(39, 39);
  assert.equal(pool.update(rows, 3).slots.length, 50);
  assert.equal(pool.update(rows.slice(0, 10), 3).slots.length, 10);
  assert.equal(pool.update([], 3).slots.length, 0);
  assert.equal(pool.update(rows, 3).slots.length, 50);
});

test('data that shrinks between the ask and the render has its slots when it grows again', () => {
  const pool = shownPool();
  assert.equal(pool.bind(39, 39), true);
  const short = pool.prepare(rows.slice(0, 2), 3);
  assert.equal(short.slots.length, 2);
  assert.equal(pool.commit(short), false);
  // The host asked for this need once and does not ask again.
  const { slots } = pool.update(rows, 3);
  assert.equal(slots.length, 50);
  assert.ok(slots.every((slot) => slot.index >= 0 && slot.index < rows.length));
});

test('a new view of a list, which asks from the start again, gets the slots that the pool has', () => {
  const pool = shownPool();
  assert.equal(pool.bind(39, 39), true);
  assert.equal(pool.bind(39, 39), false);
  assert.equal(slotsOf(pool), 50);
  pool.update(rows, 3);
  assert.equal(pool.bind(39, 39), false);
  assert.equal(slotsOf(pool), 50);
  assert.equal(pool.bind(59, 59), true);
});

test('an ask during a render that has the old number of slots is not lost', () => {
  const pool = shownPool();
  const old = pool.prepare(rows.slice(), 3);
  assert.equal(pool.bind(39, 39), true);
  assert.equal(pool.commit(old), true);
  const next = pool.prepare(old.data, 3);
  assert.equal(next.slots.length, 50);
  assert.equal(pool.commit(next), false);
});

test('an ask before the first commit is told by that commit', () => {
  const pool = createListSlotPool(3, true);
  const first = pool.prepare(rows, 3);
  assert.equal(pool.bind(39, 39), false);
  assert.equal(pool.commit(first), true);
  assert.equal(slotsOf(pool), 50);
});

test('an ask and new data before the render take one render', () => {
  const pool = shownPool();
  assert.equal(pool.bind(39, 39), true);
  const next = pool.prepare(rows.slice(), 3);
  assert.equal(next.slots.length, 50);
  assert.equal(pool.commit(next), false);
  assert.equal(pool.prepare(next.data, 3), next);
});

test('guard: a list with fewer rows than slots has nothing to render for an ask', () => {
  const pool = createListSlotPool(3, true);
  const first = pool.prepare(rows.slice(0, 2), 3);
  pool.bind(39, 1);
  assert.ok(!pool.commit(first));
});

test('guard: a bind to a slot that is there, or that the next render brings, asks for nothing', () => {
  const pool = shownPool(24);
  assert.ok(!pool.bind(23, 180));
  pool.update([], 24);
  assert.ok(!pool.bind(23, 180));
  assert.equal(pool.capacity, 24);
});

test('no slot has the number with which a host asks for items', () => {
  const many = Array.from({ length: 70_000 }, (_, id) => ({ id }));
  const pool = shownPool(3, many);
  pool.bind(60_000, 60_000);
  assert.equal(pool.capacity, LIST_ASKS_FOR_ITEMS - 1);
  assert.equal(pool.bind(LIST_ASKS_FOR_ITEMS, 0), false);
});

test('guard: a list in a scrolling page takes no ask of a host', () => {
  const pool = createListSlotPool(3);
  pool.update(rows, 3);
  assert.ok(!pool.bind(39, 39));
  assert.equal(pool.capacity, 3);
});
