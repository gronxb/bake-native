// Which row each slot of a List shows, for a scroll offset. virtual-window.test.ts compares it with the rows
// that touch the viewport.

/** First row of the rendered window: the rows from `pad = height * overscan` above the viewport,
 * at most `count - pool` (at the end of the list every slot keeps a row, so a fling back up from
 * the bottom has slots to move). */
export function virtualFirst(scrollY, top, height, itemHeight, overscan, count, pool) {
  const vh = height || 800;
  const pad = vh * overscan;
  const first = Math.floor((scrollY - top - pad) / itemHeight);
  return Math.max(0, Math.min(first, count - pool));
}

/** One past the last row the window spans: the viewport and `pad` below it, in [0, count]. */
export function virtualLast(scrollY, top, height, itemHeight, overscan, count) {
  const vh = height || 800;
  const pad = vh * overscan;
  return Math.max(0, Math.min(count, Math.ceil((scrollY - top + vh + pad) / itemHeight)));
}

/** Slots in the pool: enough for the window plus two (it only grows, as the list keeps it). */
export function virtualPool(height, itemHeight, overscan, previous) {
  const vh = height || 800;
  const pad = vh * overscan;
  return Math.max(previous, Math.ceil((vh + 2 * pad) / itemHeight) + 2);
}

/** Row slot `slot` shows when the window starts at `first`: the one in [first, first + pool)
 * congruent to the slot modulo the pool. */
export function virtualSlotRow(first, slot, pool) {
  return first + ((((slot - (first % pool)) % pool) + pool) % pool);
}
