// A question, not a row: where does the planted time of `text-wrapped-update` go? It reads the builds that have Q444Switch.kt.
//   switch.mjs <serial> <switch.apk> <main.apk> <rounds of each way, a multiple of 3> <results.jsonl>
//   switch.mjs --read <results.jsonl>
// `switch.apk` has the planted work and three modes: `none` plants nothing, `every` plants in every update, `even` in the even ones only.
// `main.apk` is `main` with the same readings. There are two ways, one after the other, each with three starts in a round that take turns:
//   alone: none, every, even. The build is installed once.
//   lease: main, every, none. Before each start the build is installed and compiled, as in a lease, and another start ran just before.
// Each start is a new process that is read as `updateMs` is read in android.mjs.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { APP, CODE } from '../gate/android/frames.mjs';
import { firstCommit, waiting } from './android.mjs';
import { UPDATE } from './page/rows.ts';
import { median } from './round-math.mjs';

const LEVEL = { main: 'INFO', none: 'INFO', every: 'DEBUG', even: 'VERBOSE' };
const WAYS = { alone: ['none', 'every', 'even'], lease: ['main', 'every', 'none'] };
const PAGE = 'text-wrapped-update';
const FROM = 11; // the first updates have the short planted time of the first mount

/** The starts of a way in their order: each mode is as often first, second and third. */
export const turns = (way, rounds) =>
  Array.from({ length: rounds }, (_, i) => WAYS[way].map((_, k) => WAYS[way][(i + k) % 3])).flat();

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

/** How much more an update from FROM on costs than one of the first nine, and how much more is planted in it. Medians. */
export function step(updates) {
  const rise = (values) => median(values.slice(FROM - 1)) - median(values.slice(0, 9));
  return { shown: rise(spans(updates)), planted: rise(updates.map(({ planted }) => planted)) };
}

export function table(runs) {
  const n = (ms, digits = 2) => ms.toFixed(digits);
  const pairs = (some, what) =>
    `${some
      .map((run) => what(run.updates))
      .map(({ shown, planted }) => `${n(shown)} of ${n(planted)}`)
      .join(', ')} ms`;
  return Object.entries(WAYS)
    .flatMap(([way, modes]) => {
      const of = (mode) => runs.filter((run) => run.way === way && run.mode === mode);
      const lines = modes.map((mode) => {
        const all = of(mode);
        const late = all.flatMap(({ updates }) => updates.slice(FROM - 1));
        const speeds = [false, true].flatMap((planted) => {
          const some = late.filter((one) => one.planted > 1 === planted);
          const speed = (key) => n(median(some.map((one) => one[key] * 1000)), 1);
          return some.length
            ? [`${planted ? 'planted' : 'other'} updates ${speed('first')} -> ${speed('last')} us`]
            : [];
        });
        const planted = all.map(({ updates }) => updates.reduce((sum, one) => sum + one.planted, 0) / UPDATE.times);
        return (
          `${way} ${mode}: updateMs ${all.map(({ updateMs }) => n(updateMs)).join(' ')}, median ${n(median(all.map(({ updateMs }) => updateMs)))}; ` +
          `planted ${n(median(planted))} per update; step after update 10: ${pairs(all, step)}; fixed work, first -> last text: ${speeds.join(', ')}`
        );
      });
      const more = (a, b) => {
        const each = of(a).map(({ updateMs }, i) => updateMs - of(b)[i].updateMs);
        return `${way}, ${a} - ${b}, round by round: ${each.map((ms) => n(ms)).join(' ')}; median ${n(median(each))} ms`;
      };
      return [
        ...lines,
        more('every', 'none'),
        way === 'lease'
          ? more('every', 'main')
          : `alone, even - odd updates inside a process: ${pairs(of('even'), beside)}`,
      ];
    })
    .join('\n');
}

const read = (file) =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

async function main([serial, apk, mainApk, rounds, file]) {
  if (serial === '--read') return console.log(table(read(apk)));
  if (!file || !(Number(rounds) > 0) || Number(rounds) % 3)
    throw new Error('switch.mjs <serial> <switch.apk> <main.apk> <rounds, a multiple of 3> <results.jsonl>');
  if (existsSync(file)) throw new Error(`${file} exists`);
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const shell = (command) => adb('shell', command);
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const install = (build) => {
    adb('install', '-r', build);
    if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
  };
  const order = Object.keys(WAYS).flatMap((way) => turns(way, Number(rounds)).map((mode) => ({ way, mode })));
  try {
    install(apk);
    for (const { way, mode } of order) {
      if (way === 'lease') install(mode === 'main' ? mainApk : apk);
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
      appendFileSync(file, `${JSON.stringify({ way, ...line, updateMs: (to - from) / 1e6 / UPDATE.times })}\n`);
    }
  } finally {
    shell(`am force-stop ${APP}`);
    shell("setprop log.tag.Q444Mode ''");
  }
  console.log(table(read(file)));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
