// What it costs in Hermes to find the rows of a List that came or went. The reader is at the end, so every
// row is compared. Run it in a Hermes runtime with `print` and `performance.now`, after the functions of
// packages/core/src/list-row-edits.js without their `export`.
// First the common case, where only the last row changes: 20 pairs for each size, and the order changes with
// each pair. A sample is the mean of 20 changes. The interval is 95 %, Student's t with 19 degrees of freedom.
// Then a search field, which takes many rows away or gives them back: the mean and the slowest of 20 samples,
// with the text for the host. What the host does with it is in `what_a_search_costs` of bake-core.
const PAIRS = 20;
const CHANGES = 20;
const T19 = 2.093;

/** What a host heard of before: the rows that came before the first one. */
function rowsAtTheFront(data, prevCount, prevFirstKey, keyOf) {
  if (!(prevCount > 0) || data.length <= prevCount || prevFirstKey === undefined || !keyOf) return 0;
  const firstKey = keyOf(data[0], 0);
  if (firstKey === prevFirstKey) return 0;
  const maxShift = Math.min(data.length - prevCount, data.length - 1);
  for (let shift = 1; shift <= maxShift; shift++) if (keyOf(data[shift], shift) === prevFirstKey) return shift;
  return 0;
}

function sample(run) {
  const from = performance.now();
  for (let i = 0; i < CHANGES; i++) run();
  return (performance.now() - from) / CHANGES;
}

const keyOf = (item) => item.id;
for (const [count, limit] of [
  [1000, 0.1],
  [10000, 0.5],
]) {
  const rows = Array.from({ length: count }, (_, i) => ({ id: 'message-' + i, text: 'x' }));
  const next = rows.slice(0, -1).concat([{ id: 'message-' + (count - 1), text: 'xy' }]);
  const before = () => rowsAtTheFront(next, count, 'message-0', keyOf);
  const after = () => listRowEdits(rows, next, keyOf, count);
  // Not counted.
  sample(before);
  sample(after);
  const more = [];
  const times = { before: 0, after: 0 };
  for (let pair = 0; pair < PAIRS; pair++) {
    const first = pair % 2 ? sample(after) : sample(before);
    const second = pair % 2 ? sample(before) : sample(after);
    const [old, now] = pair % 2 ? [second, first] : [first, second];
    times.before += old / PAIRS;
    times.after += now / PAIRS;
    more.push(now - old);
  }
  const mean = more.reduce((sum, ms) => sum + ms, 0) / PAIRS;
  const spread = Math.sqrt(more.reduce((sum, ms) => sum + (ms - mean) ** 2, 0) / (PAIRS - 1));
  const half = (T19 * spread) / Math.sqrt(PAIRS);
  const verdict = mean + half <= limit ? 'within' : mean - half > limit ? 'over' : 'not decided';
  print(
    `${count} rows: before ${times.before.toFixed(4)} ms, after ${times.after.toFixed(4)} ms for each change; ` +
      `${mean.toFixed(4)} ms more, +-${half.toFixed(4)}, limit ${limit}: ${verdict}`,
  );
}

for (const count of [1000, 10000]) {
  const rows = Array.from({ length: count }, (_, i) => ({ id: 'message-' + i, text: 'x' }));
  const even = rows.filter((_, i) => i % 2 === 0);
  const third = rows.filter((_, i) => i % 3 === 0);
  for (const [name, prev, next] of [
    ['every second row leaves', rows, even],
    ['they come back', even, rows],
    ['every second row, then every third', even, third],
    ['the first row leaves and one comes at the end', rows, rows.slice(1).concat([{ id: 'new', text: 'x' }])],
  ]) {
    let text = '';
    const run = () => (text = listRowEdits(prev, next, keyOf, prev.length).join(':'));
    sample(run);
    const times = Array.from({ length: PAIRS }, () => sample(run));
    const mean = times.reduce((sum, ms) => sum + ms, 0) / PAIRS;
    print(
      `${count} rows, ${name}: ${mean.toFixed(3)} ms, slowest ${Math.max(...times).toFixed(3)}, ` +
        `${text.length} characters`,
    );
  }
}
