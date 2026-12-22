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

// The host chooses physical slots. A key controls the lifetime of the content
// within that slot, never the placement of the native view.
class ListSlot {
  constructor(id) {
    this.id = this.index = id;
    this.listener = undefined;
    this.recycle = false;
    this.release();
  }

  subscribe(listener, shown = this.id) {
    this.listener = listener;
    // A host can bind between rendering the slot and attaching its listener.
    if (this.index !== shown) listener(this.index);
    return () => {
      if (this.listener === listener) this.listener = undefined;
    };
  }

  // Return the key for keyed children, or null for an unkeyed, recycled child.
  // A plain host can use reused directly to decide whether to replace content.
  assign(key, type, recycleItems = false) {
    this.reused =
      this.assignedIndex !== undefined &&
      this.recycle === recycleItems &&
      this.type === type &&
      (recycleItems || this.key === key);
    this.recycle = recycleItems;
    this.assignedIndex = this.index;
    this.key = key;
    this.type = type;
    return recycleItems ? null : key;
  }

  release() {
    this.assignedIndex = undefined;
    this.reused = false;
    this.key = this.type = undefined;
  }
}

export function createListSlotPool(capacity) {
  let slots = [];
  let count = 0;
  let first = 0;
  let page = false;

  function resizeSlots(nextCount, nextCapacity = capacity, notify = false) {
    const size = Math.min(nextCount, nextCapacity);
    if (count === nextCount && capacity === nextCapacity) return slots;
    count = nextCount;
    capacity = nextCapacity;
    first = Math.min(first, Math.max(0, count - capacity));
    for (let i = size; i < slots.length; i++) {
      slots[i].listener = undefined;
      slots[i].release();
    }
    if (size !== slots.length) {
      slots = slots.slice(0, size);
      while (slots.length < size) slots.push(new ListSlot(slots.length));
    }
    // A parent rendering a shorter list reads these indices synchronously.
    for (let i = 0; i < size; i++) {
      const slot = slots[i];
      if (page) {
        const index = virtualSlotRow(first, i, capacity);
        if (notify) bind(i, index);
        else slot.index = index;
      } else if (slot.index >= count || slot.index < 0) slot.index = i;
    }
    return slots;
  }

  function bind(id, index) {
    const slot = slots[id];
    if (!slot || slot.index === index) return;
    slot.index = index;
    slot.listener?.(index);
  }

  function scroll(y, top, height, itemHeight, overscan) {
    page = true;
    const next = virtualPool(height, itemHeight, overscan, capacity);
    const start = virtualFirst(y, top, height, itemHeight, overscan, count, next);
    if (next !== capacity) {
      first = start;
      resizeSlots(count, next, true);
      return true;
    }
    // Each departing row gives exactly one slot to an incoming row. A fling
    // moves at most one window. Neither path needs a new array per bind.
    const from = Math.min(first, start);
    const moved = Math.min(capacity, Math.abs(start - first));
    first = start;
    for (let row = from; row < from + moved; row++) {
      const id = row % capacity;
      bind(id, virtualSlotRow(start, id, capacity));
    }
    return false;
  }

  return {
    get capacity() {
      return capacity;
    },
    resize(count, capacity) {
      return resizeSlots(count, capacity);
    },
    scroll,
    bind,
    onBind(event) {
      bind(event.slot, event.position);
    },
    release(id) {
      slots[id]?.release();
    },
    // Bind stays O(1) and allocation-free. Lookups only scan mounted slots.
    slotForKey(key) {
      for (const slot of slots) if (slot.assignedIndex === slot.index && slot.key === key) return slot;
    },
    dispose() {
      resizeSlots(0);
      page = false;
    },
  };
}
