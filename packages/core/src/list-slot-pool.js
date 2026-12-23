import { virtualFirst, virtualPool, virtualSlotRow } from './virtual-window.js';

export function defaultListKey(item, index) {
  return String(item?.key ?? item?.id ?? index);
}

export function listRowKey(keyExtractor, item, index, recycleItems) {
  const key = keyExtractor(item, index);
  if (!recycleItems && typeof key !== 'string') {
    throw new Error('keyExtractor must return a stable string key, such as item.id or String(index).');
  }
  return key;
}

// A physical slot outlives the item it displays. Only commits and host
// events touch these records. In particular, rendering cannot drop a listener.
class ListSlot {
  constructor(id) {
    this.id = this.index = id;
    this.listener = undefined;
    this.shown = id;
    this.rowChanges = 0;
  }

  // The assigned row and the row the listener has seen can differ. A
  // renderItem child may already have rendered the next row, while a
  // once-registered signal child still shows the previous one.
  deliver(index) {
    if (!this.listener || this.shown === index) return;
    this.shown = index;
    this.listener(index);
  }

  subscribe(listener, shown = this.id, view) {
    this.listener = listener;
    this.shown = shown;
    // A host can bind between rendering and attaching the listener. Child
    // effects can run before the parent publishes a shorter window.
    const latest = view ? view.row(this) : this.index;
    this.deliver(latest);
    return () => {
      if (this.listener === listener) this.listener = undefined;
    };
  }
}

// An immutable description of the inputs, with no speculative writes to
// shared scratch. Project each row on demand so a newer bind or scroll wins
// even if a render was paused. No row objects or per-frame key maps.
class ListWindow {
  constructor(state, slots, data, count, capacity, keyExtractor, recycleItems) {
    this.state = state;
    this.bindSequence = state.bindSequence;
    this.slots = slots;
    this.data = data;
    this.count = count;
    this.capacity = capacity;
    this.keyExtractor = keyExtractor;
    this.recycleItems = recycleItems;
  }

  get first() {
    return Math.min(this.state.first, Math.max(0, this.count - this.capacity));
  }

  row(slot) {
    if (this === this.state.current) return slot.index;
    if (this.state.page) return virtualSlotRow(this.first, slot.id, this.capacity);
    return slot.index >= 0 && slot.index < this.count ? slot.index : slot.id;
  }

  key(index) {
    return listRowKey(this.keyExtractor, this.data[index], index);
  }

  /**
   * How often new data put another row in this slot, for `data-bake-row-change` on its element: a
   * touch on the old row ends. A row the host binds does not count, the host tells the core itself.
   */
  rowChange(slot) {
    const now = this.state.current;
    const changes = now && now !== this && getsAnotherRow(slot, now, this.row(slot), this) ? 1 : 0;
    return slot.rowChanges + changes || undefined;
  }

  renderKey(index) {
    return this.recycleItems ? null : this.key(index);
  }
}

/** Whether row `index` of `next` is another row than the one `slot` shows in `view`. */
function getsAnotherRow(slot, view, index, next = view) {
  const key = (window, row) => listRowKey(window.keyExtractor, window.data[row], row, true);
  return !(slot.index < view.count && index < next.count && key(view, slot.index) === key(next, index));
}

const empty = [];

export function createListSlotPool(initialCapacity) {
  const state = { current: null, first: 0, page: false, bindSequence: 0 };
  let capacity = initialCapacity;
  let slots = empty;
  // Native hosts can bind newly mounted children before layout effects run.
  // Reserve pairs of (sequence, row) once. A later render ignores events
  // preceding its own preparation, including those for discarded children.
  const early = new Array(2 * initialCapacity);

  function prepare(data, size = capacity, keyExtractor = defaultListKey, recycleItems = false) {
    const count = data.length;
    const current = state.current;
    if (
      current &&
      current.data === data &&
      current.count === count &&
      current.capacity === size &&
      current.keyExtractor === keyExtractor &&
      current.recycleItems === recycleItems
    )
      return current;
    const length = Math.min(count, size);
    const next = length === slots.length ? slots : slots.slice(0, length);
    while (next.length < length) next.push(new ListSlot(next.length));
    return new ListWindow(state, next, data, count, size, keyExtractor, recycleItems);
  }

  function commit(view) {
    if (state.current === view) return;
    for (let i = view.slots.length; i < slots.length; i++) {
      slots[i].listener = undefined;
    }
    const retained = slots.length;
    for (const slot of view.slots) slot.rowChanges = view.rowChange(slot) ?? 0;
    slots = view.slots;
    capacity = view.capacity;
    state.first = view.first;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      slot.index = view.row(slot);
    }
    state.current = view;
    for (let i = 0; i < Math.min(retained, slots.length); i++) {
      const slot = slots[i];
      slot.deliver(slot.index);
    }
    for (let id = retained; id < slots.length; id++) {
      if (early[2 * id] > view.bindSequence) bind(id, early[2 * id + 1]);
    }
  }

  function update(data, size, keyExtractor, recycleItems) {
    const view = prepare(data, size, keyExtractor, recycleItems);
    commit(view);
    return view;
  }

  // `endPress` is there only while a press shows in this slot. It runs before the new row is
  // delivered, so the row that was pressed hears the end, with its own handler and data.
  function bind(id, index, endPress) {
    const slot = slots[id];
    if (!slot) {
      if (id >= 0 && id < capacity) {
        early[2 * id] = ++state.bindSequence;
        early[2 * id + 1] = index;
      }
      return;
    }
    if (endPress && getsAnotherRow(slot, state.current, index)) endPress();
    slot.index = index;
    slot.deliver(index);
  }

  function scroll(y, top, height, itemHeight, overscan) {
    const count = state.current?.count ?? 0;
    const next = virtualPool(height, itemHeight, overscan, capacity);
    const start = virtualFirst(y, top, height, itemHeight, overscan, count, next);
    const grew = next !== capacity;
    const from = grew ? 0 : Math.min(state.first, start);
    const moved = grew ? slots.length : Math.min(capacity, Math.abs(start - state.first));
    state.page = true;
    state.first = start;
    capacity = next;
    // A growing viewport repositions retained slots now. The next render
    // creates the additional slots. Otherwise visit only departing rows.
    for (let row = from; row < from + moved; row++) {
      const id = row % capacity;
      bind(id, virtualSlotRow(start, id, capacity));
    }
    return grew;
  }

  return {
    get capacity() {
      return capacity;
    },
    prepare,
    commit,
    update,
    scroll,
    bind,
    onBind(event) {
      bind(event.slot, event.position, event.endPress);
    },
    dispose() {
      update(empty);
      state.page = false;
    },
  };
}
