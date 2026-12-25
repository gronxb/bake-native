// Which row of a List keeps its place on the screen when the data changes, as Chromium's scroll
// anchoring has it (docs/design/list-place). The native hosts have the same rule in bake-core.

/** The index of old row `row` after the edits of `listRowEdits`, or -1 when it went. */
export function rowAfterEdits(edits, row) {
  let shift = 0;
  for (let e = 0; edits && e < edits.length && row >= edits[e]; e += 3) {
    if (row < edits[e] + edits[e + 1]) return -1;
    shift += edits[e + 2] - edits[e + 1];
  }
  return row + shift;
}

/**
 * The first visible row that is still there, as `[old index, new index]`, or null. The old rows
 * `first` to `last` are visible. A list that starts at its last row (`stickyToBottom`) looks from there.
 */
export function rowThatStays(edits, first, last, fromLastRow = false) {
  for (let n = 0; n <= last - first; n++) {
    const row = fromLastRow ? last - n : first + n;
    const now = rowAfterEdits(edits, row);
    if (now >= 0) return [row, now];
  }
  return null;
}
