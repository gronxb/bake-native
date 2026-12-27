// The rule of #1498, fixed before any run. No device here.
export const CONTROL = 10; // pairs of the old side with itself. They give the spread
export const PLANTED = 10; // pairs of the old side with the planted fault
export const FEWEST = 10;
export const MOST = 40; // more pairs do not fit in a lease: the row then cannot be answered this way

const mean = (list) => list.reduce((sum, one) => sum + one, 0) / list.length;
export const median = (list) => {
  const sorted = list.toSorted((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};

/** The standard deviation of the changes within a pair, in %. */
export const spread = (changes) => {
  const middle = mean(changes);
  return Math.sqrt(changes.reduce((sum, one) => sum + (one - middle) ** 2, 0) / (changes.length - 1));
};

/** So many pairs that no real change passes `limit` (%) with a chance of 90 %: 2.93 = 1.645 + 1.282. */
export const pairsFor = (s, limit) => Math.max(FEWEST, Math.ceil(((2.93 * s) / limit) ** 2));

/** Student's t for 95 % on one side (Cornish-Fisher; from 9 on its error is below 0.001). */
export function t95(freedom) {
  const z = 1.644854;
  return (
    z +
    (z ** 3 + z) / (4 * freedom) +
    (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * freedom ** 2) +
    (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * freedom ** 3)
  );
}

/** `high`: with 95 % the change is not above it. `low`: with 95 % it is not below it. */
export function range(changes) {
  const middle = mean(changes);
  const half = (t95(changes.length - 1) * spread(changes)) / Math.sqrt(changes.length);
  return { mean: middle, low: middle - half, high: middle + half };
}

export const changesOf = (pairs, row) => pairs.map(({ first, other }) => (other[row] / first[row] - 1) * 100);

/** What the control says: the number of pairs, or why the row stops. */
export function planned(changes, limit) {
  const { low, high } = range(changes);
  if (low > limit || high < -limit) return { closed: 'CANNOT ANSWER (the old side differs from itself)' };
  const pairs = pairsFor(spread(changes), limit);
  return pairs > MOST ? { pairs, closed: `CANNOT ANSWER (needs ${pairs} pairs, more than ${MOST})` } : { pairs };
}

/** The planted fault has to be seen above the limit, with the whole range. */
export const seen = (changes, limit) => range(changes).low > limit;

export function verdict(changes, limit) {
  const { low, high } = range(changes);
  if (high <= limit) return 'ok';
  return low > limit ? `ABOVE ${limit} %` : `CANNOT ANSWER (the range crosses ${limit} %)`;
}

/** The most minutes of a part, without the turns of the merge queue. Fixed before the trial. */
export const TRIAL_MINUTES = 15;
export const RUN_MINUTES = 90;
/** With the turns: 10 minutes at most after each 20, see hold.mjs. run-android.sh counts them the same way. */
export const withTurns = (minutes) => minutes + 10 * Math.floor(minutes / 20);

/** What the trial says about a run. `seconds`: its slowest observation, and a pair has two. A quarter more is for slow starts. */
export function timeFor(seconds) {
  const minutes = (pairs) => Math.ceil((pairs * 2 * seconds * 1.25) / 60);
  const fewest = CONTROL + PLANTED + FEWEST;
  if (!(seconds > 0)) throw new Error('the trial has no time');
  const limit = Math.min(RUN_MINUTES, minutes(CONTROL + PLANTED + MOST));
  return {
    ok: minutes(fewest) <= RUN_MINUTES,
    limit,
    line: `${fewest} pairs, the fewest, need ${minutes(fewest)} minutes, ${CONTROL + PLANTED + MOST}, the most, ${minutes(CONTROL + PLANTED + MOST)}. The limit is ${limit}, and with the turns of the merge queue ${withTurns(limit)}`,
  };
}
