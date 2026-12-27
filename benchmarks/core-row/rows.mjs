// The numbers of a core row: the trial, the number of rounds, the rounds and the answer. row.sh calls it. See README.md.
//   rows.mjs timed <row> <out> <end, s since 1970>    the timed part
//   rows.mjs decided <row> <out>    the answer again, after the audit decided that load beside the rounds was not ours. It runs no program
//   rows.mjs calibrate <row> <out> <end>    how far two runs of main are apart, and the length of the planted loop. See night-math.mjs
//   rows.mjs part <row> <out> <number> <end>    one part of a night. The last one judges all
//   rows.mjs ready|sides|title|counts <row>, ready-calibrate|loop-sides <row>, parts <row>, patch <row> <checkout>, count <row> <out>, program <messages of cargo>    for row.sh
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { besideLine, closedBy, judgedTwice, lanesOf, marksOf } from '../text-mount/beside.mjs';
import { isLoad } from '../text-mount/host-processes.mjs';
import { chanceAfter, LIMIT, median, steady, summary } from '../text-mount/round-math.mjs';
import { spreadOf } from '../text-mount/trial.mjs';
import { corrected, costs, inRange, nightLines, pairSpread, partOf, planNight, SEEN, stepsFrom } from './night-math.mjs';

export const STARTS = 24; // of the trial
export const LEAST = 24; // rounds
export const MOST = 168;
export const STEP = 12; // both orders are balanced over 12 rounds
export const ENOUGH = 0.9;

/** Over 6 rounds of 3 runs, or 4 rounds of 4 runs, each run has each place, and follows each other run, equally often. */
const ORDERS = {
  3: [
    [0, 1, 2],
    [2, 1, 0],
    [1, 2, 0],
    [0, 2, 1],
    [2, 0, 1],
    [1, 0, 2],
  ],
  4: [
    [0, 1, 3, 2],
    [1, 2, 0, 3],
    [2, 3, 1, 0],
    [3, 0, 2, 1],
  ],
};
/** `sides`: the one or two that are compared with `main`, which runs twice. */
export function orderOf(round, sides) {
  const runs = ['main1', 'main2', ...sides];
  const orders = ORDERS[runs.length];
  if (!orders) throw new Error('a row has one or two sides beside main');
  return orders[round % orders.length].map((i) => runs[i]);
}
const sidesOf = (row) => Object.keys(row.sides).filter((side) => side !== 'main');

/** The pages of one start: { <page>: { items, ms } }. */
export function timesOf(said, decides) {
  const times = Object.fromEntries(
    [...said.matchAll(/^TIME (\S+) (\d+) ([\d.]+)$/gm)].map(([, page, items, ms]) => [
      page,
      { items: Number(items), ms: Number(ms) },
    ]),
  );
  if (!decides.length || !decides.every((page) => times[page]?.ms > 0 && times[page].items > 0))
    throw new Error(`not the times of ${decides.join(', ')}: ${said.slice(-300)}`);
  return times;
}

const planned = new Map();
/** The least number of rounds with a chance of 90 % that the control is good and a side without a real difference says "ok". Undefined: too many.
 * The search is slow and its answer always the same, so each spread is searched once. */
export function roundsFor(spread) {
  if (!planned.has(spread)) planned.set(spread, search(spread));
  return planned.get(spread);
}
function search(spread) {
  for (let rounds = LEAST; rounds <= MOST; rounds += STEP) {
    const found = chanceAfter({ spread, starts: STARTS, rounds, leases: 1 });
    if (found.ok >= ENOUGH) return { rounds, ...found };
  }
  return undefined;
}

/**
 * The pages that decide, and the rounds for the widest of their `spreads` ({ <page>: % }). When they need more than MOST rounds, and without the
 * pages in `elseCounted` they do not, then the count of those decides, and their time is only reported. `plan` is undefined when the others are too wide as well.
 */
export function planFor(spreads, { decides, elseCounted = [], limitPercent = LIMIT }) {
  // The chance is reckoned for 3 %. For a limit of 1 % a spread counts three times as much.
  const rounds = (pages) =>
    pages.length ? roundsFor((Math.max(...pages.map((page) => spreads[page])) * LIMIT) / limitPercent) : undefined;
  const plan = rounds(decides);
  if (plan) return { decides, plan };
  const rest = decides.filter((page) => !elseCounted.includes(page));
  const other = rounds(rest);
  return other ? { decides: rest, plan: other } : { decides, plan };
}

/** The text with each change in it: [from, to, how often it is there]. Another number of places throws: then the count would miss some. */
export function patched(text, changes) {
  for (const [from, to, places = 1] of changes) {
    const parts = text.split(from);
    if (parts.length !== places + 1) throw new Error(`${parts.length - 1} places in place of ${places}: ${from}`);
    text = parts.join(to);
  }
  return text;
}

/** The counts of one side: { <page>: { steps, least } }, the most and the fewest of its changes. A program without the counter says 0, and that throws. */
export function countsOf(said, pages) {
  const counts = Object.fromEntries(
    [...said.matchAll(/^COUNT (\S+) (\d+) (\d+)$/gm)].map(([, page, steps, least]) => [
      page,
      { steps: Number(steps), least: Number(least) },
    ]),
  );
  if (!pages.every((page) => counts[page]?.least > 0)) throw new Error(`no counts of ${pages.join(', ')}: ${said.slice(-300)}`);
  return counts;
}

/** The answer of the pages whose count decides: no side may take more steps than `main`. `counts`: { <side>: countsOf }. `note`: what the count leaves out. */
export const countAnswer = (counts, pages, sides, note) =>
  pages
    .flatMap((page) =>
      sides.map((side) => {
        const [steps, base] = [counts[side][page].steps, counts.main[page].steps];
        return `${side} ${page}: ${steps <= base ? 'ok' : 'ABOVE main'} by the count (${steps} steps, main ${base}${note ? `; ${note}` : ''})`;
      }),
    )
    .join(', ');

/** The lines about the counts, before the trial. A number of `main` other than `expected` is said, and stops nothing. */
export const countLines = (counts, expected = {}) => [
  ...Object.entries(counts).flatMap(([side, pages]) =>
    Object.entries(pages).map(
      ([page, { steps, least }]) =>
        `count, no time: ${side} ${page} ${steps} steps, ${least === steps ? 'the same in each change' : `NOT THE SAME in each change, the fewest ${least}`}`,
    ),
  ),
  ...Object.entries(expected)
    .filter(([page, steps]) => counts.main[page].steps !== steps)
    .map(([page, steps]) => `NOT AS EXPECTED: main ${page} has ${counts.main[page].steps} steps, by the code ${steps}. The row goes on`),
];

/**
 * What each side may not have more of than `main`, for each page in `elseCounted`: { line, above } for each count `<page>/<name>` of `noMore`.
 * One that is missing throws. This needs no time, and one above ends the row before the first.
 */
export const noMoreOf = (counts, { elseCounted = [], noMore = [], sides }) =>
  elseCounted.flatMap((page) =>
    noMore.flatMap((name) =>
      sidesOf({ sides }).map((side) => {
        const [found, base] = [counts[side], counts.main].map((all) => all[`${page}/${name}`]?.steps);
        if (found === undefined || base === undefined) throw new Error(`no count of ${page}/${name}`);
        const above = found > base;
        return { above, line: `no more than main: ${side} ${page}/${name} ${above ? 'ABOVE main' : 'ok'} (${found}, main ${base})` };
      }),
    ),
  );

/** Throws when a page of `limitUs` or `elseCounted` does not decide, when nothing counts it, or when a limit has no number yet. */
export function checkLimits({ decides, limitUs = {}, elseCounted = [], noMore = [], countPatch, limitPercent = LIMIT }) {
  if (!(limitPercent > 0 && limitPercent <= LIMIT)) throw new Error(`limitPercent is above 0 and at most ${LIMIT}`);
  for (const page of elseCounted)
    if (!decides.includes(page)) throw new Error(`elseCounted has ${page}, which does not decide`);
  if (noMore.length && !elseCounted.length) throw new Error('noMore needs the pages in elseCounted');
  if (elseCounted.length && !countPatch) throw new Error('elseCounted needs a countPatch');
  for (const [page, us] of Object.entries(limitUs)) {
    if (!decides.includes(page)) throw new Error(`limitUs has ${page}, which does not decide`);
    if (!(Number.isFinite(us) && us > 0)) throw new Error(`the limit of ${page} has no number yet`);
  }
}

const base = (round, page) => (round.main1[page].ms + round.main2[page].ms) / 2;

/**
 * `rounds`: [{ main1, main2, <side>, ... }], each with the pages of timesOf. Only the pages in `decides` make the answer. The limit is 3 %, or
 * `limitPercent` when the row has a lower one, and then the control has to be as good. Or
 * for a page in `limitUs` so many us more for one item. The control is judged in % for both.
 */
export function verdict(rounds, { sides, decides, limitUs = {}, limitPercent = LIMIT }) {
  const scale = LIMIT / limitPercent;
  const pages = Object.keys(rounds[0].main1).map((page) => {
    const limit = limitUs[page] ?? limitPercent;
    const unit = page in limitUs ? 'us' : '%';
    const control = summary(rounds.map((r) => (r.main2[page].ms / r.main1[page].ms - 1) * 100));
    const each = sides.map((side) => {
      const change = summary(rounds.map((r) => (r[side][page].ms / base(r, page) - 1) * 100));
      const { items } = rounds[0].main1[page];
      const us = summary(rounds.map((r) => ((r[side][page].ms - base(r, page)) * 1000) / items));
      const judged = page in limitUs ? us : change;
      const word = !steady({ low: control.low * scale, high: control.high * scale })
        ? 'CANNOT ANSWER (control)'
        : judged.high <= limit
          ? 'ok'
          : judged.low > limit
            ? `ABOVE ${limit} ${unit}`
            : `CANNOT ANSWER (range crosses ${limit} ${unit})`;
      return { side, change, us, word };
    });
    return { page, decides: decides.includes(page), ms: median(rounds.map((r) => base(r, page))), control, each };
  });
  const answer = pages
    .filter((page) => page.decides)
    .flatMap(({ page, each }) => each.map(({ side, word }) => `${side} ${page}: ${word}`))
    .join(', ');
  return { answer, pages };
}

/** 0 all ok, 1 one is above, 2 cannot answer. */
export const exitOf = (answer) => (answer.includes('ABOVE') ? 1 : answer.includes('CANNOT') ? 2 : 0);
const exitOfClosed = (closed) => (closed.startsWith('VOID') ? 3 : 2);

const signed = (n, digits) => `${n >= 0 ? '+' : ''}${n.toFixed(digits)}`;
const range = ({ change, low, high }, unit, digits) =>
  `${signed(change, digits)} ${unit} [${signed(low, digits)}, ${signed(high, digits)}]`;

/** The lines of the answer and the exit status. When the row is closed, only the reason: then nobody sees a time. `byCount` is a countAnswer. */
export function result(rounds, looks, row, byCount = '') {
  const { closed, all, said } = judgedTwice(marksOf(looks), rounds.length, (keep) =>
    verdict(
      rounds.filter((_, i) => keep(i + 1)),
      { ...row, sides: sidesOf(row) },
    ),
  );
  if (closed) return { lines: [`ANSWER: ${closed}`], exit: exitOfClosed(closed) };
  const answer = [all.answer, byCount].filter(Boolean).join(', ');
  return {
    lines: [
      said,
      ...all.pages.flatMap(({ page, decides, ms, control, each }) => [
        `${page}${decides ? '' : ', its time decides nothing'}: main ${ms.toFixed(3)} ms, control ${range(control, '%', 2)}`,
        ...each.map(({ side, change, us }) => `  ${side}: ${range(change, '%', 2)}, for each item ${range(us, 'us', 3)}`),
      ]),
      `ANSWER: ${answer}`,
    ],
    exit: exitOf(answer),
  };
}

/** The audit decided that no lane of ours ran the load that was seen: then it marks its rounds like any other program. */
export const notOurs = (looks) =>
  looks.map((found) => found.map((one) => (one.load ? { ...one, listed: false, load: false } : one)));

/** The names of a program's parents, the nearest first, without a path or an argument. `ps`: the lines of `ps -axo pid=,ppid=,comm=`. */
export function parentsOf(parent, ps) {
  const all = new Map([...ps.matchAll(/^ *(\d+) +(\d+) +(.+?) *$/gm)].map(([, pid, up, path]) => [pid, { up, name: basename(path) }]));
  const names = [];
  for (let pid = parent; pid !== '0' && names.length < 20; pid = all.get(pid).up) {
    if (!all.has(pid)) return [...names, `gone (${pid})`];
    names.push(all.get(pid).name);
  }
  return names;
}

/**
 * The programs that own.py does not know, without their arguments, each with its parents. A failed look is `unknown`. `ps` is only called when
 * there is one. The parents are for the files in <out>, which stay on the machine: a parent can be a program of the owner, so no report names it.
 */
export function foreign({ status, stdout }, ps) {
  if (status !== 0 && status !== 6) return [{ unknown: true }];
  const found = [...stdout.matchAll(/^not on the list: (\d+), parent (\d+), \d+ min old: (.*)$/gm)];
  const processes = found.length ? ps() : '';
  return found.map(([, pid, parent, command]) => ({
    pid,
    process: command.split(' ')[0].split('/').at(-1),
    listed: false,
    load: isLoad(command),
    parents: parentsOf(parent, processes),
  }));
}

const python = (file, ...args) =>
  spawnSync('/usr/bin/python3', [fileURLToPath(new URL(`../host-check/${file}`, import.meta.url)), ...args], {
    encoding: 'utf8',
  });
/** Without an answer the parents are "gone", and the row goes on. */
const running = () => spawnSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' }).stdout ?? '';
/** [the time now, the mark if there is one] */
function cleaning(...args) {
  const { status, stdout } = python('cleaned.py', ...args);
  if (status !== 0) throw new Error('cleaned.py failed');
  return stdout.trim().split('\n');
}

/** The lanes on the list LANES, each with the time of its file. It throws without a list, and names no path. */
export function lanesNow(list = process.env.LANES, time = (file) => statSync(file).mtimeMs) {
  if (!list || !isAbsolute(list)) throw new Error('LANES is not the absolute path of the list of the lanes');
  let text;
  try {
    text = readFileSync(list, 'utf8');
  } catch {
    throw new Error('the list of the lanes cannot be read');
  }
  return lanesOf(text).map(({ name, file }) => {
    try {
      return { name, time: time(file) };
    } catch {
      throw new Error(`the file of lane ${name} cannot be read`);
    }
  });
}

/** The lists that stay on the machine, as `own.py`, `lib.mjs` and `lanesNow` find them. */
const LISTS = {
  "the owner's programs": process.env.OWNER_PROGRAMS ?? join(homedir(), '.bench-host', 'owner-programs.txt'),
  'the exceptions of the quiet check': process.env.QUIET_EXCEPTIONS ?? join(homedir(), '.bench-host', 'quiet-exceptions.txt'),
  'the lanes': process.env.LANES,
};
/** The SHA-256 of each list, without its path and its content. */
export const listsUsed = (lists = LISTS) =>
  Object.entries(lists).map(([name, file]) => {
    try {
      return `local list, ${name}: SHA-256 ${createHash('sha256').update(readFileSync(file)).digest('hex')}`;
    } catch {
      return `local list, ${name}: none`;
    }
  });

/** A function that says what is new since its last call: programs, the owner's cleaning job and the lanes. The first call only remembers. */
function watcher() {
  const known = new Set();
  const files = {};
  let cleaned;
  return () => {
    const at = new Date().toTimeString().slice(0, 8);
    const found = foreign(python('own.py'), running).filter((one) => one.unknown || !known.has(one.pid));
    found.forEach(({ pid }) => known.add(pid));
    const marks = found.map(({ pid: _, ...one }) => ({ ...one, at }));
    const [now, mark] = cleaned === undefined ? cleaning('changed') : cleaning('beside', cleaned, '0');
    cleaned = now;
    if (mark) marks.push({ lane: 'the-cleaning-job', at });
    for (const { name, time } of lanesNow()) {
      if (files[name] !== undefined && files[name] !== time) marks.push({ lane: name, at });
      files[name] = time;
    }
    return marks;
  };
}

/** What the planted program gets beside the others: the steps of its loop. Before the calibration those of the probes, so that it can count. */
const envOf = (row, side) =>
  side === 'planted' && row.loop ? { PLANTED: (row.calibrated?.steps ?? row.loop.places.map((_, i) => row.loop.probes[i ? 1 : 0][i])).join(',') } : {};

/** One start of a program of row.sh: what it said. */
function start(program, env = {}) {
  const found = spawnSync(program, ['--nocapture'], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 120_000 });
  if (found.status !== 0)
    throw new Error(`${basename(program)} stopped, status ${found.status}: ${`${found.stdout}${found.stderr}`.slice(-500)}`);
  return found.stdout;
}

/** Puts the counter into a checkout. */
function patch({ countPatch }, checkout) {
  for (const [name, changes] of Object.entries(countPatch)) {
    const file = join(checkout, name);
    writeFileSync(file, patched(readFileSync(file, 'utf8'), changes));
  }
}

/** Runs the programs that count, after the builds and outside the timed part. The exit status: 1 when a side has more than `noMore` lets it. */
function count(row, out) {
  const counts = Object.fromEntries(
    Object.keys(row.sides).map((side) => [side, countsOf(start(join(out, 'counted', side), { PROBE: 'count', ...envOf(row, side) }), row.elseCounted)]),
  );
  writeFileSync(join(out, 'counts.json'), JSON.stringify(counts));
  countLines(counts, row.countExpected).forEach((line) => console.log(line));
  const held = noMoreOf(counts, row);
  held.forEach(({ line }) => console.log(line));
  return held.some(({ above }) => above) ? 1 : 0;
}
const countsIn = (row, out) => (row.elseCounted?.length ? JSON.parse(readFileSync(join(out, 'counts.json'), 'utf8')) : {});
/** For the pages that decide no more by their time. */
const byCountOf = (row, counts, deciding) =>
  countAnswer(counts, row.decides.filter((page) => !deciding.includes(page)), sidesOf(row), row.countNote);

function timed(row, out, end) {
  const { decides } = row;
  const sides = sidesOf(row);
  const say = (line) => {
    console.log(line);
    appendFileSync(join(out, 'report.txt'), `${line}\n`);
  };
  const run = (name, env) => start(join(out, 'bin', /^main\d$/.test(name) ? 'main' : name), env);
  const note = (file, line) => appendFileSync(join(out, file), `${JSON.stringify(line)}\n`);
  writeFileSync(join(out, 'report.txt'), `${row.title}\n${readFileSync(join(out, 'built'), 'utf8')}`, { flag: 'wx' });
  listsUsed().forEach(say);
  say(`watched lanes: ${lanesNow().map(({ name }) => name).join(', ')}`);
  const counts = countsIn(row, out);
  if (row.elseCounted?.length) [...countLines(counts, row.countExpected), ...noMoreOf(counts, row).map(({ line }) => line)].forEach(say);
  for (const [, line] of run('main', { PROBE: 'once' }).matchAll(/^SAY (.*)$/gm)) say(line);

  // The trial: how far two starts of main are apart, and how long a start takes.
  const look = watcher();
  look();
  const trial = [];
  const seen = [];
  const began = Date.now();
  for (let i = 0; i < STARTS; i++) {
    trial.push(timesOf(run('main'), decides));
    seen.push(look());
    note('trial.jsonl', { times: trial.at(-1), beside: seen.at(-1) });
  }
  const seconds = (Date.now() - began) / 1000 / STARTS;
  say(`trial: ${besideLine(seen.flat())}`);
  const shut = closedBy(marksOf(seen), STARTS);
  if (shut) {
    say(`ANSWER: ${shut}. The rounds did not start`);
    return exitOfClosed(shut);
  }
  const spreads = Object.fromEntries(decides.map((page) => [page, spreadOf(trial.map((times) => times[page].ms))]));
  say(`trial: spread of a pair ${decides.map((page) => `${page} ${spreads[page].toFixed(2)} %`).join(', ')}; ${seconds.toFixed(1)} s a start`);
  const { plan, decides: deciding } = planFor(spreads, row);
  if (deciding.length < decides.length)
    say(`more than ${MOST} rounds are needed only because of ${decides.filter((page) => !deciding.includes(page)).join(', ')}, whose count decides now. ${deciding.join(', ')} decides by time`);
  const needed = plan && plan.rounds * (sides.length + 2) * seconds * 1.25;
  if (!plan || Date.now() / 1000 + needed > end) {
    say(`ANSWER: CANNOT ANSWER: ${plan ? `${plan.rounds} rounds need ${(needed / 60).toFixed(0)} minutes` : `more than ${MOST} rounds are needed`}. The rounds did not start`);
    return 2;
  }
  say(`${plan.rounds} rounds, ${(needed / 60).toFixed(1)} minutes with 25 % more; for each page and side the chance of a good control is ${(plan.control * 100).toFixed(0)} %, and of "ok" without a difference ${(plan.ok * 100).toFixed(0)} %`);

  const rounds = [];
  const looks = [];
  for (let round = 0; round < plan.rounds; round++) {
    if (Date.now() / 1000 > end) throw new Error(`the time is over after ${round} of ${plan.rounds} rounds: no result`);
    const times = {};
    for (const name of orderOf(round, sides)) times[name] = timesOf(run(name), decides);
    rounds.push(times);
    looks.push(look());
    note('rounds.jsonl', { times, beside: looks.at(-1) });
  }
  // Without this file a row broke off, and `decided` has nothing to judge.
  writeFileSync(join(out, 'finished'), JSON.stringify({ rounds: rounds.length, decides: deciding }));
  say(`rounds: ${besideLine(looks.flat())}`);
  const { lines, exit } = result(rounds, looks, { ...row, decides: deciding }, byCountOf(row, counts, deciding));
  lines.forEach(say);
  return exit;
}

export const CALIBRATING = 48; // rounds of each look
export const LOOKS = 3; // at the loop, at most
/**
 * The calibration of a night: only main and main with the loop. `run(program, steps)` gives the times of one start, `look()` what ran beside,
 * `now()` the seconds. Two probes give the steps, then looks at all of them together until each page is in SEEN.
 */
export function calibration(row, { run, look, now, end }) {
  const { decides: pages, loop } = row;
  const looks = [];
  const good = [];
  let [starts, busy] = [0, 0];
  const phase = (steps) => {
    const names = steps.map((_, i) => `loop${i + 1}`);
    const rounds = [];
    for (let round = 0; round < CALIBRATING; round++) {
      if (now() > end) throw new Error('the time of the calibration is over: no result');
      const times = {};
      const began = now();
      for (const name of orderOf(round, names)) times[name] = run(name.startsWith('main') ? 'main' : 'loop', steps[names.indexOf(name)]);
      starts += names.length + 2;
      busy += now() - began;
      rounds.push(times);
      looks.push(look());
    }
    good.push(...rounds);
    return names.map((name) => costs(rounds, name, pages));
  };
  const seen = phase(loop.probes);
  let steps = stepsFrom(loop, seen);
  let found;
  for (let i = 0; i < LOOKS; i++) {
    if (i) steps = corrected(loop, seen, steps, found);
    [found] = phase([steps]);
    if (inRange(found)) break;
  }
  const spreads = Object.fromEntries(pages.map((page) => [page, pairSpread(good.map((r) => (r.main2[page].ms / r.main1[page].ms - 1) * 100))]));
  return { steps, found, set: inRange(found), spreads, pairs: good.length, seconds: busy / starts, looks };
}

function calibrate(row, out, end) {
  const say = (line) => {
    console.log(line);
    appendFileSync(join(out, 'report.txt'), `${line}\n`);
  };
  writeFileSync(join(out, 'report.txt'), `calibration of ${row.title}\n${readFileSync(join(out, 'built'), 'utf8')}`, { flag: 'wx' });
  listsUsed().forEach(say);
  const look = watcher();
  look();
  const { looks, ...found } = calibration(row, {
    run: (program, steps) => {
      const times = timesOf(start(join(out, 'bin', program), steps && { PLANTED: steps.join(',') }), row.decides);
      appendFileSync(join(out, 'calibration.jsonl'), `${JSON.stringify({ program, steps, times })}\n`);
      return times;
    },
    look,
    now: () => Date.now() / 1000,
    end,
  });
  say(besideLine(looks.flat()));
  const shut = closedBy(marksOf(looks), looks.length);
  if (shut) {
    say(`ANSWER: ${shut}. No number of the calibration counts`);
    return exitOfClosed(shut);
  }
  const plan = planNight({ spreads: found.spreads, limit: row.limitPercent, pairs: found.pairs, seconds: found.seconds, runs: sidesOf(row).length + 2 });
  say(`the loop, ${found.steps.join(',')} steps: ${row.decides.map((page) => `${page} +${found.found[page].toFixed(2)} %`).join(', ')}`);
  nightLines(plan, row.limitPercent).forEach(say);
  if (!found.set) say(`NO TIMED ROW: the loop is not between +${SEEN[0]} and +${SEEN[1]} % on each page`);
  if (!found.set || !plan.rounds) return 2;
  say(`for row.mjs: calibrated: { steps: [${found.steps.join(', ')}], rounds: ${plan.rounds}, seconds: ${found.seconds.toFixed(3)} }`);
  return 0;
}

/** Throws unless the row is calibrated, its night holds the rounds, and rules.md is the one that was frozen. */
export function checkNight(row, rules) {
  if (!row.calibrated) throw new Error('this row has no calibration yet');
  partOf({ ...row.calibrated, runs: sidesOf(row).length + 2 }, 1);
  if (createHash('sha256').update(rules).digest('hex') !== row.rulesSha256) throw new Error('rules.md is not the one with rulesSha256');
}
const planOf = (row) => ({ ...row.calibrated, runs: sidesOf(row).length + 2 });
export const partsOf = (row) => {
  let parts = 0;
  while (partOf(planOf(row), parts + 1)) parts++;
  return parts;
};

function part(row, out, number, end) {
  const { from, to } = partOf(planOf(row), number);
  const say = (line) => {
    console.log(line);
    appendFileSync(join(out, 'report.txt'), `${line}\n`);
  };
  if (number === 1) {
    writeFileSync(join(out, 'report.txt'), `${row.title}\n${readFileSync(join(out, 'built'), 'utf8')}rules.md: SHA-256 ${row.rulesSha256}\n`, { flag: 'wx' });
    listsUsed().forEach(say);
    const counts = countsIn(row, out);
    [...countLines(counts, row.countExpected), ...noMoreOf(counts, row).map(({ line }) => line)].forEach(say);
    say(`${row.calibrated.rounds} rounds in ${partsOf(row)} parts`);
  }
  const file = join(out, 'rounds.jsonl');
  const read = () => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  if ((number === 1 ? 0 : read().length) !== from) throw new Error('a part is missing or was run twice: no result');
  const look = watcher();
  look();
  for (let round = from; round < to; round++) {
    if (Date.now() / 1000 > end) throw new Error(`the time of part ${number} is over after round ${round}: no result`);
    const times = {};
    for (const name of orderOf(round, sidesOf(row)))
      times[name] = timesOf(start(join(out, 'bin', name.startsWith('main') ? 'main' : name), envOf(row, name)), row.decides);
    appendFileSync(file, `${JSON.stringify({ times, beside: look() })}\n`);
  }
  say(`part ${number}: rounds ${from + 1} to ${to}`); // no time before the end
  if (to < row.calibrated.rounds) return 0;
  const rounds = read();
  writeFileSync(join(out, 'finished'), JSON.stringify({ rounds: rounds.length, decides: row.decides }));
  say(`rounds: ${besideLine(rounds.flatMap(({ beside }) => beside))}`);
  const { lines, exit } = result(
    rounds.map(({ times }) => times),
    rounds.map(({ beside }) => beside),
    row,
  );
  lines.forEach(say);
  return exit;
}

function decided(row, out) {
  const { rounds: planned, decides } = JSON.parse(readFileSync(join(out, 'finished'), 'utf8'));
  const lines = readFileSync(join(out, 'rounds.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  if (lines.length !== planned) throw new Error(`${lines.length} of ${planned} rounds`);
  const found = result(
    lines.map(({ times }) => times),
    notOurs(lines.map(({ beside }) => beside)),
    { ...row, decides },
    byCountOf(row, countsIn(row, out), decides),
  );
  const text = ['after the decision of the audit: the load was not ours', ...found.lines].join('\n');
  console.log(text);
  appendFileSync(join(out, 'report.txt'), `${text}\n`);
  return found.exit;
}

async function main([action, given, out, end, last]) {
  if (action === 'program') {
    const messages = readFileSync(given, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    console.log(messages.findLast((one) => one.executable && one.target.name === 'core_row').executable);
    return 0;
  }
  const row = (await import(pathToFileURL(resolve(given, 'row.mjs')).href)).default;
  if (action === 'ready' || action === 'ready-calibrate')
    try {
      checkLimits(row);
      if (action === 'ready' && row.loop) checkNight(row, readFileSync(resolve(given, 'rules.md')));
      if (action === 'ready-calibrate' && !row.loop) throw new Error('this row has no loop to calibrate');
      lanesNow();
    } catch (error) {
      console.error(`NOT STARTED: ${error.message}`);
      return 6;
    }
  else if (action === 'title') console.log(row.title);
  else if (action === 'loop-sides') for (const [side, sha] of Object.entries(row.loop.sides)) console.log(`${side} ${sha}`);
  else if (action === 'parts') console.log(row.loop ? partsOf(row) : 0);
  else if (action === 'sides') for (const side of ['main', ...sidesOf(row)]) console.log(`${side} ${row.sides[side]}`);
  else if (action === 'counts') console.log(row.elseCounted?.length ? 'yes' : 'no');
  else if (action === 'patch' && out) patch(row, out);
  else if (action === 'count' && out) return count(row, out);
  else if (action === 'calibrate' && end) return calibrate(row, out, Number(end));
  else if (action === 'part' && last) return part(row, out, Number(end), Number(last));
  else if (action === 'timed' && end) return timed(row, out, Number(end));
  else if (action === 'decided' && out) return decided(row, out);
  else throw new Error('see the first lines of this file');
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    // Not 1: that is "above the limit".
    console.error(error);
    process.exitCode = 5;
  }
