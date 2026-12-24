// The rules of Audit for the measurements of #763 (2026-12-24). Pure functions; judge.test.mjs tries every case.
//
// A run is one block of pairs, such as "Web update, react". Each of its rows is judged by 95 % ranges.
// 1. The control comes first: old against old. In every row its whole range is within ±3 % and half of it is at most
//    1.5 points. One row that breaks this, and the run has no result.
// 2. A row passes when its whole range is at or below the limit, and fails when its whole range is above it. A range
//    with the limit inside cannot answer.
// 3. The limit is +3 % for the ratio new/old. For `flex` of React on the web it is 0.3 µs per write for
//    new - old. Octane's `flex` keeps +3 %.
export const LIMIT = 3;
export const CONTROL = { within: 3, half: 1.5 };
export const FLEX = 0.3;
/** The web rows that FLEX judges, by renderer. */
export const ABSOLUTE = { react: ['flex'], octane: [] };

// Student's t for 95 %, by number of pairs. A number that is not here has to be written down before a run.
const T = { 12: 2.201, 24: 2.069, 36: 2.03, 48: 2.012 };

/** The 95 % range of the mean of `values`. */
export function rangeOf(values) {
  const n = values.length;
  if (!(n in T)) throw new Error(`no t value for ${n} pairs`);
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(values.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1));
  const half = (T[n] * sd) / Math.sqrt(n);
  return [mean - half, mean + half];
}
/** The 95 % range of the ratios `next[i] / old[i]`, in per cent of change. */
export const changeOf = (old, next) =>
  rangeOf(next.map((x, i) => Math.log(x / old[i]))).map((x) => (Math.exp(x) - 1) * 100);

const against = ([low, high], limit) => (high <= limit ? 'pass' : low > limit ? 'fail' : 'cannot answer');
export const controlHolds = ([low, high]) =>
  low >= -CONTROL.within && high <= CONTROL.within && (high - low) / 2 <= CONTROL.half;

/** `pairs` is a list of `{ old, control, new }`, each a time for every row. `absolute` names the rows of rule 3. */
export function judge(pairs, absolute = []) {
  const rows = Object.keys(pairs[0].old).map((row) => {
    const [old, control, next] = ['old', 'control', 'new'].map((side) => pairs.map((pair) => pair[side][row]));
    const own = {
      row,
      control: changeOf(old, control),
      change: changeOf(old, next),
      difference: rangeOf(next.map((x, i) => x - old[i])),
    };
    const verdict = absolute.includes(row) ? against(own.difference, FLEX) : against(own.change, LIMIT);
    return { ...own, controlHolds: controlHolds(own.control), verdict };
  });
  const bad = rows.filter((row) => !row.controlHolds).map(({ row }) => row);
  if (bad.length > 0) return { result: 'no result', bad, rows: rows.map((row) => ({ ...row, verdict: 'no result' })) };
  const result = ['fail', 'cannot answer', 'pass'].find((verdict) => rows.some((row) => row.verdict === verdict));
  return { result, bad, rows };
}
