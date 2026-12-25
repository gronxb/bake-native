// A question, not a row: where does the planted time of `text-wrapped-update` go? It reads the two builds that have Q444Clock.kt.
//   clock.mjs <way> <order> <serial> <fling.jar> <results.jsonl> main=<text.apk> planted=<text.apk>
//   clock.mjs --read <results.jsonl>...
// order: `main,planted` or `planted,main`. Three starts of each side in both ways:
//   way 1: each side is installed and compiled once, and then the page starts three times.
//   way 2: the sides take turns, and android.mjs itself installs, compiles and starts for each run, as rounds.mjs lets it.
// Beside the readings of the app stands `updateMs`, the number of android.mjs.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP, CODE } from '../gate/android/frames.mjs';
import { blocksOf, firstCommit, waiting } from './android.mjs';
import { UPDATE } from './page/rows.ts';
import { median } from './round-math.mjs';

const PAGE = 'text-wrapped-update';
const SIDES = ['main', 'planted'];
const STARTS = 3;

export function sidesOf(way, order) {
  const sides = order.split(',');
  if (sides.length !== 2 || !SIDES.every((side) => sides.includes(side)))
    throw new Error(`order ${order}: main,planted or planted,main`);
  if (way === '1') return sides.flatMap((side) => Array.from({ length: STARTS }, () => side));
  if (way === '2') return Array.from({ length: STARTS }, () => sides).flat();
  throw new Error(`way ${way}: 1 or 2`);
}

/** The app's readings in ms: the start of each update, and the end of the drawing of the last one. */
export function readingsOf(log) {
  const found = [...log.matchAll(/^clock ([\d,]+)\s*$/gm)];
  if (found.length !== 1) throw new Error(`${found.length} lines of the clock, not one`);
  const readings = found[0][1].split(',').map((ns) => Number(ns) / 1e6);
  if (readings.length !== UPDATE.times + 1 || readings.some((ms, i) => !(ms > (readings[i - 1] ?? 0))))
    throw new Error('the readings are not whole, or do not rise');
  return readings;
}

/** What the plant spent, by its own readings: the texts that paid and their ms, of the first screen and of each update. */
export function paidOf(log) {
  const found = [...log.matchAll(/^plant ([\d:,]+)\s*$/gm)];
  if (found.length !== 1) throw new Error(`${found.length} lines of the plant, not one`);
  const paid = found[0][1].split(',').map((one) => {
    const [texts, ns] = one.split(':').map(Number);
    return { texts, ms: ns / 1e6 };
  });
  if (paid.length !== UPDATE.times + 1) throw new Error('the plant is not whole');
  return paid;
}

/** Updates 1 to 9 have the small price, and 10 to 60 the large one. */
export function paidLine(paid) {
  const of = (name, updates) => {
    const all = updates.reduce((sum, { ms }) => sum + ms, 0);
    const texts = updates.map((update) => update.texts);
    return `${name}: ${Math.min(...texts)} to ${Math.max(...texts)} texts each, ${n(all / updates.length)} ms each`;
  };
  return `paid, ${of('updates 1 to 9', paid.slice(1, 10))}; ${of('10 to 60', paid.slice(10))}; mean of 60 ${n(paid.slice(1).reduce((sum, { ms }) => sum + ms, 0) / UPDATE.times)} ms`;
}

/** The CPU time of each update: to the start of the next one, and of the last one to the end of its drawing. */
export const updatesOf = (readings) => readings.slice(1).map((ms, i) => ms - readings[i]);

/** Of one start. `early` are updates 1 to 9, with little planted work, and `late` 10 to 59. The last update ends too soon to compare. */
export function parts(readings) {
  const each = updatesOf(readings);
  const [early, late] = [median(each.slice(0, 9)), median(each.slice(9, UPDATE.times - 1))];
  return { mean: (readings.at(-1) - readings[0]) / UPDATE.times, early, late, step: late - early };
}

const n = (ms) => ms.toFixed(2);
export function table(runs) {
  const lines = [];
  for (const way of ['1', '2']) {
    const of = (side) => runs.filter((run) => run.way === way && run.side === side);
    if (!of('main').length || of('main').length !== of('planted').length) continue;
    for (const side of SIDES)
      for (const { updateMs, readings, paid } of of(side)) {
        const { mean, early, late, step } = parts(readings);
        lines.push(
          `way ${way} ${side}: updateMs ${n(updateMs)}, mean of the readings ${n(mean)}, updates 1 to 9 ${n(early)}, 10 to 59 ${n(late)}, step ${n(step)}`,
        );
        if (paid) lines.push(`way ${way} ${side}: ${paidLine(paid)}`);
      }
    const more = (name, what) => {
      const each = of('planted').map((run, i) => what(run) - what(of('main')[i]));
      return `${name} ${each.map(n).join(' ')}, median ${n(median(each))}`;
    };
    lines.push(
      `way ${way}, planted - main: ${more('updateMs', (run) => run.updateMs)}; ${more('mean of the readings', (run) => parts(run.readings).mean)}; ` +
        `${more('updates 1 to 9', (run) => parts(run.readings).early)}; ${more('10 to 59', (run) => parts(run.readings).late)}; ${more('step', (run) => parts(run.readings).step)} ms`,
    );
  }
  return lines.join('\n');
}

const read = (files) =>
  files.flatMap((file) =>
    readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
  );

async function main(given) {
  if (given[0] === '--read') return console.log(table(read(given.slice(1))));
  const [way, order, serial, jar, file, ...builds] = given;
  const apk = Object.fromEntries(
    builds.map((one) => [one.slice(0, one.indexOf('=')), one.slice(one.indexOf('=') + 1)]),
  );
  if (!file || !SIDES.every((side) => apk[side] && existsSync(apk[side])))
    throw new Error('see the first lines of this file');
  if (existsSync(file)) throw new Error(`${file} exists`);
  const sides = sidesOf(way, order);
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const shell = (command) => adb('shell', command);
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

  /** As android.mjs opens the page and reads it, without the install before it. */
  const started = async () => {
    shell(`am force-stop ${APP}`);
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
    const [updateMs] = blocksOf(shell(waiting(`/proc/${pid}/task/${pid}/schedstat`, 1)), 1);
    await sleep(2500);
    return updateMs;
  };
  const byAndroid = (side) => {
    const kit = dirname(fileURLToPath(import.meta.url));
    const said = execFileSync('node', [join(kit, 'android.mjs'), 'update', serial, apk[side], jar, PAGE], {
      encoding: 'utf8',
    });
    return Number(new RegExp(`^${PAGE} updateMs=([\\d.]+)`, 'm').exec(said)[1]);
  };

  let installed;
  for (const side of sides) {
    if (way === '1' && installed !== side) {
      adb('install', '-r', apk[side]);
      if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
      installed = side;
    }
    const updateMs = way === '1' ? await started() : byAndroid(side);
    const log = adb('logcat', '-d', '-v', 'raw', '-s', 'Q444:I');
    const paid = side === 'planted' ? paidOf(log) : undefined;
    appendFileSync(file, `${JSON.stringify({ way, side, updateMs, readings: readingsOf(log), paid })}\n`);
  }
  shell(`am force-stop ${APP}`);
  console.log(table(read([file])));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
