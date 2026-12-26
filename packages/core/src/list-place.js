// Which row of a List keeps its place on the screen when the data changes, as Chromium's scroll
// anchoring has it (docs/design/list-place). The native hosts have the same rule in bake-core.

import { listRowEdits } from './list-row-edits.js';

/** The index of old row `row` after the edits of `listRowEdits`, or -1 when it went. */
export function rowAfterEdits(edits, row) {
  let shift = 0;
  for (let e = 0; edits && e < edits.length && row >= edits[e]; e += 3) {
    if (row < edits[e] + edits[e + 1]) return -1;
    shift += edits[e + 2] - edits[e + 1];
  }
  return row + shift;
}

/** Whether rows came or went between two old rows, or the `upper` one went. A row that is replaced or leaves its order went. */
export function rowsChangeBetween(edits, upper, kept) {
  for (let e = 0; edits && e < edits.length; e += 3) {
    if (edits[e] <= kept && edits[e] + edits[e + 1] > upper) return true;
  }
  return false;
}

/**
 * The first visible row that is still there, as `[old index, new index]`, or null. The old rows
 * `first` to `last` are in view, and one that `isEmpty` is not visible. A list that starts at its last row
 * (`stickyToBottom`) looks from there.
 */
export function rowThatStays(edits, first, last, fromLastRow = false, isEmpty = () => false) {
  for (let n = 0; n <= last - first; n++) {
    const row = fromLastRow ? last - n : first + n;
    const now = isEmpty(row) ? -1 : rowAfterEdits(edits, row);
    if (now >= 0) return [row, now];
  }
  return null;
}

/** The scroll offset that keeps the place in a list of equally high rows that starts at its top, with its padding. */
export function offsetForRows(prev, next, keyOf, itemHeight, offset, viewportHeight, above = 0, below = 0) {
  if (!(offset > 0) || prev === next || !prev.length || !(viewportHeight > 0)) return offset;
  const first = Math.max(0, Math.floor((offset - above) / itemHeight));
  const last = Math.min(prev.length, Math.ceil((offset - above + viewportHeight) / itemHeight)) - 1;
  const row = rowThatStays(listRowEdits(prev, next, keyOf, last + 1), first, last);
  const target = row ? offset + (row[1] - row[0]) * itemHeight : offset;
  return Math.max(0, Math.min(above + next.length * itemHeight + below - viewportHeight, target));
}
