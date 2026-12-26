import { changedItems } from './list-changed-items.js';
import { listRowEdits } from './list-row-edits.js';
import { keepSlots } from './list-slot-order.js';
import { LIST_ASKS_FOR_ITEMS, LIST_NEWS_ASK, LIST_NEWS_NO_SLOT } from './signal/schema.js';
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
  constructor(state, data, count, capacity, keyExtractor, recycleItems) {
    this.state = state;
    this.bindSequence = state.bindSequence;
    this.slots = empty;
    this.turn = 0;
    this.data = data;
    this.count = count;
    this.capacity = capacity;
    this.keyExtractor = keyExtractor;
    this.recycleItems = recycleItems;
    /** For `data-bake-list-rows` on a native list: `number:at:removed:added:...;...`. */
    this.rows = undefined;
    /** What `rows` has, oldest first, as `rowChanges` keeps it. */
    this.changes = empty;
    /** For `data-bake-list-changed`: the number of the change and the rows that got another item. */
    this.items = undefined;
    this.itemsNumber = 0;
    /** What a renderer gives to each slot of a native list. It stays the same when only the number of slots
     * grew, so the rows that were there are not drawn again. */
    this.forSlots = this;
  }

  get first() {
    return Math.min(this.state.first, Math.max(0, this.count - this.capacity));
  }

  row(slot) {
    if (this === this.state.current) return slot.index;
    if (this.state.hostBinds) return slot.index >= 0 && slot.index < this.count ? slot.index : slot.id;
    return virtualSlotRow(this.first, this.slots.indexOf(slot) + this.turn, this.slots.length);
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
    const changes = now && now.forSlots !== this.forSlots && getsAnotherRow(slot, now, this.row(slot), this) ? 1 : 0;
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

/** The older changes that a native list can still ask for have this many runs of rows at most, together
 * with the newest one. With one that is missing the host takes all rows for new. */
const RUNS_KEPT = 64;

/** Which rows came or went, up to the last row with a slot. The native list keeps the row in view in its
 * place, and the measured heights at their rows. It takes the changes with a number that it has not seen:
 * more than one when the data changes twice before the host looks. */
function rowChanges(edits, prev) {
  if (!edits) return prev.changes;
  const { changes } = prev;
  const number = (changes.at(-1)?.number ?? 0) + 1;
  const newest = { number, runs: edits.length / 3, text: `${number}:${edits.join(':')}` };
  let runs = newest.runs;
  let from = changes.length;
  while (from > 0 && runs + changes[from - 1].runs <= RUNS_KEPT) runs += changes[--from].runs;
  return [...changes.slice(from), newest];
}

function editsOf(slots, prev, next) {
  let end = 0;
  for (const slot of slots) end = Math.max(end, slot.index + 1);
  return listRowEdits(prev.data, next.data, next.keyExtractor, end);
}

const empty = [];
const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;
const NO_SLOT =
  'List: a closed section near the screen has no slot, so it stays closed. Raise initialCount: six times the headers on the screen are enough, with those that are cut off.';
const never = () => false;

/** The slots for a native list that needs `needed`. The spare quarter keeps the number of renders low
 * while rows of different heights scroll by. The number above the last slot has its own meaning. */
const grownCapacity = (needed) => Math.min(needed + Math.ceil(needed / 4), LIST_ASKS_FOR_ITEMS - 1);

/** The slots of one List. Without `hostBinds` the list is in a scrolling page: `scroll` picks the
 * rows, and a key that stays in the window keeps its slot. With it a native list picks the row of
 * each slot and reports it to `bind`. The pool only grows: by `scroll` in a page, by `bind` on native. */
export function createListSlotPool(initialCapacity, hostBinds = false) {
  const state = { current: null, first: 0, hostBinds, bindSequence: 0, asksForItems: false };
  let capacity = initialCapacity;
  let slots = empty;
  let created = 0;
  let scrolls = 0;
  // Native hosts can bind newly mounted children before layout effects run.
  // Reserve pairs of (sequence, row) once. A later render ignores events
  // preceding its own preparation, including those for discarded children.
  const early = new Array(hostBinds ? 2 * initialCapacity : 0);
  const create = () => new ListSlot(created++);
  let inUse = never;

  // A number that the committed window has no room for comes from a host that had no slot for this row.
  // So the slot is drawn with it, and not first with a row that nobody looks at.
  function hostSlot(id) {
    const slot = new ListSlot(id);
    if (state.current && id >= state.current.capacity) slot.index = early[2 * id + 1] ?? id;
    return slot;
  }

  // The slots stay in their places: a native list addresses them by number, and with
  // `recycleItems` the next row reuses the views of the place.
  function keepPlaces(length) {
    if (length === slots.length) return slots;
    const next = slots.slice(0, length);
    while (next.length < length) next.push(hostBinds ? hostSlot(next.length) : create());
    return next;
  }

  // To be put in order by the next render. While a row is in use that waits.
  const outOfOrder = (view) => view.turn !== 0 && view.first === 0 && !inUse();

  // Data often changes without touching the rows on the screen.
  function sameRows(view, length) {
    const { current } = state;
    if (length !== slots.length || current.first !== view.first || outOfOrder(current)) return false;
    return slots.every((slot) => current.key(slot.index) === view.key(slot.index));
  }

  function place(view) {
    const { current } = state;
    const length = Math.min(view.count, view.capacity);
    if (hostBinds && current) {
      const isNew = current.data !== view.data;
      const edits = isNew ? editsOf(slots, current, view) : null;
      const { count, keyExtractor, recycleItems } = current;
      if (!isNew && count === view.count && keyExtractor === view.keyExtractor && recycleItems === view.recycleItems)
        view.forSlots = current.forSlots;
      const items = isNew && state.asksForItems ? changedItems(current.data, view.data, edits) : '';
      view.itemsNumber = current.itemsNumber + (items ? 1 : 0);
      view.items = items ? `${view.itemsNumber}:${items}` : current.items;
      view.changes = rowChanges(edits, current);
      view.rows = view.changes === current.changes ? current.rows : view.changes.map((change) => change.text).join(';');
    }
    if (hostBinds || view.recycleItems) {
      view.slots = keepPlaces(length);
    } else if (current && sameRows(view, length)) {
      view.slots = slots;
      view.turn = current.turn;
    } else {
      const oldKey = (index) => current.key(index);
      const kept = keepSlots(slots, oldKey, (index) => view.key(index), view.first, length, create, inUse);
      view.slots = kept.slots;
      view.turn = kept.turn;
    }
    return view;
  }

  function prepare(data, wanted = capacity, keyExtractor = defaultListKey, recycleItems = false) {
    const count = data.length;
    const size = hostBinds ? Math.max(wanted, capacity) : wanted;
    const current = state.current;
    if (
      current &&
      current.data === data &&
      current.count === count &&
      current.capacity === size &&
      current.keyExtractor === keyExtractor &&
      current.recycleItems === recycleItems &&
      !outOfOrder(current)
    )
      return current;
    return place(new ListWindow(state, data, count, size, keyExtractor, recycleItems));
  }

  /** True when a native host asked for more slots than `view` has, so that the List has to render. */
  function commit(view) {
    if (state.current !== view) publish(view);
    return hostBinds && capacity > view.capacity && view.count > view.slots.length;
  }

  function publish(view) {
    const previous = slots;
    if (view.slots !== previous) {
      for (const slot of previous) if (!view.slots.includes(slot)) slot.listener = undefined;
    }
    for (const slot of view.slots) slot.rowChanges = view.rowChange(slot) ?? 0;
    slots = view.slots;
    capacity = hostBinds ? Math.max(capacity, view.capacity) : view.capacity;
    for (const slot of slots) slot.index = view.row(slot);
    state.current = view;
    for (const slot of slots) if (previous.includes(slot)) slot.deliver(slot.index);
    if (!hostBinds) return;
    for (let id = previous.length; id < slots.length; id++) {
      if (early[2 * id] > view.bindSequence) bind(id, early[2 * id + 1]);
    }
  }

  function update(data, size, keyExtractor, recycleItems) {
    const view = prepare(data, size, keyExtractor, recycleItems);
    commit(view);
    return view;
  }

  function show(slot, index) {
    slot.index = index;
    slot.deliver(index);
  }

  // `endPress` is there only while a press shows in this slot. It runs before the new row is
  // delivered, so the row that was pressed hears the end, with its own handler and data.
  // A host without a slot for a row in view binds that row to the last of the slots that it needs.
  // True when the List has to render for it.
  function bind(id, index, endPress) {
    if (id === LIST_ASKS_FOR_ITEMS) {
      if (index !== LIST_NEWS_NO_SLOT) state.asksForItems = index === LIST_NEWS_ASK;
      else if (IS_DEV) console.warn(NO_SLOT);
      return false;
    }
    if (slots[id]) {
      // The host asked for this row before the list got shorter. `commit` has given the slot one that exists.
      if (index >= state.current.count) return false;
      if (endPress && getsAnotherRow(slots[id], state.current, index)) {
        endPress();
        // The app may have rendered a shorter list on it.
        if (!slots[id] || index >= state.current.count) return false;
      }
      show(slots[id], index);
      return false;
    }
    if (!hostBinds || id < 0) return false;
    early[2 * id] = ++state.bindSequence;
    early[2 * id + 1] = index;
    if (id < capacity) return false;
    capacity = grownCapacity(id + 1);
    return state.current !== null;
  }

  /** True when the List has to render: the viewport needs more slots, or the window came back to
   * the first row, where a view that is prepared but not committed can have its slots out of order. */
  function scroll(y, top, height, itemHeight, overscan) {
    const { current } = state;
    const next = virtualPool(height, itemHeight, overscan, capacity);
    const shown = current?.first;
    // Kept without the end of the data: rows added later may let the window start further down.
    state.first = virtualFirst(y, top, height, itemHeight, overscan, Infinity, next);
    capacity = next;
    if (!current) return false;
    // The next render gives the larger window its slots. Until then every slot keeps its row.
    if (capacity !== current.capacity) return true;
    // Visit only the slots of departing rows.
    const start = current.first;
    const from = Math.min(shown, start);
    const moved = Math.min(slots.length, Math.abs(start - shown));
    for (let row = from; row < from + moved; row++) {
      const id = virtualSlotRow(0, row - current.turn, slots.length);
      show(slots[id], virtualSlotRow(start, id + current.turn, slots.length));
    }
    return start === 0 && (shown !== 0 || outOfOrder(current));
  }

  /** `data-bake-scroll-index` of a native list, `number:index:animated:rows`. `index` is a row or `end`.
   * A row counts in the rows after change `rows`, which the list shows now. The host may see newer ones together with this. */
  function scrollCommand(index, animated) {
    const rows = state.current?.changes.at(-1)?.number ?? 0;
    return `${++scrolls}:${index}:${animated ? 1 : 0}:${rows}`;
  }

  return {
    scrollCommand,
    get capacity() {
      return capacity;
    },
    prepare,
    commit,
    update,
    scroll,
    /** While `read` says that the user is busy in a row, a turned list is not put in order at the top. */
    waitWhile(read = never) {
      inUse = read;
    },
    bind,
    onBind(event) {
      return bind(event.slot, event.position, event.endPress);
    },
    dispose() {
      update(empty);
      state.first = 0;
    },
  };
}
