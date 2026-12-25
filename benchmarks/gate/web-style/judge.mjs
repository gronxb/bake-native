// The rule of #738 for the pairs of the style bench of #763. A pair is one run each of the old side twice and of the new side.
import { steady, verdictOf } from '../style-order/verdict.mjs';

const mid = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};

/** The median and its 95 % range, by resampling the pairs with a fixed seed. */
export function rangeOf(values) {
  let seed = 1;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const medians = Array.from({ length: 10000 }, () =>
    mid(values.map(() => values[Math.floor(next() * values.length)])),
  );
  medians.sort((a, b) => a - b);
  return { change: mid(values), low: medians[250], high: medians[9749] };
}

/** The rows whose limit is in µs for one view, by renderer. Every other row has the limit in %. */
export const LIMITS = { react: { flex: 0.3 }, octane: {} };

/** { row: numbers and answer }. `limits` is one side of LIMITS. A time is ms for 1,000 views, so a difference in ms is also µs for one view. */
export function judge(pairs, names, count, limits = {}) {
  if (pairs.length !== count) throw new Error(`${pairs.length} pairs, planned ${count}`);
  const rows = {};
  for (const name of names) {
    const of = (side) => pairs.map((pair) => pair[side]?.[name]);
    const [old, control, fresh] = [of('old'), of('old2'), of('new')];
    if (![...old, ...control, ...fresh].every((ms) => Number.isFinite(ms) && ms > 0))
      throw new Error(`${name}: a run without a time`);
    const percent = (side) => rangeOf(side.map((ms, i) => (ms / old[i] - 1) * 100));
    const [c, n] = [percent(control), percent(fresh)];
    const micros = rangeOf(fresh.map((ms, i) => ms - old[i]));
    const range = ({ low, high }) => [low, high];
    rows[name] = {
      old: mid(old),
      new: mid(fresh),
      control: c,
      percent: n,
      micros,
      answer: name in limits ? verdictOf(range(micros), range(c), limits[name], 'µs') : verdictOf(range(n), range(c)),
    };
  }
  return rows;
}

/** The exit status of a comparison: 1 a row is above its limit, 0 all are ok, 2 some cannot answer. */
export const exitOf = (answers) =>
  answers.some((answer) => answer.startsWith('ABOVE')) ? 1 : answers.every((answer) => answer === 'ok') ? 0 : 2;

/** After a first run, whose new side is the old one: the pairs every row needs for a range of 3 points. needed() in gate.py takes twice that number. */
export const needed = (rows, count) =>
  Math.max(
    count,
    ...Object.values(rows)
      .flatMap((row) => [row.control, row.percent])
      .map(({ low, high }) => 2 * Math.ceil((count * ((high - low) / 3) ** 2) / 2)),
  );

const signed = (value, digits) => (value >= 0 ? '+' : '') + value.toFixed(digits);
const text = (range, digits) =>
  `${signed(range.change, digits)} [${signed(range.low, digits)}, ${signed(range.high, digits)}]`;

/** The lines of a report. `first` is a run of the old side alone: it says which rows can answer. */
export function report(rows, count, first) {
  const lines = Object.entries(rows).map(([name, row]) => {
    const can = steady(row.control.low, row.control.high) && steady(row.percent.low, row.percent.high);
    const answer = first ? (can ? 'can answer' : 'CANNOT ANSWER (control)') : row.answer;
    return (
      `${name}: ${row.old.toFixed(2)} -> ${row.new.toFixed(2)} ms for 1,000 views, ${text(row.percent, 2)} %, ` +
      `control ${text(row.control, 2)} %, ${text(row.micros, 3)} µs for one view: ${answer}`
    );
  });
  if (first) {
    const more = needed(rows, count);
    lines.push(
      more > count
        ? `pairs: ${more} for all rows, by the widest`
        : `pairs: ${count} are enough for the width of all rows`,
    );
  }
  return lines;
}
