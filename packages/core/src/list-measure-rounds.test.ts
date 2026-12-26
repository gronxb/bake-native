import assert from 'node:assert/strict';
import { test } from 'vitest';
import { MEASURE_ROUNDS, createMeasureRounds } from './list-measure-rounds.js';

/** The element of a row. A hidden one has no box. */
const row = (height: number, hidden = false) => ({
  getBoundingClientRect: () => ({ height }),
  getClientRects: () => (hidden ? [] : [{}]),
});

/** A List of which each render measures one more row, until `rows` are measured. */
function chain(rows: number, hasRow = (_row: number, _key: string) => true) {
  const taken: number[] = [];
  const frames: (() => void)[] = [];
  const cancelled: number[] = [];
  let asked = false;
  let next = 0;
  const rounds = createMeasureRounds(
    {
      hasRow,
      apply(row: number) {
        taken.push(row);
        return (asked = true);
      },
    },
    { requestFrame: (run: () => void) => frames.push(run), cancelFrame: (id: number) => cancelled.push(id) },
  );
  /** The renders inside one update. */
  const update = () => {
    let renders = 0;
    do {
      asked = false;
      renders++;
      if (next < rows) rounds.measure(next, 'r' + next++, row(1));
      rounds.rendered();
    } while (asked);
    return renders;
  };
  return { rounds, taken, frames, cancelled, update, nextFrame: () => frames.shift()!() };
}

test('a short chain ends inside its update and asks for no frame', () => {
  const list = chain(MEASURE_ROUNDS - 1);
  assert.equal(list.update(), MEASURE_ROUNDS);
  assert.equal(list.taken.length, MEASURE_ROUNDS - 1);
  assert.equal(list.frames.length, 0);
});

test('a long chain goes on in the next frames, no update has more than the limit and one', () => {
  const list = chain(100);
  assert.equal(list.update(), MEASURE_ROUNDS + 1);
  while (list.frames.length) {
    list.nextFrame();
    assert.ok(list.update() <= MEASURE_ROUNDS + 1);
  }
  assert.deepEqual(
    list.taken,
    Array.from({ length: 100 }, (_, i) => i),
  );
});

test('separate short chains do not add up', () => {
  const list = chain(0);
  for (let i = 0; i < 4 * MEASURE_ROUNDS; i++) {
    list.rounds.measure(i, 'r' + i, row(1));
    list.rounds.rendered();
    list.rounds.rendered();
  }
  assert.equal(list.frames.length, 0);
});

test('a row that moved while it waited is left out', () => {
  const list = chain(100, (_row, key) => key !== 'r' + MEASURE_ROUNDS);
  list.update();
  list.nextFrame();
  assert.ok(!list.taken.includes(MEASURE_ROUNDS));
  assert.equal(list.taken.length, MEASURE_ROUNDS);
});

test('a List that goes away takes its frame and the waiting rows with it', () => {
  const list = chain(100);
  list.update();
  list.rounds.stop();
  assert.deepEqual(list.cancelled, [1]);
  list.rounds.measure(99, 'r99', row(1));
  assert.equal(list.taken.at(-1), 99);
});

test('a row that is 0 high has a height, a row in a hidden List has none', () => {
  const taken: number[] = [];
  const rounds = createMeasureRounds({
    hasRow: () => true,
    apply: (_row: number, _key: string, height: number) => (taken.push(height), true),
  });
  for (const node of [row(12.5), row(0), row(0, true)]) rounds.measure(0, 'r0', node);
  assert.deepEqual(taken, [12.5, 0]);
});
