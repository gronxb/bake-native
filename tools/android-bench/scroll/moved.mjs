// The measuring and judging part of moved.sh.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ROWS = ['bind', 'measure', 'draw', 'frame', 'main thread'];
const DECIDING = ['frame', 'main thread'];
const PAIRS = 40;
const LOW = 14; // the 14th smallest to the 14th largest of 40: at least 95 % by the binomial distribution
const LIMIT = 3;

/** The µs of each row in the log of one process, undefined while it still runs. */
export function parse(log) {
  if (/^FAILED|FATAL EXCEPTION/m.test(log)) throw new Error(log.trim());
  if (!/^BENCH done/m.test(log)) return undefined;
  const found = Object.fromEntries([...log.matchAll(/^BENCH (.+) = ([\d.E-]+)/gm)].map((m) => [m[1], Number(m[2])]));
  for (const row of ROWS) if (!(found[row] > 0)) throw new Error(`no time for "${row}": ${log.trim()}`);
  return found;
}

/** `pairs` is [[base, other]], each with the µs of the rows. The difference is in % of the base. */
export function compare(pairs, row) {
  if (pairs.length !== PAIRS) throw new Error(`${pairs.length} pairs instead of ${PAIRS}`);
  const d = pairs.map(([base, other]) => (100 * (other[row] - base[row])) / base[row]).toSorted((a, b) => a - b);
  return { median: (d[PAIRS / 2 - 1] + d[PAIRS / 2]) / 2, low: d[LOW - 1], high: d[PAIRS - LOW] };
}

export const steady = (c) => c.high - c.low <= LIMIT && Math.abs(c.median) <= 1;

/** Exit status after the control: the rows that decide must be able to answer. */
export const controlStatus = (control) => (DECIDING.every((row) => steady(compare(control, row))) ? 0 : 2);

/** The answer of each row, and the exit status of the whole. */
export function judge(control, change) {
  const answers = ROWS.map((row) => {
    if (!steady(compare(control, row))) return 'cannot answer';
    return compare(change, row).median > LIMIT ? 'TOO SLOW' : 'ok';
  });
  const status = controlStatus(control) || (answers.includes('TOO SLOW') ? 1 : 0);
  return { answers, status };
}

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
  const saved = { api };
  const campaign = async (other) => {
    const pairs = (saved[other] = []);
    for (let n = 0; n < PAIRS; n++) {
      const time = {};
      for (const side of n % 2 ? [other, 'base'] : ['base', other]) time[side] = await measure(side);
      pairs.push([time.base, time[other]]);
      writeFileSync(`${folder}/moved.json`, JSON.stringify(saved, null, 1));
      if (n % 5 === 4) console.log(`base against ${other}: pair ${n + 1} of ${PAIRS}`);
    }
    return pairs;
  };
  const table = (pairs, name, answers) => {
    console.log(
      `\nAPI ${api}, ${PAIRS} pairs\n| Row | base, µs | ${name}, % [95 %] | Answer |\n| --- | --- | --- | --- |`,
    );
    ROWS.forEach((row, i) => {
      const base = pairs.map(([b]) => b[row]).toSorted((a, b) => a - b)[PAIRS / 2];
      const c = compare(pairs, row);
      const range = `${c.median.toFixed(2)} [${c.low.toFixed(2)}, ${c.high.toFixed(2)}]`;
      console.log(
        `| ${row} | ${base.toFixed(1)} | ${range} | ${answers?.[i] ?? (steady(c) ? 'steady' : 'cannot answer')} |`,
      );
    });
  };
  const control = await campaign('control');
  table(control, 'control');
  if (controlStatus(control)) {
    console.log('CANNOT ANSWER: the same build differs too much from itself');
    return 2;
  }
  const change = await campaign('head');
  const { answers, status } = judge(control, change);
  table(change, 'head', answers);
  console.log(status ? 'TOO SLOW' : 'WITHIN THE LIMIT');
  return status;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  process.exitCode = await main(process.argv.slice(2));
