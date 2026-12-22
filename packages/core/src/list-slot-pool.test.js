import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createListSlotPool, createTimelineLayout, defaultListKey, listRowKey } from '@bake-native/core/host';

test('plain JS mounts, scrolls and edits a keyed window without replacing physical slots', () => {
  const pool = createListSlotPool(3);
  const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, type: 'text' }));
  const slots = pool.resize(items.length);
  const writes = [];
  function render(slot) {
    const item = items[slot.index];
    const key = slot.assign(defaultListKey(item, slot.index), item.type);
    writes.push([slot.id, key, slot.reused]);
  }
  function update() {
    for (const slot of pool.resize(items.length)) render(slot);
  }
  for (const slot of slots) slot.subscribe(() => render(slot));
  update();
  assert.deepEqual(writes.splice(0), [
    [0, 'a', false],
    [1, 'b', false],
    [2, 'c', false],
  ]);

  // A frame inside one row is free. Moving by one row rebinds one slot.
  pool.scroll(39, 0, 40, 40, 0);
  assert.deepEqual(writes, []);
  pool.scroll(40, 0, 40, 40, 0);
  assert.deepEqual(writes.splice(0), [[0, 'd', false]]);
  assert.equal(pool.slotForKey('a'), undefined);
  assert.equal(pool.slotForKey('d'), slots[0]);
  pool.scroll(0, 0, 40, 40, 0);
  assert.deepEqual(writes.splice(0), [[0, 'a', false]]);

  [items[1], items[2]] = [items[2], items[1]];
  update();
  assert.equal(pool.resize(items.length), slots);
  assert.deepEqual(writes.splice(0), [
    [0, 'a', true],
    [1, 'c', false],
    [2, 'b', false],
  ]);
  assert.equal(pool.slotForKey('b'), slots[2]);
  items.splice(1, 0, { id: 'new', type: 'image' });
  update();
  assert.equal(pool.slotForKey('new'), slots[1]);
  assert.equal(pool.slotForKey('b'), undefined);
  items.splice(2);
  update();
  assert.equal(slots[2].key, undefined);
  assert.equal(pool.slotForKey('c'), undefined);
  items[1].type = 'text';
  update();
  assert.equal(slots[1].reused, false);
  assert.equal(slots[0].reused, true);

  writes.length = 0;
  pool.dispose();
  pool.bind(0, 1);
  assert.equal(pool.slotForKey('a'), undefined);
  assert.deepEqual(writes, []);
  assert.deepEqual(
    pool.resize(2).map((slot) => slot.index),
    [0, 1],
  );
});

test('native binds catch up on mount, recycle compatible types and release old content', () => {
  const pool = createListSlotPool(2);
  const [slot] = pool.resize(100);
  pool.onBind({ slot: 0, position: 48 });
  const seen = [];
  const detach = slot.subscribe((index) => seen.push(index));
  assert.deepEqual(seen, [48]);
  assert.equal(slot.assign('a', 'text', true), null);
  slot.subscribe((index) => seen.push(index), slot.index);
  detach();
  pool.bind(0, 52);
  assert.equal(pool.slotForKey('a'), undefined);
  slot.assign('b', 'text', true);
  assert.equal(slot.reused, true);
  pool.bind(0, 52);
  assert.deepEqual(seen, [48, 52]);
  slot.assign('b', 'image', true);
  assert.equal(slot.reused, false);
  pool.release(0);
  slot.assign('b', 'image', true);
  assert.equal(slot.reused, false);
  assert.equal(pool.resize(2)[0].index, 0);
  assert.deepEqual(pool.resize(0), []);
  pool.bind(0, 90);
  assert.equal(pool.resize(100)[0].index, 0);
  assert.deepEqual(seen, [48, 52]);
  assert.throws(() => listRowKey(() => 7, {}, 0), /stable string key/);
});

test('growing a scrolled viewport notifies retained slots whose row changes', () => {
  const pool = createListSlotPool(5);
  const slots = pool.resize(1000);
  pool.scroll(4000, 0, 40, 40, 1);
  const shown = slots.map((slot) => slot.index);
  for (const slot of slots) slot.subscribe((index) => (shown[slot.id] = index), slot.index);
  assert.equal(pool.scroll(4000, 0, 120, 40, 1), true);
  assert.equal(pool.capacity, 11);
  assert.deepEqual(shown, [99, 100, 101, 102, 103]);
  const grown = pool.resize(1000);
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
