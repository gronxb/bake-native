import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createListSlotPool, createTimelineLayout, defaultListKey, listRowKey } from '@bake-native/core/host';
import { LIST_ASKS_FOR_ITEMS, LIST_NEWS_ASK, LIST_NEWS_NO_SLOT, LIST_NEWS_STOP } from './signal/schema.js';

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
  const pool = createListSlotPool(2, true);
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
  const pool = createListSlotPool(3, true);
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

test('growing a scrolled viewport adds slots and leaves the shown rows in theirs', () => {
  const pool = createListSlotPool(5);
  const data = Array.from({ length: 1000 }, (_, id) => ({ id }));
  const { slots } = pool.update(data);
  pool.scroll(4000, 0, 40, 40, 1);
  const shown = slots.map((slot) => slot.index);
  for (const slot of slots) slot.subscribe((index) => (shown[slot.id] = index), slot.index);
  assert.equal(pool.scroll(4000, 0, 120, 40, 1), true);
  assert.equal(pool.capacity, 11);
  assert.deepEqual(
    shown.slice().sort((a, b) => a - b),
    [99, 100, 101, 102, 103],
  );
  const before = new Map(slots.map((slot) => [slot.index, slot]));
  const grown = pool.update(data).slots;
  for (const slot of grown) if (before.has(slot.index)) assert.equal(before.get(slot.index), slot);
  assert.deepEqual(
    slots.map((slot) => slot.index),
    shown,
  );
  assert.deepEqual(
    grown.map((slot) => slot.index).sort((a, b) => a - b),
    [97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107],
  );
});

test('timeline slots follow keys by default and relative positions when recycled', () => {
  const data = Array.from({ length: 20 }, (_, id) => ({ id: 'row-' + id }));
  const layout = createTimelineLayout({ count: data.length, estimatedHeight: 40 });
  layout.syncConfig({ data, keyExtractor: defaultListKey, estimatedHeight: 40, overscan: 0 });
  assert.deepEqual(layout.slotRows(3), [0, 1, 2]);
  layout.setViewport(80);
  layout.onUserScroll(200);
  const rows = layout.slotRows(3);
  assert.equal(rows[0], 5);
  assert.equal(layout.slotKeys(rows, defaultListKey, false)[1], 'row-6');
  assert.equal(layout.slotKeys(rows, defaultListKey, true)[1], '1');
  const twins = layout.slotKeys(rows, () => 'same', false);
  assert.equal(twins[0], 'same');
  assert.equal(new Set(twins).size, rows.length);
});

test('a host bind during first mount or regrowth reaches the new slot exactly once', () => {
  const data = Array.from({ length: 20 }, (_, id) => ({ id }));
  const pool = createListSlotPool(2, true);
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
  const pool = createListSlotPool(1, true);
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
  const pool = createListSlotPool(1, true);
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
  const pool = createListSlotPool(4, true);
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

test('a press ends before another row is delivered to its slot, and only then', () => {
  const pool = createListSlotPool(4, true);
  const rows = Array.from({ length: 20 }, (_, id) => ({ id }));
  const view = pool.update(rows);
  const log = [];
  view.slots[0].subscribe((row) => log.push('row ' + row));
  const endPress = () => log.push('end at row ' + view.row(view.slots[0]));
  pool.onBind({ slot: 0, position: 0, endPress });
  pool.onBind({ slot: 0, position: 20, endPress });
  assert.deepEqual(log, [], 'the same row, and one that the list does not have');
  pool.onBind({ slot: 0, position: 7, endPress });
  assert.deepEqual(log, ['end at row 0', 'row 7']);
});

test('a press that ends with a shorter list does not get a row that is gone', () => {
  for (const length of [5, 0]) {
    const pool = createListSlotPool(4, true);
    const rows = Array.from({ length: 20 }, (_, id) => ({ id }));
    const seen = [];
    pool.update(rows).slots[0].subscribe((row) => seen.push(row));
    pool.bind(0, 7, () => pool.update(rows.slice(0, length)));
    assert.deepEqual(seen, []);
  }
});

// A List in a scrolling page. The laws come from the web: an element that stays in the document
// keeps its state, and focus and screen readers follow the document's order.
//   1. For every change, a key that is in the window before and after keeps its slot.
//   2. For every state, the slots in order show the rows of one window, turned at most once,
//      and not turned at all while the window starts at the first row, unless a row is in use.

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
      if (pool.scroll(state.y, 0, state.height, ROW, 1)) draw();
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

test('while a row is in use the slots keep their order at the top, and the next scroll or data puts them in order', () => {
  for (const wake of ['scroll', 'data']) {
    const l = list(many(40));
    let inUse = false;
    l.pool.waitWhile(() => inUse);
    // Row 9 is the first one, and there are 8 slots: the rows do not start at the first slot.
    l.scroll(440);
    l.set([{ id: 'new' }, ...l.state.data]);
    inUse = true;
    l.scroll(40);
    const { slots } = l.state.view;
    for (const step of [() => l.scroll(0), () => l.scroll(20), () => l.draw(), () => l.set([...l.state.data])]) {
      step();
      assert.equal(breaks(l.rows()), 1, 'turned: ' + l.rows());
      assert.deepEqual([...l.rows()].sort((a, b) => a - b)[0], 0);
      assert.deepEqual(l.state.view.slots, slots, 'no slot moves');
    }
    assert.equal(l.pool.scroll(10, 0, 80, ROW, 1), false, 'nothing to render while it waits');
    // Rows that come and go do not move the ones that stay either.
    const before = l.slots();
    const order = l.state.view.slots;
    l.set([l.state.data[0], { id: 'more' }, ...l.state.data.slice(1)]);
    const stay = l.state.view.slots.filter((slot) => order.includes(slot));
    assert.deepEqual(
      stay,
      order.filter((slot) => stay.includes(slot)),
    );
    for (const [key, slot] of l.slots()) if (before.has(key)) assert.equal(slot, before.get(key), key);

    inUse = false;
    const kept = l.slots();
    if (wake === 'scroll') l.scroll(0);
    else l.set([...l.state.data]);
    check(l, kept, 'after ' + wake);
  }
});

test('a row in use does not turn a list that is in order', () => {
  const l = list(many(40));
  l.pool.waitWhile(() => true);
  const { data } = l.state;
  for (const next of [[data[3], ...data.slice(0, 3), ...data.slice(4)], [...data].reverse(), data.slice(2)]) {
    const before = l.slots();
    l.set(next);
    check(l, before, 'in use');
  }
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
    if (!was) continue;
    kept++;
    assert.equal(was, slot);
  }
  assert.equal(kept, rows.length - 1);
});

test('back at the top between preparing and committing, the list renders again in order', () => {
  for (const y of [120, 200, 1200]) {
    const l = list(many(40));
    l.scroll(y);
    l.state.data = [{ id: 'new' }, ...l.state.data];
    const next = l.pool.prepare(l.state.data, l.pool.capacity, (item) => item.id);
    const again = l.pool.scroll(0, 0, l.state.height, ROW, 1);
    l.pool.commit(next);
    l.state.view = next;
    if (again) l.draw();
    const rows = l.state.view.slots.map((slot) => l.state.view.row(slot));
    assert.deepEqual(
      rows,
      rows.map((_, i) => i),
      'from ' + y,
    );
  }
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

test('a native list hears which rows came or went, up to the last row with a slot', () => {
  const pool = createListSlotPool(3, true);
  const rows = (ids) => [...ids].map((id) => ({ id }));
  const data = rows('abcdefgh');
  assert.equal(pool.update(data).rows, undefined);
  pool.onBind({ slot: 0, position: 3 });

  // Nothing changed up to row d: no key is read behind it.
  const read = [];
  const keyOf = (item) => (read.push(item.id), item.id);
  assert.equal(pool.update([...data.slice(0, 7), { id: 'h', text: 'longer' }], 3, keyOf).rows, undefined);
  assert.equal(pool.update([...data, { id: 'i' }], 3, keyOf).rows, undefined);
  assert.equal(read.includes('h') || read.includes('i'), false);

  assert.equal(pool.update([{ id: 'x' }, ...data]).rows, '1:0:0:1');
  const later = [data[0], ...data.slice(2)];
  assert.equal(pool.prepare(later).rows, '1:0:0:1;2:0:1:0:2:1:0');
  assert.equal(pool.prepare(later).rows, '1:0:0:1;2:0:1:0:2:1:0', 'a render that is thrown away uses up no number');
  assert.equal(pool.update(later).rows, '1:0:0:1;2:0:1:0:2:1:0');
  assert.equal(
    pool.update(later, 3, (item) => item.id).rows,
    '1:0:0:1;2:0:1:0:2:1:0',
    'the same data is no new change',
  );
  assert.equal(pool.update([]).rows, '1:0:0:1;2:0:1:0:2:1:0');
  assert.equal(pool.update(data).rows, '1:0:0:1;2:0:1:0:2:1:0');
});

test('a scroll command has its own number and says in which rows its index counts', () => {
  const pool = createListSlotPool(3, true);
  const data = [...'abcdef'].map((id) => ({ id }));
  pool.update(data);
  assert.equal(pool.scrollCommand(4, true), '1:4:1:0');
  pool.prepare([{ id: 'x' }, ...data]);
  assert.equal(pool.scrollCommand(4), '2:4:0:0', 'rows that are not shown yet do not count');
  pool.update([{ id: 'x' }, ...data]);
  assert.equal(pool.scrollCommand(4), '3:4:0:1');
});

test('the changes that a native list can still ask for have 64 runs at most, and the newest is always there', () => {
  const pool = createListSlotPool(3, true);
  let data = Array.from({ length: 400 }, (_, i) => ({ id: 'r' + i }));
  pool.update(data);
  const show = (row) => pool.onBind({ slot: 0, position: row });
  const sent = () => pool.prepare(data).rows.split(';');
  const runs = (change) => (change.split(':').length - 1) / 3;
  const numbers = () => sent().map((change) => Number.parseInt(change, 10));

  for (let i = 0; i < 70; i++) pool.update((data = [{ id: 'x' + i }, ...data]));
  assert.deepEqual(
    numbers(),
    Array.from({ length: 64 }, (_, i) => 7 + i),
  );

  // A search field: every second row leaves, and the reader is at the end.
  show(data.length - 1);
  pool.update((data = data.filter((_, i) => i % 2 === 0)));
  assert.deepEqual(numbers(), [71]);
  assert.equal(runs(sent()[0]), 235);

  show(9);
  for (let i = 0; i < 3; i++) pool.update((data = data.slice(1)));
  assert.deepEqual(numbers(), [72, 73, 74], 'a large change goes as soon as there is a newer one');
});

test('slots of a list in a page hear of no rows', () => {
  const pool = createListSlotPool(2);
  pool.update([{ id: 'a' }]);
  assert.equal(pool.update([{ id: 'x' }, { id: 'a' }]).rows, undefined);
});

test('a native list with an empty row that has no slot hears which rows get another item', () => {
  const data = [...'abcdef'].map((id) => ({ id }));
  const again = (rows, at) => rows.map((row, i) => (i === at ? { ...row } : row));
  const pool = createListSlotPool(3, true);
  pool.update(data);
  // Nobody asked: no item is compared.
  const second = again(data, 4);
  assert.equal(pool.update(second).items, undefined);
  pool.onBind({ slot: LIST_ASKS_FOR_ITEMS, position: LIST_NEWS_ASK });
  assert.deepEqual(
    pool.update(second).slots.map((slot) => slot.index),
    [0, 1, 2],
  );
  const third = again(second, 4);
  assert.equal(pool.prepare(third).items, '1:4:1');
  assert.equal(pool.prepare(third).items, '1:4:1', 'a render that is thrown away uses up no number');
  assert.equal(pool.update(third).items, '1:4:1');
  assert.equal(pool.update([...third]).items, '1:4:1', 'the same items are no new change');
  assert.equal(pool.update([{ id: 'x' }, ...again(third, 5)]).items, '2:0:1:6:1');
});

test('a native list without empty rows never hears of items, and one that has none any more stops', () => {
  const pool = createListSlotPool(3, true);
  let data = Array.from({ length: 40 }, (_, id) => ({ id }));
  pool.update(data);
  const change = (at) => pool.update((data = data.map((row, i) => (i === at ? { ...row } : row)))).items;
  // The host binds rows far from each other, as during a fling.
  [0, 20, 39].forEach((position, slot) => pool.onBind({ slot, position }));
  for (const at of [1, 20, 39]) assert.equal(change(at), undefined);
  pool.onBind({ slot: LIST_ASKS_FOR_ITEMS, position: LIST_NEWS_ASK });
  assert.equal(change(30), '1:30:1');
  assert.equal(change(39), '2:39:1', 'behind the last slot too: a closed section can be the last one');
  pool.onBind({ slot: LIST_ASKS_FOR_ITEMS, position: LIST_NEWS_STOP });
  assert.equal(change(30), '2:39:1', 'nothing new');
  pool.onBind({ slot: LIST_ASKS_FOR_ITEMS, position: LIST_NEWS_ASK });
  assert.equal(change(5), '3:5:1');
});

test('a list that is made again, or gets a new host view, hears of items when it is asked again', () => {
  const ask = { slot: LIST_ASKS_FOR_ITEMS, position: LIST_NEWS_ASK };
  let data = Array.from({ length: 40 }, (_, id) => ({ id }));
  const change = (pool) => pool.update((data = data.map((row, i) => (i === 30 ? { ...row } : row)))).items;
  for (let made = 0; made < 2; made++) {
    const pool = createListSlotPool(3, true);
    pool.update(data);
    assert.equal(change(pool), undefined, 'a new list was not asked yet');
    pool.onBind(ask);
    assert.equal(change(pool), '1:30:1');
    // A new view of the same list asks too. The numbers go on, so it sees which change is new.
    pool.onBind(ask);
    assert.equal(change(pool), '2:30:1');
    // React takes the effects away and runs them again. The view is the same and does not ask twice.
    pool.dispose();
    pool.update(data);
    assert.match(change(pool), /^\d+:30:1$/);
    pool.onBind({ ...ask, position: 1 });
    const last = pool.update(data).items;
    assert.equal(change(pool), last, 'one end is enough');
  }
});

test('a closed section without a slot is a warning, and changes nothing', () => {
  const pool = createListSlotPool(3, true);
  const data = Array.from({ length: 40 }, (_, id) => ({ id }));
  pool.update(data);
  const [warn, warnings] = [console.warn, []];
  console.warn = (text) => warnings.push(text);
  try {
    pool.onBind({ slot: LIST_ASKS_FOR_ITEMS, position: LIST_NEWS_ASK });
    pool.onBind({ slot: LIST_ASKS_FOR_ITEMS, position: LIST_NEWS_NO_SLOT });
  } finally {
    console.warn = warn;
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /has no slot.*initialCount/);
  assert.equal(pool.update(data.map((row) => ({ ...row }))).items, '1:0:40');
});

test('a row that streams names no row of a closed section', () => {
  const pool = createListSlotPool(24, true);
  let data = Array.from({ length: 401 }, (_, id) => ({ id }));
  pool.update(data);
  pool.onBind({ slot: LIST_ASKS_FOR_ITEMS, position: LIST_NEWS_ASK });
  for (let n = 1; n <= 50; n++) {
    data = [...data.slice(0, 400), { id: 400, text: n }];
    assert.equal(pool.update(data).items, `${n}:400:1`);
  }
});
