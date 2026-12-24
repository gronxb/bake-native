// Which slot shows which row after the data or the number of slots changed. A key that stays in
// the window keeps its slot, so its view keeps focus, text and scroll position.
//
// `slots` is in document order. The result is too, so a renderer that maps over it inserts and
// removes elements but moves none, unless the rows themselves changed places. The rows run in
// document order from `turn`, as `virtualSlotRow` reads them: scrolling wraps the window round
// the slots, and turning it back would move every one of them.

/** Pair the rows [first, first + count) with the slots that show the same key now.
 * Equal keys pair in the order of their rows. */
function pairRows(slots, oldKey, newKey, first, count) {
  const waiting = new Map();
  const twins = new Map();
  for (const slot of [...slots].sort((a, b) => b.index - a.index)) {
    const key = oldKey(slot.index);
    const twin = waiting.get(key);
    if (twin) twins.set(slot, twin);
    waiting.set(key, slot);
  }
  const rows = [];
  for (let row = first; row < first + count; row++) {
    const key = newKey(row);
    const slot = waiting.get(key);
    rows.push(slot);
    if (slot) waiting.set(key, twins.get(slot));
  }
  return rows;
}

/** `create` makes a slot for a row whose key was not in the window. */
export function keepSlots(slots, oldKey, newKey, first, count, create) {
  const rows = pairRows(slots, oldKey, newKey, first, count);
  let start = 0;
  // At the top the document starts with the first row. Elsewhere it goes on starting with the
  // slot it starts with now.
  if (first > 0) {
    const lead = rows.indexOf(slots.find((slot) => rows.includes(slot)));
    if (lead > rows.findIndex(Boolean)) start = lead;
  }
  const next = [];
  for (let i = 0; i < count; i++) next.push(rows[(start + i) % count] ?? create());
  return { slots: next, turn: count ? (first + start) % count : 0 };
}
