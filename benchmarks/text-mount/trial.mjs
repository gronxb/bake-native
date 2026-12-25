// The trial of the remount pages, before any lease of label or wrapped: how much 60, 120 and 180 remounts differ from start to start, on `main` alone.
//   trial.mjs run <out-main> <results>    12 starts of each page, built with REMOUNT_BLOCKS=3. Needs SERIAL, FLING_JAR and LANES, see beside.mjs
//   trial.mjs read <results> [--decided]    the table again. What ran beside the trial comes first. The table comes only when
//                                         judgedTwice of beside.mjs lets it: --decided is for after the audit's decision
// None of its times counts for a row.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { besideLine, judgedTwice, lastLook, marksOf, printed, watcher } from './beside.mjs';
import { onlyKnown } from './host-processes.mjs';
import { chanceAfter, runsOf } from './round-math.mjs';
import { freeMib } from './rounds.mjs';

export const STARTS = 12;
export const PAGES = ['text-label-remount', 'text-wrapped-remount'];
/** Seconds of a lease that hold rounds: 37 minutes of space at 80 MiB a minute, less 5 for the start of the device. */
export const LEASE_SECONDS = 32 * 60;
export const ENOUGH = 0.9;

/** One line of android.mjs: { page, blocks: [ms, ms, ms], tookMs }. */
export function startOf(line) {
  const [, page, blocks, tookMs] = /^(text-\S+) remountMs=\S+ blocks=(\S+) tookMs=(\d+)$/.exec(line) ?? [];
  const each = blocks?.split(',').map(Number);
  if (each?.length !== 3 || !each.every((ms) => ms > 0)) throw new Error(`not three blocks: ${line}`);
  return { page, blocks: each, tookMs: Number(tookMs) };
}

const mean = (numbers) => numbers.reduce((a, b) => a + b, 0) / numbers.length;
/** How far two runs of the same build are apart, in % : the standard deviation from start to start, for two starts. */
export function spreadOf(times) {
  const middle = mean(times);
  return (
    (Math.sqrt(times.reduce((sum, time) => sum + (time - middle) ** 2, 0) / (times.length - 1)) / middle) *
    100 *
    Math.SQRT2
  );
}

/**
 * For 1, 2 and 3 blocks: the spread, the seconds of one run, and what two leases can hold and say. `starts`: [{ blocks, tookMs, seconds }] of one page.
 * A run with fewer blocks is shorter by their share of the time in which the page was watched.
 */
export function table(starts) {
  return [1, 2, 3].map((count) => {
    const spread = spreadOf(starts.map(({ blocks }) => mean(blocks.slice(0, count))));
    const seconds = mean(starts.map((start) => start.seconds - ((start.tookMs / 1000) * (3 - count)) / 3));
    let each = 0;
    while (runsOf(each + 6) * seconds <= LEASE_SECONDS) each += 6;
    const found =
      each < 12 ? { control: 0, ok: 0 } : chanceAfter({ spread, starts: starts.length, rounds: each * 2, leases: 2 });
    return { remounts: count * 60, spread, seconds, rounds: each * 2, ...found };
  });
}

/** The number of blocks for the row: the one with the best chance, when it is good enough in two leases. Undefined: the row gets counts, no time. */
export function chosen(rows) {
  const best = rows.reduce((a, b) => (b.ok > a.ok ? b : a));
  return best.ok >= ENOUGH ? best : undefined;
}

/** `left`: the starts of a page that the marks take away. */
export function report(starts, left = () => 0) {
  return PAGES.flatMap((page) => {
    const own = starts.filter((start) => start.page === page);
    if (own.length !== STARTS - left(page)) return [`${page}: ${own.length} of ${STARTS} starts, NO ANSWER`];
    const rows = table(own);
    const best = chosen(rows);
    return [
      `${page}, remounts | spread of a pair | seconds a run | rounds in two leases | chance of a good control | chance of "ok" without a difference`,
      ...rows.map(
        (r) =>
          `  ${r.remounts} | ${r.spread.toFixed(2)} % | ${r.seconds.toFixed(0)} | ${r.rounds} | ${(r.control * 100).toFixed(0)} % | ${(r.ok * 100).toFixed(0)} %`,
      ),
      best
        ? `  a time, with ${best.remounts} remounts and ${best.rounds} rounds`
        : '  no time: two leases are not enough',
    ];
  }).join('\n');
}

/** What the trial decides: for each page the kind of row, its remounts and its rounds. Those are the lines of the report without the table. */
export function answerOf(lines, reported = report) {
  const runs = lines.filter((line) => line.page);
  const looks = lines.filter((line) => line.page || line.end).map((line) => line.beside ?? []);
  const marks = marksOf(looks);
  marks.pairs = marks.pairs.filter((pair) => pair <= runs.length);
  return judgedTwice(marks, runs.length, (keep) => {
    const kept = runs.filter((_, i) => keep(i + 1));
    const text = reported(kept, (page) => runs.filter((run, i) => run.page === page && !keep(i + 1)).length);
    return {
      answer: text
        .split('\n')
        .filter((line) => !line.includes(' | '))
        .join('\n'),
      text,
    };
  });
}

/** Runs the starts. What breaks it off is written down, with what ran beside the start that has no line. */
export function starts({ run, beside, note, rest, pages = PAGES }) {
  beside(); // the first look only remembers
  try {
    for (let start = 0; start < STARTS; start++)
      for (const page of start % 2 ? pages.toReversed() : pages)
        note({ start, ...run(page, start), ...rest(), beside: beside() });
  } catch (error) {
    note({
      end: 'broke off',
      reason: String(error.message).slice(-2000),
      ...rest(),
      beside: lastLook(beside),
    });
    return false;
  }
  note({ ...rest(), at: new Date().toISOString() });
  return true;
}

/** The trial of the remount pages. Another trial has its own `pages`, its own way to run one start, and its own report. */
const REMOUNTS = {
  pages: PAGES,
  /** One start: `observe(kind, env)` runs android.mjs and gives the line it says. */
  one: (page, observe) => startOf(observe('remount', { REMOUNT_BLOCKS: '3' })),
  check: (out) => {
    if (readFileSync(join(out, 'blocks'), 'utf8').trim() !== '3') throw new Error('build main with REMOUNT_BLOCKS=3');
  },
  report,
};

export function main(given, trial = REMOUNTS) {
  const decided = given.includes('--decided');
  const [action, ...rest] = given.filter((word) => word !== '--decided');
  const results = rest.at(-1);
  if (!(action === 'run' && rest.length === 2) && !(action === 'read' && rest.length === 1))
    throw new Error('see the first lines of this file');
  const file = join(results, 'trial.jsonl');
  if (action === 'run') {
    const { SERIAL, FLING_JAR, LANES } = process.env;
    if (!SERIAL || !FLING_JAR || !LANES) throw new Error('SERIAL, FLING_JAR or LANES is not set');
    trial.check(rest[0]);
    onlyKnown();
    mkdirSync(results, { recursive: true });
    writeFileSync(file, '', { flag: 'wx' });
    const note = (line) => appendFileSync(file, JSON.stringify(line) + '\n');
    note({
      commit: readFileSync(join(rest[0], 'commit'), 'utf8').trim(),
      freeMib: freeMib(),
      load: loadavg()[0],
      at: new Date().toISOString(),
    });
    const android = fileURLToPath(new URL('./android.mjs', import.meta.url));
    const whole = starts({
      beside: watcher(LANES),
      note,
      rest: () => ({ freeMib: freeMib(), load: loadavg()[0] }),
      pages: trial.pages,
      run: (page, start) => {
        const began = Date.now();
        const picture = start === 0 && { GATE_PICTURE: join(results, 'trial') };
        const observe = (kind, env) =>
          execFileSync('node', [android, kind, SERIAL, join(rest[0], 'text.apk'), FLING_JAR, page], {
            encoding: 'utf8',
            env: { ...process.env, ...env, ...picture },
          }).trim();
        return { ...trial.one(page, observe), seconds: (Date.now() - began) / 1000 };
      },
    });
    if (!whole) process.exitCode = 1;
  }
  const lines = readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const found = lines.flatMap((line) => line.beside ?? []);
  const last = lines.at(-1);
  const { closed, all, without, said } = decided
    ? { all: { text: trial.report(lines.filter((line) => line.page)) }, said: 'opened by the decision of the audit' }
    : answerOf(lines, trial.report);
  const numbers = () =>
    [
      said,
      ...(last.end ? [`BROKE OFF: ${last.reason}`] : []),
      all.text,
      ...(without && without.text !== all.text
        ? ['without the marked starts (the larger number of rounds holds):', without.text]
        : []),
      `free space: ${lines[0].freeMib} MiB before, ${last.freeMib} MiB after, ${lines[0].at} to ${last.at ?? 'broken off'}`,
    ].join('\n');
  const line = besideLine(found);
  console.log(printed({ line: closed ? `${line}\n${closed}` : line, alarm: !!closed, decided, file, numbers }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
