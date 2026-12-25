// The trial of the two box pages of #1017, before any lease of them: how many rounds each row needs, on `main` alone. The page of a run is what a row has.
//   trial-boxes.mjs run <out-main> <results>    12 starts of each page. Needs SERIAL, FLING_JAR and LANES, see beside.mjs
//   trial-boxes.mjs read <results> [--decided]    the table again, as in trial.mjs
// None of its times counts for a row.
import { pathToFileURL } from 'node:url';
import { chanceAfter, median, runsOf } from './round-math.mjs';
import { timeOf } from './rounds.mjs';
import { ENOUGH, LEASE_SECONDS, main, spreadOf, STARTS } from './trial.mjs';

/** The rounds that were calculated from the text pages of #1008, see rules-1017.md. The trial does not go below them. */
export const PLANNED = {
  'text-boxes-mount': { rounds: 150, leases: 1 },
  'text-boxes-update': { rounds: 48, leases: 2 },
};
export const PAGES = Object.keys(PLANNED);
export const MOST_LEASES = 3; // more go back to the audit

/** The most rounds of one lease: a multiple of 6, as rounds.mjs asks for. */
export function fitting(seconds) {
  let rounds = 0;
  while (runsOf(rounds + 6) * seconds <= LEASE_SECONDS) rounds += 6;
  return rounds;
}

/**
 * The rounds of a row for its spread and the seconds of a run: { leases, rounds, ok }, the fewest leases with a chance of 90 %, and in them the fewest
 * rounds, but never fewer than planned. Undefined: 3 leases are not enough. `chances(rounds, leases)` gives the chance of "ok" without a difference.
 */
export function roundsFor(page, seconds, chances) {
  const planned = PLANNED[page];
  const most = fitting(seconds);
  for (let leases = planned.leases; leases <= MOST_LEASES; leases++) {
    if (most < 12 || most * leases < planned.rounds) continue;
    let [low, high] = [Math.max(12, Math.ceil(planned.rounds / leases / 6) * 6) / 6, most / 6];
    if (chances(high * 6 * leases, leases) < ENOUGH) continue;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (chances(middle * 6 * leases, leases) >= ENOUGH) high = middle;
      else low = middle + 1;
    }
    return { leases, rounds: high * 6 * leases, ok: chances(high * 6 * leases, leases) };
  }
  return undefined;
}

/** `left`: the starts of a page that the marks take away. Only the lines without " | " are the answer. */
export function report(starts, left = () => 0) {
  return PAGES.flatMap((page) => {
    const own = starts.filter((start) => start.page === page);
    if (own.length !== STARTS - left(page)) return [`${page}: ${own.length} of ${STARTS} starts, NO ANSWER`];
    const spread = spreadOf(own.map(({ ms }) => ms));
    const seconds = own.reduce((sum, start) => sum + start.seconds, 0) / own.length;
    const known = new Map();
    const chances = (rounds, leases) => {
      const key = `${rounds} ${leases}`;
      if (!known.has(key)) known.set(key, chanceAfter({ spread, starts: own.length, rounds, leases }).ok);
      return known.get(key);
    };
    const found = roundsFor(page, seconds, chances);
    const table = `${page} | spread of a pair ${spread.toFixed(2)} % | ${seconds.toFixed(1)} s a run | median ${Math.round(median(own.map(({ ms }) => ms)) * 1e6)} ns, for the planted side | at most ${fitting(seconds)} rounds in a lease`;
    return found
      ? [
          `${table} | rounds ${found.rounds} in ${found.leases} leases | chance ${(found.ok * 100).toFixed(0)} %`,
          `${page}: a time`,
        ]
      : [table, `${page}: more than ${MOST_LEASES} leases, back to the audit`];
  }).join('\n');
}

const BOXES = {
  pages: PAGES,
  one: (page, observe) => {
    const kind = page.split('-').at(-1);
    return { page, ms: timeOf({ page, kind }, observe(kind, {})) };
  },
  check: () => {},
  report,
};

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2), BOXES);
