// Reads the counters of a COUNTERS build (Q444Tally.kt), one run of each page. Counts only: no time in it means anything.
//   tally.mjs <serial> <text.apk>
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { APP, CODE } from '../gate/android/frames.mjs';
import { ROWS, UPDATE } from './page/rows.ts';

/** The app's line: { names, marks }, the totals at each mark in their order. Undefined while it is not there. */
export function tallyOf(log) {
  const found = [...log.matchAll(/^tally ([a-z,]+): (.+)$/gm)].at(-1);
  if (!found) return undefined;
  const marks = found[2]
    .trim()
    .split(' ')
    .map((one) => one.split('='))
    .map(([name, counts]) => ({ name, counts: counts.split(',').map(Number) }));
  return { names: found[1].split(','), marks };
}

const less = (a, b) => a.map((count, i) => count - b[i]);
const said = (names, counts) => names.map((name, i) => `${name} ${counts[i]}`).join(', ');

function at({ marks }, name) {
  const found = marks.filter((mark) => mark.name === name);
  if (found.length !== 1) throw new Error(`${found.length} marks ${name}, not one`);
  return found[0].counts;
}

/** Everything has to come from the main thread. A plain integer that two threads count is no count. */
function checked(tally) {
  const others = at(tally, 'rest')[tally.names.indexOf('other')];
  if (others !== 0) throw new Error(`${others} hits from another thread`);
}

export function mountOf(tally) {
  checked(tally);
  const [from, to, drawn, rest] = ['stamp1', 'stamp2', `drawn${ROWS.wrapped}`, 'rest'].map((name) => at(tally, name));
  return [
    `before the first stamp of firstCommitMs: ${said(tally.names, from)}`,
    `between its two stamps: ${said(tally.names, less(to, from))}`,
    `from the first stamp to the end of the first drawing of all texts: ${said(tally.names, less(drawn, from))}`,
    `after that until the page rested: ${said(tally.names, less(rest, drawn))}`,
  ];
}

/** An update is from its first measured text to that of the next one, so its drawing is in it. The last one ends when the page rests. */
export function updatesOf(tally) {
  checked(tally);
  const starts = Array.from({ length: UPDATE.times }, (_, i) => at(tally, `h${i + 1}`));
  const each = starts.map((start, i) => less(starts[i + 1] ?? at(tally, 'rest'), start));
  const groups = new Map();
  each.forEach((counts, i) => {
    const line = said(tally.names, counts);
    groups.set(line, [...(groups.get(line) ?? []), i + 1]);
  });
  return [...groups].map(
    ([line, updates]) => `${updates.length} of ${UPDATE.times} updates (${updates.join(' ')}): ${line}`,
  );
}

async function main([serial, apk]) {
  if (!apk) throw new Error('tally.mjs <serial> <text.apk>');
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const shell = (command) => adb('shell', command);
  adb('install', '-r', apk);
  if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
  /** Opens the page and waits until the counters have `last`. The first screen of the update page rests too, and is printed on its own. */
  const counted = async (page, last) => {
    shell(`am force-stop ${APP}`);
    adb('logcat', '-c');
    shell(
      `am start -W -n ${APP}/${CODE}.CatalogActivity --es BakeE2EClearFrames 1 --es BakeE2EClearScreen 1 --es open octane/${page}`,
    );
    for (let waited = 0; waited < 40_000; waited += 500) {
      const log = adb('logcat', '-d', '-v', 'raw', '-s', 'Q444:I');
      const tally = tallyOf(log);
      if (tally?.marks.some(({ name }) => name === last)) {
        console.log(log.trim());
        return tally;
      }
      await new Promise((done) => setTimeout(done, 500));
    }
    throw new Error(`${page}: no counts in 40 s`);
  };
  try {
    const mount = await counted('text-wrapped-mount', 'rest');
    console.log(`== text-wrapped-mount\n${mountOf(mount).join('\n')}`);
    const update = await counted('text-wrapped-update', `h${UPDATE.times}`);
    console.log(`== text-wrapped-update\n${updatesOf(update).join('\n')}`);
  } finally {
    shell(`am force-stop ${APP}`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
