// The numbers of a core row: the trial, the number of rounds, the rounds and the answer. row.sh calls it. See README.md.
//   rows.mjs timed <row> <out> <end, s since 1970>    the timed part
//   rows.mjs decided <row> <out>    the answer again, after the audit decided that load beside the rounds was not ours. It runs no program
//   rows.mjs ready|sides|title <row>, rows.mjs program <messages of cargo>    for row.sh
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { besideLine, closedBy, judgedTwice, lanesOf, marksOf } from '../text-mount/beside.mjs';
import { isLoad } from '../text-mount/host-processes.mjs';
import { chanceAfter, LIMIT, median, steady, summary } from '../text-mount/round-math.mjs';
import { spreadOf } from '../text-mount/trial.mjs';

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

/** The least number of rounds with a chance of 90 % that the control is good and a side without a real difference says "ok". Undefined: too many. */
export function roundsFor(spread) {
  for (let rounds = LEAST; rounds <= MOST; rounds += STEP) {
    const found = chanceAfter({ spread, starts: STARTS, rounds, leases: 1 });
    if (found.ok >= ENOUGH) return { rounds, ...found };
  }
  return undefined;
}

/** Throws when a page of `limitUs` does not decide, or when a limit has no number yet. */
export function checkLimits({ decides, limitUs = {} }) {
  for (const [page, us] of Object.entries(limitUs)) {
    if (!decides.includes(page)) throw new Error(`limitUs has ${page}, which does not decide`);
    if (!(Number.isFinite(us) && us > 0)) throw new Error(`the limit of ${page} has no number yet`);
  }
}

const base = (round, page) => (round.main1[page].ms + round.main2[page].ms) / 2;

/**
 * `rounds`: [{ main1, main2, <side>, ... }], each with the pages of timesOf. Only the pages in `decides` make the answer. The limit is 3 %, or
 * for a page in `limitUs` so many us more for one item. The control is judged in % for both.
 */
export function verdict(rounds, { sides, decides, limitUs = {} }) {
  const pages = Object.keys(rounds[0].main1).map((page) => {
    const limit = limitUs[page] ?? LIMIT;
    const unit = page in limitUs ? 'us' : '%';
    const control = summary(rounds.map((r) => (r.main2[page].ms / r.main1[page].ms - 1) * 100));
    const each = sides.map((side) => {
      const change = summary(rounds.map((r) => (r[side][page].ms / base(r, page) - 1) * 100));
      const { items } = rounds[0].main1[page];
      const us = summary(rounds.map((r) => ((r[side][page].ms - base(r, page)) * 1000) / items));
      const judged = page in limitUs ? us : change;
      const word = !steady(control)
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

/** The lines of the answer and the exit status. When the row is closed, only the reason: then nobody sees a number. */
export function result(rounds, looks, row) {
  const { closed, all, said } = judgedTwice(marksOf(looks), rounds.length, (keep) =>
    verdict(
      rounds.filter((_, i) => keep(i + 1)),
      { ...row, sides: sidesOf(row) },
    ),
  );
  if (closed) return { lines: [`ANSWER: ${closed}`], exit: exitOfClosed(closed) };
  return {
    lines: [
      said,
      ...all.pages.flatMap(({ page, decides, ms, control, each }) => [
        `${page}${decides ? '' : ', decides nothing'}: main ${ms.toFixed(3)} ms, control ${range(control, '%', 2)}`,
        ...each.map(({ side, change, us }) => `  ${side}: ${range(change, '%', 2)}, for each item ${range(us, 'us', 3)}`),
      ]),
      `ANSWER: ${all.answer}`,
    ],
    exit: exitOf(all.answer),
  };
}

/** The audit decided that no lane of ours ran the load that was seen: then it marks its rounds like any other program. */
export const notOurs = (looks) =>
  looks.map((found) => found.map((one) => (one.load ? { ...one, listed: false, load: false } : one)));

/** The programs that own.py does not know, without their arguments. A failed look is `unknown`. */
export function foreign({ status, stdout }) {
  if (status !== 0 && status !== 6) return [{ unknown: true }];
  return [...stdout.matchAll(/^not on the list: (\d+), parent \d+, \d+ min old: (.*)$/gm)].map(([, pid, command]) => ({
    pid,
    process: command.split(' ')[0].split('/').at(-1),
    listed: false,
    load: isLoad(command),
  }));
}

const python = (file, ...args) =>
  spawnSync('/usr/bin/python3', [fileURLToPath(new URL(`../host-check/${file}`, import.meta.url)), ...args], {
    encoding: 'utf8',
  });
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
    const found = foreign(python('own.py')).filter((one) => one.unknown || !known.has(one.pid));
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

function timed(row, out, end) {
  const { decides } = row;
  const sides = sidesOf(row);
  const say = (line) => {
    console.log(line);
    appendFileSync(join(out, 'report.txt'), `${line}\n`);
  };
  const run = (name, env = {}) => {
    const program = join(out, 'bin', /^main\d$/.test(name) ? 'main' : name);
    const found = spawnSync(program, ['--nocapture'], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
      timeout: 120_000,
    });
    if (found.status !== 0)
      throw new Error(`${name} stopped, status ${found.status}: ${`${found.stdout}${found.stderr}`.slice(-500)}`);
    return found.stdout;
  };
  const note = (file, line) => appendFileSync(join(out, file), `${JSON.stringify(line)}\n`);
  writeFileSync(join(out, 'report.txt'), `${row.title}\n${readFileSync(join(out, 'built'), 'utf8')}`, { flag: 'wx' });
  listsUsed().forEach(say);
  say(`watched lanes: ${lanesNow().map(({ name }) => name).join(', ')}`);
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
  const spreads = decides.map((page) => spreadOf(trial.map((times) => times[page].ms)));
  say(`trial: spread of a pair ${decides.map((page, i) => `${page} ${spreads[i].toFixed(2)} %`).join(', ')}; ${seconds.toFixed(1)} s a start`);
  const plan = roundsFor(Math.max(...spreads));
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
  writeFileSync(join(out, 'finished'), `${rounds.length}\n`);
  say(`rounds: ${besideLine(looks.flat())}`);
  const { lines, exit } = result(rounds, looks, row);
  lines.forEach(say);
  return exit;
}

function decided(row, out) {
  const planned = Number(readFileSync(join(out, 'finished'), 'utf8'));
  const lines = readFileSync(join(out, 'rounds.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  if (lines.length !== planned) throw new Error(`${lines.length} of ${planned} rounds`);
  const found = result(
    lines.map(({ times }) => times),
    notOurs(lines.map(({ beside }) => beside)),
    row,
  );
  const text = ['after the decision of the audit: the load was not ours', ...found.lines].join('\n');
  console.log(text);
  appendFileSync(join(out, 'report.txt'), `${text}\n`);
  return found.exit;
}

async function main([action, given, out, end]) {
  if (action === 'program') {
    const messages = readFileSync(given, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    console.log(messages.findLast((one) => one.executable && one.target.name === 'core_row').executable);
    return 0;
  }
  const row = (await import(pathToFileURL(resolve(given, 'row.mjs')).href)).default;
  if (action === 'ready')
    try {
      checkLimits(row);
      lanesNow();
    } catch (error) {
      console.error(`NOT STARTED: ${error.message}`);
      return 6;
    }
  else if (action === 'title') console.log(row.title);
  else if (action === 'sides') for (const side of ['main', ...sidesOf(row)]) console.log(`${side} ${row.sides[side]}`);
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
