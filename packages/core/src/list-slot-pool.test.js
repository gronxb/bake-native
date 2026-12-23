import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createListSlotPool, createTimelineLayout, defaultListKey, listRowKey } from '@bake-native/core/host';

test('plain JS mounts, scrolls and edits a keyed window without replacing physical slots', () => {
  const pool = createListSlotPool(3);
  const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, type: 'text' }));
  let view = pool.update(items);
  const { slots } = view;
  const writes = [];
  const mounted = [];
  function render(slot) {
    const key = view.renderKey(slot.index);
    const type = items[slot.index].type;
    const prev = mounted[slot.id];
    const same = prev?.key === key && prev.type === type;
    if (!same) mounted[slot.id] = { key, type };
    writes.push([slot.id, key, same]);
  }
  function update() {
    view = pool.update(items);
    for (const slot of view.slots) render(slot);
  }
  for (const slot of slots) slot.subscribe(() => render(slot));
  update();
  assert.deepEqual(writes.splice(0), [
    [0, 'a', false],
    [1, 'b', false],
    [2, 'c', false],
  ]);
  pool.scroll(39, 0, 40, 40, 0);
  assert.deepEqual(writes, []);
  pool.scroll(40, 0, 40, 40, 0);
  assert.deepEqual(writes.splice(0), [[0, 'd', false]]);
  pool.scroll(0, 0, 40, 40, 0);
  assert.deepEqual(writes.splice(0), [[0, 'a', false]]);

  [items[1], items[2]] = [items[2], items[1]];
  update();
  assert.equal(pool.update(items).slots, slots);
  assert.deepEqual(writes.splice(0), [
    [0, 'a', true],
    [1, 'c', false],
    [2, 'b', false],
  ]);
  items.splice(1, 0, { id: 'new', type: 'image' });
  update();
  assert.deepEqual(
    view.slots.map((slot) => view.renderKey(slot.index)),
    ['a', 'new', 'c'],
  );
  items.splice(2);
  update();
  assert.deepEqual(
    view.slots.map((slot) => view.renderKey(slot.index)),
    ['a', 'new'],
  );
  const old = mounted.slice();
  items[1].type = 'text';
  update();
  assert.notEqual(mounted[1], old[1]);
  assert.equal(mounted[0], old[0]);

  writes.length = 0;
  pool.dispose();
  pool.bind(0, 1);
  assert.deepEqual(writes, []);
  assert.deepEqual(
    pool.update(items).slots.map((slot) => slot.index),
    [0, 1],
  );
});

test('native binds catch up on mount and reset after the list empties', () => {
  const pool = createListSlotPool(2);
  const data = Array.from({ length: 100 }, (_, id) => ({ id, type: 'text' }));
  const plan = pool.update(data, 2, defaultListKey, true);
  const [slot] = plan.slots;
  pool.onBind({ slot: 0, position: 48 });
  const seen = [];
  const detach = slot.subscribe((index) => seen.push(index));
  assert.deepEqual(seen, [48]);
  assert.equal(plan.renderKey(48), null);
  slot.subscribe((index) => seen.push(index), slot.index);
  detach();
  pool.bind(0, 52);
  assert.equal(plan.renderKey(52), null);
  pool.bind(0, 52);
  assert.deepEqual(seen, [48, 52]);
  assert.equal(slot.index, 52);
  assert.equal(pool.update(data.slice(0, 2)).slots[0].index, 0);
  assert.deepEqual(pool.update([]).slots, []);
  pool.bind(0, 90);
  assert.equal(pool.update(data).slots[0].index, 0);
  assert.deepEqual(seen, [48, 52, 0]);
  assert.throws(() => listRowKey(() => 7, {}, 0), /stable string key/);
});

test('preparing overlapping windows leaves committed rows, identities and listeners alone', () => {
  const pool = createListSlotPool(3);
  const rows = Array.from({ length: 12 }, (_, id) => ({ id, type: 'text' }));
  const live = pool.update(rows);
  const slot = live.slots[1];
  const seen = [];
  slot.subscribe((i) => seen.push(i));
  pool.bind(1, 8);
  const next = pool.prepare(rows.slice(0, 6));
  assert.equal(next.row(slot), 1);
  assert.equal(next.renderKey(1), '1');
  const other = pool.prepare([{ id: 'unused', type: 'image' }], 1);
  assert.equal(other.renderKey(0), 'unused');
  pool.prepare([]);
  assert.equal(pool.capacity, 3);
  assert.equal(slot.index, 8);
  assert.equal(live.renderKey(slot.index), '8');
  pool.bind(1, 4);
  pool.commit(next);
  pool.commit(next);
  assert.equal(slot.index, 4);
  assert.deepEqual(seen, [8, 4]);
  assert.equal(next.renderKey(slot.index), '4');
});

test('scrolling between preparation and commit wins over a stale page and reuses the live window', () => {
  const pool = createListSlotPool(3);
  const data = Array.from({ length: 100 }, (_, id) => ({ id }));
  const current = pool.update(data);
  pool.scroll(400, 0, 40, 40, 0);
  const next = pool.prepare(data.slice(0, 30));
  assert.equal(next.row(next.slots[0]), 12);
  pool.prepare(data.slice(0, 2));
  pool.scroll(800, 0, 40, 40, 0);
  assert.equal(pool.prepare(data), current);
  pool.commit(next);
  assert.deepEqual(
    next.slots.map((slot) => slot.index),
    [21, 22, 20],
  );
});

test('growing a scrolled viewport notifies retained slots whose row changes', () => {
  const pool = createListSlotPool(5);
  const data = Array.from({ length: 1000 }, (_, id) => ({ id }));
  const { slots } = pool.update(data);
  pool.scroll(4000, 0, 40, 40, 1);
  const shown = slots.map((slot) => slot.index);
  for (const slot of slots) slot.subscribe((index) => (shown[slot.id] = index), slot.index);
  assert.equal(pool.scroll(4000, 0, 120, 40, 1), true);
  assert.equal(pool.capacity, 11);
  assert.deepEqual(shown, [99, 100, 101, 102, 103]);
  const grown = pool.update(data).slots;
  assert.equal(grown[0], slots[0]);
  assert.deepEqual(
    grown.map((slot) => slot.index).sort((a, b) => a - b),
    [97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107],
  );
});

test('timeline slots follow keys by default and relative positions when recycled', () => {
  const data = Array.from({ length: 20 }, (_, id) => ({ id: 'row-' + id }));
  const layout = createTimelineLayout({ count: data.length, estimatedHeight: 40 });
  layout.syncConfig({ data, keyExtractor: defaultListKey, estimatedHeight: 40, overscan: 0 });
  assert.deepEqual(layout.slotRange(3), { start: 0, end: 3 });
  layout.setViewport(80);
  layout.onUserScroll(200);
  const { start } = layout.slotRange(3);
  assert.equal(start, 5);
  assert.equal(layout.slotKey(6, start, defaultListKey, false), 'row-6');
  assert.equal(layout.slotKey(6, start, defaultListKey, true), '1');
});

test('a host bind during first mount or regrowth reaches the new slot exactly once', () => {
  const data = Array.from({ length: 20 }, (_, id) => ({ id }));
  const pool = createListSlotPool(2);
  for (const position of [12, 16]) {
    const next = pool.prepare(data);
    const seen = [];
    const slot = next.slots[1];
    slot.subscribe((row) => seen.push(row), next.row(slot), next);
    pool.onBind({ slot: 1, position: position - 1 });
    pool.onBind({ slot: 1, position });
    pool.commit(next);
    pool.commit(next);
    assert.equal(slot.index, position);
    assert.deepEqual(seen, [position]);
    pool.update([]);
    pool.bind(1, 7);
    pool.prepare(data);
    pool.bind(1, 8);
    assert.equal(pool.update(data).slots[1].index, 1);
    pool.update([]);
  }
});

test('a retained listener sees a reassigned row once, only after the whole window commits', () => {
  const pool = createListSlotPool(1);
  const [slot] = pool.update(['a', 'b', 'c']).slots;
  const seen = [];
  slot.subscribe((row) => {
    assert.equal(slot.index, row);
    seen.push(row);
  });
  pool.bind(0, 2);
  const shorter = pool.prepare(['a', 'b']);
  assert.deepEqual(seen, [2]);
  pool.commit(shorter);
  assert.deepEqual(seen, [2, 0]);
  pool.bind(0, 0);
  pool.update(['x', 'y']);
  pool.update(['x']);
  assert.deepEqual(seen, [2, 0]);
});

test('a listener that already rendered the new window needs no catch-up on commit', () => {
  const pool = createListSlotPool(1);
  const [slot] = pool.update(['a', 'b', 'c']).slots;
  pool.bind(0, 2);
  const next = pool.prepare(['a', 'b']);
  const seen = [];
  slot.subscribe((row) => seen.push(row), next.row(slot), next);
  pool.commit(next);
  pool.bind(0, 0);
  assert.deepEqual(seen, []);
});

test('a bind for a row that the list no longer has leaves the slot on a row that exists', () => {
  const pool = createListSlotPool(4);
  const view = pool.update(Array.from({ length: 20 }, (_, id) => ({ id })));
  const seen = [];
  view.slots[0].subscribe((row) => seen.push(row));
  pool.bind(0, 7);
  const short = pool.update([{ id: 0 }, { id: 1 }, { id: 2 }]);
  pool.bind(0, 7);
  pool.bind(0, 3);
  assert.equal(short.row(short.slots[0]), 0);
  pool.bind(0, 2);
  assert.equal(short.row(short.slots[0]), 2);
  assert.deepEqual(seen, [7, 0, 2]);
});
