// The trial of the twelve Android pages of rules-ellipsis.md, before any lease of them: how much one start of the old side differs from the next.
//   trial-pieces.mjs run <out-old> <results>    12 starts of each page. Needs SERIAL and FLING_JAR. About 35 minutes
//   trial-pieces.mjs read <results>             the table again
// It says how many rounds and leases each row needs, and how large the planted work is beside the page. None of its times counts for a row.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { onlyKnown } from './host-processes.mjs';
import { chanceAfter, median, PLANTED, runsOf } from './round-math.mjs';
import { freeMib, START_MIB, STOP_MIB, timeOf } from './rounds.mjs';
import { ENOUGH, LEASE_SECONDS, spreadOf, STARTS } from './trial.mjs';

export const KINDS = ['mount', 'update', 'keep'];
const TEXTS = ['wrapped', 'pieces', 'styles', 'clamped'];
export const PAGES = KINDS.flatMap((kind) => TEXTS.map((text) => ({ kind, page: `text-${text}-${kind}` })));
/** The planted side's work in ms for one time of a page: 1,000 texts mounted, or 100 placed again. `wrapped` has none. */
const PLANTED_MS = { mount: 8.5, update: 3.4, keep: 3.4 };

/** The fewest rounds of one lease, then of two, with a chance of 90 % or more for an "ok" without a difference. Undefined: two are not enough. */
export function needed({ spread, seconds, starts }, chance = chanceAfter) {
  let most = 0;
  while (runsOf((most + 1) * 6) * seconds <= LEASE_SECONDS) most++;
  for (const leases of [1, 2]) {
    const ok = (sixes) => chance({ spread, starts, rounds: sixes * 6 * leases, leases }).ok >= ENOUGH;
    if (most < 2 || !ok(most)) continue;
    let [low, high] = [1, most];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (ok(middle)) high = middle;
      else low = middle;
    }
    return { rounds: high * 6 * leases, leases, minutes: (runsOf(high * 6) * leases * seconds) / 60 };
  }
}

export function rowOf({ kind, page }, starts, chance) {
  const own = starts.filter((start) => start.page === page);
  if (own.length !== STARTS) return { page, count: own.length };
  const ms = median(own.map((start) => start.ms));
  const seconds = own.reduce((sum, start) => sum + start.seconds, 0) / own.length;
  const spread = spreadOf(own.map((start) => start.ms));
  const planted = page.startsWith('text-wrapped-') ? undefined : (PLANTED_MS[kind] / ms) * 100;
  return { page, ms, seconds, spread, planted, needs: needed({ spread, seconds, starts: STARTS }, chance) };
}

export function report(starts, chance) {
  const rows = PAGES.map((one) => rowOf(one, starts, chance));
  const said = rows.map((row) => {
    if (row.count !== undefined) return `${row.page}: ${row.count} of ${STARTS} starts, NO ANSWER`;
    const { page, ms, seconds, spread, planted, needs } = row;
    const size =
      planted === undefined
        ? 'no planted work'
        : `planted +${planted.toFixed(1)} %${planted < PLANTED[0] || planted > PLANTED[1] ? ', WRONG SIZE' : ''}`;
    const time = needs
      ? `${needs.rounds} rounds in ${needs.leases}, ${needs.minutes.toFixed(0)} minutes`
      : 'no time: two leases are not enough';
    return `${page}: ${ms.toFixed(2)} ms, a pair spreads ${spread.toFixed(2)} %, ${seconds.toFixed(1)} s a run, ${size}, ${time}`;
  });
  const minutes = rows.reduce((sum, row) => sum + (row.needs?.minutes ?? 0), 0);
  return [
    ...said,
    `all rows with a time: ${minutes.toFixed(0)} minutes of runs, without the starts of the device`,
  ].join('\n');
}

/** Runs all pages, in the other order every second time, and stops when the space ends. A page's line is written after each run. */
export function runAll({ run, free, now, note }) {
  if (free() < START_MIB) throw new Error(`${free()} MiB free, the trial needs ${START_MIB}`);
  for (let start = 0; start < STARTS; start++)
    for (const plan of start % 2 ? PAGES.toReversed() : PAGES) {
      const space = free();
      if (space < STOP_MIB) throw new Error(`${space} MiB free, the limit is ${STOP_MIB}`);
      const began = now();
      const ms = timeOf(plan, run(plan, start));
      note({ start, page: plan.page, ms, seconds: (now() - began) / 1000, freeMib: space });
    }
}

function main([action, ...rest]) {
  if (!(action === 'run' && rest.length === 2) && !(action === 'read' && rest.length === 1))
    throw new Error('see the first lines of this file');
  const results = rest.at(-1);
  const file = join(results, 'trial-pieces.jsonl');
  if (action === 'run') {
    const { SERIAL, FLING_JAR } = process.env;
    if (!SERIAL || !FLING_JAR) throw new Error('SERIAL or FLING_JAR is not set');
    const commit = readFileSync(join(rest[0], 'commit'), 'utf8').trim();
    onlyKnown();
    mkdirSync(results, { recursive: true });
    writeFileSync(file, '', { flag: 'wx' });
    const note = (line) =>
      appendFileSync(file, JSON.stringify({ ...line, load: loadavg()[0], at: new Date().toISOString() }) + '\n');
    note({ commit, freeMib: freeMib() });
    const android = fileURLToPath(new URL('./android.mjs', import.meta.url));
    runAll({
      free: freeMib,
      now: Date.now,
      note,
      run: ({ kind, page }, start) =>
        execFileSync('node', [android, kind, SERIAL, join(rest[0], 'text.apk'), FLING_JAR, page], {
          encoding: 'utf8',
          env: { ...process.env, ...(start === 0 && { GATE_PICTURE: join(results, 'trial') }) },
          maxBuffer: 1 << 26,
        }),
    });
    note({ freeMib: freeMib() });
  }
  const lines = readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  console.log(report(lines.filter((line) => line.page)));
  const [first, last] = [lines[0], lines.at(-1)];
  console.log(`free space: ${first.freeMib} MiB before, ${last.freeMib} MiB at the end, ${first.at} to ${last.at}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
