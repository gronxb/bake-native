// The trials of the twelve Android pages of rules-ellipsis.md, before any lease of them. None of their times counts for a row.
//   trial-pieces.mjs run <out-old> <results>               12 starts of each page: how much one start differs from the next. About 35 minutes
//   trial-pieces.mjs run <out-planted> <results> planted   12 starts of the three pages of `pieces`, about 9 minutes, in a lease of its own
//   trial-pieces.mjs read <results> [--decided]            the rounds and leases that each row needs
//   trial-pieces.mjs size <results> <results-planted> [--decided]   how large the planted work is, before the planted side is used in a row
// TRIAL=kerning does all of it for the four pages of rules-kerning.md: about 12 minutes for each side.
// run needs SERIAL, FLING_JAR and LANES, see beside.mjs. What ran beside a trial comes first. The numbers come only when
// judgedTwice of beside.mjs lets them; --decided is for after the audit's decision.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { besideLine, judgedTwice, lastLook, marksOf, printed, watcher } from './beside.mjs';
import { onlyKnown } from './host-processes.mjs';
import { chanceAfter, median, PLANTED, runsOf } from './round-math.mjs';
import { freeMib, START_MIB, STOP_MIB, timeOf } from './rounds.mjs';
import { ENOUGH, LEASE_SECONDS, spreadOf, STARTS } from './trial.mjs';

export const KINDS = ['mount', 'update', 'keep'];
const TEXTS = ['wrapped', 'pieces', 'styles', 'clamped'];
/** TRIAL=kerning: the four pages of rules-kerning.md. All of them have the planted work. */
export const KERNING = ['mount', 'update'].flatMap((kind) =>
  ['kerned', 'repeated'].map((text) => ({ kind, page: `text-${text}-${kind}` })),
);
const kerning = process.env.TRIAL === 'kerning';
export const PAGES = kerning
  ? KERNING
  : KINDS.flatMap((kind) => TEXTS.map((text) => ({ kind, page: `text-${text}-${kind}` })));
/** `styles` and `clamped` have the same texts and the same planted work. */
export const PLANTED_PAGES = PAGES.filter(({ page }) => kerning || page.startsWith('text-pieces-'));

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

/** `left`: the starts of a page that the marks take away. */
export function rowOf({ page }, starts, chance, left = () => 0) {
  const own = starts.filter((start) => start.page === page);
  if (own.length !== STARTS - left(page)) return { page, count: own.length };
  const ms = median(own.map((start) => start.ms));
  const seconds = own.reduce((sum, start) => sum + start.seconds, 0) / own.length;
  const spread = spreadOf(own.map((start) => start.ms));
  return { page, ms, seconds, spread, needs: needed({ spread, seconds, starts: own.length }, chance) };
}

const rowsOf = (starts, chance, left) => PAGES.map((one) => rowOf(one, starts, chance, left));
export const report = (starts, chance) => textOf(rowsOf(starts, chance));
function textOf(rows) {
  const said = rows.map((row) => {
    if (row.count !== undefined) return `${row.page}: ${row.count} of ${STARTS} starts, NO ANSWER`;
    const { page, ms, seconds, spread, needs } = row;
    const time = needs
      ? `${needs.rounds} rounds in ${needs.leases}, ${needs.minutes.toFixed(0)} minutes`
      : 'no time: two leases are not enough';
    return `${page}: ${ms.toFixed(2)} ms, a pair spreads ${spread.toFixed(2)} %, ${seconds.toFixed(1)} s a run, ${time}`;
  });
  const minutes = rows.reduce((sum, row) => sum + (row.needs?.minutes ?? 0), 0);
  return [
    ...said,
    `all rows with a time: ${minutes.toFixed(0)} minutes of runs, without the starts of the device`,
  ].join('\n');
}

/** What the planted work adds to each page of `pieces`, in % of the old side. A row takes a planted side between the two numbers of PLANTED. */
export function sizeOf(old, planted, left = [() => 0, () => 0]) {
  return PLANTED_PAGES.map(({ page }) => {
    const [before, after] = [old, planted].map((starts) => starts.filter((one) => one.page === page));
    if (before.length !== STARTS - left[0](page) || after.length !== STARTS - left[1](page))
      return `${page}: ${before.length} and ${after.length} of ${STARTS} starts, NO ANSWER`;
    const [from, to] = [before, after].map((starts) => median(starts.map((one) => one.ms)));
    const added = (to / from - 1) * 100;
    const wrong = added < PLANTED[0] || added > PLANTED[1];
    return `${page}: ${from.toFixed(2)} -> ${to.toFixed(2)} ms, planted ${added.toFixed(1)} %${wrong ? ', WRONG SIZE' : ''}`;
  }).join('\n');
}

/** The report twice, by the rule of the timed rows. It decides the rounds and leases of each page, or whether each planted size is right. `trials`: the lines of one trial, or for `size` those of the old and the planted one. */
export function answerOf(trials, chance) {
  const runs = trials.map((lines) => lines.filter((line) => line.page));
  const before = runs.map((_, i) => runs.slice(0, i).flat().length);
  const marks = { pairs: [], load: false, unknown: false };
  trials.forEach((lines, i) => {
    const own = marksOf(lines.filter((line) => line.page || line.end).map((line) => line.beside ?? []));
    marks.pairs.push(...own.pairs.filter((pair) => pair <= runs[i].length).map((pair) => before[i] + pair));
    marks.load ||= own.load;
    marks.unknown ||= own.unknown;
  });
  return judgedTwice(marks, runs.flat().length, (keep) => {
    const stays = (i) => (_, n) => keep(before[i] + n + 1);
    const kept = runs.map((all, i) => all.filter(stays(i)));
    const left = runs.map((all, i) => (page) => all.filter((run, n) => run.page === page && !stays(i)(run, n)).length);
    if (trials.length === 2) {
      const text = sizeOf(...kept, left);
      return {
        answer: text
          .split('\n')
          .map((line) => /NO ANSWER|WRONG SIZE/.exec(line)?.[0] ?? 'right')
          .join(),
        text,
      };
    }
    const rows = rowsOf(kept[0], chance, left[0]);
    const answer = rows.map(({ count, needs }) => (count === undefined ? [needs?.rounds, needs?.leases] : 'NO ANSWER'));
    return { answer: JSON.stringify(answer), text: textOf(rows) };
  });
}

/** Runs the pages, in the other order every second time, and stops when the space ends. What breaks it off is written down. */
export function runAll({ run, free, now, note, beside, pages = PAGES }) {
  if (free() < START_MIB) throw new Error(`${free()} MiB free, the trial needs ${START_MIB}`);
  beside(); // the first look only remembers. It can wait, so the space is read again
  if (free() < START_MIB) throw new Error(`the trial needs ${START_MIB} MiB free, also after the wait`);
  try {
    for (let start = 0; start < STARTS; start++)
      for (const plan of start % 2 ? pages.toReversed() : pages) {
        const space = free();
        if (space < STOP_MIB) throw new Error(`${space} MiB free, the limit is ${STOP_MIB}`);
        const began = now();
        const ms = timeOf(plan, run(plan, start));
        note({ start, page: plan.page, ms, seconds: (now() - began) / 1000, freeMib: space, beside: beside() });
      }
  } catch (error) {
    note({ end: 'broke off', reason: String(error.message).slice(-2000), freeMib: free(), beside: lastLook(beside) });
    return false;
  }
  note({ freeMib: free() });
  return true;
}

const fileIn = (results) => join(results, 'trial-pieces.jsonl');
const linesOf = (results) =>
  readFileSync(fileIn(results), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

function runTrial(out, results, pages) {
  const { SERIAL, FLING_JAR, LANES } = process.env;
  if (!SERIAL || !FLING_JAR || !LANES) throw new Error('SERIAL, FLING_JAR or LANES is not set');
  const commit = readFileSync(join(out, 'commit'), 'utf8').trim();
  onlyKnown();
  mkdirSync(results, { recursive: true });
  writeFileSync(fileIn(results), '', { flag: 'wx' });
  const note = (line) =>
    appendFileSync(
      fileIn(results),
      JSON.stringify({ ...line, load: loadavg()[0], at: new Date().toISOString() }) + '\n',
    );
  note({ commit, freeMib: freeMib() });
  const android = fileURLToPath(new URL('./android.mjs', import.meta.url));
  return runAll({
    free: freeMib,
    now: Date.now,
    note,
    pages,
    beside: watcher(LANES),
    run: ({ kind, page }, start) =>
      execFileSync('node', [android, kind, SERIAL, join(out, 'text.apk'), FLING_JAR, page], {
        encoding: 'utf8',
        env: { ...process.env, ...(start === 0 && { GATE_PICTURE: join(results, 'trial') }) },
        maxBuffer: 1 << 26,
      }),
  });
}

function main(given) {
  const decided = given.includes('--decided');
  const [action, ...rest] = given.filter((word) => word !== '--decided');
  const planted = action === 'run' && rest[2] === 'planted';
  if (rest.length !== { run: planted ? 3 : 2, read: 1, size: 2 }[action])
    throw new Error('see the first lines of this file');
  const results = action === 'run' ? [rest[1]] : rest;
  if (action === 'run' && !runTrial(rest[0], rest[1], planted ? PLANTED_PAGES : PAGES)) process.exitCode = 1;
  const trials = results.map(linesOf);
  const found = trials.flat().flatMap((line) => line.beside ?? []);
  const starts = trials.map((lines) => lines.filter((line) => line.page));
  const line = besideLine(found);
  // The planted trial alone decides nothing. `size` judges it, with its marks.
  const { closed, all, said } =
    decided || planted
      ? { said: decided ? 'opened by the decision of the audit' : 'not judged alone' }
      : answerOf(trials);
  const text = () => all?.text ?? (action === 'size' ? sizeOf(...starts) : report(starts[0]));
  const numbers = () =>
    [
      said,
      ...trials.flatMap((lines) => (lines.at(-1).end ? [`BROKE OFF: ${lines.at(-1).reason}`] : [])),
      planted ? 'done, see size' : text(),
      ...trials.map(
        ([first, ...more]) =>
          `${first.commit}: free space ${first.freeMib} MiB before, ${more.at(-1).freeMib} MiB at the end, ${first.at} to ${more.at(-1).at}`,
      ),
    ].join('\n');
  console.log(
    printed({
      line: closed ? `${line}\n${closed}` : line,
      alarm: !!closed,
      decided,
      file: results.map(fileIn).join(' '),
      numbers,
    }),
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
