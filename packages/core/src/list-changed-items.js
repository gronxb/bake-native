/** More runs than this are told as one: naming them costs more than looking at the rows between. */
const RUNS = 64;

/**
 * Which rows of `next` have another item than before, as `from:count:...`, and '' for none. `edits` says which
 * rows came or went (`listRowEdits`). It is exact up to the last row with a slot. Behind that one a row can be
 * named without need, but none is missing.
 */
export function changedItems(prev, next, edits) {
  const runs = [];
  let old = 0;
  let edit = 0;
  for (let row = 0; row < next.length; old++) {
    let fresh = 0;
    while (edits && edits[edit] === old) {
      old += edits[edit + 1];
      fresh += edits[edit + 2];
      edit += 3;
    }
    for (; fresh > 0 && row < next.length; fresh--) add(row++);
    if (row < next.length) {
      if (old >= prev.length || prev[old] !== next[row]) add(row);
      row++;
    }
  }
  if (runs.length <= RUNS) return runs.flat().join(':');
  const [from] = runs[0];
  const [last, count] = runs.at(-1);
  return `${from}:${last + count - from}`;

  function add(row) {
    const run = runs.at(-1);
    if (run && run[0] + run[1] === row) run[1]++;
    else runs.push([row, 1]);
  }
}
