// arms.mjs <serial> <folder with the apks> <experiment> <arm>...: the measuring part of arms.sh. The first arm is the base, the second its control.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const [, , serial, folder, experiment, ...arms] = process.argv;
const ROUNDS = 40;
const LOW = 14; // the 14th smallest to the 14th largest of 40: at least 95 % by the binomial distribution
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
const id = (arm) => `com.bakenative.arm.${arm}`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const api = +adb('shell', 'getprop', 'ro.build.version.sdk');
if (api < 29) throw new Error('the base needs API 29');
for (const arm of arms) {
  adb('install', '-r', `${folder}/${arm}.apk`);
  const compiled = adb('shell', 'cmd', 'package', 'compile', '-m', 'speed', '-f', id(arm)).trim();
  if (!compiled.includes('Success')) throw new Error(`${arm}: ${compiled}`);
}

/** One new process: its median time for each row, in µs. */
async function measure(arm) {
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-W', '-n', `${id(arm)}/com.bakenative.consumer.MainActivity`);
  for (let i = 0; i < 240; i++) {
    const log = adb('logcat', '-d', '-v', 'raw', '-s', 'TextArms:*', 'AndroidRuntime:E');
    if (/ARM FAILED|FATAL/.test(log)) throw new Error(`${arm}: ${log}`);
    if (log.includes('ARM done')) {
      adb('shell', 'am', 'force-stop', id(arm));
      return {
        rows: Object.fromEntries([...log.matchAll(/^ARM (.+) = ([\d.E-]+)/gm)].map((m) => [m[1], +m[2]])),
        texts: log.match(/^(?:TEXT|SPREAD) .*/gm),
      };
    }
    await sleep(500);
  }
  throw new Error(`${arm}: no result after two minutes`);
}

const rounds = [];
let texts;
for (let round = 0; round < ROUNDS; round++) {
  const order = arms.map((_, i) => arms[(i + (round >> 1)) % arms.length]);
  if (round % 2) order.reverse();
  const result = {};
  for (const arm of order) ({ rows: result[arm], texts } = await measure(arm));
  rounds.push(result);
  fs.writeFileSync(`${folder}/experiment-${experiment}.json`, JSON.stringify({ api, arms, rounds }, null, 1));
  if (round % 5 === 4) console.log(`round ${round + 1} of ${ROUNDS}`);
}

const middle = (sorted) => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
const compare = (row, arm) => {
  const d = rounds.map((r) => (100 * (r[arm][row] - r[arms[0]][row])) / r[arms[0]][row]).sort((a, b) => a - b);
  return { median: middle(d), low: d[LOW - 1], high: d[ROUNDS - LOW] };
};
const show = (c) => `${c.median.toFixed(2)} [${c.low.toFixed(2)}, ${c.high.toFixed(2)}]`;
console.log(`\nAPI ${api}, ${ROUNDS} rounds, difference to ${arms[0]} in %, median [95 %]\n${texts.join('\n')}\n`);
console.log(`| Row | ${arms[0]}, µs | ${arms.slice(1).join(' | ')} | Answer |\n|${' --- |'.repeat(arms.length + 2)}`);
for (const row of Object.keys(rounds[0][arms[0]])) {
  const [control, ...changes] = arms.slice(1).map((arm) => compare(row, arm));
  const open = control.high - control.low > 3 || Math.abs(control.median) > 1;
  const answer = open
    ? 'cannot answer'
    : changes.map((c, i) => `${arms[i + 2]} ${c.median > 3 ? 'TOO SLOW' : 'ok'}`).join(', ');
  const base = middle(rounds.map((r) => r[arms[0]][row]).sort((a, b) => a - b)).toFixed(1);
  console.log(`| ${row} | ${base} | ${[control, ...changes].map(show).join(' | ')} | ${answer} |`);
}
