// A question, not a row: where does the planted time of `text-wrapped-update` go? It reads the build that has Q444Switch.kt.
//   switch.mjs <serial> <text.apk> <starts of each mode, a multiple of 3> <results.jsonl>
//   switch.mjs --read <results.jsonl>
// One build, installed once. The modes take turns, each as often first, second and third: `none` plants nothing, `every` plants in every
// update, `even` in the even updates only. Each start is a new process that is read as `updateMs` is read in android.mjs.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { APP, CODE } from '../gate/android/frames.mjs';
import { firstCommit, waiting } from './android.mjs';
import { UPDATE } from './page/rows.ts';
import { median } from './round-math.mjs';

const LEVEL = { none: 'INFO', every: 'DEBUG', even: 'VERBOSE' };
const MODES = Object.keys(LEVEL);
const PAGE = 'text-wrapped-update';
const FROM = 11; // the first updates have the short planted time of the first mount

export const turns = (starts) =>
  Array.from({ length: starts }, (_, i) => MODES.map((_, k) => MODES[(i + k) % 3])).flat();

/** The app's line, in ms: { mode, updates: [{ start, planted, first, last }] }, update 1 first. */
export function said(log) {
  const found = [...log.matchAll(/switch mode=(\w+) updates=([\d, ]+)$/gm)];
  if (found.length !== 1) throw new Error(`${found.length} lines of the switch, not one`);
  const updates = found[0][2]
    .trim()
    .split(' ')
    .map((one) => {
      const [start, planted, first, last] = one.split(',').map((ns) => Number(ns) / 1e6);
      return { start, planted, first, last };
    });
  if (updates.length !== UPDATE.times || !updates.every(({ start }) => start > 0)) throw new Error('not all updates');
  return { mode: found[0][1], updates };
}

/** The CPU time from the first text of each update to the first text of the next one. The last update has no end. */
export const spans = (updates) => updates.slice(1).map(({ start }, i) => start - updates[i].start);

/** Of one start: what an even update costs more than the two odd ones beside it, and what was planted more in it. Medians. */
export function beside(updates) {
  const cost = spans(updates);
  const pairs = [];
  for (let n = FROM + 1; n < UPDATE.times; n += 2) {
    const over = (values) => values[n - 1] - (values[n - 2] + values[n]) / 2;
    pairs.push([over(cost.concat(NaN)), over(updates.map(({ planted }) => planted))]);
  }
  const whole = pairs.filter(([a]) => !Number.isNaN(a)); // the last even update has no odd one with an end behind it
  return { shown: median(whole.map(([a]) => a)), planted: median(whole.map(([, b]) => b)) };
}

export function table(runs) {
  const of = (mode) => runs.filter((run) => run.mode === mode);
  const n = (ms, digits = 2) => ms.toFixed(digits);
  const lines = MODES.map((mode) => {
    const all = of(mode);
    const late = all.flatMap(({ updates }) => updates.slice(FROM - 1));
    const speed = (key, planted) => late.filter((one) => one.planted > 1 === planted).map((one) => one[key] * 1000);
    const speeds = [false, true]
      .filter((planted) => speed('first', planted).length)
      .map(
        (planted) =>
          `${planted ? 'planted' : 'other'} updates ${n(median(speed('first', planted)), 1)} -> ${n(median(speed('last', planted)), 1)} us`,
      );
    const total = all.map(({ updateMs }) => updateMs);
    return (
      `${mode}: ${all.length} starts, updateMs ${n(median(total))} [${n(Math.min(...total))}, ${n(Math.max(...total))}], ` +
      `planted ${n(median(all.map(({ updates }) => updates.reduce((sum, { planted }) => sum + planted, 0) / UPDATE.times)))} per update, ` +
      `median update ${n(median(all.map(({ updates }) => median(spans(updates).slice(FROM - 1)))))}; fixed work, first -> last text: ${speeds.join(', ')}`
    );
  });
  const rounds = Math.min(...MODES.map((mode) => of(mode).length));
  const added = Array.from({ length: rounds }, (_, i) => of('every')[i].updateMs - of('none')[i].updateMs);
  const pairs = of('even').map(({ updates }) => beside(updates));
  return [
    ...lines,
    `between processes, every - none, round by round: ${added.map((ms) => n(ms)).join(' ')}; median ${n(median(added))} ms`,
    `inside a process, even - odd updates: ${pairs.map(({ shown, planted }) => `${n(shown)} of ${n(planted)}`).join(', ')}; median ${n(median(pairs.map(({ shown }) => shown)))} of ${n(median(pairs.map(({ planted }) => planted)))} ms`,
  ].join('\n');
}

const read = (file) =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

async function main([serial, apk, starts, file]) {
  if (serial === '--read') return console.log(table(read(apk)));
  if (!file || !(Number(starts) > 0) || Number(starts) % 3)
    throw new Error('switch.mjs <serial> <text.apk> <starts, a multiple of 3> <results.jsonl>');
  if (existsSync(file)) throw new Error(`${file} exists`);
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const shell = (command) => adb('shell', command);
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  adb('install', '-r', apk);
  if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
  try {
    for (const mode of turns(Number(starts))) {
      shell(`am force-stop ${APP}`);
      shell(`setprop log.tag.Q444Mode ${LEVEL[mode]}`);
      adb('logcat', '-c');
      shell(
        `am start -W -n ${APP}/${CODE}.CatalogActivity --es BakeE2EClearFrames 1 --es BakeE2EClearScreen 1 --es open octane/${PAGE}`,
      );
      for (let waited = 0; !firstCommit(adb('logcat', '-d')); waited += 200) {
        if (waited > 20_000) throw new Error('no first screen in 20 s');
        await sleep(200);
      }
      const pid = shell(`pidof ${APP}`).trim();
      await sleep(UPDATE.startMs / 2);
      const [from, to] = shell(waiting(`/proc/${pid}/task/${pid}/schedstat`, 1))
        .trim()
        .split(/\s+/)
        .map(Number);
      if (!(to > from)) throw new Error('no end of the updates');
      const line = said(adb('logcat', '-d', '-v', 'raw', '-s', 'Q444:I'));
      if (line.mode !== mode) throw new Error(`the app ran ${line.mode}, not ${mode}`);
      appendFileSync(file, `${JSON.stringify({ ...line, updateMs: (to - from) / 1e6 / UPDATE.times })}\n`);
    }
  } finally {
    shell(`am force-stop ${APP}`);
    shell("setprop log.tag.Q444Mode ''");
  }
  console.log(table(read(file)));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
