// Which row each slot of a native list shows after the data changed. The native list picks the rows
// while it scrolls. When the data changes, a key keeps the slot that shows it, so its view keeps the
// focus, the text and an open composition.

/** The new row of each wanted key, or -1. Rows mostly shift together, so the shift of the last key is
 * tried first. Only a key that is not there costs one pass over the data. */
function findRows(wanted, count, newKey) {
  const rows = new Array(wanted.length).fill(-1);
  let shift = 0;
  let all;
  wanted.forEach(({ key, row }, i) => {
    for (const guess of [row + shift, row]) {
      if (guess >= 0 && guess < count && newKey(guess) === key) {
        shift = guess - row;
        rows[i] = guess;
        return;
      }
    }
    if (!all) {
      all = new Map();
      const keys = new Set(wanted.map((entry) => entry.key));
      for (let at = count - 1; at >= 0; at--) {
        const found = newKey(at);
        if (keys.has(found)) all.set(found, at);
      }
    }
    rows[i] = all.get(key) ?? -1;
    if (rows[i] >= 0) shift = rows[i] - row;
  });
  return rows;
}

/** `slots` in the order of their numbers. `boundAt` says when the native list last gave a slot its row:
 * a slot that left the screen still names an old row, so the latest one speaks for a key.
 * Returns the row of each of the first `length` slots, no row twice. */
export function followRows(slots, length, oldCount, oldKey, count, newKey) {
  const rows = new Array(length).fill(-1);
  const taken = new Set();
  const take = (id, row) => {
    rows[id] = row;
    taken.add(row);
  };
  const shown = slots
    .slice(0, length)
    .filter((slot) => slot.index >= 0 && slot.index < oldCount)
    .sort((a, b) => b.boundAt - a.boundAt || a.id - b.id);
  const wanted = shown.map((slot) => ({ key: oldKey(slot.index), row: slot.index }));
  findRows(wanted, count, newKey).forEach((row, i) => {
    if (row >= 0 && !taken.has(row)) take(shown[i].id, row);
  });
  if (taken.size === 0) {
    // Other data: a slot stays where it is, else it starts again at the row of its number.
    for (const home of [(id) => slots[id]?.index ?? id, (id) => id]) {
      for (let id = 0; id < length; id++) {
        const row = home(id);
        if (rows[id] < 0 && row >= 0 && row < count && !taken.has(row)) take(id, row);
      }
    }
  }
  // The other slots take the rows next to the kept ones: below first, then above.
  let below = taken.size ? Math.min(...taken) : 0;
  let above = below - 1;
  for (let id = 0; id < length; id++) {
    if (rows[id] >= 0) continue;
    while (taken.has(below)) below++;
    take(id, below < count ? below : above--);
  }
  return rows;
}
