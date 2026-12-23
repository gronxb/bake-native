// The measuring and judging part of moved.sh.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ROWS = ['bind', 'measure', 'draw', 'frame', 'main thread', 'sticky slanted', 'sticky ordinary'];
const DECIDING = ['frame', 'main thread'];
const PAIRS = 40;
const LOW = 14; // the 14th smallest to the 14th largest of 40: at least 95 % by the binomial distribution
const LIMIT = 3;
const REDO = 8; // of 160 launches: this many short ones are measured again
const MORE = 4; // so many more short launches of the head than of the base beside it give no answer

/** A launch in which Android drew or reported fewer frames than the others. It is measured again. */
export class ShortLaunch extends Error {}
/** Too many short launches. */
export class NoAnswer extends Error {}

/** The µs of each row in the log of one process, and in `ran` how often the changed code ran in it. Undefined while it still runs. */
export function parse(log) {
  const short = /^FAILED (\d+) frames instead of (\d+), (\d+) lost/m.exec(log);
  if (short && !/FATAL EXCEPTION/.test(log) && (Number(short[1]) < Number(short[2]) || Number(short[3]) > 0))
    throw new ShortLaunch(short[0]);
  if (/^FAILED|FATAL EXCEPTION/m.test(log)) throw new Error(log.trim());
  if (!/^BENCH done/m.test(log)) return undefined;
  const read = (word) =>
    Object.fromEntries(
      [...log.matchAll(new RegExp(`^${word} (.+) = ([\\d.E-]+)`, 'gm'))].map((m) => [m[1], Number(m[2])]),
    );
  const found = { ...read('BENCH'), ran: read('RAN') };
  for (const row of ROWS) {
    if (!(found[row] > 0)) throw new Error(`no time for "${row}": ${log.trim()}`);
    if (!(found.ran[row] >= 0)) throw new Error(`no count for "${row}": ${log.trim()}`);
  }
  return found;
}

/** `pairs` is [[base, other]], each with the µs of the rows. The difference is in % of the base. */
export function compare(pairs, row) {
  if (pairs.length !== PAIRS) throw new Error(`${pairs.length} pairs instead of ${PAIRS}`);
  const d = pairs.map(([base, other]) => (100 * (other[row] - base[row])) / base[row]).toSorted((a, b) => a - b);
  return { median: (d[PAIRS / 2 - 1] + d[PAIRS / 2]) / 2, low: d[LOW - 1], high: d[PAIRS - LOW] };
}

/** The least times the changed code ran in a row, for the base and the other side. */
export const ran = (pairs, row) => [0, 1].map((side) => Math.min(...pairs.map((pair) => pair[side].ran[row])));
const covered = (pairs, row) => ran(pairs, row).every((times) => times > 0);

export const steady = (c) => c.high - c.low <= LIMIT && Math.abs(c.median) <= 1;

/** Exit status after the control: the rows that decide must be able to answer, and the changed code must run in them. */
export const controlStatus = (control) =>
  DECIDING.every((row) => covered(control, row) && steady(compare(control, row))) ? 0 : 2;

/** The answer of each row, and the exit status of the whole. */
export function judge(control, change) {
  const answers = ROWS.map((row) => {
    if (!covered(control, row) || !covered(change, row)) return 'not covered';
    if (!steady(compare(control, row))) return 'cannot answer';
    return compare(change, row).median > LIMIT ? 'TOO SLOW' : 'ok';
  });
  const decided = DECIDING.every((row) => ['ok', 'TOO SLOW'].includes(answers[ROWS.indexOf(row)]));
  const status = !decided ? 2 : answers.includes('TOO SLOW') ? 1 : 0;
  return { answers, status };
}

/**
 * 40 pairs of the base and `other`, taking turns in who goes first. A short launch is measured again at once, in its place in the pair.
 * `redone` counts them for each campaign and side, over the whole run.
 */
export async function campaign(other, measure, redone, after = () => {}) {
  const pairs = [];
  const short = (redone[other] = { base: 0, [other]: 0 });
  const total = () => Object.values(redone).flatMap(Object.values).reduce((a, b) => a + b, 0);
  const full = async (side) => {
    for (;;) {
      try {
        return await measure(side);
      } catch (error) {
        if (!(error instanceof ShortLaunch)) throw error;
        short[side]++;
        console.log(`short launch of ${side} in pair ${pairs.length + 1} against ${other}, ${total()} so far: ${error.message}`);
        if (total() > REDO) throw new NoAnswer(`more than ${REDO} short launches`);
      }
    }
  };
  for (let n = 0; n < PAIRS; n++) {
    const time = {};
    for (const side of n % 2 ? [other, 'base'] : ['base', other]) time[side] = await full(side);
    pairs.push([time.base, time[other]]);
    after(pairs);
  }
  return pairs;
}

/** Short launches are left out of the times, so they must not happen more often to the head: that would hide what is asked. */
export const moreShort = (redone) => redone.head.head - redone.head.base >= MORE;

async function main([serial, folder]) {
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const id = (side) => `com.bakenative.examples.brownfield.${side}`;
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const api = Number(adb('shell', 'getprop', 'ro.build.version.sdk'));
  if (api < 29) throw new Error('the base needs API 29');
  for (const side of ['base', 'control', 'head']) {
    adb('install', '-r', `${folder}/${side}.apk`);
    const compiled = adb('shell', 'cmd', 'package', 'compile', '-m', 'speed', '-f', id(side)).trim();
    if (!compiled.includes('Success')) throw new Error(`${side}: ${compiled}`);
  }
  const measure = async (side) => {
    adb('logcat', '-c');
    const activity = `${id(side)}/com.bakenative.examples.brownfield.CatalogActivity`;
    adb('shell', 'am', 'start', '-W', '-n', activity, '--es', 'open', 'react/scroll-bench');
    try {
      for (let i = 0; i < 120; i++) {
        const found = parse(adb('logcat', '-d', '-v', 'raw', '-s', 'ScrollBench:*', 'AndroidRuntime:E'));
        if (found) return found;
        await sleep(500);
      }
    } finally {
      adb('shell', 'am', 'force-stop', id(side));
    }
    throw new Error(`${side}: no result after a minute`);
  };
  const redone = {};
  const saved = { api, redone };
  const take = (other) =>
    campaign(other, measure, redone, (pairs) => {
      saved[other] = pairs;
      writeFileSync(`${folder}/moved.json`, JSON.stringify(saved, null, 1));
      if (pairs.length % 5 === 0) console.log(`base against ${other}: pair ${pairs.length} of ${PAIRS}`);
    });
  const table = (pairs, name, answers) => {
    console.log(
      `\nAPI ${api}, ${PAIRS} pairs\n| Row | base, µs | ${name}, % [95 %] | Changed code ran, base / ${name} | Answer |\n| --- | --- | --- | --- | --- |`,
    );
    ROWS.forEach((row, i) => {
      const base = pairs.map(([b]) => b[row]).toSorted((a, b) => a - b)[PAIRS / 2];
      const c = compare(pairs, row);
      const range = `${c.median.toFixed(2)} [${c.low.toFixed(2)}, ${c.high.toFixed(2)}]`;
      console.log(
        `| ${row} | ${base.toFixed(1)} | ${range} | ${ran(pairs, row)
          .map((times) => times.toFixed(1))
          .join(
            ' / ',
          )} | ${answers?.[i] ?? (!covered(pairs, row) ? 'not covered' : steady(c) ? 'steady' : 'cannot answer')} |`,
      );
    });
  };
  const control = await take('control');
  table(control, 'control');
  if (controlStatus(control)) {
    console.log(
      'CANNOT ANSWER: in "frame" or "main thread" the same build differs too much from itself, or the changed code never ran',
    );
    return 2;
  }
  const change = await take('head');
  const { answers, status } = judge(control, change);
  table(change, 'head', answers);
  console.log(`short launches measured again: ${JSON.stringify(redone)}`);
  if (moreShort(redone)) {
    console.log('CANNOT ANSWER: the head had clearly more short launches than the base');
    return 2;
  }
  console.log(
    ['WITHIN THE LIMIT', 'TOO SLOW', 'CANNOT ANSWER: the changed code never ran in a row that decides'][status],
  );
  return status;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  process.exitCode = await main(process.argv.slice(2)).catch((error) => {
    if (!(error instanceof NoAnswer)) throw error;
    console.log(`CANNOT ANSWER: ${error.message}`);
    return 2;
  });
