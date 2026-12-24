// The rows of layout_commit.rs, judged by the rule of #738.
import { CONTROL, verdictOf } from '../style-order/verdict.mjs';
import { needed, rangeOf } from '../web-style/judge.mjs';

/** The rows with a limit in µs for one commit. `none` has the 3 % of every other row. */
export const LIMITS = { one: 100, all: 100 };
const ROWS = ['none', 'one', 'all'];

/** { row: { ns, frames } } of one run. */
export function parse(text) {
  const rows = {};
  for (const [, row, ns, frames] of text.matchAll(/LAYOUT_COMMIT (\w+) ns=(\d+) frames=(\d+)/g))
    rows[row] = { ns: Number(ns), frames: Number(frames) };
  if (Object.keys(rows).join() !== ROWS.join() || Object.values(rows).some(({ ns }) => ns === 0))
    throw new Error(`a run without all rows: ${text.slice(-2000)}`);
  return rows;
}

/** One value for all runs of a side: a page that asks for a frame only sometimes has no single cost. */
function framesOf(runs, row) {
  const seen = new Set(runs.map((run) => run[row].frames));
  if (seen.size !== 1) throw new Error(`${row}: a frame in some runs and none in others`);
  return [...seen][0];
}

/** { row: numbers } of the pairs [{ old, new }]. */
export function compare(pairs) {
  const [old, fresh] = [pairs.map((pair) => pair.old), pairs.map((pair) => pair.new)];
  return Object.fromEntries(
    ROWS.map((row) => [
      row,
      {
        old: rangeOf(old.map((run) => run[row].ns / 1000)).change,
        new: rangeOf(fresh.map((run) => run[row].ns / 1000)).change,
        percent: rangeOf(pairs.map((pair) => (pair.new[row].ns / pair.old[row].ns - 1) * 100)),
        micros: rangeOf(pairs.map((pair) => (pair.new[row].ns - pair.old[row].ns) / 1000)),
        frames: [framesOf(old, row), framesOf(fresh, row)],
      },
    ]),
  );
}

const ends = ({ low, high }) => [low, high];

/** The answer of one row. The control always counts in %. */
export function answerOf(row, change, control) {
  return row in LIMITS
    ? verdictOf(ends(change.micros), ends(control.percent), LIMITS[row], 'µs')
    : verdictOf(ends(change.percent), ends(control.percent));
}

/** The pairs that every row needs for a control of 3 points. */
export const pairsFor = (rows, count) =>
  needed(
    Object.fromEntries(Object.entries(rows).map(([row, { percent }]) => [row, { control: percent, percent }])),
    count,
  );

const signed = (value, digits) => (value >= 0 ? '+' : '') + value.toFixed(digits);
const text = (range, digits) =>
  `${signed(range.change, digits)} [${signed(range.low, digits)}, ${signed(range.high, digits)}]`;

/** The lines of a report. Without `control` the rows are those of a control. It has % and µs, as a control in % says little about a limit in µs. */
export function report(rows, count, control) {
  const lines = Object.entries(rows).map(([row, n]) => {
    const steady = answerOf(row, n, n) !== CONTROL;
    const answer = control ? answerOf(row, n, control[row]) : steady ? 'can answer' : CONTROL;
    return (
      `${row}: ${n.old.toFixed(1)} -> ${n.new.toFixed(1)} µs for one commit, ${text(n.percent, 2)} %, ${text(n.micros, 1)} µs, ` +
      `frames asked ${n.frames.join(' -> ')}: ${answer}`
    );
  });
  if (!control) {
    const more = pairsFor(rows, count);
    lines.push(more > count ? `pairs: ${more} for all rows, by the widest` : `pairs: ${count} are enough for all rows`);
  }
  return lines;
}
