// The numbers of a row that takes a night: the length of the planted loop, the number of rounds, and what a night can prove. No program runs here.
import { chanceAfter, LIMIT, median } from '../text-mount/round-math.mjs';

/** A night is two hours. The merge queue has to look between two parts, and the owner's cleaning job comes every 30 minutes: four parts fit. */
export const NIGHT = 120 * 60; // s
export const PARTS = 4;
export const PART = 19 * 60;
export const BEFORE = 2 * 60; // of a part, for the look at a quiet machine
export const SLACK = 1.25; // a start may take so much longer than in the calibration
export const STEP = 12; // rounds; the orders are balanced over them
export const LEAST = 24;
export const ENOUGH = 0.9;

/** The planted side costs so many % more than main. In this range the chance to see it is at least the one of an "ok" with a limit of 1 %. */
export const TARGET = 2.5;
export const SEEN = [2, 3];

/** How far two runs of main in a round are apart: the standard deviation of the changes in %. */
export function pairSpread(changes) {
  const middle = changes.reduce((a, b) => a + b, 0) / changes.length;
  return Math.sqrt(changes.reduce((sum, one) => sum + (one - middle) ** 2, 0) / (changes.length - 1));
}

/** { a: %, b: % } for each page: the median of a side against the mean of both runs of main. */
export const costs = (rounds, side, pages) =>
  Object.fromEntries(
    pages.map((page) => [
      page,
      median(rounds.map((r) => (r[side][page].ms / ((r.main1[page].ms + r.main2[page].ms) / 2) - 1) * 100)),
    ]),
  );

const mean = (all) => all.reduce((a, b) => a + b, 0) / all.length;
const whole = (steps) => Math.max(0, Math.round(steps));
const positive = (cost, page) => {
  if (!(cost > 0.2)) throw new Error(`the loop is not seen on ${page} (${cost?.toFixed(2)} %)`);
  return cost;
};

/**
 * The steps at each place for TARGET % on each page. `loop.places`: the pages of each place, the pages of one place share its steps.
 * `loop.probes`: the steps of the two probes; the first has only the first place, the second the others. `seen`: the costs of both probes.
 * A page of a later place can also reach the first one: what that costs there is taken off.
 */
export function stepsFrom({ places, probes }, seen) {
  const first = (TARGET / mean(places[0].map((page) => positive(seen[0][page], page)))) * probes[0][0];
  return [
    whole(first),
    ...places.slice(1).map((pages, i) => {
      const [page] = pages;
      const rest = TARGET - Math.max(0, seen[0][page]) * (first / probes[0][0]);
      return whole((rest / positive(seen[1][page], page)) * probes[1][i + 1]);
    }),
  ];
}

/** The steps again after a look at all of them together: `found` are the costs with `steps`. */
export function corrected({ places, probes }, seen, steps, found) {
  const first = steps[0] * (TARGET / mean(places[0].map((page) => positive(found[page], page))));
  return [
    whole(first),
    ...places.slice(1).map((pages, i) => {
      const [page] = pages;
      const moved = Math.max(0, seen[0][page]) * ((first - steps[0]) / probes[0][0]);
      return whole(steps[i + 1] + ((TARGET - found[page] - moved) / positive(seen[1][page], page)) * probes[1][i + 1]);
    }),
  ];
}
export const inRange = (found) => Object.values(found).every((cost) => cost >= SEEN[0] && cost <= SEEN[1]);

/** The most rounds of `runs` starts, each of `seconds`, that one part holds, and a night. */
export function roomFor({ seconds, runs }) {
  const part = Math.floor((PART - BEFORE) / (seconds * runs * SLACK) / STEP) * STEP;
  return { part, night: part * PARTS };
}

/** Is a chance of 90 % reached that the control is good and a side without a difference says "ok", with the limit of the kit, LIMIT? */
const enough = (spread, pairs, rounds) => chanceAfter({ spread, starts: pairs, rounds, leases: 1 }).ok >= ENOUGH;

/** The search goes up to so many rounds. With more, a range gets narrower by the root of the rounds, which costs no search. */
export const SEARCHED = 96;
/** The root is a little too good: against the direct calculation a row got 0.85 to 0.87 in place of 0.9. So many more rounds make up for it. */
const MORE = 1.15;
const widest = new Map();
/** The widest spread in % for which SEARCHED rounds are enough, for LIMIT. */
function widestSpread(pairs) {
  if (!widest.has(pairs)) {
    let [low, high] = [0, 10];
    while (high - low > 0.02) {
      const middle = (low + high) / 2;
      if (enough(middle, pairs, SEARCHED)) low = middle;
      else high = middle;
    }
    widest.set(pairs, low);
  }
  return widest.get(pairs);
}

/** The least of LEAST, LEAST + STEP, ... up to `most` rounds that is enough for `limit`. Undefined: not even `most` is. */
export function roundsNeeded({ spread, limit, pairs, most }) {
  const scaled = (spread * LIMIT) / limit; // a spread for a limit of 1 % counts three times
  const wide = Math.ceil((MORE * SEARCHED * (scaled / widestSpread(pairs)) ** 2) / STEP) * STEP;
  let rounds = wide;
  if (wide <= SEARCHED) for (rounds = LEAST; rounds < SEARCHED && !enough(scaled, pairs, rounds); ) rounds += STEP;
  return rounds <= most ? rounds : undefined;
}

/** The smallest limit in %, rounded up to 0.05, for which `rounds` are enough. Undefined below SEARCHED rounds: that is no night. */
export function smallestLimit({ spread, pairs, rounds }) {
  if (rounds < SEARCHED) return undefined;
  const limit = (spread * LIMIT * Math.sqrt((MORE * SEARCHED) / rounds)) / widestSpread(pairs);
  return Math.ceil(limit * 20 - 1e-9) / 20;
}

/** What a night does: the rounds that the widest page needs, or `rounds` undefined and for each page the smallest difference that a night proves. */
export function planNight({ spreads, limit, pairs, seconds, runs }) {
  const room = roomFor({ seconds, runs });
  const pages = Object.entries(spreads).map(([page, spread]) => ({
    page,
    spread,
    rounds: roundsNeeded({ spread, limit, pairs, most: room.night }),
    smallest: smallestLimit({ spread, pairs, rounds: room.night }),
  }));
  const fits = pages.every(({ rounds }) => rounds !== undefined);
  return { room, pages, rounds: fits ? Math.max(...pages.map(({ rounds }) => rounds)) : undefined };
}

/** The first and the last round of part `part` (from 1), or undefined when the row is over before it. */
export function partOf({ rounds, seconds, runs }, part) {
  const { part: most, night } = roomFor({ seconds, runs });
  if (!(rounds >= LEAST && rounds % STEP === 0 && rounds <= night)) throw new Error(`${rounds} rounds are not a night`);
  const each = Math.ceil(rounds / Math.ceil(rounds / most) / STEP) * STEP;
  const from = (part - 1) * each;
  return from < rounds ? { from, to: Math.min(from + each, rounds) } : undefined;
}

/** The lines that a calibration says about a night. */
export const nightLines = ({ room, pages, rounds }, limit) => [
  ...pages.map(
    (one) =>
      `${one.page}: spread of a pair ${one.spread.toFixed(2)} %, ${one.rounds ? `${one.rounds} rounds for +${limit} %` : `more than ${room.night} rounds for +${limit} %`}; a night of ${room.night} rounds proves ${one.smallest ? `+${one.smallest.toFixed(2)} %` : 'nothing'}`,
  ),
  rounds
    ? `A NIGHT IS ENOUGH: ${rounds} rounds, a night holds ${room.night}`
    : `NO TIMED ROW: a night of two hours holds ${room.night} rounds, and that is not enough for +${limit} %. The smallest difference it could prove on all pages: ${
        pages.every((one) => one.smallest) ? `+${Math.max(...pages.map((one) => one.smallest)).toFixed(2)} %` : 'none'
      }`,
];
