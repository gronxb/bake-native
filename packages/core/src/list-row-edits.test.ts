import assert from 'node:assert/strict';
import { test } from 'vitest';
import { listRowEdits } from './list-row-edits.js';

const byKey = (row: string) => row;
const rows = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => 'r' + (from + i));

/** Where each of the first `end` old rows is now by the edits; -1 when it went. */
function places(edits: number[] | null, end: number) {
  return Array.from({ length: end }, (_, row) => {
    let shift = 0;
    for (let e = 0; e < (edits?.length ?? 0); e += 3) {
      const [at, removed, added] = edits!.slice(e, e + 3);
      if (row < at) break;
      if (row < at + removed) return -1;
      shift += added - removed;
    }
    return row + shift;
  });
}

/** The largest number of old rows that can keep their order, by trying all pairs. */
function mostKept(prev: string[], next: string[]) {
  const best = Array.from({ length: prev.length + 1 }, () => new Array(next.length + 1).fill(0));
  for (let i = prev.length - 1; i >= 0; i--)
    for (let j = next.length - 1; j >= 0; j--)
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], prev[i] === next[j] ? best[i + 1][j + 1] + 1 : 0);
  return best[0][0];
}

test('one run of rows that came or went is one edit', () => {
  const old = rows(0, 10);
  assert.deepEqual(listRowEdits(old, ['a', 'b', ...old], byKey), [0, 0, 2]);
  assert.deepEqual(listRowEdits(old, ['r0', 'a', 'b', ...rows(1, 10)], byKey), [1, 0, 2]);
  assert.deepEqual(listRowEdits(old, ['r0', 'a', ...rows(1, 10), 'z'], byKey), [1, 0, 1]);
  assert.deepEqual(listRowEdits(old, ['r0', ...rows(3, 10)], byKey), [1, 2, 0]);
});

test('rows that stay where they were need no edit', () => {
  const old = rows(0, 10);
  assert.equal(listRowEdits(old, old, byKey), null);
  assert.equal(listRowEdits(old, [...old, 'z'], byKey), null);
  assert.equal(listRowEdits(old, [...rows(0, 6), 'a', ...rows(6, 10)], byKey, 6), null);
  assert.equal(listRowEdits([], old, byKey), null);
  assert.equal(listRowEdits(old, [], byKey), null);
});

test('a row that leaves its order counts as removed and added, the others stay', () => {
  const old = rows(0, 10);
  const without = old.filter((row) => row !== 'r4');
  assert.deepEqual(listRowEdits(old, ['r4', ...without], byKey), [0, 0, 1, 4, 1, 0]);
  assert.deepEqual(listRowEdits(old, [...without, 'r4'], byKey), [4, 1, 0]);
  assert.deepEqual(listRowEdits(old, ['r4', ...rows(0, 4), ...rows(5, 10)], byKey), [0, 0, 1, 4, 1, 0]);
});

test('rows that a filter takes away or gives back are found without a table of all keys', () => {
  const old = Array.from({ length: 100 }, (_, i) => ({ id: 'r' + i }));
  const even = old.filter((_, i) => i % 2 === 0);
  let asked = 0;
  const keyOf = (row: { id: string }) => (asked++, row.id);
  const gone = listRowEdits(old, even, keyOf)!;
  assert.equal(gone.length, 3 * 50);
  assert.deepEqual(gone.slice(0, 6), [1, 1, 0, 3, 1, 0]);
  assert.ok(asked <= 2 * old.length, `asked ${asked} times`);
  asked = 0;
  const back = listRowEdits(even, old, keyOf)!;
  assert.deepEqual(back.slice(0, 6), [1, 0, 1, 2, 0, 1]);
  assert.ok(asked <= 2 * old.length, `asked ${asked} times`);
  // Behind the last row in view the rest of a run that begins before it is told too.
  assert.deepEqual(listRowEdits(rows(0, 10), ['r0', 'r1', 'r9'], byKey, 4), [2, 7, 0]);
  assert.deepEqual(listRowEdits(rows(0, 10), ['r0', 'r1'], byKey, 4), [2, 8, 0]);
});

test('rows that are the same object are not asked for their key', () => {
  const old = Array.from({ length: 1000 }, (_, i) => ({ id: 'r' + i }));
  let asked = 0;
  const keyOf = (row: { id: string }) => (asked++, row.id);
  const streamed = [...old.slice(0, 999), { id: 'r999' }];
  assert.equal(listRowEdits(old, streamed, keyOf), null);
  assert.equal(asked, 2);
});

test('for every change the edits lead to the new rows, and as many rows as possible stay', () => {
  let seed = 20261226;
  const random = (below: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % below;
  };
  let moved = 0;
  for (let history = 0; history < 4000; history++) {
    const old = rows(0, 1 + random(9));
    const next = [...old];
    for (let step = 0; step <= random(4); step++) {
      const at = random(next.length + 1);
      const kind = random(3);
      if (kind === 0)
        next.splice(at, 0, ...Array.from({ length: 1 + random(3) }, (_, i) => `n${history}-${step}-${i}`));
      else if (kind === 1) next.splice(at, 1 + random(3));
      else next.splice(random(next.length + 1), 0, ...next.splice(at, 1));
    }
    if (next.length === 0) continue;
    const label = `${old} -> ${next}`;
    const edits = listRowEdits(old, next, byKey);
    const now = places(edits, old.length);
    now.forEach((place, row) => place >= 0 && assert.equal(next[place], old[row], label));
    const kept = now.filter((place) => place >= 0).length;
    assert.equal(kept, mostKept(old, next), label);
    if (edits) moved++;
    // Up to a row in the middle the rule is the same for the rows before it.
    const end = 1 + random(old.length);
    places(listRowEdits(old, next, byKey, end), end).forEach(
      (place, row) => place >= 0 && assert.equal(next[place], old[row], `${label} up to ${end}`),
    );
  }
  assert.ok(moved > 2000, `only ${moved} histories moved a row`);
});
