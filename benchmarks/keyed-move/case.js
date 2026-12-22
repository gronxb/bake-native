// One process of the #550 bench: a session on the real core in Hermes. It reports by a thrown error,
// the only output a script has in bake_headless. Every value is the median of REPS samples, in ms.
// SET 'same': both sides do the same work. SET 'moves': HOW 'move' moves a row, 'reinsert' removes
// it and inserts it again.
import { createSignalSession } from 'DRIVER';

const N = 1000;
const TIMES = 20;
const REPS = 15;
const session = createSignalSession(globalThis.__bn);
const root = { dispatchEvent() {}, eventScope: (_, fn) => fn() };
const run = (commands) => session.applyBatch({ commands }, root, (id) => ({ id }));
const samples = {};
const push = (row, ms) => (samples[row] ??= []).push(ms);
/** Times the batches, each with its own commit. A sample is never shorter than 100 µs. */
const time = (batches) => {
  const start = performance.now();
  for (const batch of batches) run(batch);
  const ms = performance.now() - start;
  if (ms < 0.1) throw new Error('SHORT SAMPLE ' + ms);
  return ms / batches.length;
};
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];

let id = 0;
let shown = 0;
const LIST = ++id;
run([
  { op: 'create', id: LIST, type: 'View', props: {} },
  { op: 'insert', id: LIST, parent: null },
]);
/** A row is a View with a Text: ids row, row + 1 and row + 2 (the string). */
const add = (rows) => {
  const row = (id += 3) - 2;
  rows.push(row);
  return [
    { op: 'create', id: row, type: 'View', props: {} },
    { op: 'create', id: row + 1, type: 'Text', props: {} },
    { op: 'create', id: row + 2, type: '#text', props: { value: 'Row ' + row } },
    { op: 'insert', id: row + 2, parent: row + 1 },
    { op: 'insert', id: row + 1, parent: row },
    { op: 'insert', id: row, parent: LIST },
  ];
};
const list = (rows) => Array.from({ length: N }, () => add(rows)).flat();
const drop = (row) => [
  { op: 'remove', id: row, parent: LIST },
  { op: 'destroy', id: row },
  { op: 'destroy', id: row + 1 },
  { op: 'destroy', id: row + 2 },
];
const move = (row, before) =>
  HOW === 'move'
    ? [{ op: 'move', id: row, parent: LIST, before }]
    : [
        { op: 'remove', id: row, parent: LIST },
        { op: 'insert', id: row, parent: LIST, before },
      ];
/** The y of a row, or -1: a row the core dropped has an empty rect. */
const top = (row) => {
  const handle = session.getHandle(row);
  const rect = handle && globalThis.__bn.rect(handle);
  return rect?.height > 0 ? rect.y : -1;
};
const inOrder = (rows) => rows.every((row, i) => top(row) >= 0 && (!i || top(row) > top(rows[i - 1])));

for (let rep = 0; rep < REPS; rep++) {
  let rows = [];
  if (SET === 'same') {
    push('start-1000', time([list(rows)]));
    push('append-1', time(Array.from({ length: TIMES }, () => add(rows))));
    push('remove-1', time(Array.from({ length: TIMES }, () => drop(rows.splice(N >> 1, 1)[0]))));
    push(
      'text-1',
      time(
        Array.from({ length: TIMES }, (_, i) => [
          { op: 'update', id: rows[i] + 2, props: { value: 'New ' + rep + i } },
        ]),
      ),
    );
    push('remove-1000', time([rows.flatMap(drop)]));
    continue;
  }
  const measured = (row, batches) => {
    const ms = time(batches);
    push(row, ms);
    shown = rows.filter((r) => top(r) >= 0).length;
    push(row + '-per-shown-row', ms / shown);
    if (CHECK && !inOrder(rows)) throw new Error('WRONG ORDER');
  };
  // The last row to the front, one commit each.
  run(list(rows));
  const single = Array.from({ length: TIMES }, () => {
    const last = rows.pop();
    const batch = move(last, rows[0]);
    rows.unshift(last);
    return batch;
  });
  measured('move-1-of-1000', single);
  run(rows.flatMap(drop));
  // Each row before the first one, in one commit: the list is reversed.
  rows = [];
  run(list(rows));
  const [first] = rows;
  rows.reverse();
  measured('reverse-1000', [rows.slice(0, -1).flatMap((row) => move(row, first))]);
  run(rows.flatMap(drop));
}
if (CHECK) samples.shown = [shown];
throw new Error('BENCH ' + JSON.stringify(Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, median(v)]))));
