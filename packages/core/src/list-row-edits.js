// Which rows of a List came or went. Only JavaScript has the keys, so it tells every host, and the
// web engine, in the same words: `[at, removed, added, ...]`, where `at` is an index in the old data.

const keyAt = (rows, keyOf, i) => keyOf(rows[i], i);

/** The end of the run of equal rows from (i, j). Rows that are the same object need no key. */
function sameUntil(prev, next, keyOf, i, j, end) {
  while (i < end && j < next.length && (prev[i] === next[j] || keyAt(prev, keyOf, i) === keyAt(next, keyOf, j))) {
    i++;
    j++;
  }
  return i;
}

/** Rows only came, up to `end`: every old row is still there, in its order. */
function onlyCame(prev, next, keyOf, at, end) {
  const edits = [];
  let j = at;
  for (let i = at; i < end; i++, j++) {
    const from = j;
    if (prev[i] !== next[j]) {
      const key = keyAt(prev, keyOf, i);
      while (j < next.length && prev[i] !== next[j] && keyAt(next, keyOf, j) !== key) j++;
      if (j === next.length) return null;
    }
    if (j > from) edits.push(i, 0, j - from);
  }
  return edits;
}

/** Rows only went, in the whole list: every new row is an old one, in its order. */
function onlyWent(prev, next, keyOf, at, end) {
  const edits = [];
  let i = at;
  for (let j = at; j < next.length; j++, i++) {
    const from = i;
    if (prev[i] !== next[j]) {
      const key = keyAt(next, keyOf, j);
      // The rows that are left must be enough for the new ones.
      const last = prev.length - (next.length - j);
      while (i <= last && prev[i] !== next[j] && keyAt(prev, keyOf, i) !== key) i++;
      if (i > last) return null;
    }
    if (i > from && from < end) edits.push(from, i - from, 0);
  }
  if (i < end) edits.push(i, prev.length - i, 0);
  return edits;
}

/** The new index of each old row in [at, end) that keeps its order, -1 for the others. As many rows
 * as possible keep it, so a row that moved alone is the one that counts as removed and added. */
function keptRows(prev, next, keyOf, at, end) {
  const places = new Map();
  for (let j = next.length - 1; j >= at; j--) places.set(keyAt(next, keyOf, j), j);
  const kept = [];
  const before = [];
  const tails = []; // tails[n]: the old row that ends the best run of n + 1 rows.
  for (let i = at; i < end; i++) {
    const place = places.get(keyAt(prev, keyOf, i)) ?? -1;
    kept.push(place);
    before.push(-1);
    if (place < 0) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (kept[tails[mid]] < place) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) before[i - at] = tails[lo - 1];
    tails[lo] = i - at;
  }
  const inOrder = new Set();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = before[i]) inOrder.add(i);
  return kept.map((place, i) => (inOrder.has(i) ? place : -1));
}

/**
 * The edits that turn the first `end` rows of `prev` into the start of `next`, or null when these rows
 * are all where they were. What follows is known from the number of rows alone.
 */
export function listRowEdits(prev, next, keyOf, end = prev.length) {
  const last = Math.min(end, prev.length);
  const at = sameUntil(prev, next, keyOf, 0, 0, last);
  if (at === last || next.length === 0) return null;
  const common =
    next.length < prev.length ? onlyWent(prev, next, keyOf, at, last) : onlyCame(prev, next, keyOf, at, last);
  if (common) return common;
  const edits = [];
  let i = at;
  let j = at;
  keptRows(prev, next, keyOf, at, last).forEach((place, k) => {
    if (place < 0) return;
    if (at + k > i || place > j) edits.push(i, at + k - i, place - j);
    i = at + k + 1;
    j = place + 1;
  });
  // Rows without a successor in view: each one makes room for one, so the rows after them keep their index.
  if (i < last) edits.push(i, last - i, Math.min(last - i, next.length - j));
  return edits;
}
