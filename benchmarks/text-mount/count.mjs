// Reads the counters of the two COUNTERS builds of #514 (Q444Count.kt). It is no timed run, and none of its numbers is a result of a row.
//   count.mjs <serial> <text.apk>
// It opens text-wrapped-mount and text-wrapped-update once each. For the mount the two time stamps are those of firstCommitMs, for the update
// the two readings of the main thread's CPU time that android.mjs makes. It prints every line of the counters and, for each place,
// the runs, the thread and how many of them lie between the time stamps.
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
summary(mount.found, ({ wall }) => wall[0] >= +from && wall[1] <= +to, 1);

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
summary(updates, ({ thread: on, cpu }) => on === 'main' && cpu[0] >= before && cpu[1] <= after, UPDATE.times);
shell(`am force-stop ${APP}`);

/** For each place and thread: its runs, those in a group that lies whole between the time stamps, and the planted time in those. */
function summary(found, inside, times) {
  const sums = new Map();
  for (const one of found) {
    const key = `${one.place} on ${one.thread}`;
    const sum = sums.get(key) ?? { runs: 0, inside: 0, took: 0, most: 0, least: Infinity };
    sum.runs += one.runs;
    sum.most = Math.max(sum.most, one.runs);
    sum.least = Math.min(sum.least, one.runs);
    if (inside(one)) {
      sum.inside += one.runs;
      sum.took += one.took;
    }
    sums.set(key, sum);
  }
  for (const [key, { runs, inside: within, took, most, least }] of sums)
    console.log(
      `SUM ${key}: runs ${runs}, between the time stamps ${within}, in one group ${least} to ${most}` +
        (took ? `, planted CPU time between them ${(took / 1e6 / times).toFixed(3)} ms for one ${times === 1 ? 'mount' : 'update'}` : ''),
    );
}
