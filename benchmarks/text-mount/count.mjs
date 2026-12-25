// Reads the counters of the two COUNTERS builds of #514 (Q444Count.kt). It is no timed run, and none of its numbers is a result of a row.
//   count.mjs <serial> <text.apk>
// It opens text-wrapped-mount and text-wrapped-update once each. For the mount the two time stamps are those of firstCommitMs, for the update
// the two readings of the main thread's CPU time that android.mjs makes. It prints every line of the counters and, for each place,
// the thread and the runs inside the time stamps, outside, and in groups that cross one.
import { execFileSync } from 'node:child_process';
import { firstCommit, waiting } from './android.mjs';
import { APP, CODE } from '../gate/android/frames.mjs';
import { UPDATE } from './page/rows.ts';

const [serial, apk] = process.argv.slice(2);
if (!apk) throw new Error('count.mjs <serial> <text.apk>');
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 27 });
const shell = (command) => adb('shell', command);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const LINE = /hundred=(-?\d+) place=(\S+) thread=(\S+) runs=(\d+) tookNs=(\d+) cpu=(-?\d+)\.\.(\d+) wall=(-?\d+)\.\.(\d+)/;

adb('install', '-r', apk);
if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
adb('logcat', '-G', '16M');

async function open(page) {
  shell(`am force-stop ${APP}`);
  adb('logcat', '-c');
  shell(`am start -W -n ${APP}/${CODE}.CatalogActivity --es BakeE2EClearFrames 1 --es BakeE2EClearScreen 1 --es open octane/${page}`);
  for (let waited = 0; waited < 20_000; waited += 200) {
    if (firstCommit(adb('logcat', '-d'))) return shell(`pidof ${APP}`).trim();
    await sleep(200);
  }
  throw new Error(`${page}: no first screen in 20 s`);
}

function places() {
  const log = adb('logcat', '-d', '-v', 'raw', '-s', 'Q444:I');
  const lines = log.split('\n').filter((line) => /^(hundred|mount) ?=?/.test(line));
  for (const line of lines) console.log(`  ${line}`);
  return {
    stamps: [...log.matchAll(/mount from=(\d+) to=(\d+) thread=(\S+)/g)],
    found: lines.flatMap((line) => {
      const m = LINE.exec(line);
      return m ? [{ hundred: +m[1], place: m[2], thread: m[3], runs: +m[4], took: +m[5], cpu: [+m[6], +m[7]], wall: [+m[8], +m[9]] }] : [];
    }),
  };
}

console.log('== text-wrapped-mount');
await open('text-wrapped-mount');
await sleep(4000);
const mount = places();
if (mount.stamps.length !== 1) throw new Error(`${mount.stamps.length} mounts in the log, not one`);
const [, from, to, thread] = mount.stamps[0];
console.log(`stamps of firstCommitMs: ${from}..${to}, thread ${thread}`);
summary(mount.found, ({ wall }) => sideOf(wall, +from, +to), 1);

console.log('== text-wrapped-update');
const pid = await open('text-wrapped-update');
await sleep(UPDATE.startMs / 2);
const [before, after] = shell(waiting(`/proc/${pid}/task/${pid}/schedstat`, 1)).trim().split(/\s+/).map(Number);
if (!(after > before)) throw new Error('no end of the updates');
await sleep(2000);
const update = places();
console.log(`stamps of updateMs, CPU time of the main thread in ns: ${before}..${after}`);
// Hundred 0 is the first screen of this page. The updates are 1 to 60.
const updates = update.found.filter(({ hundred }) => hundred > 0);
console.log(`updates seen: ${new Set(updates.map(({ hundred }) => hundred)).size} of ${UPDATE.times}`);
summary(updates, ({ thread: on, cpu }) => (on === 'main' ? sideOf(cpu, before, after) : 'outside'), UPDATE.times);
shell(`am force-stop ${APP}`);

/** Where a group of runs lies, by its first and its last run. A group that crosses a stamp has runs on both sides of it. */
function sideOf([first, last], from, to) {
  if (first >= from && last <= to) return 'inside';
  return last < from || first > to ? 'outside' : 'crosses';
}

/**
 * For each place and thread: its runs and the CPU time in them, inside the time stamps, outside, and in groups that cross one. A group that
 * crosses is in no sum but its own: then the number for one update or mount is only a least one, and a line says so.
 */
function summary(found, side, times) {
  const sums = new Map();
  for (const one of found) {
    const key = `${one.place} on ${one.thread}`;
    const sum = sums.get(key) ?? { inside: [0, 0], outside: [0, 0], crosses: [0, 0], sizes: [] };
    const where = sum[side(one)];
    where[0] += one.runs;
    where[1] += one.took;
    sum.sizes.push(one.runs);
    sums.set(key, sum);
  }
  const ms = (ns) => (ns / 1e6 / times).toFixed(3);
  const one = times === 1 ? 'mount' : 'update';
  for (const [key, { inside, outside, crosses, sizes }] of sums) {
    console.log(
      `SUM ${key}: runs inside ${inside[0]}, outside ${outside[0]}, crossing ${crosses[0]}; in one group ${Math.min(...sizes)} to ${Math.max(...sizes)}; ` +
        `CPU time inside ${ms(inside[1])} ms for one ${one}, crossing ${ms(crosses[1])} ms`,
    );
    if (crosses[0]) console.log(`CROSSES A TIME STAMP: ${key}. The number inside is a least one, with the crossing groups it is at most ${ms(inside[1] + crosses[1])} ms.`);
  }
}
