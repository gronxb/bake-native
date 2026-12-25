// Reads the counters of a COUNTERS build (Q444Tally.kt), one run of each page. Counts only: no time in it means anything.
//   tally.mjs <serial> <text.apk>
// For the mount: the sums at the end of the first drawing of the last text, and when the page has rested. For the update page: one update.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { APP, CODE } from '../gate/android/frames.mjs';
import { UPDATE } from './page/rows.ts';

/** A line of the counters: the names, and the counts of each hundred. Undefined while it is not there. */
export function tallyOf(log, kind) {
  const found = [...log.matchAll(new RegExp(`tally ${kind} ([a-z,]+): (.+)$`, 'gm'))].at(-1);
  if (!found) return undefined;
  const hundreds = new Map(
    found[2]
      .trim()
      .split(' ')
      .map((one) => one.split('='))
      .map(([hundred, counts]) => [Number(hundred), counts.split(',').map(Number)]),
  );
  return { names: found[1].split(','), hundreds };
}

/** One line for the numbers in `rows`: a number that is the same in all of them, or the least and the most. */
export function over(names, rows) {
  return names
    .map((name, i) => {
      const all = rows.map((counts) => counts[i]);
      const [least, most] = [Math.min(...all), Math.max(...all)];
      return `${name} ${least === most ? least : `${least} to ${most}`}`;
    })
    .join(', ');
}

export function updatesOf({ names, hundreds }) {
  const rows = Array.from({ length: UPDATE.times }, (_, i) => hundreds.get(i + 1));
  if (rows.includes(undefined)) throw new Error('not all updates were counted');
  return `one update of ${UPDATE.rows} texts: ${over(names, rows)}; all ${UPDATE.times}: ${over(names, [names.map((_, i) => rows.reduce((sum, counts) => sum + counts[i], 0))])}`;
}

async function main([serial, apk]) {
  if (!apk) throw new Error('tally.mjs <serial> <text.apk>');
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const shell = (command) => adb('shell', command);
  adb('install', '-r', apk);
  if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
  /** Opens the page and waits for `last` in the log. */
  const counted = async (page, last) => {
    shell(`am force-stop ${APP}`);
    adb('logcat', '-c');
    shell(
      `am start -W -n ${APP}/${CODE}.CatalogActivity --es BakeE2EClearFrames 1 --es BakeE2EClearScreen 1 --es open octane/${page}`,
    );
    for (let waited = 0; waited < 40_000; waited += 500) {
      const log = adb('logcat', '-d', '-v', 'raw', '-s', 'Q444:I');
      if (last(tallyOf(log, 'end'))) return log;
      await new Promise((done) => setTimeout(done, 500));
    }
    throw new Error(`${page}: no counts in 40 s`);
  };
  try {
    const mount = await counted('text-wrapped-mount', (end) => end);
    for (const [kind, when] of [
      ['first', 'until the last text was drawn first'],
      ['end', 'until the page rested'],
    ]) {
      const tally = tallyOf(mount, kind);
      if (!tally) console.log(`mount, ${when}: NOT COUNTED, not all 1,000 texts were drawn`);
      else {
        const sums = tally.names.map((_, i) =>
          [...tally.hundreds.values()].reduce((sum, counts) => sum + counts[i], 0),
        );
        console.log(`mount of 1000 texts, ${when}: ${over(tally.names, [sums])}`);
      }
    }
    // The first screen rests for 4 s before the updates, and is printed once too.
    const update = await counted('text-wrapped-update', (end) => end?.hundreds.has(UPDATE.times));
    console.log(updatesOf(tallyOf(update, 'end')));
  } finally {
    shell(`am force-stop ${APP}`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
