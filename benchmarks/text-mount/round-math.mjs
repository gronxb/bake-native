// The numbers of rounds.mjs and trial.mjs, without a device: the order of the runs, the 95 % range, the answer, and the chance of a good control.
export const LIMIT = 3; // %, as in ../gate/gate.py
export const PLANTED = [7, 13]; // %, the middle of each lease
export const SHORT = 0.1; // so many of the rounds may be missing when a lease broke off

/** Numbers between 0 and 1, the same ones each time. */
export function randomFrom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const THREE = [
  ['main1', 'main2', 'new'],
  ['new', 'main2', 'main1'],
  ['main2', 'new', 'main1'],
  ['main1', 'new', 'main2'],
  ['new', 'main1', 'main2'],
  ['main2', 'main1', 'new'],
];

/**
 * The runs of round `round` of a lease. Over 6 rounds each side is as often first, second and third. Every second round has the planted side
 * too, at another place each time: 12 rounds are the least a lease can have. In a lease with `only: 'planted'` that side has the place of the new one.
 */
export function orderOf(round, only) {
  const runs = [...THREE[round % 6]];
  if (only) return runs.map((run) => (run === 'new' ? only : run));
  if (round % 2 === 1) runs.splice(((round - 1) / 2) % 4, 0, 'planted');
  return runs;
}
export const runsOf = (rounds) =>
  Array.from({ length: rounds }, (_, round) => orderOf(round).length).reduce((a, b) => a + b, 0);

export const median = (numbers) => {
  const sorted = Float64Array.from(numbers).sort();
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};

/** For each resample of `count` numbers in their order, the two places its median is taken from. */
function medianPlaces(count, resamples, random) {
  return Array.from({ length: resamples }, () => {
    const taken = Uint32Array.from({ length: count }, () => Math.floor(random() * count)).sort();
    return [taken[(count - 1) >> 1], taken[count >> 1]];
  });
}
function rangeOf(changes, places) {
  const sorted = Float64Array.from(changes).sort();
  const medians = Float64Array.from(places, ([a, b]) => (sorted[a] + sorted[b]) / 2).sort();
  return { low: medians[Math.floor(medians.length * 0.025)], high: medians[Math.ceil(medians.length * 0.975) - 1] };
}
/** The median and its 95 % range: a bootstrap over the rounds, as in gate.py. */
export const summary = (changes, resamples = 10_000) => ({
  change: median(changes),
  ...rangeOf(changes, medianPlaces(changes.length, resamples, randomFrom(1))),
});

/** Of rounds [{ main1, main2, new, planted? }] the changes in %. The other sides are compared with the mean of both runs of `main`. */
export function changesOf(rounds) {
  const against = (side) =>
    rounds.filter((r) => r[side] !== undefined).map((r) => (r[side] / ((r.main1 + r.main2) / 2) - 1) * 100);
  return {
    control: rounds.map((r) => (r.main2 / r.main1 - 1) * 100),
    new: against('new'),
    planted: against('planted'),
  };
}

export const steady = ({ low, high }) => high - low <= LIMIT && Math.max(-low, high) <= LIMIT;

/** The answer of a whole row. `leases`: the finished rounds of each lease; `planned`: the rounds of all leases together. */
export function judge(leases, planned) {
  const all = leases.flat();
  if (all.length < planned * (1 - SHORT)) return { answer: `VOID (${all.length} of ${planned} rounds)` };
  const sum = (rounds) =>
    Object.fromEntries(Object.entries(changesOf(rounds)).map(([side, changes]) => [side, summary(changes)]));
  const whole = sum(all);
  const parts = leases.map(sum);
  const unseen = parts.findIndex(({ planted }) => !(planted.change >= PLANTED[0] && planted.change <= PLANTED[1]));
  const answer = !steady(whole.control)
    ? 'CANNOT ANSWER (control)'
    : unseen >= 0
      ? `CANNOT ANSWER (planted side in lease ${unseen + 1})`
      : whole.planted.low <= LIMIT
        ? 'CANNOT ANSWER (planted side)'
        : whole.new.high <= LIMIT
          ? 'ok'
          : whole.new.low > LIMIT
            ? 'ABOVE 3 %'
            : 'CANNOT ANSWER (range crosses 3 %)';
  return { answer, whole, parts };
}

/** ms that the planted side took more than the mean of both runs of `main` in its round. */
export const additionsOf = (rounds) => rounds.map((r) => r.planted - (r.main1 + r.main2) / 2);

/**
 * The answer of a lease with `main`, `main` and the planted side. `added`: ms, the CPU time that the planted work really takes, from a count.
 * The control has the limits of every row. The median of the additions is between a half and one and a half of `added`, and their range is above 0.
 */
export function judgePlanted(leases, planned, added) {
  const all = leases.flat();
  if (all.length < planned * (1 - SHORT)) return { answer: `VOID (${all.length} of ${planned} rounds)` };
  const control = summary(all.map((r) => (r.main2 / r.main1 - 1) * 100));
  const addition = summary(additionsOf(all));
  const answer = !steady(control)
    ? 'CANNOT ANSWER (control)'
    : !(addition.change >= added / 2 && addition.change <= added * 1.5)
      ? 'CANNOT ANSWER (planted side: its middle)'
      : !(addition.low > 0)
        ? 'CANNOT ANSWER (planted side: its range)'
        : 'passes';
  return { answer, control, addition };
}

const normal = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

/**
 * How often a row without a real difference says "ok" when a pair spreads by `spread` % (the standard deviation of one run of `main` against
 * another), and how often its control is good. The planted side costs 10 %.
 */
export function chance({ spread, rounds, leases, tries = 600 }) {
  const random = randomFrom(7);
  const each = spread / Math.SQRT2;
  const control = medianPlaces(rounds, 600, random);
  const size = Math.floor(rounds / leases);
  const run = () => 100 + each * normal(random);
  let good = 0;
  let ok = 0;
  for (let i = 0; i < tries; i++) {
    const all = Array.from({ length: rounds }, (_, n) => ({
      main1: run(),
      main2: run(),
      new: run(),
      ...((n % size) % 2 === 1 && { planted: run() * 1.1 }),
    }));
    const changes = changesOf(all);
    if (!steady(rangeOf(changes.control, control))) continue;
    good++;
    const seen = Array.from({ length: leases }, (_, l) =>
      median(changesOf(all.slice(l * size, (l + 1) * size)).planted),
    );
    if (
      rangeOf(changes.new, control).high <= LIMIT &&
      seen.every((middle) => middle >= PLANTED[0] && middle <= PLANTED[1])
    )
      ok++;
  }
  return { control: good / tries, ok: ok / tries };
}

/** The mean chance when `spread` was measured with `starts` starts, so is itself uncertain: 9 equally likely values for the true one. */
export function chanceAfter({ spread, starts, ...plan }) {
  const random = randomFrom(11);
  const draws = Float64Array.from({ length: 4000 }, () => {
    let sum = 0;
    for (let i = 1; i < starts; i++) sum += normal(random) ** 2;
    return spread * Math.sqrt((starts - 1) / sum);
  }).sort();
  const found = Array.from({ length: 9 }, (_, i) =>
    chance({ ...plan, spread: draws[Math.floor(((i + 0.5) / 9) * draws.length)], tries: 200 }),
  );
  const mean = (key) => found.reduce((sum, one) => sum + one[key], 0) / found.length;
  return { control: mean('control'), ok: mean('ok') };
}
